'use strict';
// Outgoing email, sent over HTTPS (DigitalOcean blocks SMTP). Off until it is configured:
//   MAIL_PROVIDER  resend | cloudflare
//   MAIL_FROM      the sending address, e.g. no-reply@rangelogix.com (its domain must be verified with the provider)
//   APP_URL        https://rangelogix.com: links are built from this, never from the request's Host header
//   RESEND_API_KEY                                   for resend
//   CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_EMAIL_TOKEN   for cloudflare
const TIMEOUT_MS = 15000;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const PROVIDERS = {
  resend: {
    needs: ['RESEND_API_KEY'],
    request: (env, m) => ['https://api.resend.com/emails', env.RESEND_API_KEY,
      { from: `${m.fromName} <${m.from}>`, to: [m.to], subject: m.subject, text: m.text, html: m.html }],
  },
  cloudflare: {
    needs: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_EMAIL_TOKEN'],
    request: (env, m) => [`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/email/sending/send`, env.CLOUDFLARE_EMAIL_TOKEN,
      { from: { address: m.from, name: m.fromName }, to: m.to, subject: m.subject, text: m.text, html: m.html }],
  },
};

function makeMailer(env = process.env, fetchFn = fetch) {
  const provider = PROVIDERS[String(env.MAIL_PROVIDER || '').toLowerCase()];
  const missing = provider ? ['MAIL_FROM', 'APP_URL', ...provider.needs].filter((k) => !env[k]) : [];
  if (env.MAIL_PROVIDER && (!provider || missing.length)) console.warn(`Email is off: ${provider ? 'missing ' + missing.join(', ') : 'unknown MAIL_PROVIDER'}`);
  const enabled = !!provider && !missing.length;

  async function send(message) {
    if (!enabled) throw new Error('email is not configured');
    const [url, key, body] = provider.request(env, { from: env.MAIL_FROM, ...message });
    const res = await fetchFn(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`provider answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }

  function sendPasswordReset({ to, name, token, programName }) {
    const link = `${String(env.APP_URL).replace(/\/+$/, '')}/#/reset/${token}`;
    const intro = `Someone asked to reset the ${programName} password for this email address. If it was you, choose a new password here:`;
    const outro = 'The link works once and expires in 1 hour. If you didn’t ask for this, ignore this email: your password stays the same.';
    return send({ to, fromName: programName.replace(/[<>"\r\n]/g, ''), subject: `Reset your ${programName} password`,
      text: `Hi ${name},\n\n${intro}\n\n${link}\n\n${outro}\n`,
      html: `<p>Hi ${esc(name)},</p><p>${esc(intro)}</p><p><a href="${esc(link)}">Choose a new password</a></p><p>${esc(outro)}</p>` });
  }
  return { enabled, send, sendPasswordReset };
}
module.exports = { makeMailer };
