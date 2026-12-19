# File Share

Get your presentation from your phone onto a classroom computer **without logging in to email or
WhatsApp on a shared machine**.

1. **Phone:** upload a file, get a 6-digit code.
2. **Classroom PC:** open `/get`, type the code. PDFs open straight in the browser to present;
   other files download.
3. **Afterwards:** the file deletes itself after 24 hours, or right away with *Delete now*.

No accounts. Codes last 15 minutes and can be renewed from the phone (*My uploads*).

## Stack

Node.js + Express · PostgreSQL (Supabase in production) · Cloudflare R2 for files · plain
HTML/CSS/JS frontend · deployed on Render.

## Run it locally

Needs Node 22+ and Docker Desktop.

```powershell
npm install
copy .env.example .env
npm run db:up        # local Postgres in Docker
npm run dev          # http://localhost:3000
```

Pages: `/` upload · `/get` enter a code · `/my-uploads` manage your uploads · `/about`.

## Tests

```powershell
npm run db:up
npm run s3:up        # optional: local S3 stand-in, for the R2 storage tests
npm test
```

## Project layout

```
src/
  server.js           start: migrate DB, listen, cleanup job, graceful shutdown
  app.js              Express app: security headers, routes, error handler
  config.js           the only place that reads environment variables
  routes/             HTTP layer (upload, redeem/download, owner, site/admin)
  services/           rules: file type checks, codes, file registry
  storage/            where bytes live: local disk (dev) or Cloudflare R2 (prod)
  db/                 Postgres pool, migration runner, migrations/*.sql
  middleware/         per-IP rate limits
  jobs/cleanup.js     24 h deletion + orphan sweep
public/               the pages (no build step)
test/                 npm test
```

## Security, in short

- File type checked from the file's **contents**, not its name. Allowed: PDF, PPT/PPTX, DOC/DOCX, PNG, JPG, WebP; max 50 MB.
- Codes come from a crypto RNG; per-IP limit on **wrong** codes stops guessing.
- Files are private; downloads use links that expire in 2 minutes and are never cached.
- Uploader control via a random owner token kept on the phone; the server stores only its SHA-256 hash.
- Strict Content-Security-Policy; no inline scripts.

## Deploying

See [DEPLOY.md](DEPLOY.md).
