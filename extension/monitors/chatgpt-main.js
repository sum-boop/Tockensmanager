/**
 * Read-only usage observer for chatgpt.com (MAIN world).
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

  if (window.__aiDashChatgptMonitorLoaded) return;
  if (window.location.hostname.toLowerCase() !== 'chatgpt.com') return;
  window.__aiDashChatgptMonitorLoaded = true;

  const MONITOR_SOURCE = 'ai-master-dashboard-monitor';
  const SITE_HOST = 'chatgpt.com';
  const PAGE_ORIGIN = window.location.origin;
  const MAX_OBSERVE_BYTES = 512 * 1024;
  const MAX_EST_TOKENS = 500000;

  const CHAT_PATH_RE = /^\/(?:backend-api|backend-anon)(?:\/f)?\/conversation$/i;
  const SKIP_PATH_RE = /\/(?:auth|login|logout|token|session|settings|upload|title|list|config|user|account|models|feedback|delete|lat|telemetry|sentinel|requirements|prepare)(?:\/|$)/i;

  const TOKEN_TOTAL_RE = /"total_tokens"\s*:\s*(\d{1,7})/;
  const TOKEN_IN_RE = /"(?:prompt_tokens|input_tokens)"\s*:\s*(\d{1,7})/;
  const TOKEN_OUT_RE = /"(?:completion_tokens|output_tokens)"\s*:\s*(\d{1,7})/;
  const RATE_LIMIT_TEXT_RE = /"(?:code|error_type|type)"\s*:\s*"?(?:rate_limit|quota_exceeded|too_many_requests|usage_cap|limit_reached|429)"?/i;

  function isTargetChatRequest(rawUrl, method) {
    if (String(method || 'GET').toUpperCase() !== 'POST') return false;
    try {
      const parsed = new URL(String(rawUrl || ''), PAGE_ORIGIN);
      if (parsed.origin !== PAGE_ORIGIN) return false;
      const p = parsed.pathname || '';
      if (SKIP_PATH_RE.test(p)) return false;
      return CHAT_PATH_RE.test(p);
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
        try {
          const parsed = JSON.parse(body);
          if (parsed && Array.isArray(parsed.messages)) {
            let total = 0;
            for (const m of parsed.messages) {
              if (!m || typeof m !== 'object') continue;
              if (typeof m.content === 'string') {
                total += m.content.length;
              } else if (Array.isArray(m.content)) {
                for (const part of m.content) {
                  if (part && typeof part.text === 'string') total += part.text.length;
                }
              } else if (m.content && typeof m.content === 'object' && Array.isArray(m.content.parts)) {
                for (const part of m.content.parts) {
                  if (typeof part === 'string') total += part.length;
                  else if (part && typeof part.text === 'string') total += part.text.length;
                }
              }
            }
            if (total > 0) return Math.min(MAX_OBSERVE_BYTES * 2, total);
          }
        } catch {
          return Math.min(MAX_OBSERVE_BYTES * 2, body.length);
        }
        return 0;
      }
      if (body instanceof ArrayBuffer) return Math.min(MAX_OBSERVE_BYTES * 2, body.byteLength);
      if (ArrayBuffer.isView(body)) return Math.min(MAX_OBSERVE_BYTES * 2, body.byteLength);
      if (typeof Blob !== 'undefined' && body instanceof Blob) {
        return Math.min(MAX_OBSERVE_BYTES * 2, body.size);
      }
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
      if (/^\d+$/.test(trimmed)) {
        return clampInt(Number(trimmed), 1, 86400);
      }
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

  function extractUsageTokensFromText(chunkText, acc) {
    try {
      const totMatch = TOKEN_TOTAL_RE.exec(chunkText);
      if (totMatch) {
        const v = clampInt(totMatch[1], 0, MAX_EST_TOKENS);
        if (v > acc.reportedTotal) acc.reportedTotal = v;
      }
      const inMatch = TOKEN_IN_RE.exec(chunkText);
      if (inMatch) {
        const v = clampInt(inMatch[1], 0, MAX_EST_TOKENS);
        if (v > acc.reportedIn) acc.reportedIn = v;
      }
      const outMatch = TOKEN_OUT_RE.exec(chunkText);
      if (outMatch) {
        const v = clampInt(outMatch[1], 0, MAX_EST_TOKENS);
        if (v > acc.reportedOut) acc.reportedOut = v;
      }
    } catch {
      // Ignore parse failures
    }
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

  function finalizeAndEmit(status, promptChars, replyChars, usageAcc, retryAfterSec, sawRateLimitCode) {
    const rateLimited = status === 429 || sawRateLimitCode;
    if (rateLimited && (status === 429 || status >= 400)) {
      emitUsageEvent({
        requests: 0,
        estTokens: 0,
        rateLimited: true,
        retryAfterSec,
      });
      return;
    }
    if (status < 200 || status >= 300) return;

    const reportedTokens =
      usageAcc.reportedTotal > 0
        ? usageAcc.reportedTotal
        : usageAcc.reportedIn + usageAcc.reportedOut > 0
          ? usageAcc.reportedIn + usageAcc.reportedOut
          : 0;

    const estFromChars = Math.ceil((promptChars + replyChars) / 4);
    const estTokens = reportedTokens > 0 ? reportedTokens : estFromChars;

    emitUsageEvent({
      requests: 1,
      estTokens: Math.max(0, estTokens),
      rateLimited: false,
      retryAfterSec: null,
    });
  }

  async function observeFetchResponse(clonedRes, status, promptChars, retryAfterSec) {
    const usageAcc = { reportedTotal: 0, reportedIn: 0, reportedOut: 0 };
    let replyChars = 0;
    let sawRateLimitCode = false;

    try {
      const contentType = String((clonedRes.headers && clonedRes.headers.get('content-type')) || '').toLowerCase();
      const canInspectBody =
        contentType.includes('application/json') ||
        contentType.includes('text/event-stream') ||
        contentType.includes('text/plain');

      if (!canInspectBody || !clonedRes.body || typeof clonedRes.body.getReader !== 'function') {
        finalizeAndEmit(status, promptChars, 0, usageAcc, retryAfterSec, false);
        return;
      }

      const isSse = contentType.includes('text/event-stream');
      const reader = clonedRes.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: false });
      let bytesRead = 0;
      let tail = '';

      try {
        while (bytesRead < MAX_OBSERVE_BYTES) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.byteLength) continue;
          bytesRead += value.byteLength;
          const text = decoder.decode(value, { stream: true });
          const scanWindow = tail + text;
          extractUsageTokensFromText(scanWindow, usageAcc);
          if (status >= 400 && RATE_LIMIT_TEXT_RE.test(scanWindow)) {
            sawRateLimitCode = true;
          }
          // Count character length only; discard text immediately.
          replyChars += isSse ? Math.round(text.length * 0.45) : text.length;
          tail = text.length > 64 ? text.slice(-64) : text;
        }
        if (bytesRead >= MAX_OBSERVE_BYTES) {
          reader.cancel().catch(() => {});
        }
      } finally {
        tail = '';
      }
    } catch {
      // Fall back to prompt-only estimate if cloning/reading is unsupported
    }

    finalizeAndEmit(status, promptChars, replyChars, usageAcc, retryAfterSec, sawRateLimitCode);
  }

  // 1) Read-only fetch observer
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
                  const cloned = res.clone();
                  observeFetchResponse(cloned, status, promptChars, retryAfterSec);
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
          () => {
            // Network errors ignored silently
          }
        );
      }

      return fetchPromise;
    };
  }

  // 2) Read-only XMLHttpRequest observer
  if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
    const xhrMeta = new WeakMap();
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function observedOpen(method, url) {
      try {
        if (isTargetChatRequest(url, method)) {
          xhrMeta.set(this, { target: true, promptChars: 0 });
        } else {
          xhrMeta.delete(this);
        }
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
                const usageAcc = { reportedTotal: 0, reportedIn: 0, reportedOut: 0 };
                let replyChars = 0;
                let sawRateLimitCode = false;

                if (status !== 429 && (this.responseType === '' || this.responseType === 'text')) {
                  const rawLen = typeof this.responseText === 'string' ? this.responseText.length : 0;
                  const sample =
                    rawLen > 0 && rawLen <= MAX_OBSERVE_BYTES
                      ? this.responseText
                      : rawLen > 0
                        ? this.responseText.slice(-4096)
                        : '';
                  if (sample) {
                    extractUsageTokensFromText(sample, usageAcc);
                    if (status >= 400 && RATE_LIMIT_TEXT_RE.test(sample)) {
                      sawRateLimitCode = true;
                    }
                  }
                  replyChars = Math.min(MAX_OBSERVE_BYTES * 2, rawLen);
                }

                finalizeAndEmit(status, meta.promptChars, replyChars, usageAcc, retryAfterSec, sawRateLimitCode);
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
