/**
 * AI Master Dashboard — Encrypted Cloud Sync (sync.js)
 * Works only when Cloudflare Pages Function /api/sync is available.
 * On GitHub Pages, file://, or offline static hosts without /api/sync,
 * the sync UI stays hidden and the app keeps working locally.
 *
 * Security:
 *  - Sync code is generated randomly in-browser (24 bytes / 192 bits).
 *  - Server receives only SHA-256(code) as X-Sync-Id.
 *  - Data is encrypted in-browser with AES-256-GCM (PBKDF2-SHA256, 100k iters, random salt & IV).
 *  - Telegram bot token and chat ID are NEVER synced.
 *  - Conflicts never overwrite silently: user chooses "Use cloud" or "Keep this device"
 *    after a local backup is saved to ai_dashboard_v3_pre_sync_backup.
 */

(() => {
  'use strict';

  const SYNC_META_KEY = 'ai_dashboard_sync_v1';
  const PRE_SYNC_BACKUP_KEY = 'ai_dashboard_v3_pre_sync_backup';
  const API_PATH = '/api/sync';
  const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1 MB
  const DEBOUNCE_PUSH_MS = 3500;
  const POLL_INTERVAL_MS = 60 * 1000;
  const PBKDF2_ITERATIONS = 100000;

  const API = () => window.AIDashboard;
  const $ = (id) => document.getElementById(id);

  let available = false;
  let initialized = false;
  let syncing = false;
  let pushTimer = null;
  let pollTimer = null;
  let pendingConflict = null; // { cloudVersion, cloudUpdatedAt, cloudState }
  let lastErrorText = '';
  let codeRevealed = false;
  let meta = loadMeta();

  function loadMeta() {
    try {
      const raw = window.localStorage.getItem(SYNC_META_KEY);
      if (!raw) return { code: '', lastSyncedVersion: 0, lastSyncedAt: 0, dirty: false };
      const p = JSON.parse(raw);
      return {
        code: typeof p.code === 'string' ? p.code : '',
        lastSyncedVersion: Number.isInteger(p.lastSyncedVersion) && p.lastSyncedVersion >= 0 ? p.lastSyncedVersion : 0,
        lastSyncedAt: typeof p.lastSyncedAt === 'number' && Number.isFinite(p.lastSyncedAt) ? p.lastSyncedAt : 0,
        dirty: Boolean(p.dirty),
      };
    } catch {
      return { code: '', lastSyncedVersion: 0, lastSyncedAt: 0, dirty: false };
    }
  }

  function saveMeta() {
    try {
      window.localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta));
    } catch {
      // Ignore storage failures
    }
  }

  function normalizeCode(code) {
    return String(code || '').replace(/[\s-]+/g, '').trim().toUpperCase();
  }

  function formatDisplayCode(rawNorm) {
    const clean = normalizeCode(rawNorm);
    const groups = [];
    for (let i = 0; i < clean.length; i += 4) {
      groups.push(clean.slice(i, i + 4));
    }
    return groups.join('-');
  }

  function generateSyncCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (5 bits/char), no ambiguous O/0/I/1
    const bytes = new Uint8Array(32); // 160 bits entropy in readable 32-char code
    window.crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < bytes.length; i += 1) {
      out += alphabet[bytes[i] % 32];
    }
    return formatDisplayCode(out);
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i += 1) {
      bin += String.fromCharCode(arr[i]);
    }
    return window.btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = window.atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  async function sha256Hex(text) {
    const data = new TextEncoder().encode(text);
    const hashBuf = await window.crypto.subtle.digest('SHA-256', data);
    const bytes = new Uint8Array(hashBuf);
    let hex = '';
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  async function deriveAesKey(normalizedCode, saltBytes) {
    const keyMaterial = await window.crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(normalizedCode),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  function buildSafeSyncPayload(stateObj) {
    const clone = JSON.parse(JSON.stringify(stateObj));
    if (clone && clone.settings && typeof clone.settings === 'object') {
      clone.settings.telegramBotToken = '';
      clone.settings.telegramChatId = '';
    }
    return clone;
  }

  async function encryptState(normalizedCode, stateObj) {
    const salt = new Uint8Array(16);
    const iv = new Uint8Array(12);
    window.crypto.getRandomValues(salt);
    window.crypto.getRandomValues(iv);

    const key = await deriveAesKey(normalizedCode, salt);
    const plaintext = JSON.stringify(buildSafeSyncPayload(stateObj));
    const encoded = new TextEncoder().encode(plaintext);

    const cipherBuf = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      encoded
    );

    return {
      ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
      iv: bytesToBase64(iv),
      salt: bytesToBase64(salt),
    };
  }

  async function decryptState(normalizedCode, envelope) {
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const cipherBytes = base64ToBytes(envelope.ciphertext);
    const key = await deriveAesKey(normalizedCode, salt);
    const plainBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      cipherBytes
    );
    const text = new TextDecoder().decode(plainBuf);
    return JSON.parse(text);
  }

  function hasWebCrypto() {
    return Boolean(window.crypto && window.crypto.subtle && window.crypto.getRandomValues);
  }

  function getApiUrl(query = '') {
    return `${window.location.origin}${API_PATH}${query}`;
  }

  function isJsonResponse(res) {
    const ct = res.headers.get('Content-Type') || '';
    return ct.toLowerCase().includes('application/json');
  }

  async function probeAvailability() {
    if (window.location.protocol === 'file:' || !hasWebCrypto()) return false;
    if (!navigator.onLine) return false;
    try {
      const res = await fetch(getApiUrl('?probe=1'), {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!res.ok || !isJsonResponse(res)) return false;
      const body = await res.json();
      return Boolean(body && body.ok === true && body.service === 'sync');
    } catch {
      return false;
    }
  }

  function savePreSyncBackup(label, snapshot) {
    try {
      window.localStorage.setItem(
        PRE_SYNC_BACKUP_KEY,
        JSON.stringify({ savedAt: Date.now(), reason: label, data: snapshot })
      );
    } catch {
      // Best-effort local safety backup
    }
  }

  function formatStatusText() {
    if (!navigator.onLine) return 'Offline';
    if (pendingConflict) return 'Sync conflict — choose version';
    if (!meta.code) return 'Not connected';
    if (syncing) return 'Syncing…';
    if (lastErrorText) return lastErrorText;
    if (meta.lastSyncedAt > 0) {
      const d = new Date(meta.lastSyncedAt);
      const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return `Last synced ${timeStr}${meta.dirty ? ' (changes pending)' : ''}`;
    }
    return 'Connected — waiting for first sync';
  }

  function renderUI() {
    const section = $('settings-sync-section');
    if (!section) return;

    if (!available) {
      section.classList.add('is-hidden');
      return;
    }
    section.classList.remove('is-hidden');

    const statusEl = $('sync-status-text');
    if (statusEl) {
      statusEl.textContent = formatStatusText();
      statusEl.className = `text-xs tabular-nums ${
        !navigator.onLine || pendingConflict || lastErrorText ? 'text-amber-300' : 'text-slate-400'
      }`;
    }

    const setupBox = $('sync-setup-box');
    const connectedBox = $('sync-connected-box');
    const codeDisplay = $('sync-code-display');
    const resolveBtn = $('btn-sync-resolve-conflict');

    if (meta.code) {
      if (setupBox) setupBox.classList.add('is-hidden');
      if (connectedBox) connectedBox.classList.remove('is-hidden');
      if (codeDisplay) {
        codeDisplay.textContent = codeRevealed ? meta.code : '••••-••••-••••-••••';
      }
    } else {
      if (setupBox) setupBox.classList.remove('is-hidden');
      if (connectedBox) connectedBox.classList.add('is-hidden');
    }

    if (resolveBtn) {
      if (pendingConflict) resolveBtn.classList.remove('is-hidden');
      else resolveBtn.classList.add('is-hidden');
    }
  }

  function openConflictModal() {
    if (!pendingConflict) return;
    const api = API();
    const infoEl = $('sync-conflict-info');
    if (infoEl) {
      const cloudTime = pendingConflict.cloudUpdatedAt
        ? new Date(pendingConflict.cloudUpdatedAt).toLocaleString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : 'unknown time';
      infoEl.textContent = `Cloud version ${pendingConflict.cloudVersion} (saved ${cloudTime}) differs from this device's changes. A local backup is saved automatically before applying either choice.`;
    }
    if (api && typeof api.openModal === 'function') {
      api.openModal('modal-sync-conflict');
    }
  }

  async function applyCloudPayload(cloudState, cloudVersion) {
    const api = API();
    if (!api) return false;
    // Save local safety backup BEFORE overwriting
    savePreSyncBackup('use-cloud', buildSafeSyncPayload(api.getState()));

    if (typeof api.applySyncedState === 'function') {
      api.applySyncedState(cloudState);
    }
    meta.lastSyncedVersion = cloudVersion;
    meta.lastSyncedAt = Date.now();
    meta.dirty = false;
    pendingConflict = null;
    lastErrorText = '';
    saveMeta();
    renderUI();
    return true;
  }

  async function pushToCloud(forceBaseVersion = null) {
    const api = API();
    if (!available || !meta.code || !api || !navigator.onLine) return;

    const norm = normalizeCode(meta.code);
    if (norm.length < 16) return;

    const syncId = await sha256Hex(norm);
    const envelope = await encryptState(norm, api.getState());
    const baseVersion = forceBaseVersion !== null ? forceBaseVersion : meta.lastSyncedVersion;

    const payloadJson = JSON.stringify({
      ciphertext: envelope.ciphertext,
      iv: envelope.iv,
      salt: envelope.salt,
      baseVersion,
    });

    if (new TextEncoder().encode(payloadJson).byteLength > MAX_PAYLOAD_BYTES) {
      lastErrorText = 'Data exceeds 1 MB sync limit';
      api.showToast('Sync data exceeds 1 MB limit — export a local backup instead', 'warning');
      renderUI();
      return;
    }

    const res = await fetch(getApiUrl(), {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Sync-Id': syncId,
      },
      credentials: 'same-origin',
      cache: 'no-store',
      body: payloadJson,
    });

    if (!isJsonResponse(res)) {
      throw new Error('Sync server unavailable');
    }
    const body = await res.json();

    if (res.status === 409 && body && body.conflict) {
      let cloudState;
      try {
        cloudState = await decryptState(norm, body);
      } catch {
        lastErrorText = 'Wrong sync code or corrupted cloud data';
        api.showToast('Could not decrypt cloud data — check your sync code', 'error');
        renderUI();
        return;
      }
      pendingConflict = {
        cloudVersion: Number(body.version) || 0,
        cloudUpdatedAt: Number(body.updatedAt) || 0,
        cloudState,
      };
      renderUI();
      openConflictModal();
      return;
    }

    if (!res.ok) {
      throw new Error((body && body.error) || 'Sync upload failed');
    }

    meta.lastSyncedVersion = Number(body.version) || baseVersion + 1;
    meta.lastSyncedAt = Number(body.updatedAt) || Date.now();
    meta.dirty = false;
    pendingConflict = null;
    lastErrorText = '';
    saveMeta();
    renderUI();
  }

  async function syncNow({ forcePushIfMissing = false } = {}) {
    if (!available || !meta.code || syncing) {
      renderUI();
      return;
    }
    if (!navigator.onLine) {
      renderUI();
      return;
    }
    if (pendingConflict) {
      renderUI();
      return;
    }

    syncing = true;
    lastErrorText = '';
    renderUI();

    try {
      const norm = normalizeCode(meta.code);
      const syncId = await sha256Hex(norm);

      const res = await fetch(getApiUrl(), {
        method: 'GET',
        headers: { 'X-Sync-Id': syncId },
        credentials: 'same-origin',
        cache: 'no-store',
      });

      if (res.status === 404) {
        if (forcePushIfMissing || meta.dirty || meta.lastSyncedVersion === 0) {
          await pushToCloud(0);
        }
        return;
      }

      if (!res.ok || !isJsonResponse(res)) {
        throw new Error('Sync fetch failed');
      }

      const body = await res.json();
      const cloudVersion = Number(body.version) || 0;

      if (cloudVersion > meta.lastSyncedVersion) {
        let cloudState;
        try {
          cloudState = await decryptState(norm, body);
        } catch {
          lastErrorText = 'Could not decrypt cloud data';
          API().showToast('Could not decrypt cloud data — check your sync code', 'error');
          return;
        }

        if (meta.dirty && meta.lastSyncedVersion > 0) {
          // Both devices changed -> ask user, never overwrite silently
          pendingConflict = {
            cloudVersion,
            cloudUpdatedAt: Number(body.updatedAt) || 0,
            cloudState,
          };
          openConflictModal();
          return;
        }

        await applyCloudPayload(cloudState, cloudVersion);
      } else if (meta.dirty) {
        await pushToCloud(cloudVersion);
      } else if (meta.lastSyncedAt === 0 && cloudVersion > 0) {
        meta.lastSyncedAt = Number(body.updatedAt) || Date.now();
        saveMeta();
      }
    } catch {
      lastErrorText = navigator.onLine ? 'Sync error — will retry' : 'Offline';
    } finally {
      syncing = false;
      renderUI();
    }
  }

  function schedulePush() {
    if (!available || !meta.code) return;
    meta.dirty = true;
    saveMeta();
    renderUI();
    if (pushTimer) window.clearTimeout(pushTimer);
    pushTimer = window.setTimeout(() => {
      pushTimer = null;
      if (document.visibilityState === 'visible') {
        syncNow();
      }
    }, DEBOUNCE_PUSH_MS);
  }

  function bindEvents() {
    const api = API();
    const createBtn = $('btn-sync-create');
    const connectBtn = $('btn-sync-connect');
    const inputCode = $('input-sync-code');
    const copyBtn = $('btn-sync-copy-code');
    const toggleBtn = $('btn-sync-toggle-code');
    const nowBtn = $('btn-sync-now');
    const disconnectBtn = $('btn-sync-disconnect');
    const resolveBtn = $('btn-sync-resolve-conflict');
    const useCloudBtn = $('btn-sync-use-cloud');
    const keepLocalBtn = $('btn-sync-keep-local');

    if (createBtn) {
      createBtn.addEventListener('click', async () => {
        if (!hasWebCrypto()) {
          api.showToast('Browser does not support encrypted sync', 'error');
          return;
        }
        meta = {
          code: generateSyncCode(),
          lastSyncedVersion: 0,
          lastSyncedAt: 0,
          dirty: true,
        };
        codeRevealed = true;
        saveMeta();
        renderUI();
        api.showToast('Sync code created — copy it to your other device', 'success');
        await syncNow({ forcePushIfMissing: true });
      });
    }

    if (connectBtn && inputCode) {
      connectBtn.addEventListener('click', async () => {
        const norm = normalizeCode(inputCode.value);
        if (norm.length < 16) {
          api.showToast('Enter a valid sync code (at least 16 characters)', 'warning');
          inputCode.focus();
          return;
        }
        meta = {
          code: formatDisplayCode(norm),
          lastSyncedVersion: 0,
          lastSyncedAt: 0,
          dirty: false,
        };
        inputCode.value = '';
        codeRevealed = false;
        saveMeta();
        renderUI();
        api.showToast('Sync code saved — checking cloud…', 'success');
        await syncNow({ forcePushIfMissing: true });
      });
    }

    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        if (!meta.code) return;
        api.copyText(meta.code, 'Sync code copied');
      });
    }

    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        codeRevealed = !codeRevealed;
        toggleBtn.textContent = codeRevealed ? 'Hide' : 'Show';
        renderUI();
      });
    }

    if (nowBtn) {
      nowBtn.addEventListener('click', () => syncNow({ forcePushIfMissing: true }));
    }

    if (disconnectBtn) {
      disconnectBtn.addEventListener('click', () => {
        api.openConfirm({
          title: 'Disconnect sync?',
          message: 'Your local data stays safely on this device. Cloud sync stops until you enter the sync code again.',
          confirmLabel: 'Disconnect',
          onConfirm: () => {
            if (pushTimer) window.clearTimeout(pushTimer);
            pushTimer = null;
            pendingConflict = null;
            lastErrorText = '';
            meta = { code: '', lastSyncedVersion: 0, lastSyncedAt: 0, dirty: false };
            saveMeta();
            renderUI();
            api.showToast('Sync disconnected');
          },
        });
      });
    }

    if (resolveBtn) {
      resolveBtn.addEventListener('click', openConflictModal);
    }

    if (useCloudBtn) {
      useCloudBtn.addEventListener('click', async () => {
        if (!pendingConflict) {
          api.closeModal('modal-sync-conflict');
          return;
        }
        const { cloudState, cloudVersion } = pendingConflict;
        api.closeModal('modal-sync-conflict');
        await applyCloudPayload(cloudState, cloudVersion);
        api.showToast('Cloud data applied (local backup saved)', 'success');
      });
    }

    if (keepLocalBtn) {
      keepLocalBtn.addEventListener('click', async () => {
        if (!pendingConflict) {
          api.closeModal('modal-sync-conflict');
          return;
        }
        const targetBase = pendingConflict.cloudVersion;
        // Save a local backup before pushing over the cloud version
        savePreSyncBackup('keep-local', buildSafeSyncPayload(api.getState()));
        pendingConflict = null;
        api.closeModal('modal-sync-conflict');
        try {
          syncing = true;
          renderUI();
          await pushToCloud(targetBase);
          api.showToast('Kept this device (local backup saved)', 'success');
        } catch {
          lastErrorText = 'Sync failed — will retry';
          api.showToast('Could not upload local data — will retry', 'error');
        } finally {
          syncing = false;
          renderUI();
        }
      });
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && available && meta.code) {
        syncNow();
      }
    });

    window.addEventListener('online', () => {
      renderUI();
      if (available && meta.code) {
        syncNow();
      }
    });

    window.addEventListener('offline', () => {
      renderUI();
    });
  }

  async function init() {
    if (initialized) return;
    initialized = true;
    bindEvents();

    available = await probeAvailability();
    renderUI();

    if (!available) return;

    if (meta.code) {
      await syncNow();
    }

    if (pollTimer) window.clearInterval(pollTimer);
    pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && available && meta.code && navigator.onLine) {
        syncNow();
      }
    }, POLL_INTERVAL_MS);
  }

  window.SyncModule = {
    init,
    schedulePush,
    syncNow,
    isAvailable: () => available,
    getStatusText: formatStatusText,
  };
})();
