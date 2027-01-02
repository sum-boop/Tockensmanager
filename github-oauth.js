/**
 * GitHub Third-Party OAuth 2.0 & API Proxy Helpers (github-oauth.js)
 * - Uses globalThis-anchored bounded TTL stores for single-use CSRF state and sessions
 * - Binds every OAuth state token to SHA-256 of an HttpOnly; Secure; SameSite=None nonce cookie
 * - Never leaks access tokens to browser JS or postMessage payloads
 * - Enforces strict Origin validation on cookie-authenticated mutations
 */

import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 5000;

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';
export const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
export const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const GITHUB_API_BASE = 'https://api.github.com';
export const GITHUB_SCOPE = 'repo read:user';

const globalStore = globalThis;
const pendingStates = (globalStore.__githubOAuthPendingStates ??= new Map());
const sessions = (globalStore.__githubOAuthSessions ??= new Map());

export function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export function getAppUrl() {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin() {
  try {
    return new URL(getAppUrl()).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function getRedirectUri(callbackPath = '/auth/callback') {
  return `${getAppUrl()}${callbackPath}`;
}

export function getTrustedAppOrigins() {
  const origins = new Set();
  const raw = process.env['APP_URL'];
  if (!raw || raw === 'MY_APP_URL') return origins;
  try {
    const parsed = new URL(raw);
    origins.add(parsed.origin);
    // AI Studio serves the same app across ais-dev-, ais-pre-, and ais-mob- with identical service suffix
    const siblingMatch = parsed.hostname.match(/^ais-(?:dev|pre|mob)-(.+\.run\.app)$/i);
    if (siblingMatch) {
      const suffix = siblingMatch[1].toLowerCase();
      origins.add(`${parsed.protocol}//ais-dev-${suffix}`);
      origins.add(`${parsed.protocol}//ais-pre-${suffix}`);
      origins.add(`${parsed.protocol}//ais-mob-${suffix}`);
    }
  } catch {
    // ignore malformed APP_URL
  }
  return origins;
}

export function isAllowedRequestOrigin(originHeader, req = null) {
  if (!originHeader || typeof originHeader !== 'string') return false;
  if (req && req.headers && String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'same-origin') {
    return true;
  }
  try {
    const parsedOrigin = new URL(originHeader);
    if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') return false;
    const trusted = getTrustedAppOrigins();
    if (trusted.has(parsedOrigin.origin)) return true;
    if (!req || !req.headers) return false;
    const originHost = parsedOrigin.host.toLowerCase();
    const candidates = new Set();
    const hostHdr = String(req.headers.host || '').trim().toLowerCase();
    if (hostHdr) candidates.add(hostHdr);
    const xfh = String(req.headers['x-forwarded-host'] || '');
    for (const part of xfh.split(',')) {
      const cleaned = part.trim().toLowerCase();
      if (cleaned) candidates.add(cleaned);
    }
    return candidates.has(originHost);
  } catch {
    return false;
  }
}

export function isGitHubConfigured() {
  return Boolean(
    String(process.env['GITHUB_CLIENT_ID'] || '').trim() &&
      String(process.env['GITHUB_CLIENT_SECRET'] || '').trim()
  );
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

export function createOAuthState() {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(incomingState, cookieNonce) {
  if (!incomingState || !cookieNonce) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return false;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function saveSession(sessionId, { accessToken, user = null, scope = '' }) {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  sessions.set(sessionId, {
    accessToken,
    user,
    scope,
    expiresAt: now + SESSION_TTL_MS,
  });
}

export function getSession(sessionId) {
  if (!sessionId || typeof sessionId !== 'string') return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function deleteSession(sessionId) {
  if (sessionId) sessions.delete(sessionId);
}

export function buildCookieHeader(name, value, { maxAge, path = '/', httpOnly = true, secure = true, sameSite = 'None' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${path}`];
  if (typeof maxAge === 'number') parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (sameSite) parts.push(`SameSite=${sameSite}`);
  return parts.join('; ');
}

export function renderOAuthCallbackHtml(success, errorMessage = '') {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: String(errorMessage || 'Authentication failed').slice(0, 200) };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'GitHub connected successfully. This window will close automatically.'
    : 'GitHub sign-in could not be completed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>GitHub OAuth Callback</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
      p { max-width: 380px; line-height: 1.5; }
    </style>
  </head>
  <body>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/#github';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

export function isValidRepoSegment(seg) {
  return typeof seg === 'string' && /^[a-zA-Z0-9._-]{1,100}$/.test(seg) && seg !== '.' && seg !== '..';
}

export function sanitizeRepoPath(rawPath) {
  const parts = String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..');
  return parts.join('/');
}

export function encodeGitHubPath(cleanPath) {
  return sanitizeRepoPath(cleanPath)
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/');
}

export async function githubApiFetch(accessToken, apiPath, options = {}) {
  const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const url = `${GITHUB_API_BASE}${cleanPath}`;
  const parsed = new URL(url);
  if (parsed.origin !== GITHUB_API_BASE) {
    throw new Error('Blocked non-GitHub API request');
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'AI-Master-Dashboard/3.19',
    ...(options.headers || {}),
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, {
    ...options,
    headers,
    signal: AbortSignal.timeout(15000),
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text.slice(0, 300) };
    }
  }

  if (!res.ok) {
    const err = new Error((data && data.message) || `GitHub API error (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}
