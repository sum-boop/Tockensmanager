/**
 * AI Master Dashboard — Tab Alerts Background Service Worker (Manifest V3)
 */
importScripts('sites.js');

const STORAGE_KEY = 'ai_ext_state_v1';
const BRIDGE_SCRIPT_ID = 'ai-dashboard-bridge';

function createDefaultState() {
  return {
    appOrigin: '',
    snapshot: { tools: [], accounts: [], updatedAt: 0 },
    currentBySite: {}, // siteHost -> accountId
    notifiedKeys: {}, // `${siteHost}:${accountId}:${resetStamp}` -> epoch ms
    autoCountEnabled: true,
    pendingUsageEvents: [], // bounded queue of numeric-only estimated events
    todayAutoStats: {}, // siteHost -> { date: 'YYYY-MM-DD', requests, estTokens }
  };
}

async function getExtState() {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  const raw = res[STORAGE_KEY];
  if (!raw || typeof raw !== 'object') return createDefaultState();
  return {
    appOrigin: typeof raw.appOrigin === 'string' ? raw.appOrigin : '',
    snapshot:
      raw.snapshot && Array.isArray(raw.snapshot.tools) && Array.isArray(raw.snapshot.accounts)
        ? raw.snapshot
        : { tools: [], accounts: [], updatedAt: 0 },
    currentBySite: raw.currentBySite && typeof raw.currentBySite === 'object' ? raw.currentBySite : {},
    notifiedKeys: raw.notifiedKeys && typeof raw.notifiedKeys === 'object' ? raw.notifiedKeys : {},
    autoCountEnabled: raw.autoCountEnabled !== false,
    pendingUsageEvents: Array.isArray(raw.pendingUsageEvents) ? raw.pendingUsageEvents.slice(-200) : [],
    todayAutoStats: raw.todayAutoStats && typeof raw.todayAutoStats === 'object' ? raw.todayAutoStats : {},
  };
}

async function setExtState(next) {
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
}

async function registerBridgeForOrigin(origin) {
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [BRIDGE_SCRIPT_ID] });
    if (existing && existing.length > 0) {
      await chrome.scripting.unregisterContentScripts({ ids: [BRIDGE_SCRIPT_ID] });
    }
  } catch {
    // Ignore if none registered
  }

  if (!origin) return;

  try {
    const matchPattern = `${origin}/*`;
    const allowed = await chrome.permissions.contains({ origins: [matchPattern] });
    if (!allowed) return;

    await chrome.scripting.registerContentScripts([
      {
        id: BRIDGE_SCRIPT_ID,
        matches: [matchPattern],
        js: ['app-bridge.js'],
        runAt: 'document_idle',
        world: 'ISOLATED',
        persistAcrossSessions: true,
      },
    ]);
  } catch {
    // Ignore registration error
  }
}

function getAccountsForSite(snapshot, siteHost) {
  const matchingToolIds = new Set();
  const toolById = new Map();
  (snapshot.tools || []).forEach((t) => {
    toolById.set(t.id, t);
    const s = getSiteByUrl(t.launchUrl);
    if (s && s.host === siteHost) {
      matchingToolIds.add(t.id);
    }
  });
  const accounts = (snapshot.accounts || []).filter((a) => matchingToolIds.has(a.toolId));
  return { accounts, toolById, matchingToolIds };
}

function isAccountLimited(account, nowMs = Date.now()) {
  if (!account) return false;
  if (typeof account.limitedUntil === 'number' && account.limitedUntil > nowMs) return true;
  if (account.quotaTotal > 0 && account.quotaUsed >= account.quotaTotal) {
    if (!account.resetAt || account.resetAt > nowMs) return true;
  }
  return false;
}

function getAccountRemaining(account) {
  if (!account || !account.quotaTotal || account.quotaTotal <= 0) return Infinity;
  return Math.max(0, account.quotaTotal - account.quotaUsed);
}

function pickBestNextAccount(accounts, excludeId, nowMs = Date.now()) {
  const ready = accounts.filter((a) => a.id !== excludeId && !isAccountLimited(a, nowMs));
  if (ready.length === 0) return null;
  ready.sort((a, b) => {
    const remA = getAccountRemaining(a);
    const remB = getAccountRemaining(b);
    if (remA !== remB) {
      if (remA === Infinity) return -1;
      if (remB === Infinity) return 1;
      return remB - remA;
    }
    if (Boolean(a.starred) !== Boolean(b.starred)) return a.starred ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
  return ready[0];
}

function pruneOldNotifiedKeys(notifiedKeys, nowMs = Date.now()) {
  const maxAge = 7 * 24 * 60 * 60 * 1000;
  const cleaned = {};
  Object.keys(notifiedKeys || {}).forEach((k) => {
    const ts = Number(notifiedKeys[k]);
    if (Number.isFinite(ts) && nowMs - ts < maxAge) {
      cleaned[k] = ts;
    }
  });
  return cleaned;
}

async function checkTabForLimitAlert(tabUrl) {
  const site = getSiteByUrl(tabUrl);
  if (!site) return;

  const state = await getExtState();
  const { accounts, toolById } = getAccountsForSite(state.snapshot, site.host);
  if (accounts.length === 0) return;

  const nowMs = Date.now();
  let currentId = state.currentBySite[site.host] || '';
  if (!currentId) {
    // Fall back to app's activeAccountId for the tool
    for (const a of accounts) {
      const tool = toolById.get(a.toolId);
      if (tool && tool.activeAccountId) {
        currentId = tool.activeAccountId;
        break;
      }
    }
  }
  const current = accounts.find((a) => a.id === currentId) || null;
  if (!current || !isAccountLimited(current, nowMs)) return;

  const resetStamp =
    typeof current.limitedUntil === 'number' && current.limitedUntil > nowMs
      ? current.limitedUntil
      : current.resetAt && current.resetAt > nowMs
        ? current.resetAt
        : 'quota_full';

  const notifyKey = `${site.host}:${current.id}:${resetStamp}`;
  if (state.notifiedKeys[notifyKey]) return;

  const next = pickBestNextAccount(accounts, current.id, nowMs);
  const message = next
    ? `${current.label} limit is over. Use ${next.label}.`
    : `${current.label} limit is over. No other ready account.`;

  chrome.notifications.create(`limit-${site.host}-${Date.now()}`, {
    type: 'basic',
    iconUrl: 'icons/icon-192.png',
    title: 'AI Master Dashboard',
    message,
    priority: 1,
  });

  state.notifiedKeys = pruneOldNotifiedKeys(state.notifiedKeys, nowMs);
  state.notifiedKeys[notifyKey] = nowMs;
  await setExtState(state);
}

chrome.runtime.onInstalled.addListener(async () => {
  const state = await getExtState();
  if (state.appOrigin) {
    await registerBridgeForOrigin(state.appOrigin);
  }
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await getExtState();
  if (state.appOrigin) {
    await registerBridgeForOrigin(state.appOrigin);
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const targetUrl = changeInfo.url || (changeInfo.status === 'complete' ? tab.url : '');
  if (targetUrl) {
    checkTabForLimitAlert(targetUrl);
  }
});

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    if (tab && tab.url) {
      checkTabForLimitAlert(tab.url);
    }
  } catch {
    // Ignore inaccessible tabs
  }
});

function isSenderFromAllowedApp(sender, appOrigin) {
  if (!appOrigin || !sender) return false;
  if (sender.origin && sender.origin === appOrigin) return true;
  if (sender.url) {
    try {
      return new URL(sender.url).origin === appOrigin;
    } catch {
      return false;
    }
  }
  return false;
}

function getLocalDateKey(ms = Date.now()) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isSenderFromAllowedSite(sender, allowedHost) {
  if (!sender || !allowedHost) return false;
  const candidate = sender.origin || sender.url || '';
  if (!candidate) return false;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === allowedHost;
  } catch {
    return false;
  }
}

function resolveCurrentAccountId(state, siteHost) {
  const { accounts, toolById } = getAccountsForSite(state.snapshot, siteHost);
  if (accounts.length === 0) return '';
  const chosen = state.currentBySite[siteHost];
  if (chosen && accounts.some((a) => a.id === chosen)) return chosen;
  for (const a of accounts) {
    const tool = toolById.get(a.toolId);
    if (tool && tool.activeAccountId && accounts.some((x) => x.id === tool.activeAccountId)) {
      return tool.activeAccountId;
    }
  }
  return accounts[0].id;
}

async function flushPendingUsageToAppTabs(state) {
  if (!state.appOrigin || !Array.isArray(state.pendingUsageEvents) || state.pendingUsageEvents.length === 0) {
    return;
  }
  try {
    const tabs = await chrome.tabs.query({ url: `${state.appOrigin}/*` });
    if (!tabs || tabs.length === 0) return;
    tabs.forEach((t) => {
      chrome.tabs.sendMessage(
        t.id,
        { type: 'AUTO_USAGE_BATCH', events: state.pendingUsageEvents },
        () => void chrome.runtime.lastError
      );
    });
  } catch {
    // Dashboard tab not available right now; keep events queued
  }
}

function makeAutoEventId(ts) {
  const rand = Math.random().toString(36).slice(2, 10);
  return `auto_${Math.floor(ts)}_${rand}`;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  (async () => {
    const state = await getExtState();

    // Auto-usage events strictly from autoCount-enabled AI site relays (Step 4: Qwen, Step 5: ChatGPT)
    if (msg.type === 'AUTO_USAGE_EVENT') {
      if (!state.autoCountEnabled) {
        sendResponse({ ok: true, ignored: 'disabled' });
        return;
      }
      const p = msg.payload;
      const siteHost = p && typeof p === 'object' && typeof p.siteHost === 'string' ? p.siteHost.trim().toLowerCase() : '';
      const allowedSite = SUPPORTED_AI_SITES.find((s) => s.autoCount && s.host === siteHost);
      if (!allowedSite || !sender.tab || !isSenderFromAllowedSite(sender, siteHost)) {
        sendResponse({ ok: false, error: 'Unauthorized site' });
        return;
      }
      const requests = typeof p.requests === 'number' && Number.isFinite(p.requests) ? Math.min(1, Math.max(0, Math.floor(p.requests))) : 0;
      const estTokens = typeof p.estTokens === 'number' && Number.isFinite(p.estTokens) ? Math.min(500000, Math.max(0, Math.floor(p.estTokens))) : 0;
      const rateLimited = Boolean(p.rateLimited);
      const retryAfterSec =
        typeof p.retryAfterSec === 'number' && Number.isFinite(p.retryAfterSec) && p.retryAfterSec > 0
          ? Math.min(86400, Math.max(1, Math.floor(p.retryAfterSec)))
          : null;
      const ts = typeof p.ts === 'number' && Number.isFinite(p.ts) && p.ts > 0 ? Math.floor(p.ts) : Date.now();
      if (!requests && !rateLimited) {
        sendResponse({ ok: true, ignored: 'empty' });
        return;
      }

      const accountId = resolveCurrentAccountId(state, siteHost);
      const todayKey = getLocalDateKey(ts);
      const prevStats = state.todayAutoStats[siteHost];
      const nextStats =
        prevStats && prevStats.date === todayKey
          ? { date: todayKey, requests: prevStats.requests + requests, estTokens: prevStats.estTokens + estTokens }
          : { date: todayKey, requests, estTokens };
      state.todayAutoStats[siteHost] = nextStats;

      const eventItem = {
        id: makeAutoEventId(ts),
        siteHost,
        accountId,
        requests,
        estTokens,
        rateLimited,
        retryAfterSec,
        ts,
      };
      state.pendingUsageEvents = [...state.pendingUsageEvents, eventItem].slice(-200);
      await setExtState(state);

      // Immediately alert if rate-limited and another ready account exists
      if (rateLimited && accountId) {
        const { accounts } = getAccountsForSite(state.snapshot, siteHost);
        const current = accounts.find((a) => a.id === accountId);
        const next = pickBestNextAccount(accounts, accountId, Date.now());
        if (current) {
          const until = ts + Math.max(60, retryAfterSec || 3600) * 1000;
          current.limitedUntil = Math.max(current.limitedUntil || 0, until);
          const notifyKey = `${siteHost}:${current.id}:${current.limitedUntil}`;
          if (!state.notifiedKeys[notifyKey]) {
            const alertMsg = next
              ? `${current.label} limit is over. Use ${next.label}.`
              : `${current.label} limit is over. No other ready account.`;
            chrome.notifications.create(`limit-${siteHost}-${Date.now()}`, {
              type: 'basic',
              iconUrl: 'icons/icon-192.png',
              title: 'AI Master Dashboard',
              message: alertMsg,
              priority: 1,
            });
            state.notifiedKeys = pruneOldNotifiedKeys(state.notifiedKeys, Date.now());
            state.notifiedKeys[notifyKey] = Date.now();
            await setExtState(state);
          }
        }
      }

      await flushPendingUsageToAppTabs(state);
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'ACK_AUTO_USAGE') {
      if (!isSenderFromAllowedApp(sender, state.appOrigin)) {
        sendResponse({ ok: false, error: 'Unauthorized origin' });
        return;
      }
      const ids = Array.isArray(msg.ids) ? new Set(msg.ids.filter((x) => typeof x === 'string')) : new Set();
      if (ids.size > 0) {
        state.pendingUsageEvents = state.pendingUsageEvents.filter((ev) => !ids.has(ev.id));
        await setExtState(state);
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'SYNC_SNAPSHOT') {
      if (!isSenderFromAllowedApp(sender, state.appOrigin)) {
        sendResponse({ ok: false, error: 'Unauthorized origin' });
        return;
      }
      if (!msg.payload || !Array.isArray(msg.payload.tools) || !Array.isArray(msg.payload.accounts)) {
        sendResponse({ ok: false, error: 'Invalid snapshot' });
        return;
      }
      state.snapshot = msg.payload;

      // Sync activeAccountId into currentBySite when not yet chosen locally
      SUPPORTED_AI_SITES.forEach((site) => {
        const { accounts, toolById } = getAccountsForSite(state.snapshot, site.host);
        const existingId = state.currentBySite[site.host];
        if (!existingId || !accounts.some((a) => a.id === existingId)) {
          for (const a of accounts) {
            const tool = toolById.get(a.toolId);
            if (tool && tool.activeAccountId && accounts.some((x) => x.id === tool.activeAccountId)) {
              state.currentBySite[site.host] = tool.activeAccountId;
              break;
            }
          }
        }
      });

      await setExtState(state);
      await flushPendingUsageToAppTabs(state);
      sendResponse({ ok: true });
      return;
    }

    // Internal extension UI messages only (popup / options) — sender.tab must be absent
    if (sender.tab) {
      sendResponse({ ok: false, error: 'Forbidden' });
      return;
    }

    if (msg.type === 'GET_STATE') {
      sendResponse({ ok: true, state });
      return;
    }

    if (msg.type === 'SET_CURRENT_ACCOUNT') {
      const { siteHost, accountId } = msg;
      const validSite = SUPPORTED_AI_SITES.find((s) => s.host === siteHost);
      if (!validSite || typeof accountId !== 'string') {
        sendResponse({ ok: false, error: 'Invalid site or account' });
        return;
      }
      state.currentBySite[siteHost] = accountId;
      await setExtState(state);

      // Push change back to open app tab so slot.activeAccountId stays synced
      const { accounts } = getAccountsForSite(state.snapshot, siteHost);
      const chosen = accounts.find((a) => a.id === accountId);
      if (chosen && state.appOrigin) {
        try {
          const tabs = await chrome.tabs.query({ url: `${state.appOrigin}/*` });
          tabs.forEach((t) => {
            chrome.tabs.sendMessage(
              t.id,
              { type: 'SET_ACTIVE_ACCOUNT', toolId: chosen.toolId, accountId: chosen.id },
              () => void chrome.runtime.lastError
            );
          });
        } catch {
          // Ignore if no app tab open
        }
      }

      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'SET_APP_ORIGIN') {
      const origin = typeof msg.appOrigin === 'string' ? msg.appOrigin : '';
      state.appOrigin = origin;
      await setExtState(state);
      await registerBridgeForOrigin(origin);

      // Inject immediately into already-open tabs matching the granted origin
      if (origin) {
        try {
          const tabs = await chrome.tabs.query({ url: `${origin}/*` });
          for (const t of tabs) {
            try {
              await chrome.scripting.executeScript({
                target: { tabId: t.id },
                files: ['app-bridge.js'],
                world: 'ISOLATED',
              });
            } catch {
              // Ignore restricted tabs
            }
          }
        } catch {
          // Ignore query error
        }
      }

      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'SET_AUTO_COUNT') {
      state.autoCountEnabled = Boolean(msg.enabled);
      await setExtState(state);
      sendResponse({ ok: true, autoCountEnabled: state.autoCountEnabled });
      return;
    }

    sendResponse({ ok: false, error: 'Unknown message' });
  })();

  return true; // keep async response channel open
});
