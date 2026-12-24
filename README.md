# AI Master Dashboard

A lightweight, mobile-first Progressive Web App (PWA) for tracking AI tool cooldown timers, free-tier quota pools, prompt usage logs, smart routing, fallback chains, and launch shortcuts. Runs as a zero-build static site on **GitHub Pages** or directly via `file://`.

## Core Features (MVP)

- **AI Slot Grid**: Preloaded with Gemini, Claude, Grok, and AI Studio (1 column phone, 2 column tablet, 3 column desktop).
- **Hit Limit Countdown**: Choose presets (`5h`, `6h`, `24h`, `00:00 UTC`, `00:00 IST`, or custom minutes), mark as **Cooldown** (amber) or **Exhausted** (red), and optionally queue a prompt.
- **Live Timers & Reset Verification**: `HH:MM:SS` timers auto-flip to **Ready** (or **Ready + N queued**) and show an inline **Reset on time? ✓ / ✗** prompt that upgrades slots from **Estimated** to **Verified** after 2+ confirmations.
- **Per-Slot Prompt Queue**: Add, remove, and copy queued prompts (`navigator.clipboard` with `execCommand` fallback) and launch tools safely in a new tab.
- **Custom Slots & Alerts**: Add/edit/delete slots, browser notifications, and optional client-side **Telegram Reminder** (`POST https://api.telegram.org/bot<token>/sendMessage`).

## Phase 2 Features

- **Bottom Tab Navigation (Hash-Synced)**: `Dashboard | Pools | Log | Router | Chains | Settings` with browser back/forward support (`#pools`, `#log`, `#router`, `#chains`, `#settings`).
- **Quota Pools Ledger (`pools.js`)**: Track account pools linked to slots with optional key hint (**last 4 characters only — never the full key**), quota progress bar (hidden when `quotaTotal = 0` / unlimited), auto-resetting cycles, RPM/RPD notes, preferred star flag, and a warning banner when usage exceeds **80%**.
- **Usage Log & Live Token Estimator (`log.js`)**: Paste any prompt for an approximate English token estimate (`chars / 4`), log usage directly into a pool (auto-incrementing `quotaUsed`), filter by pool/task/date range, delete entries (decrementing `quotaUsed`), paginate 100 rows at a time (`Load More`), and export to **CSV** (`timestamp,pool,task,tokens,note`).
- **Best-Free-App Router (`router.js`)**: Picks eligible pools (slot not in cooldown, quota remaining, matching task type) ranked by:
  1. Quota **expiring soonest** (use-it-or-lose-it)
  2. **Lowest burn %** (`quotaUsed / quotaTotal`)
  3. **Starred** preferred pools
  One-tap **Use This Pool** copies your prompt, opens the tool, and logs the usage.
- **Burn-Rate Forecast Widget**: Computes 24h average tokens/hour per pool, displays `Will exhaust in ~Xh` (or `No recent usage`), and flags pools projected to exhaust **before** their reset time.
- **Fallback Chains (`router.js`)**: Create named ordered backup chains, reorder with **↑ / ↓** buttons, and tap **Run Chain** to copy your prompt and open the first ready pool with quota (or see which pool is next up and when).
- **Backup & Export**: Export/Import full `ai_dashboard_v2` JSON (with strict validation and confirmation dialog), export `usageLog` as CSV, and quick-export banner if `localStorage` is full.

## Automatic Data Migration (`v1 → v2`)

- New state is stored under **`localStorage` key `ai_dashboard_v2`**.
- On first load, if only **`ai_dashboard_v1`** exists, your existing slots and settings (including Telegram settings and queues) are automatically migrated into `ai_dashboard_v2` with empty `pools`, `usageLog`, and `fallbackChains`.
- **`ai_dashboard_v1` is never deleted** — it stays in `localStorage` as a backup key.

## File Structure

```text
/
├── index.html      # Layout, bottom tab bar, views, and modals
├── app.js          # Core MVP, v1→v2 migration, hash router, settings, shared API
├── pools.js        # Quota pools CRUD, auto-reset, >80% warning, burn-rate widget
├── log.js          # Live token estimator, usage logging, filters, pagination, CSV
├── router.js       # Best-Free-App Router + Fallback Chains
├── manifest.json   # PWA manifest (relative paths)
├── sw.js           # Offline-first service worker (caches all JS modules)
├── README.md
└── icons/
    ├── icon.svg
    ├── icon-192.png
    ├── icon-512.png
    ├── icon-maskable-512.png
    └── apple-touch-icon.png
```

All paths are **relative** (`./...`), so the app works at the root domain or any subpath like `https://username.github.io/repo-name/`.

## Deploy to GitHub Pages

1. Upload or push `index.html`, `app.js`, `pools.js`, `log.js`, `router.js`, `manifest.json`, `sw.js`, `README.md`, and `icons/` to the root of your GitHub repository:
   ```bash
   git add index.html app.js pools.js log.js router.js manifest.json sw.js README.md icons/
   git commit -m "Extend AI Master Dashboard with Phase 2 (pools, log, router, chains)"
   git push origin main
   ```
   *(Do not upload `server.js` or `package.json` if you only want static GitHub Pages files — GitHub Pages ignores them.)*
2. Go to **Settings → Pages**, choose **Deploy from a branch** → **`main`** / **`/ (root)`**, and click **Save**.
3. Open `https://<your-username>.github.io/<repo-name>/` and install via **Settings → Install App** (Android) or **Share → Add to Home Screen** (iOS Safari).

## Local Testing

- **Quick open**: Double-click `index.html` (`file://`) — all modules use classic `defer` scripts (no ES module CORS issues). Service worker and PWA install require HTTPS or `localhost`.
- **Full PWA test locally**: Run `npx serve .` and open the printed `http://localhost:...` URL.

## Data Model (`ai_dashboard_v2`)

```json
{
  "version": 2,
  "slots": [
    {
      "id": "gemini",
      "name": "Gemini",
      "emoji": "✨",
      "launchUrl": "https://gemini.google.com",
      "resetRule": "rolling_5h",
      "status": "ready",
      "resetAt": null,
      "queuedTasks": [],
      "verifiedCount": 0
    }
  ],
  "pools": [
    {
      "id": "pool_xxx",
      "slotId": "gemini",
      "label": "Gemini Free #1",
      "keyHint": "…abcd",
      "taskTypes": ["coding", "writing", "reasoning", "vision", "long_context", "fast_chat"],
      "quotaTotal": 1000000,
      "quotaUsed": 0,
      "quotaUnit": "tokens",
      "resetRule": "daily_utc",
      "resetAt": null,
      "rpmLimit": 15,
      "rpdLimit": 1500,
      "notes": "",
      "starred": false
    }
  ],
  "usageLog": [
    {
      "id": "log_xxx",
      "ts": 1700000000000,
      "poolId": "pool_xxx",
      "taskType": "coding",
      "tokensEstimated": 1200,
      "note": "refactor function X"
    }
  ],
  "fallbackChains": [
    {
      "id": "chain_xxx",
      "name": "Coding",
      "taskType": "coding",
      "order": ["pool_aaa", "pool_bbb", "pool_ccc"]
    }
  ],
  "settings": {
    "notificationsEnabled": true,
    "telegramBotToken": "",
    "telegramChatId": ""
  }
}
```
