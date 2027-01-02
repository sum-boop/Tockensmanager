/**
 * Pure Node.js Firebase ID Token Verifier (firebase-token.js)
 * - Verifies RS256 signatures against Google's official x509 public certs (no IAM or Admin SDK needed)
 * - Enforces aud, iss, sub, exp, iat, auth_time, and email_verified === true
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const CONFIG_PATH = path.resolve(__dirname, 'firebase-applet-config.json');

let cachedProjectId = '';
let certCache = { certs: null, expiresAt: 0 };

function getProjectId() {
  if (cachedProjectId) return cachedProjectId;
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const cfg = JSON.parse(raw);
    const id = String(cfg?.projectId || '').trim();
    if (id && id !== 'remixed-project-id') {
      cachedProjectId = id;
    }
  } catch {
    return '';
  }
  return cachedProjectId;
}

function base64UrlDecode(segment) {
  const normalized = String(segment || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  return Buffer.from(padded, 'base64');
}

function parseMaxAgeMs(cacheControlHeader) {
  const match = String(cacheControlHeader || '').match(/max-age=(\d+)/i);
  const seconds = match ? Number(match[1]) : 300;
  return Math.max(60, Math.min(seconds, 86400)) * 1000;
}

async function getGoogleCerts() {
  const now = Date.now();
  if (certCache.certs && certCache.expiresAt > now) {
    return certCache.certs;
  }
  const res = await fetch(CERTS_URL, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    throw new Error('Unable to fetch Firebase public signing certificates');
  }
  const certs = await res.json();
  if (!certs || typeof certs !== 'object') {
    throw new Error('Invalid Firebase signing certificates payload');
  }
  certCache = {
    certs,
    expiresAt: now + parseMaxAgeMs(res.headers.get('cache-control')),
  };
  return certs;
}

export function getFirebaseProjectId() {
  return getProjectId();
}

export async function verifyFirebaseIdToken(token) {
  const projectId = getProjectId();
  if (!projectId) {
    throw new Error('Firebase projectId is not configured');
  }
  if (!token || typeof token !== 'string') {
    throw new Error('Missing Firebase ID token');
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token');
  }

  let header;
  let payload;
  let signature;
  try {
    header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8'));
    payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8'));
    signature = base64UrlDecode(parts[2]);
  } catch {
    throw new Error('Could not decode Firebase ID token');
  }

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
    throw new Error('Unsupported Firebase token algorithm or missing kid');
  }

  const certs = await getGoogleCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    // Force one cert refresh in case Google rotated keys just now
    certCache = { certs: null, expiresAt: 0 };
    const refreshed = await getGoogleCerts();
    if (!refreshed[header.kid]) {
      throw new Error('Unknown Firebase signing key');
    }
    return verifyWithCert(parts, header, payload, signature, refreshed[header.kid], projectId);
  }

  return verifyWithCert(parts, header, payload, signature, certPem, projectId);
}

function verifyWithCert(parts, _header, payload, signature, certPem, projectId) {
  const signedData = `${parts[0]}.${parts[1]}`;
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(signedData);
  verifier.end();

  const ok = verifier.verify(certPem, signature);
  if (!ok) {
    throw new Error('Invalid Firebase token signature');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload?.aud !== projectId) throw new Error('Invalid token audience');
  if (payload?.iss !== expectedIssuer) throw new Error('Invalid token issuer');
  if (typeof payload?.sub !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(payload.sub)) {
    throw new Error('Invalid token subject');
  }
  if (typeof payload?.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase token expired');
  }
  if (typeof payload?.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Invalid token issued-at timestamp');
  }
  if (typeof payload?.auth_time !== 'number' || payload.auth_time > nowSec + 300) {
    throw new Error('Invalid token auth_time');
  }
  if (payload?.email_verified !== true) {
    throw new Error('Email verification is required for private vault access');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: true,
    name: typeof payload.name === 'string' ? payload.name : '',
    picture: typeof payload.picture === 'string' ? payload.picture : '',
  };
}
