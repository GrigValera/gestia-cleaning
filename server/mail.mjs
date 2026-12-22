import { spawn } from 'node:child_process';

const recipient = 'rahmanov1967@atomicmail.io';

export async function sendResendLeadMail(message, { sender, apiKey }) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: sender, to: [recipient], subject: 'Новая заявка — Гестия', text: message }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Email not accepted');
  const { id } = await response.json();
  if (typeof id !== 'string' || !id) throw new Error('Email not accepted');
  return 'email';
}

export async function sendLeadMail(message) {
  const sender = process.env.LEAD_EMAIL_FROM;
  const smtpUrl = new URL(process.env.LEAD_SMTP_URL);
  if (smtpUrl.protocol !== 'smtps:' || smtpUrl.username || smtpUrl.password || !/^[^\s<>,:;@]+@[^\s<>,:;@]+$/.test(sender)) {
    throw new Error('Invalid email settings');
  }
  const lines = [
    'From: Gestia <' + sender + '>',
    'To: ' + recipient,
    'Subject: Gestia website request',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(message, 'utf8').toString('base64').match(/.{1,76}/g).join('\r\n'),
    '',
  ];
  await new Promise((resolve, reject) => {
    const child = spawn('curl', [
      '--silent', '--show-error', '--max-time', '8', '--connect-timeout', '4', '--url', smtpUrl.href,
      '--mail-from', sender, '--mail-rcpt', recipient, '--upload-file', '-',
    ], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error('Email not accepted')));
    child.stdin.on('error', reject);
    child.stdin.end(lines.join('\r\n'));
  });
  return 'email';
}
