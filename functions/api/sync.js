/**
 * Cloudflare Pages Function: /api/sync
 * Zero-knowledge encrypted state sync backed by Cloudflare D1 (binding: SYNC_DB).
 *
 * Server stores only:
 *   - id: SHA-256 hex hash of the user's random sync code (never the raw code)
 *   - ciphertext, iv, salt: AES-256-GCM encrypted payload (base64)
 *   - version: monotonic integer for optimistic concurrency control
 *   - updated_at: epoch ms timestamp
 *
 * Parameterized queries only. Max request body: 1 MB. Same-origin only.
 */

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const SYNC_ID_RE = /^[0-9a-f]{64}$/i;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const BASE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'X-Content-Type-Options': 'nosniff',
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: BASE_HEADERS,
  });
}

function isSameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    const reqUrl = new URL(request.url);
    const originUrl = new URL(origin);
    return originUrl.origin === reqUrl.origin;
  } catch {
    return false;
  }
}

function getDb(env) {
  return env && env.SYNC_DB && typeof env.SYNC_DB.prepare === 'function'
    ? env.SYNC_DB
    : null;
}

function validateEnvelope(data) {
  if (!data || typeof data !== 'object') return 'Invalid JSON payload';
  const { ciphertext, iv, salt, baseVersion } = data;

  if (typeof ciphertext !== 'string' || ciphertext.length === 0 || !BASE64_RE.test(ciphertext)) {
    return 'Invalid ciphertext';
  }
  if (typeof iv !== 'string' || iv.length < 12 || iv.length > 64 || !BASE64_RE.test(iv)) {
    return 'Invalid iv';
  }
  if (typeof salt !== 'string' || salt.length < 16 || salt.length > 128 || !BASE64_RE.test(salt)) {
    return 'Invalid salt';
  }
  if (!Number.isInteger(baseVersion) || baseVersion < 0 || baseVersion > 1000000000) {
    return 'Invalid baseVersion';
  }
  return null;
}

async function readBoundedText(request, maxBytes) {
  const contentLength = request.headers.get('Content-Length');
  if (contentLength) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { error: 'Payload too large (max 1 MB)', status: 413 };
    }
  }
  const buf = await request.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    return { error: 'Payload too large (max 1 MB)', status: 413 };
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  return { text };
}

export async function onRequest(context) {
  const { request, env } = context;

  if (!isSameOrigin(request)) {
    return jsonResponse({ error: 'Cross-origin requests are not allowed' }, 403);
  }

  const db = getDb(env);
  if (!db) {
    return jsonResponse({ error: 'Sync database (SYNC_DB) not configured' }, 503);
  }

  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  // Lightweight availability probe (no sync ID required)
  if (method === 'HEAD') {
    return new Response(null, { status: 200, headers: BASE_HEADERS });
  }
  if (method === 'GET' && url.searchParams.get('probe') === '1') {
    return jsonResponse({ ok: true, service: 'sync' }, 200);
  }

  const rawId = (request.headers.get('X-Sync-Id') || '').trim().toLowerCase();
  if (!SYNC_ID_RE.test(rawId)) {
    return jsonResponse({ error: 'Invalid or missing X-Sync-Id header' }, 400);
  }

  if (method === 'GET') {
    try {
      const row = await db
        .prepare('SELECT ciphertext, iv, salt, version, updated_at FROM sync_blobs WHERE id = ?')
        .bind(rawId)
        .first();

      if (!row) {
        return jsonResponse({ exists: false, version: 0 }, 404);
      }

      return jsonResponse({
        exists: true,
        ciphertext: row.ciphertext,
        iv: row.iv,
        salt: row.salt,
        version: Number(row.version) || 0,
        updatedAt: Number(row.updated_at) || 0,
      });
    } catch {
      return jsonResponse({ error: 'Database read failed' }, 500);
    }
  }

  if (method === 'PUT') {
    const bodyResult = await readBoundedText(request, MAX_BODY_BYTES);
    if (bodyResult.error) {
      return jsonResponse({ error: bodyResult.error }, bodyResult.status);
    }

    let parsed;
    try {
      parsed = JSON.parse(bodyResult.text);
    } catch {
      return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }

    const validationError = validateEnvelope(parsed);
    if (validationError) {
      return jsonResponse({ error: validationError }, 400);
    }

    const nowMs = Date.now();
    const { ciphertext, iv, salt, baseVersion } = parsed;
    const nextVersion = baseVersion + 1;

    try {
      if (baseVersion === 0) {
        const insertRes = await db
          .prepare(
            'INSERT OR IGNORE INTO sync_blobs (id, ciphertext, iv, salt, version, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
          )
          .bind(rawId, ciphertext, iv, salt, nextVersion, nowMs)
          .run();

        const changes = insertRes && insertRes.meta ? Number(insertRes.meta.changes) || 0 : 0;
        if (changes === 1) {
          return jsonResponse({ ok: true, version: nextVersion, updatedAt: nowMs }, 200);
        }
      } else {
        const updateRes = await db
          .prepare(
            'UPDATE sync_blobs SET ciphertext = ?, iv = ?, salt = ?, version = ?, updated_at = ? WHERE id = ? AND version = ?'
          )
          .bind(ciphertext, iv, salt, nextVersion, nowMs, rawId, baseVersion)
          .run();

        const changes = updateRes && updateRes.meta ? Number(updateRes.meta.changes) || 0 : 0;
        if (changes === 1) {
          return jsonResponse({ ok: true, version: nextVersion, updatedAt: nowMs }, 200);
        }
      }

      // Version mismatch or row already exists -> return current cloud blob for conflict prompt
      const current = await db
        .prepare('SELECT ciphertext, iv, salt, version, updated_at FROM sync_blobs WHERE id = ?')
        .bind(rawId)
        .first();

      if (!current) {
        return jsonResponse({ error: 'Sync record not found, please retry', conflict: false }, 409);
      }

      return jsonResponse(
        {
          conflict: true,
          ciphertext: current.ciphertext,
          iv: current.iv,
          salt: current.salt,
          version: Number(current.version) || 0,
          updatedAt: Number(current.updated_at) || 0,
        },
        409
      );
    } catch {
      return jsonResponse({ error: 'Database write failed' }, 500);
    }
  }

  return jsonResponse({ error: 'Method not allowed' }, 405);
}
