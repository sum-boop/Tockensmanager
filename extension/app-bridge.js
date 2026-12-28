/**
 * Content script injected ONLY on the user-granted AI Master Dashboard origin.
 * Relays strictly validated, minimal account metadata between the web app and
 * the extension service worker via window.postMessage (same-origin only).
 */
(() => {
  'use strict';

  const APP_SOURCE = 'ai-master-dashboard-app';
  const EXT_SOURCE = 'ai-master-dashboard-ext';
  const PAGE_ORIGIN = window.location.origin;

  if (!PAGE_ORIGIN || PAGE_ORIGIN === 'null') return;
  if (window.__aiDashboardBridgeLoaded) {
    window.postMessage({ source: EXT_SOURCE, type: 'REQUEST_SNAPSHOT' }, PAGE_ORIGIN);
    return;
  }
  window.__aiDashboardBridgeLoaded = true;

  function isValidSnapshot(payload) {
    if (!payload || typeof payload !== 'object') return false;
    if (!Array.isArray(payload.tools) || !Array.isArray(payload.accounts)) return false;
    if (payload.tools.length > 200 || payload.accounts.length > 500) return false;
    return true;
  }

  function sanitizeSnapshot(payload) {
    const tools = [];
    for (const t of payload.tools) {
      if (!t || typeof t !== 'object' || typeof t.id !== 'string') continue;
      tools.push({
        id: t.id.slice(0, 80),
        name: typeof t.name === 'string' ? t.name.slice(0, 60) : 'Tool',
        launchUrl: typeof t.launchUrl === 'string' ? t.launchUrl.slice(0, 240) : '',
        activeAccountId: typeof t.activeAccountId === 'string' ? t.activeAccountId.slice(0, 80) : '',
      });
    }

    const accounts = [];
    for (const a of payload.accounts) {
      if (!a || typeof a !== 'object' || typeof a.id !== 'string' || typeof a.toolId !== 'string') continue;
      accounts.push({
        id: a.id.slice(0, 80),
        toolId: a.toolId.slice(0, 80),
        label: typeof a.label === 'string' ? a.label.slice(0, 60) : 'Account',
        limitedUntil:
          typeof a.limitedUntil === 'number' && Number.isFinite(a.limitedUntil) ? Math.floor(a.limitedUntil) : null,
        quotaTotal:
          typeof a.quotaTotal === 'number' && Number.isFinite(a.quotaTotal) && a.quotaTotal >= 0
            ? Math.floor(a.quotaTotal)
            : 0,
        quotaUsed:
          typeof a.quotaUsed === 'number' && Number.isFinite(a.quotaUsed) && a.quotaUsed >= 0
            ? Math.floor(a.quotaUsed)
            : 0,
        quotaUnit: a.quotaUnit === 'requests' ? 'requests' : 'tokens',
        resetAt: typeof a.resetAt === 'number' && Number.isFinite(a.resetAt) ? Math.floor(a.resetAt) : null,
        starred: Boolean(a.starred),
      });
    }

    return { tools, accounts, updatedAt: Date.now() };
  }

  window.addEventListener('message', (event) => {
    // Strictly accept messages only from this same window & exact origin
    if (event.source !== window || event.origin !== PAGE_ORIGIN) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.source !== APP_SOURCE) return;

    if (msg.type === 'SNAPSHOT' && isValidSnapshot(msg.payload)) {
      const clean = sanitizeSnapshot(msg.payload);
      try {
        chrome.runtime.sendMessage({ type: 'SYNC_SNAPSHOT', payload: clean }, () => {
          void chrome.runtime.lastError;
        });
      } catch {
        // Extension reloaded/unavailable
      }
    } else if (msg.type === 'AUTO_USAGE_ACK' && msg.payload && Array.isArray(msg.payload.ids)) {
      const ids = msg.payload.ids
        .filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 64)
        .slice(0, 200);
      if (ids.length > 0) {
        try {
          chrome.runtime.sendMessage({ type: 'ACK_AUTO_USAGE', ids }, () => {
            void chrome.runtime.lastError;
          });
        } catch {
          // Extension reloaded/unavailable
        }
      }
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'SET_ACTIVE_ACCOUNT' && typeof msg.toolId === 'string' && typeof msg.accountId === 'string') {
      window.postMessage(
        {
          source: EXT_SOURCE,
          type: 'SET_ACTIVE_ACCOUNT',
          payload: {
            toolId: msg.toolId.slice(0, 80),
            accountId: msg.accountId.slice(0, 80),
          },
        },
        PAGE_ORIGIN
      );
    } else if (msg.type === 'REQUEST_SNAPSHOT') {
      window.postMessage(
        {
          source: EXT_SOURCE,
          type: 'REQUEST_SNAPSHOT',
        },
        PAGE_ORIGIN
      );
    } else if (msg.type === 'AUTO_USAGE_BATCH' && Array.isArray(msg.events)) {
      window.postMessage(
        {
          source: EXT_SOURCE,
          type: 'AUTO_USAGE_BATCH',
          payload: { events: msg.events.slice(0, 200) },
        },
        PAGE_ORIGIN
      );
    }
  });

  // Request an initial snapshot as soon as the bridge loads
  window.postMessage({ source: EXT_SOURCE, type: 'REQUEST_SNAPSHOT' }, PAGE_ORIGIN);
})();
