// config.js — the ONLY file that reads process.env.
// Everything else imports settings from here, so a bad value fails at startup, not mid-request.
import 'dotenv/config';

function intFromEnv(name, fallback, { min = 1 } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`Config error: ${name} must be an integer >= ${min}, got "${raw}"`);
  }
  return value;
}

function requiredFromEnv(name, hint) {
  const value = process.env[name];
  if (!value) throw new Error(`Config error: ${name} is not set. ${hint}`);
  return value;
}

/** PEM certificates in env vars often arrive with literal "\n" instead of real newlines. */
function pemFromEnv(name) {
  const raw = process.env[name];
  return raw ? raw.replace(/\\n/g, '\n') : null;
}

const MB = 1024 * 1024;
const MINUTE = 60 * 1000;

const storageDriver = process.env.STORAGE_DRIVER || 'local';
if (!['local', 'r2'].includes(storageDriver)) {
  throw new Error(`Config error: STORAGE_DRIVER must be "local" or "r2", got "${storageDriver}"`);
}

function r2Config() {
  const hint = 'Needed when STORAGE_DRIVER=r2 (Cloudflare dashboard -> R2 -> API tokens).';
  const accountId = process.env.R2_ACCOUNT_ID;
  return Object.freeze({
    // R2's S3-compatible endpoint is per account. R2_ENDPOINT overrides it (local MinIO tests).
    endpoint: process.env.R2_ENDPOINT
      || (accountId && `https://${accountId}.r2.cloudflarestorage.com`)
      || requiredFromEnv('R2_ACCOUNT_ID', hint),
    accessKeyId: requiredFromEnv('R2_ACCESS_KEY_ID', hint),
    secretAccessKey: requiredFromEnv('R2_SECRET_ACCESS_KEY', hint),
    bucket: requiredFromEnv('R2_BUCKET', hint),
    // R2 uses virtual-host style by default; MinIO needs path style (http://host/bucket/key).
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
  });
}

export const config = Object.freeze({
  port: intFromEnv('PORT', 3000),

  // Postgres
  databaseUrl: requiredFromEnv('DATABASE_URL', 'Copy it from .env.example (local: run "docker compose up -d" first).'),
  dbPoolSize: intFromEnv('DB_POOL_SIZE', 10),
  // Supabase's CA certificate (PEM). When set, the DB connection is TLS-encrypted AND the server's
  // identity is verified, so nobody between Render and Supabase can impersonate the database.
  databaseCaCert: pemFromEnv('DATABASE_CA_CERT'),

  // Where file bytes live: 'local' (./uploads, dev only) or 'r2' (Cloudflare R2, production)
  storageDriver,
  r2: storageDriver === 'r2' ? r2Config() : null,

  // How many reverse proxies sit in front of the app (Render: 1). Needed to see the real client
  // IP for rate limiting. 0 = none (local dev). Never set this higher than the real number:
  // then clients could fake their IP with an X-Forwarded-For header and dodge every limit.
  trustProxyHops: intFromEnv('TRUST_PROXY_HOPS', 0, { min: 0 }),

  // Files
  maxFileSizeBytes: intFromEnv('MAX_FILE_SIZE_MB', 50) * MB,
  maxTotalStorageBytes: intFromEnv('MAX_TOTAL_STORAGE_MB', 5000) * MB,
  fileTtlMs: intFromEnv('FILE_TTL_HOURS', 24) * 60 * MINUTE,
  uploadDir: process.env.UPLOAD_DIR || 'uploads',

  // Codes and links
  codeTtlMs: intFromEnv('CODE_TTL_MINUTES', 15) * MINUTE,
  downloadLinkTtlMs: intFromEnv('DOWNLOAD_LINK_TTL_SECONDS', 120) * 1000,

  // Rate limits (per IP address)
  rateLimit: Object.freeze({
    windowMs: intFromEnv('RATE_LIMIT_WINDOW_MINUTES', 15) * MINUTE,
    uploadsPerWindow: intFromEnv('RATE_LIMIT_UPLOADS', 30),
    failedCodesPerWindow: intFromEnv('RATE_LIMIT_FAILED_CODES', 20),
  }),

  cleanupIntervalMs: intFromEnv('CLEANUP_INTERVAL_SECONDS', 60) * 1000,

  // The site's public address, shown as a QR code on the PC page. Render sets
  // RENDER_EXTERNAL_URL automatically; PUBLIC_URL wins if you add a custom domain.
  publicUrl: process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || null,

  // Where people report a file (shown on /about). Optional.
  contactEmail: process.env.CONTACT_EMAIL || null,

  // Secret for the admin "remove a reported file" endpoint. Unset = endpoint disabled.
  adminToken: adminTokenFromEnv(),
});

function adminTokenFromEnv() {
  const token = process.env.ADMIN_TOKEN;
  if (!token) return null;
  if (token.length < 32) {
    throw new Error('Config error: ADMIN_TOKEN must be at least 32 characters (use a random string).');
  }
  return token;
}
