# Deployment Guide

AI Master Dashboard is a **zero-build, static-only PWA** (vanilla HTML, CSS, JS + Tailwind CDN). All paths are relative (`./`), so the exact same repository deploys simultaneously to **Cloudflare Pages** and **GitHub Pages** with no code changes.

---

## Option A — Cloudflare Pages (Recommended — faster CDN, free)

### Method 1: Git connect (auto-deploy on push)
1. Go to <https://dash.cloudflare.com> → **Workers & Pages** → **Create**.
2. Choose **Pages** → **Connect to Git** → select this repository (`main` branch).
3. Set build settings:
   - **Framework preset**: `None`
   - **Build command**: *(leave empty)*
   - **Build output directory**: `/` *(or leave blank / `.`)*
4. Click **Save and Deploy** → live URL: `https://<project>.pages.dev`.
5. Every push to `main` auto-deploys, and every PR/branch gets a preview URL automatically.

### Method 2: Direct upload (no Git)
1. Go to <https://dash.cloudflare.com> → **Workers & Pages** → **Create** → **Pages** → **Upload assets**.
2. Drag the repository folder (or zip — excluding `server.js`, `package.json`, `bun.lock`, `node_modules/`, and `dev-preview/`).
3. Instant deploy with auto-provisioned HTTPS.

### Custom domain
- Open your project in Cloudflare Pages → **Custom domains** → **Set up a custom domain** → follow DNS prompts (SSL is automatic and free).

### Cloudflare Pages config files included
- `_headers` — Security headers (`nosniff`, `DENY`, `strict-origin-when-cross-origin`), `no-cache` on `sw.js`/`manifest.json`/`index.html`, immutable long cache on `/icons/*`.
- `_redirects` — SPA fallback (`/* /index.html 200`).
- `wrangler.toml` — Documents `name = "tokensmanager"`, `compatibility_date = "2024-12-01"`, and `pages_build_output_dir = "."` (optional for Git deploys, used for Wrangler CLI deploys).
- `_routes.json` — Documents that zero Pages Functions are used.

### Cloudflare Pages free-tier highlights
- 500 builds/month, **unlimited bandwidth**, **unlimited requests**
- Automatic HTTPS & preview deploys for every branch/PR
- Zero cold starts (pure static CDN, total bundle well under 1 MB / 25 MB per-file limit / 20,000-file limit)

---

## Option B — GitHub Pages (keep existing)

1. Push all static files to your repository root (`main` branch).
   *(Preview-only Node files — `server.js`, `package.json`, `bun.lock` — are excluded by `.gitignore`.)*
2. Open repo **Settings → Pages**.
3. Under **Build and deployment**, select **Deploy from a branch** → **`main`** / **`/ (root)`**.
4. Live URL: `https://<your-username>.github.io/<repo-name>/`.
5. Because all asset paths use `./`, subpaths work without modification.

---

## Cache Invalidation & Local Sanity Check

- **Service Worker version**: `sw.js` defines `const CACHE_VERSION = 'v9';` at the top. Bump `CACHE_VERSION` (e.g., `'v10'`) after major updates to force browsers to refresh cached files.
- **Pre-deploy check** (local only, never runs during hosting builds):
  ```bash
  node scripts/deploy-check.js
  ```
  Checks that required files exist, paths are relative, no hardcoded `localhost`/`.pages.dev` URLs exist, `manifest.json` includes `192x192` + `512x512` icons, and `sw.js` caches every runtime JS/CSS file.

---

## PWA Verification After Deploy (both platforms)

1. Open `https://<your-url>` on phone Chrome (or Safari on iOS).
2. Tap browser menu → **Install app** (Android) or **Share → Add to Home Screen** (iOS).
3. Confirm it launches in standalone mode with the app icon.
4. Check all tabs load cleanly and run one **Hit Limit** countdown cycle.
5. If the service worker doesn't register right away: hard-reload once, then inspect **DevTools → Application → Service Workers**.

---

## Troubleshooting

- **404 on assets** → Verify paths are relative (`./app.js`, not `/app.js`). Run `node scripts/deploy-check.js` to confirm.
- **Service worker not registering** → Must be served over HTTPS (both Cloudflare Pages and GitHub Pages provide HTTPS automatically; `file://` skips SW registration by design).
- **Install prompt not showing** → Requires HTTPS, a valid `manifest.json` with relative `start_url`, and both `192x192` and `512x512` icons.
- **Cloudflare build fails on `server.js` or `package.json`** → Ensure preview-only `server.js`, `package.json`, and `bun.lock` are NOT committed to the repo root (`.gitignore` excludes them). If using direct upload, remove them from the upload folder or move them into `dev-preview/`.
