# AI Master Dashboard

A lightweight, mobile-first Progressive Web App (PWA) for tracking AI tool cooldown timers, queuing prompts, and launching tools quickly. Designed to run as a zero-build static site on **GitHub Pages** or directly via `file://`.

## Features

- **AI Slot Grid**: Comes preloaded with Gemini, Claude, Grok, and AI Studio (1 column on phones, 2 on tablets, 3 on desktop).
- **Hit Limit Countdown**: Tap **Hit Limit** on any card, choose a preset (`5h`, `6h`, `24h`, `00:00 UTC`, `00:00 IST`, or custom minutes), mark as **Cooldown** (amber) or **Exhausted** (red), and optionally queue a prompt.
- **Live Timers & Auto-Reset**: Countdowns tick every second in `HH:MM:SS` format and automatically flip to **Ready** (or **Ready + N queued**) when time runs out.
- **Per-Slot Prompt Queue**: Add, remove, and copy queued prompts (`navigator.clipboard` with automatic `execCommand` fallback) and launch tools safely in a new tab.
- **Custom Slots & Reset Confidence**: Add, edit, or delete slots (with in-app confirmation). Confirm accurate resets with **Reset was on time** to upgrade a slot from **Estimated** to **Verified** (2+ confirmations).
- **Local Persistence & Cross-Tab Sync**: Saved to `localStorage` under `ai_dashboard_v1`, synced automatically across open tabs via the `storage` event, with graceful in-memory fallback and JSON export/import backup.
- **PWA & Best-Effort Alerts**: Offline caching via `sw.js`, installable on Android and iOS home screens, and optional browser notifications when a cooldown ends.

## File Structure

```text
/
├── index.html
├── app.js
├── manifest.json
├── sw.js
├── README.md
└── icons/
    ├── icon.svg
    ├── icon-192.png
    ├── icon-512.png
    ├── icon-maskable-512.png
    └── apple-touch-icon.png
```

All paths are **relative** (`./...`), so the app works at the root domain or any subpath like `https://username.github.io/repo-name/`.

## Deploy to GitHub Pages (Step by Step)

1. **Create a GitHub repository** (e.g., `ai-master-dashboard`), public or private (Pages requires public on free GitHub plans).
2. **Upload these files** to the root of the repository (`index.html`, `app.js`, `manifest.json`, `sw.js`, `README.md`, and the `icons/` folder).
   - Via Git CLI:
     ```bash
     git init
     git add index.html app.js manifest.json sw.js README.md icons/
     git commit -m "Initial commit: AI Master Dashboard"
     git branch -M main
     git remote add origin https://github.com/<your-username>/<repo-name>.git
     git push -u origin main
     ```
   - Or drag and drop the files directly in GitHub using **Add file -> Upload files**.
3. **Enable GitHub Pages**:
   - Open your repository on GitHub.
   - Go to **Settings -> Pages**.
   - Under **Build and deployment**, set **Source** to **Deploy from a branch**.
   - Select branch **`main`** and folder **`/ (root)`**, then click **Save**.
4. **Open your live dashboard**:
   - After ~1 minute, GitHub will show your live URL: `https://<your-username>.github.io/<repo-name>/`.
5. **Install on your phone**:
   - **Android (Chrome)**: Open the URL, then tap **Settings -> Install App** (or the browser's **Install app** prompt).
   - **iPhone / iPad (Safari)**: Open the URL, tap **Share**, then choose **Add to Home Screen**.

## Local Testing

- **Quick open**: Double-click `index.html` (`file://`) — timers, queues, clipboard fallback, and `localStorage` work directly. (Service worker registration and PWA install require HTTPS or `localhost`.)
- **Full PWA test locally**: Serve the folder with any static server, e.g.:
  ```bash
  npx serve .
  ```
  Then open the printed `http://localhost:...` URL.

## Data Model (`localStorage` key: `ai_dashboard_v1`)

```json
{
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
  "settings": {
    "notificationsEnabled": true
  }
}
```
