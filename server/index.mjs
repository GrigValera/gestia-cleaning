import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { sendBrevoLeadMail, sendLeadMail, sendResendLeadMail } from './mail.mjs';

const port = Number(process.env.PORT || 8787);
const allowedOrigin = process.env.ALLOWED_ORIGIN || '';
const additionalLeadOrigin = process.env.ADDITIONAL_LEAD_ORIGIN?.trim();
const allowedLeadOrigins = new Set([allowedOrigin, additionalLeadOrigin].filter(Boolean));
const httpsLeadEndpoint = process.env.LEAD_HTTPS_ENDPOINT?.trim();
if (httpsLeadEndpoint) {
  const endpoint = new URL(httpsLeadEndpoint);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('LEAD_HTTPS_ENDPOINT must be an absolute HTTPS URL without credentials, query or fragment');
  }
}
const publicPath = process.env.PUBLIC_PATH || '';
const resend = { apiKey: process.env.LEAD_RESEND_API_KEY?.trim(), sender: process.env.LEAD_RESEND_FROM?.trim() };
if (Boolean(resend.apiKey) !== Boolean(resend.sender)) throw new Error('Configure both LEAD_RESEND_API_KEY and LEAD_RESEND_FROM');
const resendConfigured = Boolean(resend.apiKey);
const brevo = { apiKey: process.env.LEAD_BREVO_API_KEY?.trim(), sender: process.env.LEAD_BREVO_FROM?.trim() };
if (Boolean(brevo.apiKey) !== Boolean(brevo.sender)) throw new Error('Configure both LEAD_BREVO_API_KEY and LEAD_BREVO_FROM');
const brevoConfigured = Boolean(brevo.apiKey);
const emailApiConfigured = resendConfigured || brevoConfigured;
const smtpConfigured = Boolean(process.env.LEAD_SMTP_URL && process.env.LEAD_EMAIL_FROM);
const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/script.js': ['script.js', 'text/javascript; charset=utf-8'],
  '/assets/favicon.svg': ['assets/favicon.svg', 'image/svg+xml'],
  '/assets/hero.jpg': ['assets/hero.jpg', 'image/jpeg'],
  '/assets/equipment.jpg': ['assets/equipment.jpg', 'image/jpeg'],
  '/assets/team.jpg': ['assets/team.jpg', 'image/jpeg'],
};
const providers = [
  ['CRM', process.env.CRM_WEBHOOK_URL, process.env.CRM_BEARER_TOKEN],
  ['email', emailApiConfigured ? undefined : process.env.EMAIL_WEBHOOK_URL, process.env.EMAIL_BEARER_TOKEN],
  ['SMS', process.env.SMS_WEBHOOK_URL, process.env.SMS_BEARER_TOKEN]
].filter(([, url]) => url);
const telegramConfigured = Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
const localDeliveryConfigured = Boolean(providers.length || telegramConfigured || smtpConfigured || emailApiConfigured);
const hits = new Map();

function validLead(lead) {
  if (!lead || typeof lead !== 'object' || Array.isArray(lead)) return false;
  const text = key => typeof lead[key] === 'string';
  if (!text('name') || !text('phone') || !text('service')) return false;
  if (!lead.name.trim() || !lead.service.trim() || lead.phone.replace(/\D/g, '').length < 10) return false;
  if (lead.name.length > 80 || lead.phone.length > 40 || lead.service.length > 100 || lead.consent !== true) return false;
  if (lead.website) return false;
  for (const [key, max] of [['location', 180], ['comment', 1000], ['email', 200], ['area', 6], ['date', 10], ['slot', 20]]) {
    if (lead[key] != null && (!text(key) || lead[key].length > max)) return false;
  }
  if (lead.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) return false;
  if (lead.contactMethod === 'email' && !lead.email) return false;
  return true;
}

function leadText(lead) {
  return [
    'Новая заявка — Гестия',
    `Имя: ${lead.name}`,
    `Телефон: ${lead.phone}`,
    `Услуга: ${lead.service}`,
    lead.area && `Площадь: ${lead.area} м²`,
    lead.date && `Дата: ${lead.date}`,
    lead.slot && `Время: ${lead.slot}`,
    lead.location && `Район/адрес: ${lead.location}`,
    lead.comment && `Комментарий: ${lead.comment}`,
    lead.contactMethod && `Способ связи: ${lead.contactMethod}`,
    lead.email && `Email: ${lead.email}`
  ].filter(Boolean).join('\n');
}

async function sendWebhook(name, url, token, lead) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ source: 'gestia-website', receivedAt: new Date().toISOString(), ...lead }),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return name;
}

async function deliverEmail(lead) {
  const message = leadText(lead);
  const emailWebhook = process.env.EMAIL_WEBHOOK_URL;
  const senders = [
    resendConfigured && (() => sendResendLeadMail(message, resend)),
    brevoConfigured && (() => sendBrevoLeadMail(message, brevo)),
    emailWebhook && (() => sendWebhook('email', emailWebhook, process.env.EMAIL_BEARER_TOKEN, lead)),
    smtpConfigured && (() => sendLeadMail(message)),
  ].filter(Boolean);
  for (const send of senders) {
    try {
      return await send();
    } catch {
      continue;
    }
  }
  throw new Error('No email provider accepted the lead');
}

async function dispatch(lead) {
  const jobs = providers.map(([name, url, token]) => sendWebhook(name, url, token, lead));
  if (telegramConfigured) jobs.push((async () => {
    const response = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: leadText(lead) }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok || (await response.json()).ok !== true) throw new Error('Telegram rejected the request');
    return 'Telegram';
  })());
  if (emailApiConfigured) jobs.push(deliverEmail(lead));
  else if (smtpConfigured) jobs.push(sendLeadMail(leadText(lead)));
  return Promise.allSettled(jobs);
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  const originAllowed = allowedLeadOrigins.has(origin);
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (originAllowed) headers['Access-Control-Allow-Origin'] = origin;
  headers['Vary'] = 'Origin';
  const send = (status, data) => { res.writeHead(status, headers); res.end(JSON.stringify(data)); };

  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (publicPath && pathname === publicPath && req.method === 'GET') {
    res.writeHead(308, { Location: publicPath + '/' });
    return res.end();
  }
  const path = publicPath && pathname.startsWith(publicPath + '/') ? pathname.slice(publicPath.length) : pathname;
  if (req.method === 'GET' && path === '/health') return send(200, { ok: true });
  if (req.method === 'GET' && path === '/config.js') {
    const config = { leadEndpoint: httpsLeadEndpoint || localDeliveryConfigured ? 'api/leads' : '' };
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end('window.GESTIA_CONFIG = Object.freeze(' + JSON.stringify(config) + ');');
  }
  if (req.method === 'GET' && Object.hasOwn(assets, path)) {
    const [file, mime] = assets[path];
    try {
      const bytes = await readFile(new URL('../' + file, import.meta.url));
      res.writeHead(200, { 'Content-Type': mime, 'X-Content-Type-Options': 'nosniff' });
      return res.end(bytes);
    } catch {
      return send(404, { error: 'Not found' });
    }
  }
  if (path !== '/api/leads') return send(404, { error: 'Not found' });
  if (req.method === 'OPTIONS') {
    if (allowedLeadOrigins.size && !originAllowed) return send(403, { error: 'Origin denied' });
    res.writeHead(204, { ...headers, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
    return res.end();
  }
  if (req.method !== 'POST') return send(405, { error: 'Method not allowed' });
  if (!originAllowed) return send(403, { error: 'Origin denied' });
  if (!httpsLeadEndpoint && !localDeliveryConfigured) return send(503, { error: 'No delivery channel configured' });

  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(time => now - time < 60_000);
  if (recent.length >= 5) return send(429, { error: 'Too many requests' });
  recent.push(now); hits.set(ip, recent);
  if (hits.size > 10_000) for (const [key, values] of hits) if (values.every(time => now - time >= 60_000)) hits.delete(key);

  let body = '';
  try {
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 12_000) return send(413, { error: 'Request too large' });
    }
    const lead = JSON.parse(body);
    if (!validLead(lead)) return send(400, { error: 'Invalid lead' });
    if (httpsLeadEndpoint) {
      try {
        const upstream = await fetch(httpsLeadEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: origin },
          body: JSON.stringify(lead),
          redirect: 'error',
          signal: AbortSignal.timeout(12000),
        });
        if (upstream.status === 429) return send(429, { error: 'Too many requests' });
        if (upstream.ok && (await upstream.json()).ok === true) return send(200, { ok: true });
      } catch {
        console.error('HTTPS lead handler unavailable');
      }
      return send(502, { error: 'Delivery failed' });
    }
    const result = await dispatch(lead);
    const failures = result.filter(item => item.status === 'rejected');
    if (failures.length) {
      console.error('Lead delivery failed');
      return send(502, { error: 'Delivery failed' });
    }
    send(200, { ok: true });
  } catch {
    console.error('Lead request could not be processed');
    send(400, { error: 'Invalid request' });
  }
});

server.listen(port, () => console.log(`Gestia adapter listening on port ${port}`));
