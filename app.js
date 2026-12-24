/**
 * AI Master Dashboard
 * Mobile-first vanilla JS PWA to manage AI tool cooldowns, queued prompts,
 * and launch shortcuts. Zero build step, zero external JS dependencies.
 *
 * Works both on GitHub Pages (any subpath) and when opened directly via file://
 */

(() => {
  'use strict';

  /* ------------------------------------------------------------------------ */
  /* Constants & Defaults                                                     */
  /* ------------------------------------------------------------------------ */

  const STORAGE_KEY_V1 = 'ai_dashboard_v1';
  const STORAGE_KEY = 'ai_dashboard_v2';
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // UTC+5:30 (IST has no DST)

  const TASK_TYPES = ['coding', 'writing', 'reasoning', 'vision', 'long_context', 'fast_chat'];
  const TASK_TYPE_LABELS = {
    coding: 'Coding',
    writing: 'Writing',
    reasoning: 'Reasoning',
    vision: 'Vision',
    long_context: 'Long Context',
    fast_chat: 'Fast Chat',
  };
  const VALID_TABS = ['dashboard', 'pools', 'log', 'router', 'chains', 'settings'];
  const MODAL_IDS = [
    'modal-detail',
    'modal-hit-limit',
    'modal-slot-form',
    'modal-pool-form',
    'modal-chain-form',
    'modal-confirm',
  ];

  const DEFAULT_SLOTS = [
    {
      id: 'gemini',
      name: 'Gemini',
      emoji: '✨',
      launchUrl: 'https://gemini.google.com',
      resetRule: 'rolling_5h',
      status: 'ready',
      resetAt: null,
      startedAt: null,
      queuedTasks: [],
      verifiedCount: 0,
    },
    {
      id: 'claude',
      name: 'Claude',
      emoji: '🧠',
      launchUrl: 'https://claude.ai',
      resetRule: 'rolling_5h',
      status: 'ready',
      resetAt: null,
      startedAt: null,
      queuedTasks: [],
      verifiedCount: 0,
    },
    {
      id: 'grok',
      name: 'Grok',
      emoji: '⚡',
      launchUrl: 'https://grok.com',
      resetRule: 'rolling_5h',
      status: 'ready',
      resetAt: null,
      startedAt: null,
      queuedTasks: [],
      verifiedCount: 0,
    },
    {
      id: 'ai-studio',
      name: 'AI Studio',
      emoji: '🎨',
      launchUrl: 'https://aistudio.google.com',
      resetRule: 'daily_utc',
      status: 'ready',
      resetAt: null,
      startedAt: null,
      queuedTasks: [],
      verifiedCount: 0,
    },
  ];

  const DEFAULT_STATE = {
    version: 2,
    slots: DEFAULT_SLOTS.map((s) => ({ ...s, queuedTasks: [] })),
    pools: [],
    usageLog: [],
    fallbackChains: [],
    settings: {
      notificationsEnabled: true,
      telegramBotToken: '',
      telegramChatId: '',
    },
  };

  /* ------------------------------------------------------------------------ */
  /* App Runtime State                                                        */
  /* ------------------------------------------------------------------------ */

  let storageAvailable = true;
  let migratedFromV1 = false;
  let state = loadState();
  let activeTab = getTabFromHash();
  let activeFilter = 'all'; // 'all' | 'ready' | 'cooldown' | 'queued'
  let activeDetailSlotId = null;
  let hitLimitSlotId = null;
  let hitLimitPreset = '300'; // '300' | '360' | '1440' | 'daily_utc' | 'daily_ist' | 'custom'
  let hitLimitType = 'cooldown'; // 'cooldown' | 'exhausted'
  let editingSlotId = null;
  let confirmCallback = null;
  let deferredInstallPrompt = null;
  let tickIntervalId = null;

  /* ------------------------------------------------------------------------ */
  /* DOM Helpers                                                              */
  /* ------------------------------------------------------------------------ */

  const $ = (id) => document.getElementById(id);

  function showEl(el) {
    if (!el) return;
    el.classList.remove('hidden', 'is-hidden');
  }

  function hideEl(el) {
    if (!el) return;
    el.classList.add('is-hidden');
  }

  function isVisible(el) {
    return el && !el.classList.contains('is-hidden');
  }

  /** Creates a DOM element safely with optional className and textContent. */
  function createEl(tag, className = '', text = null) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== null) el.textContent = text;
    return el;
  }

  /** Validates that a URL is safe http/https. Returns normalized href or null. */
  function getSafeUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
      return null;
    } catch {
      return null;
    }
  }

  /** Generates a URL-safe unique ID with optional prefix. */
  function generateId(prefix = 'id') {
    const slug = String(prefix || 'id')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 20);
    const suffix = Math.random().toString(36).slice(2, 8);
    return `${slug || 'id'}_${suffix}`;
  }

  /** Formats large token counts cleanly (e.g. 1200 -> 1.2k, 1000000 -> 1M). */
  function formatCompactNumber(num) {
    const n = Number(num) || 0;
    const abs = Math.abs(n);
    if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(abs % 1_000_000 === 0 ? 0 : 1)}M`;
    if (abs >= 1_000) return `${(n / 1_000).toFixed(abs % 1_000 === 0 ? 0 : 1)}k`;
    return String(Math.round(n));
  }

  function getTabFromHash() {
    const hash = (window.location.hash || '').replace(/^#/, '').toLowerCase().trim();
    return VALID_TABS.includes(hash) ? hash : 'dashboard';
  }

  /* ------------------------------------------------------------------------ */
  /* Persistence (localStorage with graceful in-memory fallback)              */
  /* ------------------------------------------------------------------------ */

  function sanitizeSlot(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 40) : 'Untitled';
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId(name);
    const emoji = typeof raw.emoji === 'string' && raw.emoji.trim() ? raw.emoji.trim().slice(0, 8) : '🤖';
    const launchUrl = typeof raw.launchUrl === 'string' ? raw.launchUrl.trim() : '';

    const validRules = ['rolling_5h', 'daily_utc', 'daily_ist', 'custom_minutes'];
    const resetRule = validRules.includes(raw.resetRule) ? raw.resetRule : 'rolling_5h';

    let customMinutes = null;
    if (typeof raw.customMinutes === 'number' && Number.isFinite(raw.customMinutes) && raw.customMinutes > 0) {
      customMinutes = Math.min(43200, Math.round(raw.customMinutes));
    }

    const rawStatus = raw.status;
    let status = rawStatus === 'cooldown' || rawStatus === 'exhausted' ? rawStatus : 'ready';
    let resetAt = typeof raw.resetAt === 'number' && Number.isFinite(raw.resetAt) ? raw.resetAt : null;
    let startedAt = typeof raw.startedAt === 'number' && Number.isFinite(raw.startedAt) ? raw.startedAt : null;

    // Normalize expired or invalid cooldowns on load
    let pendingVerify = Boolean(raw.pendingVerify);
    if (status !== 'ready') {
      if (!resetAt || resetAt <= Date.now()) {
        const hadTimer = Boolean(resetAt);
        status = 'ready';
        resetAt = null;
        startedAt = null;
        if (hadTimer) pendingVerify = true;
      } else {
        pendingVerify = false;
      }
    } else {
      resetAt = null;
      startedAt = null;
    }

    const queuedTasks = Array.isArray(raw.queuedTasks)
      ? raw.queuedTasks.map((t) => String(t).trim()).filter(Boolean)
      : [];

    const verifiedCount =
      typeof raw.verifiedCount === 'number' && Number.isFinite(raw.verifiedCount) && raw.verifiedCount >= 0
        ? Math.floor(raw.verifiedCount)
        : 0;

    const slot = {
      id,
      name,
      emoji,
      launchUrl,
      resetRule,
      status,
      resetAt,
      startedAt,
      queuedTasks,
      verifiedCount,
      pendingVerify,
    };
    if (resetRule === 'custom_minutes' && customMinutes) {
      slot.customMinutes = customMinutes;
    }
    return slot;
  }

  /** Keeps only the last 4 non-space characters for safe key hints (never full API keys). */
  function sanitizeKeyHint(rawHint) {
    if (typeof rawHint !== 'string') return '';
    const cleaned = rawHint.replace(/^…+/, '').replace(/\s+/g, '').trim();
    if (!cleaned) return '';
    return `…${cleaned.slice(-4)}`;
  }

  function sanitizePool(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 50) : 'Untitled Pool';
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId('pool');
    const slotId = typeof raw.slotId === 'string' ? raw.slotId.trim() : '';
    const keyHint = sanitizeKeyHint(raw.keyHint);

    const taskTypes = Array.isArray(raw.taskTypes)
      ? [...new Set(raw.taskTypes.filter((t) => TASK_TYPES.includes(t)))]
      : ['fast_chat'];
    if (taskTypes.length === 0) taskTypes.push('fast_chat');

    const quotaTotal =
      typeof raw.quotaTotal === 'number' && Number.isFinite(raw.quotaTotal) && raw.quotaTotal >= 0
        ? Math.floor(raw.quotaTotal)
        : 0;
    const quotaUsed =
      typeof raw.quotaUsed === 'number' && Number.isFinite(raw.quotaUsed) && raw.quotaUsed >= 0
        ? Math.floor(raw.quotaUsed)
        : 0;
    const quotaUnit = raw.quotaUnit === 'requests' ? 'requests' : 'tokens';

    const validRules = ['rolling_5h', 'daily_utc', 'daily_ist', 'custom_minutes'];
    const resetRule = validRules.includes(raw.resetRule) ? raw.resetRule : 'daily_utc';
    const customMinutes =
      typeof raw.customMinutes === 'number' && Number.isFinite(raw.customMinutes) && raw.customMinutes > 0
        ? Math.min(43200, Math.round(raw.customMinutes))
        : null;

    let resetAt = typeof raw.resetAt === 'number' && Number.isFinite(raw.resetAt) ? raw.resetAt : null;
    let adjustedUsed = quotaUsed;
    // Auto-zero pool quota if reset cycle already passed on load
    if (resetAt && resetAt <= Date.now()) {
      adjustedUsed = 0;
      resetAt = calculateResetTimestamp(resetRule, customMinutes, Date.now());
    }

    const rpmLimit =
      typeof raw.rpmLimit === 'number' && Number.isFinite(raw.rpmLimit) && raw.rpmLimit >= 0
        ? Math.floor(raw.rpmLimit)
        : 0;
    const rpdLimit =
      typeof raw.rpdLimit === 'number' && Number.isFinite(raw.rpdLimit) && raw.rpdLimit >= 0
        ? Math.floor(raw.rpdLimit)
        : 0;
    const notes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 300) : '';
    const starred = Boolean(raw.starred);

    const pool = {
      id,
      slotId,
      label,
      keyHint,
      taskTypes,
      quotaTotal,
      quotaUsed: adjustedUsed,
      quotaUnit,
      resetRule,
      resetAt,
      rpmLimit,
      rpdLimit,
      notes,
      starred,
    };
    if (resetRule === 'custom_minutes' && customMinutes) {
      pool.customMinutes = customMinutes;
    }
    return pool;
  }

  function sanitizeLogEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId('log');
    const ts =
      typeof raw.ts === 'number' && Number.isFinite(raw.ts) && raw.ts > 0 ? Math.floor(raw.ts) : Date.now();
    const poolId = typeof raw.poolId === 'string' ? raw.poolId.trim() : '';
    const taskType = TASK_TYPES.includes(raw.taskType) ? raw.taskType : 'fast_chat';
    const tokensEstimated =
      typeof raw.tokensEstimated === 'number' && Number.isFinite(raw.tokensEstimated) && raw.tokensEstimated >= 0
        ? Math.round(raw.tokensEstimated)
        : 0;
    const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 300) : '';
    return { id, ts, poolId, taskType, tokensEstimated, note };
  }

  function sanitizeChain(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 50) : 'Untitled Chain';
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId('chain');
    const taskType = TASK_TYPES.includes(raw.taskType) ? raw.taskType : 'coding';
    const order = Array.isArray(raw.order)
      ? [...new Set(raw.order.map((pid) => String(pid).trim()).filter(Boolean))]
      : [];
    return { id, name, taskType, order };
  }

  function sanitizeState(raw) {
    if (!raw || typeof raw !== 'object') {
      return structuredCloneSafe(DEFAULT_STATE);
    }
    const slots = Array.isArray(raw.slots)
      ? raw.slots.map(sanitizeSlot).filter(Boolean)
      : structuredCloneSafe(DEFAULT_STATE.slots);

    const pools = Array.isArray(raw.pools) ? raw.pools.map(sanitizePool).filter(Boolean) : [];
    const usageLog = Array.isArray(raw.usageLog)
      ? raw.usageLog
          .map(sanitizeLogEntry)
          .filter(Boolean)
          .sort((a, b) => b.ts - a.ts)
      : [];
    const fallbackChains = Array.isArray(raw.fallbackChains)
      ? raw.fallbackChains.map(sanitizeChain).filter(Boolean)
      : [];

    const notificationsEnabled =
      raw.settings && typeof raw.settings.notificationsEnabled === 'boolean'
        ? raw.settings.notificationsEnabled
        : true;

    const telegramBotToken =
      raw.settings && typeof raw.settings.telegramBotToken === 'string'
        ? raw.settings.telegramBotToken.trim()
        : '';

    const telegramChatId =
      raw.settings && typeof raw.settings.telegramChatId === 'string'
        ? raw.settings.telegramChatId.trim()
        : '';

    return {
      version: 2,
      slots,
      pools,
      usageLog,
      fallbackChains,
      settings: {
        notificationsEnabled,
        telegramBotToken,
        telegramChatId,
      },
    };
  }

  function isValidBackupObject(parsed) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const hasSlots = Array.isArray(parsed.slots);
    const hasPools = Array.isArray(parsed.pools);
    const hasLog = Array.isArray(parsed.usageLog);
    const hasChains = Array.isArray(parsed.fallbackChains);
    // Accept both v1 (slots array) and v2 (any primary collection present)
    return hasSlots || hasPools || hasLog || hasChains;
  }

  function structuredCloneSafe(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function testLocalStorage() {
    try {
      const probe = '__ai_dashboard_probe__';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      return true;
    } catch {
      return false;
    }
  }

  function loadState() {
    if (!testLocalStorage()) {
      storageAvailable = false;
      return structuredCloneSafe(DEFAULT_STATE);
    }
    try {
      // 1. Prefer v2 if present
      const rawV2 = window.localStorage.getItem(STORAGE_KEY);
      if (rawV2) {
        return sanitizeState(JSON.parse(rawV2));
      }

      // 2. Non-destructive auto-migration from ai_dashboard_v1 -> ai_dashboard_v2
      const rawV1 = window.localStorage.getItem(STORAGE_KEY_V1);
      if (rawV1) {
        const parsedV1 = JSON.parse(rawV1);
        if (parsedV1 && typeof parsedV1 === 'object') {
          const migrated = sanitizeState({
            version: 2,
            slots: parsedV1.slots,
            pools: [],
            usageLog: [],
            fallbackChains: [],
            settings: parsedV1.settings,
          });
          migratedFromV1 = true;
          // Intentionally DO NOT remove ai_dashboard_v1 — preserve as backup key
          saveState(migrated, false);
          return migrated;
        }
      }

      // 3. Fresh install
      const initial = structuredCloneSafe(DEFAULT_STATE);
      saveState(initial, false);
      return initial;
    } catch {
      // Corrupted JSON or blocked storage
      return structuredCloneSafe(DEFAULT_STATE);
    }
  }

  function saveState(nextState = state, showWarn = true) {
    state = nextState;
    state.version = 2;
    if (!storageAvailable) {
      if (showWarn) showEl($('storage-warning'));
      return;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      hideEl($('storage-warning'));
    } catch {
      storageAvailable = false;
      if (showWarn) {
        showEl($('storage-warning'));
        showToast('Storage full — export a JSON backup', 'warning');
      }
    }
  }

  function findSlot(slotId) {
    return state.slots.find((s) => s.id === slotId) || null;
  }

  function findPool(poolId) {
    return state.pools.find((p) => p.id === poolId) || null;
  }

  /* ------------------------------------------------------------------------ */
  /* Reset Rules & Time Formatting                                            */
  /* ------------------------------------------------------------------------ */

  function getResetRuleLabel(slot) {
    switch (slot.resetRule) {
      case 'rolling_5h':
        return 'Rolling 5h';
      case 'daily_utc':
        return 'Daily 00:00 UTC';
      case 'daily_ist':
        return 'Daily 00:00 IST';
      case 'custom_minutes': {
        const mins = slot.customMinutes || 60;
        if (mins % 60 === 0) return `Rolling ${mins / 60}h`;
        return `Rolling ${mins}m`;
      }
      default:
        return 'Rolling 5h';
    }
  }

  /** Calculates epoch ms for next reset given a preset key or rule. */
  function calculateResetTimestamp(presetOrRule, customMinutes = null, nowMs = Date.now()) {
    if (presetOrRule === 'daily_utc') {
      const d = new Date(nowMs);
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
    }
    if (presetOrRule === 'daily_ist') {
      const shifted = new Date(nowMs + IST_OFFSET_MS);
      const nextMidnightShifted = Date.UTC(
        shifted.getUTCFullYear(),
        shifted.getUTCMonth(),
        shifted.getUTCDate() + 1,
        0,
        0,
        0,
        0
      );
      return nextMidnightShifted - IST_OFFSET_MS;
    }
    if (presetOrRule === 'rolling_5h') {
      return nowMs + 5 * 60 * 60 * 1000;
    }
    const mins = Number(presetOrRule === 'custom' || presetOrRule === 'custom_minutes' ? customMinutes : presetOrRule);
    if (Number.isFinite(mins) && mins > 0) {
      return nowMs + Math.round(mins) * 60 * 1000;
    }
    return nowMs + 5 * 60 * 60 * 1000;
  }

  /** Formats milliseconds remaining into HH:MM:SS (hours can exceed 24). */
  function formatCountdown(ms) {
    const clamped = Math.max(0, Math.ceil(ms / 1000));
    const hrs = Math.floor(clamped / 3600);
    const mins = Math.floor((clamped % 3600) / 60);
    const secs = clamped % 60;
    return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
  }

  /** Formats a timestamp as a readable local clock time (e.g. "14:30" or "Tomorrow 05:30"). */
  function formatClockTime(epochMs) {
    if (!epochMs) return '';
    const target = new Date(epochMs);
    const now = new Date();
    const sameDay =
      target.getFullYear() === now.getFullYear() &&
      target.getMonth() === now.getMonth() &&
      target.getDate() === now.getDate();

    const timeStr = target.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (sameDay) return `Resets ${timeStr}`;

    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    const isTomorrow =
      target.getFullYear() === tomorrow.getFullYear() &&
      target.getMonth() === tomorrow.getMonth() &&
      target.getDate() === tomorrow.getDate();

    if (isTomorrow) return `Resets tomorrow ${timeStr}`;

    const dayStr = target.toLocaleDateString([], { month: 'short', day: 'numeric' });
    return `Resets ${dayStr}, ${timeStr}`;
  }

  function getProgressPercent(slot, nowMs) {
    if (slot.status === 'ready' || !slot.resetAt) return 100;
    const start = slot.startedAt && slot.startedAt < slot.resetAt ? slot.startedAt : slot.resetAt - 5 * 3600 * 1000;
    const total = slot.resetAt - start;
    if (total <= 0) return 100;
    const elapsed = nowMs - start;
    return Math.max(0, Math.min(100, (elapsed / total) * 100));
  }

  function getStatusDisplay(slot) {
    const queueLen = slot.queuedTasks.length;
    if (slot.status === 'ready') {
      return {
        label: queueLen > 0 ? `Ready + ${queueLen} queued` : 'Ready',
        textClass: 'text-emerald-400',
        dotBg: 'bg-emerald-500',
        barBg: 'bg-emerald-500',
        cardBorder: queueLen > 0 ? 'border-emerald-500/35' : 'border-borderSubtle',
      };
    }
    if (slot.status === 'exhausted') {
      return {
        label: 'Exhausted',
        textClass: 'text-red-400',
        dotBg: 'bg-red-500',
        barBg: 'bg-red-500',
        cardBorder: 'border-red-500/35',
      };
    }
    return {
      label: 'Cooldown',
      textClass: 'text-amber-400',
      dotBg: 'bg-amber-500',
      barBg: 'bg-amber-500',
      cardBorder: 'border-amber-500/35',
    };
  }

  function getConfidenceLabel(slot) {
    return slot.verifiedCount >= 2 ? 'Verified' : 'Estimated';
  }

  /* ------------------------------------------------------------------------ */
  /* Toast Notifications (non-blocking)                                       */
  /* ------------------------------------------------------------------------ */

  function showToast(message, tone = 'neutral') {
    const container = $('toast-container');
    if (!container) return;

    const toneClasses = {
      neutral: 'bg-surface border-borderSubtle text-slate-100',
      success: 'bg-emerald-950/95 border-emerald-500/40 text-emerald-200',
      warning: 'bg-amber-950/95 border-amber-500/40 text-amber-200',
      error: 'bg-red-950/95 border-red-500/40 text-red-200',
    };

    const toast = createEl(
      'div',
      `toast-item pointer-events-auto px-4 py-2.5 rounded-xl border text-sm font-medium shadow-xl backdrop-blur-md text-center ${
        toneClasses[tone] || toneClasses.neutral
      }`,
      message
    );
    container.appendChild(toast);

    window.setTimeout(() => {
      toast.style.transition = 'opacity 180ms ease';
      toast.style.opacity = '0';
      window.setTimeout(() => toast.remove(), 200);
    }, 2800);
  }

  /* ------------------------------------------------------------------------ */
  /* Clipboard & Launch Helpers                                               */
  /* ------------------------------------------------------------------------ */

  async function copyText(text, successMsg = 'Prompt copied to clipboard') {
    if (!text) return false;
    // Try modern Clipboard API first (requires HTTPS or localhost)
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        showToast(successMsg, 'success');
        return true;
      } catch {
        // Fall through to execCommand fallback
      }
    }

    // Legacy fallback (works on file:// and older mobile WebViews)
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      textarea.setSelectionRange(0, textarea.value.length);
      const ok = document.execCommand('copy');
      textarea.remove();
      if (ok) {
        showToast(successMsg, 'success');
        return true;
      }
    } catch {
      // Ignore and show error toast
    }

    showToast('Could not copy automatically — copy manually', 'error');
    return false;
  }

  function openToolUrl(slot) {
    const safe = getSafeUrl(slot.launchUrl);
    if (!safe) {
      showToast('Invalid launch URL. Edit this slot to fix it.', 'warning');
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = safe;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  /* ------------------------------------------------------------------------ */
  /* Browser Notifications (best-effort with graceful fallback)               */
  /* ------------------------------------------------------------------------ */

  function getNotificationPermission() {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    return Notification.permission; // 'default' | 'granted' | 'denied'
  }

  /** Sends a best-effort Telegram reminder directly from the client. */
  async function sendTelegramMessage(text, { silent = true } = {}) {
    const token = (state.settings.telegramBotToken || '').trim();
    const chatId = (state.settings.telegramChatId || '').trim();
    if (!token || !chatId) return false;
    // Basic sanity check to prevent malformed URLs while keeping ':' in bot token
    if (/[\s/?#]/.test(token)) return false;

    const endpoint = `https://api.telegram.org/bot${token}/sendMessage`;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
        }),
      });
      if (!response.ok) {
        if (!silent) showToast('Telegram rejected the request — check token and chat ID', 'warning');
        return false;
      }
      return true;
    } catch {
      if (!silent) showToast('Could not reach Telegram API', 'warning');
      return false;
    }
  }

  function sendReadyNotification(slot) {
    const queueLen = slot.queuedTasks.length;
    const body =
      queueLen > 0
        ? `${slot.name} is ready — ${queueLen} queued ${queueLen === 1 ? 'prompt' : 'prompts'} waiting.`
        : `${slot.name} cooldown finished and is ready to use.`;

    // Always show non-blocking in-app toast
    showToast(`${slot.emoji} ${slot.name} is ready!`, 'success');

    // Optional Telegram reminder (handles errors silently)
    sendTelegramMessage(`⏰ ${slot.name} is ready`, { silent: true });

    if (!state.settings.notificationsEnabled) return;
    if (getNotificationPermission() !== 'granted') return;

    try {
      new Notification(`${slot.emoji} ${slot.name} Ready`, {
        body,
        icon: './icons/icon-192.png',
        tag: `ai-slot-${slot.id}`,
      });
    } catch {
      // Some mobile browsers only allow notifications via SW; toast already fired.
      if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.ready
          .then((reg) =>
            reg.showNotification(`${slot.emoji} ${slot.name} Ready`, {
              body,
              icon: './icons/icon-192.png',
              tag: `ai-slot-${slot.id}`,
            })
          )
          .catch(() => {});
      }
    }
  }

  function updateTelegramSettingsUI() {
    const token = state.settings.telegramBotToken || '';
    const chatId = state.settings.telegramChatId || '';
    const tokenInput = $('input-telegram-token');
    const chatInput = $('input-telegram-chat-id');
    const statusText = $('telegram-status-text');
    const testBtn = $('btn-test-telegram');

    if (tokenInput && tokenInput.value !== token) tokenInput.value = token;
    if (chatInput && chatInput.value !== chatId) chatInput.value = chatId;

    const configured = Boolean(token.trim() && chatId.trim());
    if (statusText) {
      statusText.textContent = configured ? 'Configured' : 'Not set';
      statusText.classList.toggle('text-emerald-400', configured);
      statusText.classList.toggle('text-slate-400', !configured);
    }
    if (testBtn) {
      testBtn.disabled = !configured;
      testBtn.classList.toggle('opacity-40', !configured);
      testBtn.classList.toggle('cursor-not-allowed', !configured);
    }
  }

  function updateNotificationSettingsUI() {
    const enabled = Boolean(state.settings.notificationsEnabled);
    const toggle = $('toggle-notifications');
    const knob = $('toggle-notifications-knob');
    const statusText = $('notif-status-text');
    const reqBtn = $('btn-request-notif');
    const testBtn = $('btn-test-notif');

    toggle.setAttribute('aria-checked', String(enabled));
    toggle.classList.toggle('bg-accent', enabled);
    toggle.classList.toggle('bg-slate-700', !enabled);
    knob.classList.toggle('translate-x-6', enabled);
    knob.classList.toggle('translate-x-1', !enabled);

    const perm = getNotificationPermission();
    if (perm === 'unsupported') {
      statusText.textContent = 'Browser alerts unavailable here — in-app toasts will be used.';
      hideEl(reqBtn);
      hideEl(testBtn);
    } else if (perm === 'granted') {
      statusText.textContent = enabled
        ? 'Allowed · alerts fire when a timer reaches 00:00:00.'
        : 'Allowed · paused while toggle is off.';
      hideEl(reqBtn);
      showEl(testBtn);
    } else if (perm === 'denied') {
      statusText.textContent = 'Blocked in browser settings — using in-app toasts instead.';
      hideEl(reqBtn);
      hideEl(testBtn);
    } else {
      statusText.textContent = 'Not enabled yet — tap below to allow desktop/mobile alerts.';
      showEl(reqBtn);
      hideEl(testBtn);
    }

    updateTelegramSettingsUI();
  }

  /* ------------------------------------------------------------------------ */
  /* Filtering & Rendering                                                    */
  /* ------------------------------------------------------------------------ */

  function getFilteredSlots() {
    return state.slots.filter((slot) => {
      if (activeFilter === 'ready') return slot.status === 'ready';
      if (activeFilter === 'cooldown') return slot.status === 'cooldown' || slot.status === 'exhausted';
      if (activeFilter === 'queued') return slot.queuedTasks.length > 0;
      return true;
    });
  }

  function renderSummary() {
    const total = state.slots.length;
    const ready = state.slots.filter((s) => s.status === 'ready').length;
    const cooling = total - ready;
    const totalQueued = state.slots.reduce((sum, s) => sum + s.queuedTasks.length, 0);

    $('summary-line').textContent = `${total} ${total === 1 ? 'tool' : 'tools'} · ${ready} ready · ${cooling} cooling · ${totalQueued} queued`;
  }

  function renderFilterTabs() {
    document.querySelectorAll('.filter-tab').forEach((btn) => {
      const isActive = btn.dataset.filter === activeFilter;
      btn.setAttribute('aria-selected', String(isActive));
      btn.classList.toggle('bg-canvas', isActive);
      btn.classList.toggle('text-slate-100', isActive);
      btn.classList.toggle('text-slate-400', !isActive);
    });
  }

  function buildSlotCard(slot, nowMs) {
    const info = getStatusDisplay(slot);
    const isCooling = slot.status !== 'ready' && slot.resetAt;
    const remaining = isCooling ? Math.max(0, slot.resetAt - nowMs) : 0;
    const queueLen = slot.queuedTasks.length;

    const card = createEl(
      'article',
      `slot-card group relative rounded-2xl bg-surface border ${info.cardBorder} p-4 sm:p-5 flex flex-col gap-4 transition-colors hover:bg-surfaceHover cursor-pointer overflow-hidden`
    );
    card.dataset.slotId = slot.id;
    card.setAttribute('tabindex', '0');
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `${slot.name}, ${info.label}. Tap for details and queue.`);

    // Subtle top progress bar for active cooldowns
    const progressWrap = createEl(
      'div',
      `absolute inset-x-0 top-0 h-1 bg-canvas/80 ${isCooling ? '' : 'is-hidden'}`
    );
    progressWrap.dataset.role = 'progress-wrap';
    const progressFill = createEl('div', `h-full ${info.barBg} transition-[width] duration-300`);
    progressFill.dataset.role = 'progress-fill';
    progressFill.style.width = `${getProgressPercent(slot, nowMs)}%`;
    progressWrap.appendChild(progressFill);
    card.appendChild(progressWrap);

    // Card header: emoji + name + status text
    const topRow = createEl('div', 'flex items-start justify-between gap-3');
    const identity = createEl('div', 'flex items-center gap-3 min-w-0');
    const emojiEl = createEl('span', 'text-2xl leading-none shrink-0', slot.emoji);
    emojiEl.setAttribute('aria-hidden', 'true');

    const nameBlock = createEl('div', 'min-w-0');
    const title = createEl('h2', 'text-base font-semibold text-slate-100 truncate', slot.name);
    const isVerified = slot.verifiedCount >= 2;
    const meta = createEl('p', 'text-xs text-slate-400 truncate mt-0.5 flex items-center gap-1.5');
    meta.dataset.role = 'meta';
    meta.appendChild(createEl('span', 'truncate', getResetRuleLabel(slot)));
    const sep = createEl('span', 'text-slate-600 shrink-0', '·');
    sep.setAttribute('aria-hidden', 'true');
    meta.appendChild(sep);
    meta.appendChild(
      createEl(
        'span',
        `shrink-0 ${isVerified ? 'text-emerald-400 font-medium' : 'text-slate-400'}`,
        getConfidenceLabel(slot)
      )
    );
    nameBlock.appendChild(title);
    nameBlock.appendChild(meta);
    identity.appendChild(emojiEl);
    identity.appendChild(nameBlock);

    const statusBadge = createEl(
      'span',
      `text-xs font-semibold whitespace-nowrap shrink-0 pt-0.5 ${info.textClass}`,
      info.label
    );
    statusBadge.dataset.role = 'status';

    topRow.appendChild(identity);
    topRow.appendChild(statusBadge);
    card.appendChild(topRow);

    // Center readout: Countdown if cooling, Ready state summary otherwise
    const center = createEl('div', 'min-h-[54px] flex flex-col justify-center');
    const timerEl = createEl(
      'p',
      `font-mono tabular-nums text-2xl sm:text-[26px] font-semibold leading-tight tracking-tight ${
        isCooling ? 'text-slate-100' : 'text-emerald-400/90'
      }`,
      isCooling ? formatCountdown(remaining) : 'Available'
    );
    timerEl.dataset.role = 'countdown';

    const subEl = createEl(
      'p',
      'text-xs text-slate-400 mt-1 truncate tabular-nums',
      isCooling
        ? `${formatClockTime(slot.resetAt)}${queueLen > 0 ? ` · ${queueLen} queued` : ''}`
        : queueLen > 0
          ? `${queueLen} ${queueLen === 1 ? 'prompt' : 'prompts'} ready to send`
          : 'No queued tasks'
    );
    subEl.dataset.role = 'sub';
    center.appendChild(timerEl);
    center.appendChild(subEl);
    card.appendChild(center);

    // Inline reset verification prompt when a countdown finishes
    if (slot.pendingVerify && slot.status === 'ready') {
      const verifyRow = createEl(
        'div',
        'rounded-lg border border-borderSubtle bg-canvas px-3 py-2 flex items-center justify-between gap-2'
      );
      verifyRow.addEventListener('click', (e) => e.stopPropagation());

      const promptLabel = createEl('span', 'text-xs font-medium text-slate-300', 'Reset on time?');
      const btnGroup = createEl('div', 'flex items-center gap-1.5 shrink-0');

      const yesBtn = createEl(
        'button',
        'min-h-[36px] min-w-[44px] px-2.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-sm font-semibold transition-colors',
        '✓'
      );
      yesBtn.type = 'button';
      yesBtn.setAttribute('aria-label', `Confirm ${slot.name} reset on time`);
      yesBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        slot.verifiedCount = (slot.verifiedCount || 0) + 1;
        slot.pendingVerify = false;
        saveState();
        renderGrid();
        if (activeDetailSlotId === slot.id && isVisible($('modal-detail'))) {
          renderDetailModalContent(slot.id);
        }
        showToast(
          slot.verifiedCount >= 2
            ? `${slot.name} is now Verified`
            : `Confirmed (${slot.verifiedCount}/2 for Verified)`,
          'success'
        );
      });

      const noBtn = createEl(
        'button',
        'min-h-[36px] min-w-[44px] px-2.5 rounded-md border border-borderSubtle bg-surface hover:bg-red-500/15 hover:border-red-500/35 text-slate-300 hover:text-red-300 text-sm font-semibold transition-colors',
        '✗'
      );
      noBtn.type = 'button';
      noBtn.setAttribute('aria-label', `Report ${slot.name} did not reset on time`);
      noBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        slot.pendingVerify = false;
        saveState();
        renderGrid();
        if (activeDetailSlotId === slot.id && isVisible($('modal-detail'))) {
          renderDetailModalContent(slot.id);
        }
        showToast(`${slot.name} marked as off schedule`);
      });

      btnGroup.appendChild(yesBtn);
      btnGroup.appendChild(noBtn);
      verifyRow.appendChild(promptLabel);
      verifyRow.appendChild(btnGroup);
      card.appendChild(verifyRow);
    }

    // Card footer actions (stop propagation so card tap opens detail modal)
    const actions = createEl('div', 'mt-auto pt-1 flex items-center gap-2');

    const hitBtn = createEl(
      'button',
      'flex-1 min-h-[44px] px-3 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-sm font-semibold transition-colors whitespace-nowrap',
      'Hit Limit'
    );
    hitBtn.type = 'button';
    hitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openHitLimitModal(slot.id);
    });

    const openBtn = createEl(
      'button',
      'flex-1 min-h-[44px] px-3 rounded-lg border border-borderSubtle bg-canvas hover:bg-slate-800 text-slate-200 text-sm font-medium transition-colors whitespace-nowrap',
      'Open Tool'
    );
    openBtn.type = 'button';
    openBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openToolUrl(slot);
    });

    actions.appendChild(hitBtn);
    actions.appendChild(openBtn);

    if (queueLen > 0) {
      const copyBtn = createEl(
        'button',
        'min-h-[44px] min-w-[44px] px-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 transition-colors inline-flex items-center justify-center shrink-0'
      );
      copyBtn.type = 'button';
      copyBtn.title = 'Copy next queued prompt';
      copyBtn.setAttribute('aria-label', `Copy next queued prompt for ${slot.name}`);
      copyBtn.innerHTML =
        '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>';
      copyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        copyText(slot.queuedTasks[0], `Copied next prompt for ${slot.name}`);
      });
      actions.appendChild(copyBtn);
    }

    card.appendChild(actions);

    // Open detail modal on card tap or Enter/Space
    card.addEventListener('click', () => openDetailModal(slot.id));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openDetailModal(slot.id);
      }
    });

    return card;
  }

  function renderGrid() {
    const grid = $('slots-grid');
    const emptyState = $('empty-state');
    const filtered = getFilteredSlots();
    const nowMs = Date.now();

    renderSummary();
    renderFilterTabs();

    grid.innerHTML = '';

    if (filtered.length === 0) {
      hideEl(grid);
      showEl(emptyState);
      if (state.slots.length === 0) {
        $('empty-state-title').textContent = 'No AI slots yet';
        $('empty-state-subtitle').textContent = 'Add your favorite AI tools to track cooldowns and queue prompts.';
        $('empty-state-action').textContent = 'Add First Slot';
        $('empty-state-action').onclick = () => openSlotFormModal(null);
      } else {
        $('empty-state-title').textContent = `No ${activeFilter} slots`;
        $('empty-state-subtitle').textContent = 'Try switching back to All to see every tracked tool.';
        $('empty-state-action').textContent = 'Show All Slots';
        $('empty-state-action').onclick = () => {
          activeFilter = 'all';
          renderGrid();
        };
      }
      return;
    }

    hideEl(emptyState);
    showEl(grid);

    const frag = document.createDocumentFragment();
    filtered.forEach((slot) => {
      frag.appendChild(buildSlotCard(slot, nowMs));
    });
    grid.appendChild(frag);

    // Refresh dashboard burn-rate widget when pools.js is loaded
    if (window.PoolsModule && typeof window.PoolsModule.renderBurnRateWidget === 'function') {
      window.PoolsModule.renderBurnRateWidget();
    }
  }

  /** Fast 1-second tick updater: updates countdown text in place, flips expired slots & pools. */
  function tick() {
    const nowMs = Date.now();
    let anyFlipped = false;

    state.slots.forEach((slot) => {
      if (slot.status !== 'ready' && slot.resetAt && slot.resetAt <= nowMs) {
        slot.status = 'ready';
        slot.resetAt = null;
        slot.startedAt = null;
        slot.pendingVerify = true;
        anyFlipped = true;
        sendReadyNotification(slot);
      }
    });

    const poolFlipped =
      window.PoolsModule && typeof window.PoolsModule.checkResets === 'function'
        ? window.PoolsModule.checkResets(nowMs)
        : false;

    if (anyFlipped || poolFlipped) {
      saveState();
      renderActiveView();
      if (activeDetailSlotId && isVisible($('modal-detail'))) {
        renderDetailModalContent(activeDetailSlotId);
      }
      return;
    }

    // Update visible card countdowns in-place without rebuilding DOM
    document.querySelectorAll('.slot-card').forEach((card) => {
      const slot = findSlot(card.dataset.slotId);
      if (!slot || slot.status === 'ready' || !slot.resetAt) return;
      const remaining = Math.max(0, slot.resetAt - nowMs);
      const timerEl = card.querySelector('[data-role="countdown"]');
      if (timerEl) timerEl.textContent = formatCountdown(remaining);
      const fillEl = card.querySelector('[data-role="progress-fill"]');
      if (fillEl) fillEl.style.width = `${getProgressPercent(slot, nowMs)}%`;
    });

    // Update detail modal countdown in-place
    if (activeDetailSlotId && isVisible($('modal-detail'))) {
      const slot = findSlot(activeDetailSlotId);
      if (slot && slot.status !== 'ready' && slot.resetAt) {
        $('detail-countdown').textContent = formatCountdown(slot.resetAt - nowMs);
      }
    }

    // Keep Hit Limit reset preview accurate for rolling presets
    if (isVisible($('modal-hit-limit'))) {
      updateHitLimitPreview();
    }

    // Refresh pool reset countdown labels when viewing Pools tab
    if (activeTab === 'pools' && window.PoolsModule && typeof window.PoolsModule.tick === 'function') {
      window.PoolsModule.tick(nowMs);
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Modal Helpers                                                            */
  /* ------------------------------------------------------------------------ */

  function openModal(id) {
    const modal = $(id);
    if (!modal) return;
    showEl(modal);
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    const modal = $(id);
    if (!modal) return;
    hideEl(modal);
    if (id === 'modal-detail') activeDetailSlotId = null;
    if (id === 'modal-hit-limit') hitLimitSlotId = null;
    if (id === 'modal-slot-form') editingSlotId = null;
    if (id === 'modal-confirm') confirmCallback = null;

    // Only unlock body scroll when no modals remain open
    const anyOpen = MODAL_IDS.some((mid) => isVisible($(mid)));
    if (!anyOpen) {
      document.body.style.overflow = '';
    }
  }

  function openConfirm({ title, message, confirmLabel = 'Confirm', onConfirm }) {
    $('confirm-title').textContent = title;
    $('confirm-message').textContent = message;
    $('btn-confirm-ok').textContent = confirmLabel;
    confirmCallback = onConfirm;
    openModal('modal-confirm');
  }

  /* ------------------------------------------------------------------------ */
  /* Modal 1: Slot Detail                                                     */
  /* ------------------------------------------------------------------------ */

  function openDetailModal(slotId) {
    const slot = findSlot(slotId);
    if (!slot) return;
    activeDetailSlotId = slotId;
    renderDetailModalContent(slotId);
    openModal('modal-detail');
  }

  function renderDetailModalContent(slotId) {
    const slot = findSlot(slotId);
    if (!slot) {
      closeModal('modal-detail');
      return;
    }

    const nowMs = Date.now();
    const info = getStatusDisplay(slot);
    const isCooling = slot.status !== 'ready' && slot.resetAt;

    $('detail-emoji').textContent = slot.emoji;
    $('detail-title').textContent = slot.name;
    const safeUrl = getSafeUrl(slot.launchUrl);
    $('detail-meta').textContent = `${getResetRuleLabel(slot)} · ${
      safeUrl ? new URL(safeUrl).hostname : 'No valid URL set'
    }`;

    const statusLabelEl = $('detail-status-label');
    statusLabelEl.textContent = info.label;
    statusLabelEl.className = `text-sm font-semibold ${info.textClass}`;

    $('detail-countdown').textContent = isCooling ? formatCountdown(slot.resetAt - nowMs) : 'Available';
    $('detail-reset-time').textContent = isCooling
      ? formatClockTime(slot.resetAt)
      : 'Ready to launch and paste prompts.';

    const confidenceText =
      slot.verifiedCount >= 2
        ? `Verified · ${slot.verifiedCount} confirmed resets`
        : `Estimated · ${slot.verifiedCount}/2 confirmed`;
    $('detail-confidence').textContent = confidenceText;

    // Show "Mark Ready" only when cooling
    const markReadyBtn = $('btn-detail-mark-ready');
    markReadyBtn.disabled = !isCooling;
    markReadyBtn.classList.toggle('opacity-40', !isCooling);
    markReadyBtn.classList.toggle('cursor-not-allowed', !isCooling);

    // Queue list
    const queueLen = slot.queuedTasks.length;
    $('detail-queue-count').textContent = `${queueLen} ${queueLen === 1 ? 'task' : 'tasks'}`;
    const list = $('detail-task-list');
    list.innerHTML = '';

    if (queueLen === 0) {
      const empty = createEl(
        'div',
        'py-6 px-4 rounded-xl border border-dashed border-borderSubtle text-center text-sm text-slate-400',
        'No queued tasks'
      );
      list.appendChild(empty);
      return;
    }

    slot.queuedTasks.forEach((taskText, idx) => {
      const row = createEl(
        'div',
        'rounded-xl bg-canvas border border-borderSubtle p-3 flex flex-col gap-2.5'
      );
      const textEl = createEl(
        'p',
        'text-sm text-slate-200 whitespace-pre-wrap break-words leading-relaxed',
        taskText
      );
      row.appendChild(textEl);

      const rowActions = createEl('div', 'flex items-center justify-between gap-2 pt-1');
      const idxLabel = createEl('span', 'text-xs text-slate-500 tabular-nums', `#${idx + 1}`);

      const btns = createEl('div', 'flex items-center gap-2');
      const copyBtn = createEl(
        'button',
        'min-h-[40px] px-3 rounded-lg bg-surface hover:bg-surfaceHover border border-borderSubtle text-xs font-medium text-emerald-300 transition-colors whitespace-nowrap',
        'Copy Prompt'
      );
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', () => copyText(taskText));

      const removeBtn = createEl(
        'button',
        'min-h-[40px] px-3 rounded-lg bg-surface hover:bg-red-500/15 border border-borderSubtle hover:border-red-500/35 text-xs font-medium text-slate-400 hover:text-red-300 transition-colors whitespace-nowrap',
        'Remove'
      );
      removeBtn.type = 'button';
      removeBtn.addEventListener('click', () => {
        slot.queuedTasks.splice(idx, 1);
        saveState();
        renderDetailModalContent(slot.id);
        renderGrid();
        showToast('Task removed');
      });

      btns.appendChild(copyBtn);
      btns.appendChild(removeBtn);
      rowActions.appendChild(idxLabel);
      rowActions.appendChild(btns);
      row.appendChild(rowActions);
      list.appendChild(row);
    });
  }

  /* ------------------------------------------------------------------------ */
  /* Modal 2: Hit Limit                                                       */
  /* ------------------------------------------------------------------------ */

  function openHitLimitModal(slotId) {
    const slot = findSlot(slotId);
    if (!slot) return;
    hitLimitSlotId = slotId;

    // Pre-select preset matching the slot's default reset rule
    if (slot.resetRule === 'daily_utc') hitLimitPreset = 'daily_utc';
    else if (slot.resetRule === 'daily_ist') hitLimitPreset = 'daily_ist';
    else if (slot.resetRule === 'custom_minutes') {
      hitLimitPreset = 'custom';
      $('input-hit-custom-minutes').value = slot.customMinutes || 90;
    } else {
      hitLimitPreset = '300';
    }

    hitLimitType = 'cooldown';
    $('hit-limit-title').textContent = `${slot.emoji} Hit Limit — ${slot.name}`;
    $('hit-limit-subtitle').textContent = `Default rule: ${getResetRuleLabel(slot)}`;
    $('input-hit-prompt').value = '';

    updateHitLimitButtonsUI();
    updateHitLimitPreview();
    openModal('modal-hit-limit');
  }

  function updateHitLimitButtonsUI() {
    document.querySelectorAll('.preset-btn').forEach((btn) => {
      const selected = btn.dataset.preset === hitLimitPreset;
      btn.classList.toggle('border-amber-500/60', selected);
      btn.classList.toggle('bg-amber-500/15', selected);
      btn.classList.toggle('text-amber-200', selected);
      btn.classList.toggle('border-borderSubtle', !selected);
      btn.classList.toggle('bg-canvas', !selected);
      btn.classList.toggle('text-slate-200', !selected);
    });

    if (hitLimitPreset === 'custom') {
      showEl($('custom-minutes-wrap'));
    } else {
      hideEl($('custom-minutes-wrap'));
    }

    document.querySelectorAll('.hit-type-btn').forEach((btn) => {
      const isType = btn.dataset.hitType === hitLimitType;
      btn.className = 'hit-type-btn min-h-[44px] rounded-lg border text-sm font-medium transition-colors';
      if (isType && hitLimitType === 'cooldown') {
        btn.classList.add('border-amber-500/60', 'bg-amber-500/15', 'text-amber-200');
      } else if (isType && hitLimitType === 'exhausted') {
        btn.classList.add('border-red-500/60', 'bg-red-500/15', 'text-red-200');
      } else {
        btn.classList.add('border-borderSubtle', 'bg-canvas', 'text-slate-300');
      }
    });
  }

  function updateHitLimitPreview() {
    const customMins = Number($('input-hit-custom-minutes').value);
    const previewEl = $('hit-limit-preview');
    if (hitLimitPreset === 'custom' && (!Number.isFinite(customMins) || customMins <= 0)) {
      previewEl.textContent = 'Enter a positive number of minutes.';
      return;
    }
    const targetMs = calculateResetTimestamp(hitLimitPreset, customMins);
    previewEl.textContent = `${formatClockTime(targetMs)} (${formatCountdown(targetMs - Date.now())} from now)`;
  }

  /* ------------------------------------------------------------------------ */
  /* Modal 3: Add / Edit Slot                                                 */
  /* ------------------------------------------------------------------------ */

  function openSlotFormModal(slotId = null) {
    editingSlotId = slotId;
    const isEdit = Boolean(slotId);
    const slot = isEdit ? findSlot(slotId) : null;

    $('slot-form-title').textContent = isEdit ? 'Edit Slot' : 'Add Slot';
    $('btn-slot-submit').textContent = isEdit ? 'Save Changes' : 'Add Slot';

    $('input-slot-emoji').value = slot ? slot.emoji : '🤖';
    $('input-slot-name').value = slot ? slot.name : '';
    $('input-slot-url').value = slot ? slot.launchUrl : '';
    $('input-slot-rule').value = slot ? slot.resetRule : 'rolling_5h';
    $('input-slot-custom-minutes').value = slot && slot.customMinutes ? slot.customMinutes : 180;

    toggleSlotCustomMinutesField();
    openModal('modal-slot-form');
  }

  function toggleSlotCustomMinutesField() {
    if ($('input-slot-rule').value === 'custom_minutes') {
      showEl($('slot-custom-minutes-wrap'));
    } else {
      hideEl($('slot-custom-minutes-wrap'));
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Modal 4: Settings & PWA Install                                          */
  /* ------------------------------------------------------------------------ */

  function isStandaloneMode() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true
    );
  }

  function isIOSDevice() {
    return /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');
  }

  function updateInstallUI() {
    const section = $('install-section');
    const installBtn = $('btn-install-pwa');
    const iosGuide = $('ios-install-guide');
    const hint = $('install-hint');

    if (isStandaloneMode()) {
      hint.textContent = 'Running as an installed app on this device.';
      hideEl(installBtn);
      hideEl(iosGuide);
      showEl(section);
      return;
    }

    if (deferredInstallPrompt) {
      hint.textContent = 'Install AI Master Dashboard for quick home-screen access and offline use.';
      showEl(installBtn);
      hideEl(iosGuide);
    } else if (isIOSDevice()) {
      hint.textContent = 'Install this dashboard directly to your iOS home screen:';
      hideEl(installBtn);
      showEl(iosGuide);
    } else {
      hint.textContent =
        location.protocol === 'file:'
          ? 'Open from GitHub Pages (HTTPS) to install this app to your home screen.'
          : 'Use your browser menu ("Install app" or "Add to Home Screen") to install.';
      hideEl(installBtn);
      hideEl(iosGuide);
    }
  }

  function updateOnlineBanner() {
    if (navigator.onLine) {
      hideEl($('offline-banner'));
    } else {
      showEl($('offline-banner'));
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Tab Navigation (URL hash synced)                                         */
  /* ------------------------------------------------------------------------ */

  function updateHeaderActionForTab(tab) {
    const btn = $('btn-add-slot');
    const span = btn ? btn.querySelector('span') : null;
    if (!btn || !span) return;

    if (tab === 'pools') {
      showEl(btn);
      span.textContent = 'Add Pool';
    } else if (tab === 'chains') {
      showEl(btn);
      span.textContent = 'Add Chain';
    } else if (tab === 'dashboard') {
      showEl(btn);
      span.textContent = 'Add Slot';
    } else {
      showEl(btn);
      span.textContent = 'Add Slot';
    }
  }

  function updateBackupStats() {
    const el = $('backup-stats');
    if (!el) return;
    el.textContent = `${state.slots.length} slots · ${state.pools.length} pools · ${state.usageLog.length} logs · ${state.fallbackChains.length} chains`;
  }

  function renderActiveView() {
    if (activeTab === 'dashboard') {
      renderGrid();
    } else if (activeTab === 'pools') {
      if (window.PoolsModule && typeof window.PoolsModule.render === 'function') {
        window.PoolsModule.render();
      }
    } else if (activeTab === 'log') {
      if (window.LogModule && typeof window.LogModule.render === 'function') {
        window.LogModule.render();
      }
    } else if (activeTab === 'router') {
      if (window.RouterModule && typeof window.RouterModule.renderRouter === 'function') {
        window.RouterModule.renderRouter();
      }
    } else if (activeTab === 'chains') {
      if (window.RouterModule && typeof window.RouterModule.renderChains === 'function') {
        window.RouterModule.renderChains();
      }
    } else if (activeTab === 'settings') {
      updateNotificationSettingsUI();
      updateInstallUI();
      updateBackupStats();
    }
  }

  function switchTab(tab, updateHash = true) {
    const next = VALID_TABS.includes(tab) ? tab : 'dashboard';
    activeTab = next;

    VALID_TABS.forEach((t) => {
      const view = $(`view-${t}`);
      if (t === next) showEl(view);
      else hideEl(view);
    });

    document.querySelectorAll('.nav-tab').forEach((btn) => {
      const isSelected = btn.dataset.tab === next;
      btn.setAttribute('aria-selected', String(isSelected));
      btn.classList.toggle('border-accent', isSelected);
      btn.classList.toggle('border-transparent', !isSelected);
      btn.classList.toggle('text-slate-400', !isSelected);
    });

    updateHeaderActionForTab(next);
    renderActiveView();

    if (updateHash) {
      const targetHash = `#${next}`;
      if (window.location.hash !== targetHash) {
        try {
          window.history.pushState(null, '', targetHash);
        } catch {
          window.location.hash = targetHash;
        }
      }
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function exportStateJson() {
    const json = JSON.stringify(state, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-dashboard-v2-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Backup exported (v2 JSON)', 'success');
  }

  function notifyDataChanged() {
    renderActiveView();
    if (activeTab !== 'dashboard') {
      renderSummary();
    }
    if (activeDetailSlotId && isVisible($('modal-detail'))) {
      renderDetailModalContent(activeDetailSlotId);
    }
    updateBackupStats();
  }

  function openSettingsModal() {
    switchTab('settings');
  }

  /* ------------------------------------------------------------------------ */
  /* Event Binding                                                            */
  /* ------------------------------------------------------------------------ */

  function bindEvents() {
    // Header contextual primary button & settings gear
    $('btn-add-slot').addEventListener('click', () => {
      if (activeTab === 'pools' && window.PoolsModule && typeof window.PoolsModule.openForm === 'function') {
        window.PoolsModule.openForm(null);
      } else if (activeTab === 'chains' && window.RouterModule && typeof window.RouterModule.openChainForm === 'function') {
        window.RouterModule.openChainForm(null);
      } else {
        openSlotFormModal(null);
      }
    });
    $('btn-open-settings').addEventListener('click', () => switchTab('settings'));

    // Storage-warning quick export
    $('btn-storage-export').addEventListener('click', exportStateJson);

    // Bottom navigation tabs
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Browser back / forward hash routing
    window.addEventListener('hashchange', () => {
      switchTab(getTabFromHash(), false);
    });

    // Filter tabs
    document.querySelectorAll('.filter-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeFilter = btn.dataset.filter;
        renderGrid();
      });
    });

    // Generic modal close buttons & backdrop clicks
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    MODAL_IDS.forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('click', (e) => {
        if (e.target === el) closeModal(id);
      });
    });

    // Escape closes topmost modal
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const order = [
        'modal-confirm',
        'modal-hit-limit',
        'modal-slot-form',
        'modal-pool-form',
        'modal-chain-form',
        'modal-detail',
      ];
      for (const id of order) {
        if (isVisible($(id))) {
          closeModal(id);
          break;
        }
      }
    });

    // Detail modal actions
    $('btn-detail-open').addEventListener('click', () => {
      const slot = findSlot(activeDetailSlotId);
      if (slot) openToolUrl(slot);
    });

    $('btn-detail-hit-limit').addEventListener('click', () => {
      if (activeDetailSlotId) openHitLimitModal(activeDetailSlotId);
    });

    $('btn-detail-mark-ready').addEventListener('click', () => {
      const slot = findSlot(activeDetailSlotId);
      if (!slot || slot.status === 'ready') return;
      slot.status = 'ready';
      slot.resetAt = null;
      slot.startedAt = null;
      slot.pendingVerify = false;
      saveState();
      renderDetailModalContent(slot.id);
      renderGrid();
      showToast(`${slot.name} marked Ready`, 'success');
    });

    $('btn-verify-reset').addEventListener('click', () => {
      const slot = findSlot(activeDetailSlotId);
      if (!slot) return;
      slot.verifiedCount = (slot.verifiedCount || 0) + 1;
      slot.pendingVerify = false;
      saveState();
      renderDetailModalContent(slot.id);
      renderGrid();
      showToast(
        slot.verifiedCount >= 2
          ? `${slot.name} is now Verified (${slot.verifiedCount} confirmed)`
          : `Confirmed reset (${slot.verifiedCount}/2 for Verified)`,
        'success'
      );
    });

    $('form-add-task').addEventListener('submit', (e) => {
      e.preventDefault();
      const slot = findSlot(activeDetailSlotId);
      if (!slot) return;
      const input = $('input-new-task');
      const text = input.value.trim();
      if (!text) return;
      slot.queuedTasks.push(text);
      input.value = '';
      saveState();
      renderDetailModalContent(slot.id);
      renderGrid();
      showToast('Prompt added to queue', 'success');
    });

    $('btn-detail-edit').addEventListener('click', () => {
      if (activeDetailSlotId) openSlotFormModal(activeDetailSlotId);
    });

    $('btn-detail-delete').addEventListener('click', () => {
      const slot = findSlot(activeDetailSlotId);
      if (!slot) return;
      openConfirm({
        title: `Delete ${slot.name}?`,
        message: 'This removes the slot, its active timer, and any queued prompts from this browser.',
        confirmLabel: 'Delete Slot',
        onConfirm: () => {
          state.slots = state.slots.filter((s) => s.id !== slot.id);
          saveState();
          closeModal('modal-detail');
          renderGrid();
          showToast(`${slot.name} deleted`);
        },
      });
    });

    // Hit Limit modal interactions
    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        hitLimitPreset = btn.dataset.preset;
        updateHitLimitButtonsUI();
        updateHitLimitPreview();
      });
    });

    document.querySelectorAll('.hit-type-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        hitLimitType = btn.dataset.hitType;
        updateHitLimitButtonsUI();
      });
    });

    $('input-hit-custom-minutes').addEventListener('input', updateHitLimitPreview);

    $('form-hit-limit').addEventListener('submit', (e) => {
      e.preventDefault();
      const slot = findSlot(hitLimitSlotId);
      if (!slot) return;

      const customMins = Number($('input-hit-custom-minutes').value);
      if (hitLimitPreset === 'custom' && (!Number.isFinite(customMins) || customMins <= 0)) {
        showToast('Enter a valid number of minutes (at least 1)', 'warning');
        $('input-hit-custom-minutes').focus();
        return;
      }

      const nowMs = Date.now();
      slot.status = hitLimitType;
      slot.startedAt = nowMs;
      slot.resetAt = calculateResetTimestamp(hitLimitPreset, customMins, nowMs);
      slot.pendingVerify = false;

      const promptText = $('input-hit-prompt').value.trim();
      if (promptText) {
        slot.queuedTasks.push(promptText);
      }

      saveState();
      closeModal('modal-hit-limit');
      renderGrid();
      if (activeDetailSlotId === slot.id && isVisible($('modal-detail'))) {
        renderDetailModalContent(slot.id);
      }
      showToast(
        `${slot.name} set to ${hitLimitType === 'exhausted' ? 'Exhausted' : 'Cooldown'}`,
        'warning'
      );
    });

    // Slot Add/Edit modal interactions
    document.querySelectorAll('#emoji-picks button').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('input-slot-emoji').value = btn.dataset.emoji;
      });
    });

    $('input-slot-rule').addEventListener('change', toggleSlotCustomMinutesField);

    $('form-slot').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('input-slot-name').value.trim();
      const emoji = $('input-slot-emoji').value.trim() || '🤖';
      const launchUrl = $('input-slot-url').value.trim();
      const resetRule = $('input-slot-rule').value;
      const customMinutes = Number($('input-slot-custom-minutes').value);

      if (!name) {
        showToast('Please enter a name for the slot', 'warning');
        return;
      }
      if (launchUrl && !getSafeUrl(launchUrl)) {
        showToast('Launch URL must start with http:// or https://', 'warning');
        $('input-slot-url').focus();
        return;
      }
      if (resetRule === 'custom_minutes' && (!Number.isFinite(customMinutes) || customMinutes <= 0)) {
        showToast('Enter default cooldown minutes (at least 1)', 'warning');
        $('input-slot-custom-minutes').focus();
        return;
      }

      if (editingSlotId) {
        const slot = findSlot(editingSlotId);
        if (slot) {
          slot.name = name;
          slot.emoji = emoji;
          slot.launchUrl = launchUrl;
          slot.resetRule = resetRule;
          if (resetRule === 'custom_minutes') {
            slot.customMinutes = Math.min(43200, Math.round(customMinutes));
          } else {
            delete slot.customMinutes;
          }
          saveState();
          renderGrid();
          if (activeDetailSlotId === slot.id && isVisible($('modal-detail'))) {
            renderDetailModalContent(slot.id);
          }
          showToast(`${name} updated`, 'success');
        }
      } else {
        const newSlot = {
          id: generateId(name),
          name,
          emoji,
          launchUrl,
          resetRule,
          status: 'ready',
          resetAt: null,
          startedAt: null,
          queuedTasks: [],
          verifiedCount: 0,
        };
        if (resetRule === 'custom_minutes') {
          newSlot.customMinutes = Math.min(43200, Math.round(customMinutes));
        }
        state.slots.push(newSlot);
        saveState();
        renderGrid();
        showToast(`${name} added`, 'success');
      }

      closeModal('modal-slot-form');
    });

    // Settings modal interactions
    $('toggle-notifications').addEventListener('click', () => {
      state.settings.notificationsEnabled = !state.settings.notificationsEnabled;
      saveState();
      updateNotificationSettingsUI();
    });

    $('btn-request-notif').addEventListener('click', async () => {
      if (getNotificationPermission() === 'unsupported') return;
      try {
        const result = await Notification.requestPermission();
        if (result === 'granted') {
          state.settings.notificationsEnabled = true;
          saveState();
          showToast('Browser notifications enabled', 'success');
        } else if (result === 'denied') {
          showToast('Permission blocked — in-app toasts stay active', 'warning');
        }
      } catch {
        showToast('Could not request notification permission', 'warning');
      }
      updateNotificationSettingsUI();
    });

    $('btn-test-notif').addEventListener('click', () => {
      if (getNotificationPermission() !== 'granted') return;
      try {
        new Notification('AI Master Dashboard', {
          body: 'Test notification — you will be alerted when a timer hits 00:00:00.',
          icon: './icons/icon-192.png',
        });
        showToast('Test notification sent', 'success');
      } catch {
        showToast('Could not display browser notification', 'warning');
      }
    });

    // Telegram reminder settings
    $('input-telegram-token').addEventListener('input', (e) => {
      state.settings.telegramBotToken = e.target.value.trim();
      saveState();
      updateTelegramSettingsUI();
    });

    $('input-telegram-chat-id').addEventListener('input', (e) => {
      state.settings.telegramChatId = e.target.value.trim();
      saveState();
      updateTelegramSettingsUI();
    });

    $('btn-toggle-telegram-token').addEventListener('click', (e) => {
      const input = $('input-telegram-token');
      const isHidden = input.type === 'password';
      input.type = isHidden ? 'text' : 'password';
      e.currentTarget.textContent = isHidden ? 'Hide' : 'Show';
    });

    $('btn-test-telegram').addEventListener('click', async () => {
      const ok = await sendTelegramMessage('⏰ AI Master Dashboard test reminder', { silent: false });
      if (ok) showToast('Telegram test message sent', 'success');
    });

    $('btn-install-pwa').addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      try {
        await deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          showToast('App installed!', 'success');
        }
      } catch {
        // User cancelled or browser rejected
      }
      deferredInstallPrompt = null;
      updateInstallUI();
    });

    $('btn-export-data').addEventListener('click', exportStateJson);

    $('btn-export-csv').addEventListener('click', () => {
      if (window.LogModule && typeof window.LogModule.exportCsv === 'function') {
        window.LogModule.exportCsv();
      }
    });

    $('input-import-data').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        let parsed;
        try {
          parsed = JSON.parse(String(reader.result));
        } catch {
          showToast('Invalid JSON file — import aborted', 'error');
          return;
        }
        if (!isValidBackupObject(parsed)) {
          showToast('Backup format unrecognized — import aborted', 'error');
          return;
        }
        const sanitized = sanitizeState(parsed);
        openConfirm({
          title: 'Import backup?',
          message: `Replace current data with ${sanitized.slots.length} slots, ${sanitized.pools.length} pools, ${sanitized.usageLog.length} logs, and ${sanitized.fallbackChains.length} chains?`,
          confirmLabel: 'Import Backup',
          onConfirm: () => {
            saveState(sanitized);
            notifyDataChanged();
            updateNotificationSettingsUI();
            showToast(`Imported backup (${sanitized.slots.length} slots, ${sanitized.pools.length} pools)`, 'success');
          },
        });
      };
      reader.onerror = () => showToast('Could not read file', 'error');
      reader.readAsText(file);
    });

    $('btn-reset-defaults').addEventListener('click', () => {
      openConfirm({
        title: 'Restore default state?',
        message: 'This resets slots to Gemini, Claude, Grok, and AI Studio and clears pools, logs, and chains in ai_dashboard_v2. Any v1 backup key is untouched.',
        confirmLabel: 'Restore Defaults',
        onConfirm: () => {
          saveState(structuredCloneSafe(DEFAULT_STATE));
          notifyDataChanged();
          updateNotificationSettingsUI();
          showToast('Default dashboard restored');
        },
      });
    });

    // Confirm dialog actions
    $('btn-confirm-cancel').addEventListener('click', () => closeModal('modal-confirm'));
    $('btn-confirm-ok').addEventListener('click', () => {
      const cb = confirmCallback;
      closeModal('modal-confirm');
      if (typeof cb === 'function') cb();
    });

    // Cross-tab sync via storage event
    window.addEventListener('storage', (e) => {
      if (e.key !== STORAGE_KEY) return;
      try {
        const next = e.newValue ? sanitizeState(JSON.parse(e.newValue)) : structuredCloneSafe(DEFAULT_STATE);
        state = next;
        notifyDataChanged();
        updateNotificationSettingsUI();
      } catch {
        // Ignore malformed cross-tab update
      }
    });

    // Online / offline status updates
    window.addEventListener('online', updateOnlineBanner);
    window.addEventListener('offline', updateOnlineBanner);

    // PWA install prompt events
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      updateInstallUI();
    });

    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      updateInstallUI();
      showToast('AI Master Dashboard installed', 'success');
    });
  }

  /* ------------------------------------------------------------------------ */
  /* Service Worker Registration (skipped cleanly on file://)                 */
  /* ------------------------------------------------------------------------ */

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const isSecure =
      location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1';
    if (!isSecure) return;

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
        // Offline or restricted preview — app still works normally
      });
    });
  }

  /* ------------------------------------------------------------------------ */
  /* Public Core API for Modular Scripts (pools.js, log.js, router.js)        */
  /* ------------------------------------------------------------------------ */

  window.AIDashboard = {
    TASK_TYPES,
    TASK_TYPE_LABELS,
    STORAGE_KEY,
    STORAGE_KEY_V1,
    $,
    showEl,
    hideEl,
    isVisible,
    createEl,
    getSafeUrl,
    generateId,
    formatCompactNumber,
    sanitizeKeyHint,
    getResetRuleLabel,
    calculateResetTimestamp,
    formatCountdown,
    formatClockTime,
    showToast,
    copyText,
    openToolUrl,
    openModal,
    closeModal,
    openConfirm,
    getState: () => state,
    saveState,
    findSlot,
    findPool,
    notifyDataChanged,
    switchTab,
    getActiveTab: () => activeTab,
  };

  /* ------------------------------------------------------------------------ */
  /* Boot                                                                     */
  /* ------------------------------------------------------------------------ */

  function init() {
    if (!storageAvailable) {
      showEl($('storage-warning'));
    }
    bindEvents();
    updateOnlineBanner();

    if (window.PoolsModule && typeof window.PoolsModule.init === 'function') {
      window.PoolsModule.init();
    }
    if (window.LogModule && typeof window.LogModule.init === 'function') {
      window.LogModule.init();
    }
    if (window.RouterModule && typeof window.RouterModule.init === 'function') {
      window.RouterModule.init();
    }

    updateNotificationSettingsUI();
    updateInstallUI();
    updateBackupStats();

    // Activate initial tab from URL hash (without pushing extra history entry)
    switchTab(activeTab, false);

    if (migratedFromV1) {
      showToast('Migrated v1 slots & settings to v2', 'success');
    }

    if (tickIntervalId) clearInterval(tickIntervalId);
    tickIntervalId = window.setInterval(tick, 1000);

    registerServiceWorker();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
