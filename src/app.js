'use strict';
const path = require('node:path');
const express = require('express');
const { sessionMiddleware, rateLimiter } = require('./auth');
const { ApiError } = require('./http');
const { makeStripe } = require('./stripe');
const { makeSheetReader } = require('./sheetScan');
const { makeMailer } = require('./mailer');
const billingRoutes = require('./routes/billing');

// Browsers must check for a newer copy every time. "private" matters: without it Cloudflare swaps in its own 4-hour
// browser cache, and after a deploy people run a mix of old and new screens.
const FRESH = 'private, no-cache';
const PAGES = ['home', 'pricing', 'login', 'signup', 'forgot', 'privacy', 'terms', 'disclaimer', 'me', 'board', 'sessions', 'range', 'tracker', 'admin'];

function createApp({ db, secureCookies = false, now = null, stripe = null, sheetReader = null, mailer = null, devBanner = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  const ctx = { db, secureCookies, now, stripe: stripe || makeStripe(), sheetReader: sheetReader || makeSheetReader(), mailer: mailer || makeMailer(),
    forgotLimiter: rateLimiter({ max: 10, windowMs: 60 * 60 * 1000 }), forgotEmailLimiter: rateLimiter({ max: 3, windowMs: 60 * 60 * 1000 }),
    loginLimiter: rateLimiter({ max: 10, windowMs: 15 * 60 * 1000 }), 
    // A whole class signs up at once from the range's one Wi-Fi address.
    signupLimiter: rateLimiter({ max: 150, windowMs: 60 * 60 * 1000 }) };
  app.locals.ctx = ctx;

  // Live site only: send http:// and www. visitors to the one https:// address. The sign-in cookie is https-only
  // and belongs to one address, so signing in anywhere else silently fails. Direct requests have no such header.
  if (secureCookies) app.use((req, res, next) => {
    const proto = req.headers['x-forwarded-proto'], host = String(req.headers.host || '');
    if (!proto) return next();
    if (/^https/.test(proto)) res.set('Strict-Transport-Security', 'max-age=31536000');
    if (/^https/.test(proto) && !host.startsWith('www.')) return next();
    res.redirect(308, 'https://' + host.replace(/^www\./, '') + req.originalUrl);
  });

  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    });
    next();
  });

  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // Stripe signs the raw request body, so its webhook is read before JSON parsing.
  app.post('/api/stripe/webhook', ...billingRoutes.webhook(ctx));

  // The PractiScore upload is base64 in JSON, so that route gets a bigger limit.
  app.use('/api/admin/import', express.json({ limit: '40mb' }));
  // Shot Tracker saves carry the target photo.
  app.use('/api/tracker', express.json({ limit: '4mb' }));
  app.use(express.json({ limit: '200kb' }));

  // CSRF defence in depth: cookies are SameSite=Lax, and state-changing requests must be JSON
  // from our own origin.
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (origin) {
      let host; try { host = new URL(origin).host; } catch { host = ''; }
      if (host !== req.headers.host) return res.status(403).json({ error: 'Cross-origin request blocked' });
    }
    const hasBody = Number(req.headers['content-length'] || 0) > 0 || req.headers['transfer-encoding'];
    if (hasBody && !req.is('application/json')) return res.status(415).json({ error: 'JSON required' });
    next();
  });

  app.use('/api', sessionMiddleware(db));
  app.use('/api/auth', require('./routes/auth')(ctx));
  app.use('/api', require('./routes/data')(ctx));
  app.use('/api/admin', require('./routes/admin')(ctx));
  app.use('/api/admin/import', require('./routes/imports')(ctx));
  app.use('/api', require('./routes/classes')(ctx));
  app.use('/api', require('./routes/sessions')(ctx));
  app.use('/api/tracker', require('./routes/tracker')(ctx));
  app.use('/api', billingRoutes.routes(ctx));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  app.get('/healthz', (_req, res) => { db.prepare('SELECT 1').get(); res.json({ ok: true }); });
  // "Site under development" banner across the top of every page. On in production until
  // DEV_BANNER=0 is set (see server.js); off by default so tests see the plain shell.
  if (devBanner) {
    const fs = require('node:fs');
    const shellPath = path.join(__dirname, '..', 'public', 'index.html');
    const banner = '<div class="dev-banner">Site under development</div>';
    const sendShell = (_req, res) => {
      const html = fs.readFileSync(shellPath, 'utf8').replace('<body>', `<body>\n  ${banner}`);
      res.set('Cache-Control', FRESH).type('html').send(html);
    };
    app.get(['/', '/index.html'], sendShell);
  }
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'], cacheControl: false, setHeaders: (res) => res.set('Cache-Control', FRESH) }));
  // Typed or shared addresses without the "#": rangelogix.com/signup, /privacy. Anything else unknown gets the home page link.
  app.get('/:page', (req, res, next) => (PAGES.includes(req.params.page.toLowerCase()) ? res.redirect(302, '/#/' + req.params.page.toLowerCase()) : next()));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || !req.accepts('html')) return next();
    res.status(404).type('html').send('<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Page not found</title><body style="font-family:system-ui,sans-serif;padding:2rem"><h1>Page not found</h1><p><a href="/">Go to the home page</a></p></body></html>');
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err instanceof ApiError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Upload too large' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    if (err instanceof URIError) return res.status(400).json({ error: 'That link is not valid' });
    if (err && /UNIQUE constraint failed/.test(err.message)) return res.status(409).json({ error: 'That already exists' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong' });
  });
  return app;
}
module.exports = { createApp };
