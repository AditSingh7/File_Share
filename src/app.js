// app.js — BUILDS the Express app (but does not start it).
// Kept separate from server.js so tests can load the app without opening a port.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import uploadRoutes from './routes/upload.routes.js';
import downloadRoutes from './routes/download.routes.js';
import manageRoutes from './routes/manage.routes.js';
import siteRoutes from './routes/site.routes.js';
import { config } from './config.js';
import { query } from './db/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const app = express();

app.disable('x-powered-by'); // don't advertise the framework to scanners

// Behind Render's proxy, req.ip would be the proxy's IP unless we trust exactly its hop count.
// Rate limits depend on req.ip being the real client. See TRUST_PROXY_HOPS in config.js.
app.set('trust proxy', config.trustProxyHops);

// Content-Security-Policy: the browser may only run scripts/styles served from our own origin.
// This matters since step 4: localStorage holds owner tokens, and any injected script (XSS)
// could read them. With this policy, inline <script> and third-party scripts simply don't run.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'", // nobody can embed our pages in a frame (clickjacking)
].join('; ');

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff', // browsers must trust our Content-Type, never guess
    'Referrer-Policy': 'no-referrer',    // don't leak our URLs (download links) to other sites
  });
  next();
});

app.use(express.json({ limit: '10kb' }));

// Static pages: public/index.html at "/", public/get.html at "/get" (short to type on a PC)
app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

// JSON API — the website and the future Android app both call these
// Health check for the host: "up" means the app AND its database answer.
app.get('/api/health', async (req, res) => {
  try {
    await query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false, error: 'database unavailable' });
  }
});
app.use('/api', uploadRoutes);
app.use('/api', downloadRoutes);
app.use('/api', manageRoutes);
app.use('/api', siteRoutes);

// Unknown API routes get JSON, not an HTML 404 page
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Central error handler. Express 5 forwards errors thrown in async handlers here automatically.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || 500;
  // Log real failures only. 4xx and 507 "storage full" are expected rejections, not bugs.
  if (status >= 500 && status !== 507) console.error(err);
  res.status(status).json({ error: status === 500 ? 'Something went wrong' : err.message });
});
