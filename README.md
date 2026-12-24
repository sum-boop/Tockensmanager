# AI Master Dashboard

A lightweight, mobile-first Progressive Web App (PWA) for tracking AI tool cooldown timers, free-tier quota pools, prompt usage logs, smart routing, fallback chains, and **multi-AI workflow management**. Runs as a zero-build static site on **GitHub Pages** or directly via `file://`.

## Core Features (MVP)

- **AI Slot Grid**: Preloaded with Gemini, Claude, Grok, and AI Studio (1 column phone, 2 column tablet, 3 column desktop).
- **Hit Limit Countdown**: Presets (`5h`, `6h`, `24h`, `00:00 UTC`, `00:00 IST`, or custom minutes), **Cooldown** (amber) / **Exhausted** (red) status, and optional queued prompt.
- **Live Timers & Reset Verification**: `HH:MM:SS` timers auto-flip to **Ready** (or **Ready + N queued**) with inline **Reset on time? ✓ / ✗** verification upgrading **Estimated** → **Verified** after 2+ confirmations.
- **Per-Slot Prompt Queue**: Add, remove, copy (`navigator.clipboard` with `execCommand` fallback), and launch tools in a new tab.
- **Custom Slots & Alerts**: Add/edit/delete slots, browser notifications, and optional client-side **Telegram Reminder**.

## Phase 2 Features (Quota & Routing)

- **Quota Pools Ledger (`pools.js`)**: Account pools linked to slots with optional key hint (**last 4 characters only**), progress bar (hidden when `quotaTotal = 0`), auto-resetting cycles, RPM/RPD limits, preferred star flag, and `>80%` usage warnings.
- **Usage Log & Token Estimator (`log.js`)**: Live approximate token estimate (`chars / 4`), pool-linked logging, filters (pool/task/date range), delete (decrements `quotaUsed`), 100-row pagination (`Load More`), and **CSV export**.
- **Best-Free-App Router & Fallback Chains (`router.js`)**: Ranked by expiring soonest → lowest burn % → starred, shows waiting workflow tasks per pool, and includes a **Smart Router | Fallback Chains** switcher with one-tap **Run Chain**.
- **Burn-Rate Forecast Widget**: Computes 24h average usage/hour per pool and flags pools projected to exhaust before reset.

## Phase 3 Features (Workflow Management)

- **Task Workspace (`tasks.js`)**:
  - Create, edit, complete, delete, and filter workflow tasks (`Active`, `Switch/Wait`, `Complete`, `All`).
  - Task detail view with full goal, Role Router bar, debounced auto-save context editor (`runningSummary`, `openQuestions`, pasted code `files`), queued sub-prompts, **Add AI Response** modal, and sticky context-aware bottom action bar.
- **Handoff Prompt Generator (`tasks.js`)**:
  - Switching between AI pools auto-generates a structured handoff prompt (`GOAL`, `WHAT'S BEEN DONE`, `OPEN QUESTIONS`, `FILES / SNIPPETS`, `LAST AI PRODUCED` trimmed to 2000 chars and skipped when none yet, `NEXT STEP NEEDED`).
  - Editable fullscreen textarea with **Copy** and **Copy + Open AI** (logs switch, estimates/logs tokens to `usageLog` & increments `quotaUsed`, auto-checkpoints).
  - Optional per-pool custom handoff templates configured in **Settings**.
- **Role Router (`roles.js`)**:
  - Separate ordered fallback chains for **Prompt Writer**, **Executor**, and **Reviewer** (global defaults + per-task overrides).
  - Computes next-available AI and earliest-ready time per role with one-tap **Use for this role**.
- **Window Radar (`radar.js`)**:
  - Compact top widget inside **Tasks** plus dedicated **Radar** tab listing all pools sorted by urgency (red `<1h`, amber `<3h`, green `>3h`), boosted when workflow tasks are queued.
  - Recommendation chips (`🔥 USE NOW`, `⚠️ Closing soon`, `✅ Fresh`, `⏸ Cooldown until HH:MM`) and top-of-app closing-window alert banner (`windowAlerts.warnMinutesBefore`, default `60m`).
- **Smart Switching**: Marking a slot **Hit Limit** automatically flags active tasks using that slot (`needsSwitch`), switches status to `paused` (if fallback ready) or `blocked`/`waiting` (showing next ready time).
- **Quick Task Switcher**: Header **Now Working On** pill opens a quick-switch menu across active tasks and auto-checkpoints the previous task.
- **Checkpoints & History Timeline**: Auto-checkpoints on sends, responses, switches, and status changes; manual labeled checkpoints; checkpoint **Restore** with confirmation; newest-first paginated history timeline.
- **Android Back Button Support**: Hardware/system back closes the topmost open modal cleanly.

## Accessibility & Help System (`v3.1`)

- **Accessibility Controls (`a11y.css`, Settings → Accessibility & Help)**:
  - **Font Size**: `Small` / `Normal` / `Large` via `--font-scale` on `<html>` (buttons remain `>= 44px`).
  - **High Contrast Mode**: Adds `.hc-mode` on `<body>` (pure `#000` bg, `#fff` text, `#00ff88` accent, `2px solid` borders).
  - **Reduce Motion**: Adds `.reduce-motion` on `<body>` and respects `prefers-reduced-motion`.
  - **Colorblind-Safe Mode**: Adds `.cb-mode` on `<body>` (`✓` + solid border for Ready, `⏳` + dashed for Cooldown, `✕` + hatched for Exhausted, plus always-visible `%` labels).
  - **Screen Reader & Focus Support**: Skip-to-content link, `aria-label` on buttons, 30s-throttled `aria-live="polite"` status announcements, `3px` visible focus rings, modal focus trap with `Escape` and focus return to trigger.
- **Keyboard Shortcuts**: `N` (new task), `1–7` (switch tabs), `/` (focus prompt/search), `?` (open Help), `Esc` (close modal/drawer/tour).
- **In-App Help System (`help.js`)**:
  - **Help Drawer (`?` button in header)**: Quick Start (3 steps), How It Works overview, 10 collapsible FAQ items, Keyboard Shortcuts table, Data & Privacy note, version `v3.1`, Replay Guided Tour, conditional GitHub repo link on `*.github.io`, and **Clear all data** action.
  - **First-Run 5-Step Guided Tour**: Highlights Dashboard, Slot card / Hit Limit, Tasks tab, Window Radar tab, and Help `?` icon (`settings.tourShown`, replayable from Settings).
  - **Contextual Tooltips**: Info `?` buttons with unseen dots next to Burn-Rate Forecast, Quota Unit, and Role Chains (`settings.seenTooltips`).

## Automatic Data Migration (`v1 / v2 → v3`)

- Active state is stored under **`localStorage` key `ai_dashboard_v3`**.
- On first load, if **`ai_dashboard_v2`** or **`ai_dashboard_v1`** exists without `v3`, all existing slots, pools, logs, chains, and settings are migrated automatically.
- **`ai_dashboard_v1` and `ai_dashboard_v2` are never deleted** — they remain in `localStorage` as backups.

## Navigation

Bottom tab bar (7 thumb-friendly tabs, URL hash synced):
`Home | Tasks | Pools | Log | Router | Radar | Settings`
*(Fallback Chains live inside the Router view via the `Smart Router | Fallback Chains` switcher and remain directly reachable at `#chains`.)*

## File Structure

```text
/
├── index.html      # Layout, bottom tab bar, views, modals, Help drawer & tour
├── a11y.css        # Font scale, high-contrast, colorblind, reduce-motion, tour/tooltip CSS
├── app.js          # Core state, v1/v2→v3 migration, a11y, focus trap, shortcuts, API
├── pools.js        # Quota pools CRUD, auto-reset, >80% warning, burn-rate widget
├── log.js          # Live token estimator, usage logging, filters, CSV export
├── router.js       # Best-Free-App Router + Fallback Chains (sub-nav switcher)
├── roles.js        # Role chains (prompt_writer/executor/reviewer) & resolver
├── radar.js        # Urgency-sorted Window Radar & closing-window alert banner
├── tasks.js        # Task Workspace, handoffs, smart switching, checkpoints
├── help.js         # Help drawer, 10-item FAQ, 5-step guided tour, contextual tooltips
├── manifest.json   # PWA manifest (relative paths)
├── sw.js           # Network-first code / cache-first media service worker (v7)
├── README.md
└── icons/
    ├── icon.svg
    ├── icon-192.png
    ├── icon-512.png
    ├── icon-maskable-512.png
    └── apple-touch-icon.png
```

## Deploy to GitHub Pages

1. Push all static files to your repository root:
   ```bash
   git add index.html app.js pools.js log.js router.js roles.js radar.js tasks.js manifest.json sw.js README.md icons/
   git commit -m "Add Phase 3 workflow management (tasks, handoff, roles, radar)"
   git push origin main
   ```
   *(GitHub Pages ignores preview-only `server.js` and `package.json`.)*
2. Under **Settings → Pages**, deploy from **`main`** / **`/ (root)`**.
3. Open `https://<your-username>.github.io/<repo-name>/` and install via **Settings → Install App** (Android) or **Share → Add to Home Screen** (iOS Safari).

## Local Testing

- **Quick open**: Double-click `index.html` (`file://`) — all modules use classic `defer` scripts with zero ES module CORS errors.
- **Full PWA test**: Run `npx serve .` and open the printed `http://localhost:...` URL.

## Data Model (`ai_dashboard_v3`)

Extends `v2` with `tasks`, `roles`, `windowAlerts`, `activeTaskId`, and `settings.handoffTemplates`:

```json
{
  "version": 3,
  "slots": [],
  "pools": [],
  "usageLog": [],
  "fallbackChains": [],
  "tasks": [
    {
      "id": "task_xxx",
      "title": "Refactor auth module",
      "type": "coding",
      "status": "active",
      "goal": "Full task description",
      "currentRole": "executor",
      "currentPoolId": "pool_xxx",
      "roleChains": { "prompt_writer": [], "executor": [], "reviewer": [] },
      "context": { "originalPrompt": "", "runningSummary": "", "openQuestions": [], "files": [] },
      "history": [],
      "queuedSubprompts": [],
      "checkpoints": [],
      "needsSwitch": false,
      "switchReason": "",
      "createdAt": 1700000000000,
      "updatedAt": 1700000000000
    }
  ],
  "roles": { "prompt_writer": [], "executor": [], "reviewer": [] },
  "windowAlerts": { "enabled": true, "warnMinutesBefore": 60 },
  "activeTaskId": null,
  "settings": {
    "notificationsEnabled": true,
    "telegramBotToken": "",
    "telegramChatId": "",
    "handoffTemplates": {},
    "fontSize": "normal",
    "highContrast": false,
    "reduceMotion": false,
    "colorblindMode": false,
    "tourShown": false,
    "seenTooltips": []
  }
}
```
