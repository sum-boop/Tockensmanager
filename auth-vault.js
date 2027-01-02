/**
 * Per-User Authentication, Private Vault Isolation & Cloud Sync (auth-vault.js)
 * - Uses official Firebase Web Modular SDK (v11.4.0 CDN ESM) with explicit firestoreDatabaseId
 * - Google Sign-In via signInWithPopup (works smoothly in iframes, mobile & desktop)
 * - Provides Bearer ID tokens to server-side per-user isolated /api/vault/* & /api/mcp bridge
 * - Syncs private per-user profile & dashboard snapshot to Firestore (/users/{uid}/...)
 *   strictly enforced by hardened firestore.rules (isOwner(uid) + email_verified == true)
 */

import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js';

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
};

let app = null;
let auth = null;
let db = null;
let googleProvider = null;

const state = {
  ready: false,
  configured: false,
  user: null,
  syncing: false,
  lastSyncedAt: 0,
  error: '',
  errorCode: '',
  errorDomain: '',
};

const listeners = new Set();

function notify() {
  renderAccountWidgets();
  for (const fn of listeners) {
    try {
      fn({
        ready: state.ready,
        configured: state.configured,
        user: state.user,
        lastSyncedAt: state.lastSyncedAt,
        error: state.error,
        errorCode: state.errorCode,
        errorDomain: state.errorDomain,
      });
    } catch {
      // ignore listener error
    }
  }
}

function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid || null,
      email: auth?.currentUser?.email || null,
      emailVerified: auth?.currentUser?.emailVerified ?? null,
      isAnonymous: auth?.currentUser?.isAnonymous ?? null,
      tenantId: auth?.currentUser?.tenantId || null,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function toast(msg, type = 'info') {
  const api = window.AIDashboard;
  if (api && typeof api.showToast === 'function') api.showToast(msg, type);
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeAvatarUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol === 'https:') return u.href;
  } catch {
    return '';
  }
  return '';
}

async function testConnection() {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

async function upsertUserProfile(user) {
  if (!db || !user || !user.uid) return;
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const displayName = String(user.displayName || user.email?.split('@')[0] || 'User').slice(0, 80);
  const photoURL = safeAvatarUrl(user.photoURL || '').slice(0, 300);
  const email = String(user.email || '').slice(0, 160);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: user.uid,
        displayName,
        email,
        photoURL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        ref,
        {
          ownerId: user.uid,
          displayName,
          email,
          photoURL,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

function collectDashboardSnapshot() {
  const api = window.AIDashboard;
  const rawState = api && typeof api.getState === 'function' ? api.getState() : null;
  if (!rawState) return null;

  const slots = Array.isArray(rawState.slots)
    ? rawState.slots.slice(0, 40).map((s) => ({
        id: String(s.id || '').slice(0, 80),
        name: String(s.name || '').slice(0, 80),
        url: String(s.url || '').slice(0, 300),
        icon: String(s.icon || '').slice(0, 16),
        resetType: String(s.resetType || 'rolling').slice(0, 32),
        cooldownMinutes: Number(s.cooldownMinutes) || 0,
        lastHitAt: Number(s.lastHitAt) || 0,
        nextResetAt: Number(s.nextResetAt) || 0,
        notes: String(s.notes || '').slice(0, 400),
      }))
    : [];

  const tasks = Array.isArray(rawState.tasks)
    ? rawState.tasks.slice(0, 80).map((t) => ({
        id: String(t.id || '').slice(0, 80),
        title: String(t.title || '').slice(0, 160),
        prompt: String(t.prompt || '').slice(0, 2000),
        status: String(t.status || 'active').slice(0, 32),
        updatedAt: Number(t.updatedAt) || 0,
      }))
    : [];

  const theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const lang = String(rawState.settings?.language || 'en').slice(0, 16);

  return {
    slots,
    tasks,
    preferences: { theme, lang },
  };
}

async function syncDashboardToCloud({ silent = false } = {}) {
  if (!db || !state.user?.uid) return false;
  if (state.syncing) return false;
  const payload = collectDashboardSnapshot();
  if (!payload) return false;

  const uid = state.user.uid;
  const path = `users/${uid}/snapshots/dashboard`;
  const ref = doc(db, 'users', uid, 'snapshots', 'dashboard');

  state.syncing = true;
  renderAccountWidgets();
  try {
    const existing = await getDoc(ref);
    const docData = {
      ownerId: uid,
      slotsCount: payload.slots.length,
      tasksCount: payload.tasks.length,
      slots: payload.slots,
      tasks: payload.tasks,
      preferences: payload.preferences,
      updatedAt: serverTimestamp(),
      ...(existing.exists() ? {} : { createdAt: serverTimestamp() }),
    };
    await setDoc(ref, docData, existing.exists() ? { merge: true } : undefined);
    state.lastSyncedAt = Date.now();
    if (!silent) toast('Private cloud backup saved!', 'success');
    notify();
    return true;
  } catch (error) {
    if (!silent) toast('Cloud sync failed — check connection', 'error');
    try {
      handleFirestoreError(error, OperationType.WRITE, path);
    } catch {
      // already logged structured error
    }
    return false;
  } finally {
    state.syncing = false;
    renderAccountWidgets();
  }
}

async function loadDashboardFromCloud({ apply = false } = {}) {
  if (!db || !state.user?.uid) return null;
  const uid = state.user.uid;
  const path = `users/${uid}/snapshots/dashboard`;
  const ref = doc(db, 'users', uid, 'snapshots', 'dashboard');

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data();
    if (apply && window.AIDashboard && typeof window.AIDashboard.getState === 'function') {
      const api = window.AIDashboard;
      const current = api.getState();
      if (current && Array.isArray(data.slots) && data.slots.length > 0) {
        current.slots = data.slots;
      }
      if (current && Array.isArray(data.tasks) && data.tasks.length > 0) {
        current.tasks = data.tasks;
      }
      if (typeof api.saveState === 'function') api.saveState();
      if (typeof api.notifyDataChanged === 'function') api.notifyDataChanged();
      toast('Restored your private cloud backup!', 'success');
    }
    return data;
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.GET, path);
    } catch {
      // already logged structured error
    }
    return null;
  }
}

async function signInWithGoogle() {
  if (!auth || !googleProvider) {
    toast('Account login is still loading, try again in a second.', 'warning');
    return null;
  }
  state.error = '';
  state.errorCode = '';
  state.errorDomain = '';
  try {
    const cred = await signInWithPopup(auth, googleProvider);
    if (cred?.user) {
      toast(`Welcome, ${cred.user.displayName || cred.user.email || 'User'}! Private vault unlocked.`, 'success');
    }
    return cred?.user || null;
  } catch (error) {
    const code = error?.code || '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return null;
    }
    state.errorCode = code;
    state.errorDomain = code === 'auth/unauthorized-domain' ? window.location.hostname : '';
    state.error = code === 'auth/popup-blocked'
      ? 'Popup blocked — allow popups for this site and tap Sign in again.'
      : code === 'auth/unauthorized-domain'
        ? `This domain is not yet allowed in Firebase Auth: ${window.location.hostname}`
        : `${code ? `${code}: ` : ''}${error?.message || 'Sign-in failed'}`;
    toast(state.error, 'error');
    notify();
    return null;
  }
}

async function signOutUser() {
  try {
    // Also cleanly clear any browser-bound GitHub OAuth session on sign out
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    if (auth) await signOut(auth);
    state.user = null;
    state.lastSyncedAt = 0;
    toast('Signed out — your private vault is locked.', 'info');
    notify();
  } catch (error) {
    toast(error?.message || 'Could not sign out', 'error');
  }
}

async function getIdToken(forceRefresh = false) {
  if (!auth?.currentUser) return '';
  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return '';
  }
}

async function getAuthHeaders(extra = {}) {
  const token = await getIdToken(false);
  const headers = { ...extra };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function renderAccountWidgets() {
  const sidebarEl = document.getElementById('sidebar-account-slot');
  if (sidebarEl) {
    if (state.user) {
      const avatar = safeAvatarUrl(state.user.photoURL || '');
      const label = state.user.displayName || state.user.email || 'Account';
      const initial = String(label).charAt(0).toUpperCase();
      sidebarEl.innerHTML = `
        <div class="auth-account-card">
          <div class="flex items-center gap-2 min-w-0">
            ${avatar
              ? `<img src="${esc(avatar)}" alt="" class="auth-avatar" referrerpolicy="no-referrer" />`
              : `<span class="auth-avatar auth-avatar-fallback" aria-hidden="true">${esc(initial)}</span>`}
            <div class="min-w-0 flex-1 ds-sidebar-label">
              <div class="text-xs font-semibold truncate" style="color:var(--color-text)">${esc(label)}</div>
              <div class="text-[11px] truncate" style="color:var(--color-text-muted)">Private Vault Active</div>
            </div>
          </div>
          <div class="flex gap-1.5 ds-sidebar-label">
            <button id="auth-sync-btn" type="button" class="ds-btn ds-btn-secondary ds-btn-sm flex-1 text-[11px]" ${state.syncing ? 'disabled' : ''}>${state.syncing ? 'Syncing…' : 'Sync'}</button>
            <button id="auth-signout-btn" type="button" class="ds-btn ds-btn-ghost ds-btn-sm text-[11px]">Sign out</button>
          </div>
        </div>
      `;
      sidebarEl.querySelector('#auth-sync-btn')?.addEventListener('click', () => syncDashboardToCloud());
      sidebarEl.querySelector('#auth-signout-btn')?.addEventListener('click', signOutUser);
    } else {
      const domainNotice = state.errorDomain
        ? `<div class="mt-1.5 space-y-1 ds-sidebar-label">
             <div class="text-[11px] text-rose-400 break-all">Unauthorized: <strong>${esc(state.errorDomain)}</strong></div>
             <button id="auth-copy-domain-sidebar" type="button" class="ds-btn ds-btn-secondary ds-btn-sm w-full justify-center text-[11px]">Copy domain</button>
           </div>`
        : state.error
          ? `<div class="mt-1.5 text-[11px] text-rose-400 break-words ds-sidebar-label">${esc(state.error)}</div>`
          : '';
      sidebarEl.innerHTML = `
        <button id="auth-signin-sidebar" type="button" class="ds-btn ds-btn-primary w-full justify-center text-xs" ${!state.configured ? 'disabled' : ''}>
          <span class="ds-sidebar-label">${state.ready ? 'Sign in with Google' : 'Loading…'}</span>
        </button>
        ${domainNotice}
      `;
      sidebarEl.querySelector('#auth-signin-sidebar')?.addEventListener('click', signInWithGoogle);
      sidebarEl.querySelector('#auth-copy-domain-sidebar')?.addEventListener('click', () => {
        const api = window.AIDashboard;
        if (api && typeof api.copyText === 'function') api.copyText(state.errorDomain, 'Domain copied');
      });
    }
  }
}

async function init() {
  if (window.location.protocol === 'file:') {
    state.ready = true;
    notify();
    return;
  }
  try {
    const res = await fetch('./firebase-applet-config.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('Firebase config unavailable');
    const cfg = await res.json();
    if (!cfg?.projectId || cfg.projectId === 'remixed-project-id' || !cfg.firestoreDatabaseId) {
      throw new Error('Firebase config contains placeholder values');
    }
    app = getApps().length ? getApp() : initializeApp(cfg);
    auth = getAuth(app);
    db = getFirestore(app, cfg.firestoreDatabaseId);
    googleProvider = new GoogleAuthProvider();
    googleProvider.setCustomParameters({ prompt: 'select_account' });
    state.configured = true;

    testConnection();

    onAuthStateChanged(auth, async (user) => {
      state.user = user || null;
      state.ready = true;
      notify();
      if (user) {
        try {
          await upsertUserProfile(user);
        } catch {
          // structured error already logged
        }
      }
    });
  } catch (err) {
    console.warn('[AuthVault] Disabled:', err?.message || err);
    state.ready = true;
    state.configured = false;
    notify();
  }
}

window.AuthVault = {
  isReady: () => state.ready,
  isConfigured: () => state.configured,
  isSignedIn: () => Boolean(state.user),
  getUser: () => state.user,
  getError: () => state.error,
  getErrorCode: () => state.errorCode,
  getErrorDomain: () => state.errorDomain,
  signInWithGoogle,
  signOutUser,
  getIdToken,
  getAuthHeaders,
  syncDashboardToCloud,
  loadDashboardFromCloud,
  onAuthChange: (fn) => {
    if (typeof fn === 'function') listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

window.dispatchEvent(new CustomEvent('authvault:ready'));
init();
