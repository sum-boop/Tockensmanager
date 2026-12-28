/**
 * Read-only usage observer for gemini.google.com (MAIN world).
 *
 * PRIVACY & SAFETY GUARANTEES:
 * - Strictly read-only: never modifies, blocks, delays, replays, or sends requests.
 * - Never reads cookies, Authorization headers, request headers, or session tokens.
 * - Never stores, logs, or forwards any prompt text, reply text, URLs, or chat IDs.
 * - Emits only numeric estimates (request count, estimated token count, rate-limit signal)
 *   to the same window via window.postMessage.
 */
(() => {
  'use strict';

  if (window.__aiDashGeminiMonitorLoaded) return;
  if (window.location.hostname.toLowerCase() !== 'gemini.google.com') return;
  window.__aiDashGeminiMonitorLoaded = true;

  const MONITOR_SOURCE = 'ai-master-dashboard-monitor';
  const SITE_HOST = 'gemini.google.com';
  const PAGE_ORIGIN = window.location.origin;
  const MAX_OBSERVE_BYTES = 512 * 1024;
  const MAX_EST_TOKENS = 500000;

  const CHAT_PATH_RE = /^\/_\/BardChatUi\/data\/assistant\.lamda\.BardFrontendService\/StreamGenerate$/i;
  const RATE_LIMIT_TEXT_RE = /\b(?:RESOURCE_EXHAUSTED|RATE_LIMIT_EXCEEDED|QUOTA_EXCEEDED|TOO_MANY_REQUESTS)\b/i;

  function isTargetChatRequest(rawUrl, method) {
    if (String(method || 'GET').toUpperCase() !== 'POST') return false;
    try {
      const parsed = new URL(String(rawUrl || ''), PAGE_ORIGIN);
      if (parsed.origin !== PAGE_ORIGIN) return false;
      return CHAT_PATH_RE.test(parsed.pathname || '');
    } catch {
      return false;
    }
  }

  function clampInt(val, min, max) {
    const n = Math.floor(Number(val) || 0);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
  }

  function measurePromptCharsFromBody(body) {
    if (!body) return 0;
    try {
      if (typeof body === 'string') {
        // Scale down wrapped form-encoded RPC envelopes conservatively
        return Math.min(MAX_OBSERVE_BYTES * 2, Math.round(body.length * 0.25));
      }
      if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
        return Math.min(MAX_OBSERVE_BYTES * 2, Math.round(body.toString().length * 0.25));
      }
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        let total = 0;
        for (const entry of body.values()) {
          if (typeof entry === 'string') total += entry.length;
        }
        return Math.min(MAX_OBSERVE_BYTES * 2, Math.round(total * 0.25));
      }
      if (body instanceof ArrayBuffer) return Math.min(MAX_OBSERVE_BYTES * 2, Math.round(body.byteLength * 0.25));
      if (ArrayBuffer.isView(body)) return Math.min(MAX_OBSERVE_BYTES * 2, Math.round(body.byteLength * 0.25));
    } catch {
      return 0;
    }
    return 0;
  }

  function parseRetryAfterSec(responseOrHeader) {
    if (!responseOrHeader) return null;
    try {
      const raw =
        typeof responseOrHeader === 'string'
          ? responseOrHeader
          : responseOrHeader.headers && typeof responseOrHeader.headers.get === 'function'
            ? responseOrHeader.headers.get('retry-after')
            : '';
      if (!raw) return null;
      const trimmed = raw.trim();
      if (/^\d+$/.test(trimmed)) return clampInt(Number(trimmed), 1, 86400);
      const asDate = Date.parse(trimmed);
      if (Number.isFinite(asDate)) {
        const diffSec = Math.round((asDate - Date.now()) / 1000);
        if (diffSec > 0) return clampInt(diffSec, 1, 86400);
      }
    } catch {
      return null;
    }
    return null;
  }

  function emitUsageEvent({ requests, estTokens, rateLimited, retryAfterSec }) {
    try {
      if (!requests && !rateLimited) return;
      window.postMessage(
        {
          source: MONITOR_SOURCE,
          type: 'USAGE_EVENT',
          payload: {
            siteHost: SITE_HOST,
            requests: clampInt(requests, 0, 1),
            estTokens: clampInt(estTokens, 0, MAX_EST_TOKENS),
            rateLimited: Boolean(rateLimited),
            retryAfterSec:
              typeof retryAfterSec === 'number' && Number.isFinite(retryAfterSec) && retryAfterSec > 0
                ? clampInt(retryAfterSec, 1, 86400)
                : null,
            ts: Date.now(),
          },
        },
        PAGE_ORIGIN
      );
    } catch {
      // Never interfere with the host page
    }
  }

  function finalizeAndEmit(status, promptChars, replyChars, retryAfterSec, sawRateLimitCode) {
    const rateLimited = status === 429 || sawRateLimitCode;
    if (rateLimited && (status === 429 || status >= 400)) {
      emitUsageEvent({ requests: 0, estTokens: 0, rateLimited: true, retryAfterSec });
      return;
    }
    if (status < 200 || status >= 300) return;

    const estTokens = Math.ceil((promptChars + replyChars) / 4);
    emitUsageEvent({ requests: 1, estTokens: Math.max(0, estTokens), rateLimited: false, retryAfterSec: null });
  }

  async function observeFetchResponse(clonedRes, status, promptChars, retryAfterSec) {
    let replyChars = 0;
    let sawRateLimitCode = false;

    try {
      if (!clonedRes.body || typeof clonedRes.body.getReader !== 'function') {
        finalizeAndEmit(status, promptChars, 0, retryAfterSec, false);
        return;
      }

      const reader = clonedRes.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: false });
      let bytesRead = 0;

      try {
        while (bytesRead < MAX_OBSERVE_BYTES) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.byteLength) continue;
          bytesRead += value.byteLength;
          const text = decoder.decode(value, { stream: true });
          if (status >= 400 && RATE_LIMIT_TEXT_RE.test(text)) {
            sawRateLimitCode = true;
          }
          // Scale down nested RPC envelope overhead; discard text immediately.
          replyChars += Math.round(text.length * 0.25);
        }
        if (bytesRead >= MAX_OBSERVE_BYTES) {
          reader.cancel().catch(() => {});
        }
      } catch {
        // Ignore stream cancellation
      }
    } catch {
      // Fall back to prompt-only estimate
    }

    finalizeAndEmit(status, promptChars, replyChars, retryAfterSec, sawRateLimitCode);
  }

  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function observedFetch(input, init) {
      let shouldObserve = false;
      let promptChars = 0;
      try {
        const rawUrl = typeof input === 'string' ? input : input && typeof input.url === 'string' ? input.url : '';
        const method =
          (init && init.method) || (input && typeof input.method === 'string' ? input.method : 'GET');
        if (isTargetChatRequest(rawUrl, method)) {
          shouldObserve = true;
          if (init && init.body !== undefined) {
            promptChars = measurePromptCharsFromBody(init.body);
          }
        }
      } catch {
        shouldObserve = false;
      }

      const fetchPromise = origFetch.apply(this, arguments);
      if (shouldObserve && fetchPromise && typeof fetchPromise.then === 'function') {
        fetchPromise.then(
          (res) => {
            try {
              if (!res) return;
              const status = Number(res.status) || 0;
              const retryAfterSec = status === 429 ? parseRetryAfterSec(res) : null;
              if (status === 429) {
                emitUsageEvent({ requests: 0, estTokens: 0, rateLimited: true, retryAfterSec });
                return;
              }
              if ((status >= 200 && status < 300) || status === 403 || status === 400) {
                if (typeof res.clone === 'function') {
                  observeFetchResponse(res.clone(), status, promptChars, retryAfterSec);
                } else if (status >= 200 && status < 300) {
                  emitUsageEvent({
                    requests: 1,
                    estTokens: Math.ceil(promptChars / 4),
                    rateLimited: false,
                    retryAfterSec: null,
                  });
                }
              }
            } catch {
              // Never affect host page
            }
          },
          () => {}
        );
      }
      return fetchPromise;
    };
  }

  if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
    const xhrMeta = new WeakMap();
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function observedOpen(method, url) {
      try {
        if (isTargetChatRequest(url, method)) xhrMeta.set(this, { target: true, promptChars: 0 });
        else xhrMeta.delete(this);
      } catch {
        // Ignore
      }
      return origOpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function observedSend(body) {
      try {
        const meta = xhrMeta.get(this);
        if (meta && meta.target) {
          meta.promptChars = measurePromptCharsFromBody(body);
          this.addEventListener(
            'load',
            () => {
              try {
                const status = Number(this.status) || 0;
                const retryAfterSec =
                  status === 429 ? parseRetryAfterSec(this.getResponseHeader('Retry-After')) : null;
                let replyChars = 0;
                let sawRateLimitCode = false;
                if (status !== 429 && (this.responseType === '' || this.responseType === 'text')) {
                  const rawLen = typeof this.responseText === 'string' ? this.responseText.length : 0;
                  if (status >= 400 && rawLen > 0) {
                    const sample = rawLen <= 8192 ? this.responseText : this.responseText.slice(-4096);
                    if (RATE_LIMIT_TEXT_RE.test(sample)) sawRateLimitCode = true;
                  }
                  replyChars = Math.min(MAX_OBSERVE_BYTES * 2, Math.round(rawLen * 0.25));
                }
                finalizeAndEmit(status, meta.promptChars, replyChars, retryAfterSec, sawRateLimitCode);
              } catch {
                // Ignore
              }
            },
            { once: true }
          );
        }
      } catch {
        // Ignore
      }
      return origSend.apply(this, arguments);
    };
  }
})();
