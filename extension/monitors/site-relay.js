/**
 * ISOLATED-world relay for supported AI site monitors.
 * Strictly validates event source, origin, siteHost, and numeric-only fields
 * before forwarding to the extension service worker.
 */
(() => {
  'use strict';

  if (window.__aiDashSiteRelayLoaded) return;
  window.__aiDashSiteRelayLoaded = true;

  const MONITOR_SOURCE = 'ai-master-dashboard-monitor';
  const PAGE_ORIGIN = window.location.origin;
  const ALLOWED_HOSTS = new Set([
    'chat.qwen.ai',
    'chatgpt.com',
    'claude.ai',
    'gemini.google.com',
    'chat.deepseek.com',
  ]);

  if (!PAGE_ORIGIN || PAGE_ORIGIN === 'null') return;
  if (!ALLOWED_HOSTS.has(window.location.hostname.toLowerCase())) return;

  function clampInt(val, min, max) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return min;
    return Math.min(max, Math.max(min, Math.floor(val)));
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== PAGE_ORIGIN) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.source !== MONITOR_SOURCE) return;
    if (msg.type !== 'USAGE_EVENT' || !msg.payload || typeof msg.payload !== 'object') return;

    const p = msg.payload;
    const siteHost = typeof p.siteHost === 'string' ? p.siteHost.trim().toLowerCase() : '';
    if (!ALLOWED_HOSTS.has(siteHost) || siteHost !== window.location.hostname.toLowerCase()) return;

    const clean = {
      siteHost,
      requests: clampInt(p.requests, 0, 1),
      estTokens: clampInt(p.estTokens, 0, 500000),
      rateLimited: Boolean(p.rateLimited),
      retryAfterSec:
        typeof p.retryAfterSec === 'number' && Number.isFinite(p.retryAfterSec) && p.retryAfterSec > 0
          ? clampInt(p.retryAfterSec, 1, 86400)
          : null,
      ts: clampInt(p.ts, 0, Date.now() + 60000) || Date.now(),
    };

    if (!clean.requests && !clean.rateLimited) return;

    try {
      chrome.runtime.sendMessage({ type: 'AUTO_USAGE_EVENT', payload: clean }, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // Extension reloaded/unavailable
    }
  });
})();
