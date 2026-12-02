# Deploying File Share

Three services, all with free tiers:

| Service | Holds | Why this one |
|---|---|---|
| **Supabase** | Postgres (files + codes) | Managed Postgres, free tier |
| **Cloudflare R2** | The uploaded files | Free downloads (no egress fees) |
| **Render** | The Node app | Deploys from GitHub, free HTTPS |

Put all three in the **same region**, close to your college. In India that's **Singapore**
(Render `singapore`, Supabase "Southeast Asia (Singapore)", R2 location hint "Asia-Pacific").

> Secrets (database password, R2 keys) go only into the Render dashboard and your local `.env`.
> Never commit them; `.gitignore` already excludes `.env`.

---

## 0. Put the code on GitHub

Render deploys from a Git repository.

1. Create an **empty private** repository on GitHub (no README/.gitignore; the project has its own).
2. In this folder:

   ```powershell
   git init -b main
   git add .
   git commit -m "File Share MVP"
   git remote add origin https://github.com/<you>/<repo>.git
   git push -u origin main
   ```

   Check `git status` first: `.env`, `uploads/` and `node_modules/` must **not** be listed.

## 1. Supabase (database)

1. supabase.com → **New project**. Region: **Southeast Asia (Singapore)**.
   Save the database password in a password manager; you need it in step 3.
2. **Connect** button (top of the project) → **Session pooler** tab → copy the URI.
   - *Session pooler*, not *Direct connection*: the direct one is IPv6-only, and Render can't reach it.
   - *Session*, not *Transaction* pooler: the app's migration lock and transactions need a real session.
   - Replace `[YOUR-PASSWORD]` with the password. **Remove** any `?sslmode=...` at the end.
3. **Project settings → Database → SSL configuration → Download certificate.**
   Open the `.crt` file in a text editor; its whole content (`-----BEGIN CERTIFICATE-----` …) is `DATABASE_CA_CERT`.

You don't create tables: the app runs its migrations automatically when it starts.

⚠️ Free Supabase projects **pause after 7 days without activity**. Real student traffic keeps it
awake; during quiet weeks (holidays), unpause it from the dashboard or upgrade.

## 2. Cloudflare R2 (file storage)

1. Cloudflare dashboard → **R2 Object Storage**. Enabling R2 asks for a payment method even on the
   free tier (10 GB storage, free downloads); you're only charged beyond the free allowance.
2. **Create bucket**: name e.g. `fileshare-prod`, location hint **Asia-Pacific**. Keep it **private**
   (don't enable public access or a custom domain: downloads use signed links).
3. Bucket → **Settings → Object lifecycle rules → Add rule**: delete objects **2 days** after upload.
   This is a safety net: the app deletes files after 24 h, and this catches anything a bug leaves behind.
4. R2 overview → **Manage API tokens → Create API token**:
   - Permissions: **Object Read & Write**
   - Specify bucket: **only `fileshare-prod`** (least privilege: a leaked key can't touch anything else)
   - Copy **Access Key ID** and **Secret Access Key**; the secret is shown once.
5. Note your **Account ID** (R2 overview page, right side).

## 3. Render (the app)

1. render.com → **New → Blueprint** → connect your GitHub repo. Render reads `render.yaml`.
2. It asks for the secret values:

   | Key | Value |
   |---|---|
   | `DATABASE_URL` | Supabase session pooler URI (step 1.2) |
   | `DATABASE_CA_CERT` | Full content of the Supabase certificate (step 1.3) |
   | `R2_ACCOUNT_ID` | Cloudflare Account ID |
   | `R2_ACCESS_KEY_ID` | R2 token Access Key ID |
   | `R2_SECRET_ACCESS_KEY` | R2 token Secret Access Key |
   | `R2_BUCKET` | `fileshare-prod` |

3. **Apply**. The first deploy takes a few minutes. The logs should show
   `migrate: applied 001_create_files_and_codes.sql` and `File Share running`.

## 4. Check it works

1. `https://<your-app>.onrender.com/api/health` → `{"ok":true}` (app + database are fine).
2. On your **phone** (mobile data, not Wi-Fi): open the site, upload a PDF, note the code.
3. On a **college computer**: open `https://<your-app>.onrender.com/get`, enter the code, download.
   This is the important test: it checks that the campus network doesn't block the site or R2.
4. Phone → **My uploads** → *Delete now* → the code stops working on the PC.

## 5. Before real students use it

- **Render plan → Starter (~$7/month).** The free plan sleeps after 15 minutes idle; the first
  visitor then waits 30–60 s. Not acceptable when a class is waiting at the projector.
- Watch Render logs for the first week, and tune `RATE_LIMIT_*` if students hit limits on campus Wi-Fi.
