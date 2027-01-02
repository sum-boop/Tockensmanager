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
  const STORAGE_KEY_V2 = 'ai_dashboard_v2';
  const STORAGE_KEY = 'ai_dashboard_v3';
  const LAST_EXPORT_KEY = 'ai_dashboard_last_export';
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
  const VALID_TABS = ['dashboard', 'tasks', 'pools', 'log', 'router', 'chains', 'radar', 'memory', 'github', 'settings'];
  const MODAL_IDS = [
    'modal-detail',
    'modal-hit-limit',
    'modal-slot-form',
    'modal-pool-form',
    'modal-chain-form',
    'modal-task-form',
    'modal-handoff',
    'modal-task-switch',
    'modal-roles',
    'modal-add-response',
    'modal-checkpoint',
    'modal-confirm',
    'modal-install-guide',
    'modal-onboarding',
    'help-drawer',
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
    version: 3,
    slots: DEFAULT_SLOTS.map((s) => ({ ...s, queuedTasks: [] })),
    pools: [],
    usageLog: [],
    fallbackChains: [],
    tasks: [],
    roles: {
      prompt_writer: [],
      executor: [],
      reviewer: [],
    },
    windowAlerts: {
      enabled: true,
      warnMinutesBefore: 60,
    },
    activeTaskId: null,
    settings: {
      notificationsEnabled: true,
      telegramBotToken: '',
      telegramChatId: '',
      handoffTemplates: {},
      fontSize: 'normal',
      highContrast: false,
      reduceMotion: false,
      colorblindMode: false,
      tourShown: false,
      seenTooltips: [],
      onboarded: false,
      defaultTaskType: 'coding',
      defaultRole: 'executor',
      notifSound: true,
      language: 'en',
      startScreen: 'dashboard',
      compactMode: false,
    },
  };

  /* ------------------------------------------------------------------------ */
  /* App Runtime State                                                        */
  /* ------------------------------------------------------------------------ */

  let storageAvailable = true;
  let migratedFrom = null; // 'v1' | 'v2' | null
  let state = loadState();
  let activeTab = getTabFromHash();
  let activeFilter = 'all'; // 'all' | 'ready' | 'cooldown' | 'queued'
  let activeDetailSlotId = null;
  let hitLimitSlotId = null;
  let hitLimitPoolId = null;
  let switchAccountTarget = null; // { slotId, poolId }
  let hitLimitPreset = '300'; // '300' | '360' | '1440' | 'daily_utc' | 'daily_ist' | 'custom'
  let hitLimitType = 'cooldown'; // 'cooldown' | 'exhausted'
  let editingSlotId = null;
  let confirmCallback = null;
  let deferredInstallPrompt = null;
  let tickIntervalId = null;
  let modalTriggerStack = [];
  let lastSrAnnounceMs = 0;
  let expandedSlotIds = new Set();
  let openSwipeWrap = null;
  let pendingRerenderAfterEdit = false;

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

  /** Creates a crisp inline SVG icon referencing the sprite in index.html. */
  function createIcon(symbolId, extraClass = '') {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', extraClass ? `ds-icon ${extraClass}` : 'ds-icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(ns, 'use');
    use.setAttribute('href', `#${symbolId}`);
    svg.appendChild(use);
    return svg;
  }

  /** Safe translation helper (delegates to window.I18nModule when loaded). */
  function t(key, fallback) {
    return window.I18nModule && typeof window.I18nModule.t === 'function'
      ? window.I18nModule.t(key, fallback)
      : fallback;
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

  /** Full locale-formatted integer using Intl.NumberFormat (e.g. 12,450). */
  function formatNumber(num) {
    const n = Math.round(Number(num) || 0);
    try {
      return new Intl.NumberFormat(undefined).format(n);
    } catch {
      return String(n);
    }
  }

  /** Formats a future reset timestamp as a single human line using Intl.RelativeTimeFormat. */
  function formatRelativeReset(resetAtMs, nowMs = Date.now()) {
    if (!resetAtMs) return '';
    const diffMs = resetAtMs - nowMs;
    if (diffMs <= 0) return 'Resets now';
    const diffSec = Math.round(diffMs / 1000);
    const diffMin = Math.round(diffSec / 60);
    const diffHr = Math.round(diffMin / 60);
    const diffDay = Math.round(diffHr / 24);
    try {
      const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
      if (diffMin < 1) return `Resets ${rtf.format(Math.max(1, diffSec), 'second')}`;
      if (diffMin < 60) return `Resets ${rtf.format(diffMin, 'minute')}`;
      if (diffHr < 48) return `Resets ${rtf.format(diffHr, 'hour')}`;
      return `Resets ${rtf.format(diffDay, 'day')}`;
    } catch {
      if (diffHr >= 1) return `Resets in ${diffHr} hours`;
      return `Resets in ${Math.max(1, diffMin)} min`;
    }
  }

  /** Formats an epoch timestamp with Intl.DateTimeFormat. */
  function formatDateTime(epochMs) {
    if (!epochMs) return '';
    try {
      return new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(epochMs));
    } catch {
      return new Date(epochMs).toLocaleString();
    }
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
    if (typeof raw.activeAccountId === 'string' && raw.activeAccountId.trim()) {
      slot.activeAccountId = raw.activeAccountId.trim();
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
      resetAt =
        resetRule === 'rolling_5h' || resetRule === 'custom_minutes'
          ? null
          : calculateResetTimestamp(resetRule, customMinutes, Date.now());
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
    if (typeof raw.limitedUntil === 'number' && Number.isFinite(raw.limitedUntil) && raw.limitedUntil > Date.now()) {
      pool.limitedUntil = Math.floor(raw.limitedUntil);
    }
    if (raw.quotaEstimated === true) {
      pool.quotaEstimated = true;
    }
    if (typeof raw.lastAutoSource === 'string' && raw.lastAutoSource.trim()) {
      pool.lastAutoSource = raw.lastAutoSource.trim().slice(0, 40);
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
    const entry = { id, ts, poolId, taskType, tokensEstimated, note };
    if (typeof raw.units === 'number' && Number.isFinite(raw.units) && raw.units >= 0) {
      entry.units = Math.round(raw.units);
    }
    if (typeof raw.cycleResetAt === 'number' && Number.isFinite(raw.cycleResetAt) && raw.cycleResetAt > 0) {
      entry.cycleResetAt = raw.cycleResetAt;
    }
    if (raw.estimated === true) {
      entry.estimated = true;
    }
    if (typeof raw.autoSource === 'string' && raw.autoSource.trim()) {
      entry.autoSource = raw.autoSource.trim().slice(0, 40);
    }
    if (typeof raw.autoEventId === 'string' && raw.autoEventId.trim()) {
      entry.autoEventId = raw.autoEventId.trim().slice(0, 64);
    }
    return entry;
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

  function sanitizeTask(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 80) : 'Untitled Task';
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId('task');
    const validTypes = ['coding', 'writing', 'reasoning', 'review', 'prompt'];
    const type = validTypes.includes(raw.type) ? raw.type : 'coding';
    const validStatuses = ['active', 'paused', 'waiting', 'blocked', 'complete'];
    const status = validStatuses.includes(raw.status) ? raw.status : 'active';
    const goal = typeof raw.goal === 'string' ? raw.goal.slice(0, 4000) : '';
    const validRoles = ['prompt_writer', 'executor', 'reviewer'];
    const currentRole = validRoles.includes(raw.currentRole) ? raw.currentRole : 'executor';
    const currentPoolId = typeof raw.currentPoolId === 'string' ? raw.currentPoolId.trim() : '';

    const cleanChain = (arr) =>
      Array.isArray(arr) ? [...new Set(arr.map((x) => String(x).trim()).filter(Boolean))] : [];

    const roleChains = {
      prompt_writer: raw.roleChains ? cleanChain(raw.roleChains.prompt_writer) : [],
      executor: raw.roleChains ? cleanChain(raw.roleChains.executor) : [],
      reviewer: raw.roleChains ? cleanChain(raw.roleChains.reviewer) : [],
    };

    const rawCtx = raw.context && typeof raw.context === 'object' ? raw.context : {};
    const files = Array.isArray(rawCtx.files)
      ? rawCtx.files
          .filter((f) => f && typeof f === 'object')
          .map((f) => ({
            name: typeof f.name === 'string' ? f.name.trim().slice(0, 120) : 'snippet.txt',
            content: typeof f.content === 'string' ? f.content.slice(0, 20000) : '',
          }))
      : [];
    const context = {
      originalPrompt: typeof rawCtx.originalPrompt === 'string' ? rawCtx.originalPrompt.slice(0, 8000) : '',
      runningSummary: typeof rawCtx.runningSummary === 'string' ? rawCtx.runningSummary.slice(0, 4000) : '',
      openQuestions: Array.isArray(rawCtx.openQuestions)
        ? rawCtx.openQuestions.map((q) => String(q).trim()).filter(Boolean)
        : [],
      files,
    };

    const history = Array.isArray(raw.history)
      ? raw.history
          .filter((h) => h && typeof h === 'object')
          .map((h) => ({
            ts: typeof h.ts === 'number' && Number.isFinite(h.ts) ? Math.floor(h.ts) : Date.now(),
            role: validRoles.includes(h.role) ? h.role : currentRole,
            poolId: typeof h.poolId === 'string' ? h.poolId : '',
            action: typeof h.action === 'string' ? h.action : 'note',
            text: typeof h.text === 'string' ? h.text.slice(0, 8000) : '',
            response: typeof h.response === 'string' ? h.response.slice(0, 8000) : '',
            tokens: typeof h.tokens === 'number' && Number.isFinite(h.tokens) && h.tokens >= 0 ? Math.round(h.tokens) : 0,
          }))
      : [];

    const queuedSubprompts = Array.isArray(raw.queuedSubprompts)
      ? raw.queuedSubprompts.map((s) => String(s).trim()).filter(Boolean)
      : [];

    const checkpoints = Array.isArray(raw.checkpoints)
      ? raw.checkpoints
          .filter((c) => c && typeof c === 'object' && c.snapshot)
          .slice(0, 25)
          .map((c) => ({
            ts: typeof c.ts === 'number' && Number.isFinite(c.ts) ? Math.floor(c.ts) : Date.now(),
            label: typeof c.label === 'string' ? c.label.slice(0, 80) : 'Checkpoint',
            snapshot: c.snapshot,
          }))
      : [];

    const nowMs = Date.now();
    return {
      id,
      title,
      type,
      status,
      goal,
      currentRole,
      currentPoolId,
      roleChains,
      context,
      history,
      queuedSubprompts,
      checkpoints,
      needsSwitch: Boolean(raw.needsSwitch),
      switchReason: typeof raw.switchReason === 'string' ? raw.switchReason.slice(0, 200) : '',
      createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? Math.floor(raw.createdAt) : nowMs,
      updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? Math.floor(raw.updatedAt) : nowMs,
      completedAt:
        typeof raw.completedAt === 'number' && Number.isFinite(raw.completedAt) ? Math.floor(raw.completedAt) : null,
    };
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
    const tasks = Array.isArray(raw.tasks) ? raw.tasks.map(sanitizeTask).filter(Boolean) : [];

    const cleanRoleList = (arr) =>
      Array.isArray(arr) ? [...new Set(arr.map((x) => String(x).trim()).filter(Boolean))] : [];
    const roles = {
      prompt_writer: raw.roles ? cleanRoleList(raw.roles.prompt_writer) : [],
      executor: raw.roles ? cleanRoleList(raw.roles.executor) : [],
      reviewer: raw.roles ? cleanRoleList(raw.roles.reviewer) : [],
    };

    const rawAlerts = raw.windowAlerts && typeof raw.windowAlerts === 'object' ? raw.windowAlerts : {};
    const windowAlerts = {
      enabled: typeof rawAlerts.enabled === 'boolean' ? rawAlerts.enabled : true,
      warnMinutesBefore:
        typeof rawAlerts.warnMinutesBefore === 'number' &&
        Number.isFinite(rawAlerts.warnMinutesBefore) &&
        rawAlerts.warnMinutesBefore >= 5
          ? Math.min(720, Math.round(rawAlerts.warnMinutesBefore))
          : 60,
    };

    const activeTaskId = typeof raw.activeTaskId === 'string' && raw.activeTaskId.trim() ? raw.activeTaskId.trim() : null;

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

    const handoffTemplates = {};
    if (raw.settings && raw.settings.handoffTemplates && typeof raw.settings.handoffTemplates === 'object') {
      Object.entries(raw.settings.handoffTemplates).forEach(([k, v]) => {
        if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
          handoffTemplates[k] = v.slice(0, 4000);
        }
      });
    }

    const validFontSizes = ['small', 'normal', 'large'];
    const fontSize =
      raw.settings && validFontSizes.includes(raw.settings.fontSize) ? raw.settings.fontSize : 'normal';
    const highContrast = Boolean(raw.settings && raw.settings.highContrast);
    const reduceMotion = Boolean(raw.settings && raw.settings.reduceMotion);
    const colorblindMode = Boolean(raw.settings && raw.settings.colorblindMode);
    const tourShown = Boolean(raw.settings && raw.settings.tourShown);
    const seenTooltips =
      raw.settings && Array.isArray(raw.settings.seenTooltips)
        ? [...new Set(raw.settings.seenTooltips.map((t) => String(t).trim()).filter(Boolean))]
        : [];
    const onboarded = Boolean(raw.settings && raw.settings.onboarded);
    const validPrefTaskTypes = ['coding', 'writing', 'reasoning', 'review', 'prompt'];
    const defaultTaskType =
      raw.settings && validPrefTaskTypes.includes(raw.settings.defaultTaskType)
        ? raw.settings.defaultTaskType
        : 'coding';
    const validPrefRoles = ['prompt_writer', 'executor', 'reviewer'];
    const defaultRole =
      raw.settings && validPrefRoles.includes(raw.settings.defaultRole) ? raw.settings.defaultRole : 'executor';
    const notifSound =
      raw.settings && typeof raw.settings.notifSound === 'boolean' ? raw.settings.notifSound : true;
    const language =
      raw.settings && (raw.settings.language === 'en' || raw.settings.language === 'hinglish')
        ? raw.settings.language
        : 'en';
    const startScreen =
      raw.settings && (raw.settings.startScreen === 'dashboard' || raw.settings.startScreen === 'tasks')
        ? raw.settings.startScreen
        : 'dashboard';
    const compactMode = Boolean(raw.settings && raw.settings.compactMode);

    return {
      version: 3,
      slots,
      pools,
      usageLog,
      fallbackChains,
      tasks,
      roles,
      windowAlerts,
      activeTaskId,
      settings: {
        notificationsEnabled,
        telegramBotToken,
        telegramChatId,
        handoffTemplates,
        fontSize,
        highContrast,
        reduceMotion,
        colorblindMode,
        tourShown,
        seenTooltips,
        onboarded,
        defaultTaskType,
        defaultRole,
        notifSound,
        language,
        startScreen,
        compactMode,
      },
    };
  }

  function isValidBackupObject(parsed) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const hasSlots = Array.isArray(parsed.slots);
    const hasPools = Array.isArray(parsed.pools);
    const hasLog = Array.isArray(parsed.usageLog);
    const hasChains = Array.isArray(parsed.fallbackChains);
    const hasTasks = Array.isArray(parsed.tasks);
    // Accept v1, v2, and v3 backups
    return hasSlots || hasPools || hasLog || hasChains || hasTasks;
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

  function persistInitialState(data) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      storageAvailable = false;
    }
  }

  function loadState() {
    if (!testLocalStorage()) {
      storageAvailable = false;
      return structuredCloneSafe(DEFAULT_STATE);
    }
    let rawV3 = null;
    try {
      // 1. Prefer v3 if present
      rawV3 = window.localStorage.getItem(STORAGE_KEY);
      if (rawV3) {
        return sanitizeState(JSON.parse(rawV3));
      }

      // 2. Non-destructive auto-migration from ai_dashboard_v2 -> ai_dashboard_v3
      const rawV2 = window.localStorage.getItem(STORAGE_KEY_V2);
      if (rawV2) {
        const parsedV2 = JSON.parse(rawV2);
        if (parsedV2 && typeof parsedV2 === 'object') {
          const migrated = sanitizeState({
            ...parsedV2,
            version: 3,
            tasks: [],
            roles: { prompt_writer: [], executor: [], reviewer: [] },
            windowAlerts: { enabled: true, warnMinutesBefore: 60 },
            activeTaskId: null,
          });
          migratedFrom = 'v2';
          // Preserve ai_dashboard_v2 untouched as backup
          persistInitialState(migrated);
          return migrated;
        }
      }

      // 3. Non-destructive auto-migration from ai_dashboard_v1 -> ai_dashboard_v3
      const rawV1 = window.localStorage.getItem(STORAGE_KEY_V1);
      if (rawV1) {
        const parsedV1 = JSON.parse(rawV1);
        if (parsedV1 && typeof parsedV1 === 'object') {
          const migrated = sanitizeState({
            version: 3,
            slots: parsedV1.slots,
            pools: [],
            usageLog: [],
            fallbackChains: [],
            tasks: [],
            settings: parsedV1.settings,
          });
          migratedFrom = 'v1';
          // Preserve ai_dashboard_v1 untouched as backup
          persistInitialState(migrated);
          return migrated;
        }
      }

      // 4. Fresh install
      const initial = structuredCloneSafe(DEFAULT_STATE);
      persistInitialState(initial);
      return initial;
    } catch {
      if (rawV3) {
        try {
          window.localStorage.setItem('ai_dashboard_v3_corrupt', rawV3);
        } catch {
          // Ignore backup write failures
        }
      }
      return structuredCloneSafe(DEFAULT_STATE);
    }
  }

  let suppressSyncPush = false;

  function saveState(nextState = state, showWarn = true) {
    state = nextState;
    state.version = 3;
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
      return;
    }
    if (!suppressSyncPush && window.SyncModule && typeof window.SyncModule.schedulePush === 'function') {
      window.SyncModule.schedulePush();
    }
  }

  function applySyncedState(rawCloudState) {
    const sanitized = sanitizeState(rawCloudState);
    // Never overwrite local Telegram credentials with empty/missing cloud values
    if (state.settings && state.settings.telegramBotToken) {
      sanitized.settings.telegramBotToken = state.settings.telegramBotToken;
    } else {
      sanitized.settings.telegramBotToken = '';
    }
    if (state.settings && state.settings.telegramChatId) {
      sanitized.settings.telegramChatId = state.settings.telegramChatId;
    } else {
      sanitized.settings.telegramChatId = '';
    }
    suppressSyncPush = true;
    try {
      saveState(sanitized, true);
    } finally {
      suppressSyncPush = false;
    }
    applyAccessibilitySettings();
    applyPreferences();
    notifyDataChanged();
    updateNotificationSettingsUI();
    updateWorkflowSettingsUI();
    updateAccessibilitySettingsUI();
  }

  function findSlot(slotId) {
    return state.slots.find((s) => s.id === slotId) || null;
  }

  function findPool(poolId) {
    return state.pools.find((p) => p.id === poolId) || null;
  }

  function getPoolsForSlot(slotId) {
    if (!slotId) return [];
    return state.pools.filter((p) => p.slotId === slotId);
  }

  function isPoolLimited(pool, nowMs = Date.now()) {
    return Boolean(pool && typeof pool.limitedUntil === 'number' && pool.limitedUntil > nowMs);
  }

  function isPoolQuotaFull(pool, nowMs = Date.now()) {
    if (!pool || !pool.quotaTotal || pool.quotaTotal <= 0) return false;
    if (pool.quotaUsed < pool.quotaTotal) return false;
    if (pool.resetAt && pool.resetAt <= nowMs) return false;
    return true;
  }

  function isPoolReadyStatus(pool, nowMs = Date.now()) {
    if (!pool) return false;
    if (isPoolLimited(pool, nowMs)) return false;
    if (isPoolQuotaFull(pool, nowMs)) return false;
    const slot = findSlot(pool.slotId);
    if (slot && slot.status !== 'ready' && (!slot.resetAt || slot.resetAt > nowMs)) {
      return false;
    }
    return true;
  }

  function getPoolRemaining(pool) {
    if (!pool || !pool.quotaTotal || pool.quotaTotal <= 0) return Infinity;
    return Math.max(0, pool.quotaTotal - pool.quotaUsed);
  }

  function formatPoolRemainingText(pool) {
    if (!pool) return '';
    if (!pool.quotaTotal || pool.quotaTotal <= 0) return 'Unlimited';
    const rem = Math.max(0, pool.quotaTotal - pool.quotaUsed);
    const unit = pool.quotaUnit === 'requests' ? 'requests' : 'tokens';
    return `${formatNumber(rem)} ${unit} left`;
  }

  function getActivePoolForSlot(slotId, nowMs = Date.now()) {
    const slot = findSlot(slotId);
    const pools = getPoolsForSlot(slotId);
    if (pools.length === 0) return null;
    if (slot && slot.activeAccountId) {
      const active = pools.find((p) => p.id === slot.activeAccountId);
      if (active) return active;
    }
    return pools.find((p) => isPoolReadyStatus(p, nowMs)) || pools[0];
  }

  function getBestReadyPoolForSlot(slotId, excludePoolId = null, nowMs = Date.now()) {
    const candidates = getPoolsForSlot(slotId).filter(
      (p) => p.id !== excludePoolId && isPoolReadyStatus(p, nowMs)
    );
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      const remA = getPoolRemaining(a);
      const remB = getPoolRemaining(b);
      if (remA !== remB) {
        if (remA === Infinity) return -1;
        if (remB === Infinity) return 1;
        return remB - remA;
      }
      if (Boolean(a.starred) !== Boolean(b.starred)) return a.starred ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
    return candidates[0];
  }

  function setActivePoolForSlot(slotId, poolId) {
    const slot = findSlot(slotId);
    if (!slot) return false;
    if (poolId) slot.activeAccountId = poolId;
    else delete slot.activeAccountId;
    saveState();
    return true;
  }

  function useAccountAndOpen(slot, pool) {
    if (!slot || !pool) return;
    slot.activeAccountId = pool.id;
    saveState();
    notifyDataChanged();
    showToast(`Switched to ${pool.label}. Log in yourself on the site.`, 'success');
    openToolUrl(slot);
  }

  function getEffectiveSlotState(slot, nowMs = Date.now()) {
    const pools = getPoolsForSlot(slot.id);
    const slotCooling = slot.status !== 'ready' && Boolean(slot.resetAt) && slot.resetAt > nowMs;
    if (pools.length === 0) {
      return {
        pools,
        readyPools: [],
        activePool: null,
        bestReadyPool: null,
        allAccountsLimited: false,
        isEffectivelyCooling: slotCooling,
        earliestResetAt: slotCooling ? slot.resetAt : null,
      };
    }
    const readyPools = pools.filter((p) => isPoolReadyStatus(p, nowMs));
    const activePool = getActivePoolForSlot(slot.id, nowMs);
    const allAccountsLimited = readyPools.length === 0;
    let earliestResetAt = null;
    if (allAccountsLimited) {
      pools.forEach((p) => {
        const candidates = [];
        if (isPoolLimited(p, nowMs)) candidates.push(p.limitedUntil);
        if (isPoolQuotaFull(p, nowMs) && p.resetAt && p.resetAt > nowMs) candidates.push(p.resetAt);
        if (slotCooling) candidates.push(slot.resetAt);
        if (candidates.length > 0) {
          const until = Math.max(...candidates);
          if (!earliestResetAt || until < earliestResetAt) earliestResetAt = until;
        }
      });
    }
    const bestReadyPool =
      activePool && !isPoolReadyStatus(activePool, nowMs)
        ? getBestReadyPoolForSlot(slot.id, activePool.id, nowMs)
        : null;
    return {
      pools,
      readyPools,
      activePool,
      bestReadyPool,
      allAccountsLimited,
      isEffectivelyCooling: slotCooling || allAccountsLimited,
      earliestResetAt: slotCooling && !allAccountsLimited ? slot.resetAt : earliestResetAt,
    };
  }

  function openSwitchAccountModal(slot, limitedPool, nextPool) {
    if (!slot || !nextPool) return;
    switchAccountTarget = { slotId: slot.id, poolId: nextPool.id };
    const titleEl = $('switch-account-title');
    const msgEl = $('switch-account-message');
    const metaEl = $('switch-account-meta');
    const useBtn = $('btn-switch-account-use');
    if (titleEl) titleEl.textContent = `${slot.emoji} Switch ${slot.name} account`;
    if (msgEl) {
      msgEl.textContent = `${limitedPool ? limitedPool.label : 'Current account'} hit its limit. Ready account with the most remaining: ${nextPool.label}.`;
    }
    if (metaEl) {
      const remText = formatPoolRemainingText(nextPool);
      const resetText = nextPool.resetAt && nextPool.resetAt > Date.now()
        ? ` · ${formatRelativeReset(nextPool.resetAt, Date.now())}`
        : '';
      metaEl.textContent = `${remText}${resetText}`;
    }
    if (useBtn) useBtn.textContent = `Use ${nextPool.label}`;
    openModal('modal-switch-account');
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
      const readyText = t('statusReady', 'Ready');
      return {
        icon: 'i-check-circle',
        label: queueLen > 0 ? `${readyText} · ${queueLen}` : readyText,
        textClass: 'text-emerald-400',
        dotBg: 'bg-emerald-500',
        barBg: 'bg-emerald-500',
        cardBorder: queueLen > 0 ? 'border-emerald-500/30' : 'border-borderSubtle',
      };
    }
    if (slot.status === 'exhausted') {
      return {
        icon: 'i-pause',
        label: t('statusLimitReached', 'Limit reached'),
        textClass: 'text-amber-300',
        dotBg: 'bg-amber-500',
        barBg: 'bg-amber-500',
        cardBorder: 'border-borderSubtle',
      };
    }
    return {
      icon: 'i-clock',
      label: t('statusCooling', 'Cooling'),
      textClass: 'text-amber-300',
      dotBg: 'bg-amber-500',
      barBg: 'bg-amber-500',
      cardBorder: 'border-borderSubtle',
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
      `toast-item pointer-events-auto px-4 py-2.5 rounded-xl border text-sm font-medium text-center ${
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
      showToast('Invalid launch URL. Edit this AI tool to fix it.', 'warning');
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

  const TELEGRAM_TIMEOUT_MS = 10000;
  const TELEGRAM_REVEAL_MS = 10000;
  let telegramRevealTimerId = null;

  /** Shows or clears an inline field error linked via aria-describedby. */
  function setFieldError(inputEl, errorEl, message = '') {
    if (!inputEl) return;
    const msg = String(message || '').trim();
    if (errorEl) {
      if (!errorEl.id) errorEl.id = `err-${inputEl.id || 'field'}`;
      errorEl.textContent = msg;
      errorEl.classList.toggle('is-hidden', !msg);
      const described = (inputEl.getAttribute('aria-describedby') || '')
        .split(/\s+/)
        .filter((id) => id && id !== errorEl.id);
      if (msg) described.push(errorEl.id);
      if (described.length > 0) {
        inputEl.setAttribute('aria-describedby', described.join(' '));
      } else {
        inputEl.removeAttribute('aria-describedby');
      }
    }
    if (msg) {
      inputEl.setAttribute('aria-invalid', 'true');
    } else {
      inputEl.removeAttribute('aria-invalid');
    }
  }

  /** Re-masks the Telegram bot token field and clears any reveal timer. */
  function hideTelegramToken() {
    if (telegramRevealTimerId) {
      window.clearTimeout(telegramRevealTimerId);
      telegramRevealTimerId = null;
    }
    const input = $('input-telegram-token');
    const toggleBtn = $('btn-toggle-telegram-token');
    if (input) input.type = 'password';
    if (toggleBtn) {
      toggleBtn.textContent = t('showToken', 'Show');
      toggleBtn.setAttribute('aria-pressed', 'false');
    }
  }

  /** Sends a Telegram reminder directly from the client with a 10s timeout. Never logs token. */
  async function sendTelegramRequest(text) {
    const token = (state.settings.telegramBotToken || '').trim();
    const chatId = (state.settings.telegramChatId || '').trim();
    if (!token || !chatId) return { ok: false, reason: 'missing' };
    // Basic sanity check to prevent malformed URLs while keeping ':' in bot token
    if (/[\s/?#]/.test(token)) return { ok: false, reason: 'invalid' };

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeoutId = controller
      ? window.setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS)
      : null;

    const endpoint = `https://api.telegram.org/bot${token}/sendMessage`;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
        }),
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!response.ok) {
        return { ok: false, reason: 'rejected' };
      }
      return { ok: true, reason: 'ok' };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { ok: false, reason: 'timeout' };
      }
      return { ok: false, reason: 'network' };
    } finally {
      if (timeoutId) window.clearTimeout(timeoutId);
    }
  }

  async function sendTelegramMessage(text, { silent = true } = {}) {
    const result = await sendTelegramRequest(text);
    if (!result.ok && !silent) {
      if (result.reason === 'timeout') {
        showToast(t('telegramTimeout', 'Timed out after 10s. Check your connection and try again.'), 'warning');
      } else if (result.reason === 'rejected' || result.reason === 'invalid') {
        showToast(t('telegramFailed', 'Telegram rejected the request. Check token and chat ID.'), 'warning');
      } else if (result.reason === 'network') {
        showToast(t('telegramNetworkErr', 'Could not reach Telegram. Try again.'), 'warning');
      }
    }
    return result.ok;
  }

  function sendReadyNotification(slot) {
    const queueLen = slot.queuedTasks.length;
    const body =
      queueLen > 0
        ? `${slot.name} is ready — ${queueLen} queued ${queueLen === 1 ? 'prompt' : 'prompts'} waiting.`
        : `${slot.name} cooldown finished and is ready to use.`;

    // Always show non-blocking in-app toast & optional chime
    showToast(`${slot.emoji} ${slot.name} is ready!`, 'success');
    if (window.UXModule && typeof window.UXModule.playChime === 'function') {
      window.UXModule.playChime();
    }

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
    const nowMs = Date.now();
    return state.slots.filter((slot) => {
      const eff = getEffectiveSlotState(slot, nowMs);
      if (activeFilter === 'ready') return !eff.isEffectivelyCooling;
      if (activeFilter === 'cooldown') return eff.isEffectivelyCooling;
      if (activeFilter === 'queued') return slot.queuedTasks.length > 0;
      return true;
    });
  }

  function renderSummary() {
    const nowMs = Date.now();
    const total = state.slots.length;
    const ready = state.slots.filter((s) => !getEffectiveSlotState(s, nowMs).isEffectivelyCooling).length;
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

  function closeOpenSwipe() {
    if (!openSwipeWrap) return;
    const fg = openSwipeWrap.querySelector('.slot-card-foreground');
    if (fg) {
      fg.style.transition = 'transform 160ms ease';
      fg.style.transform = 'translateX(0px)';
    }
    openSwipeWrap = null;
  }

  function deleteSlotWithUndo(slot) {
    const idx = state.slots.findIndex((s) => s.id === slot.id);
    if (idx === -1) return;
    const snapshot = structuredCloneSafe(slot);
    state.slots.splice(idx, 1);
    expandedSlotIds.delete(slot.id);
    saveState();
    renderGrid();
    if (window.UXModule && typeof window.UXModule.showUndoToast === 'function') {
      window.UXModule.showUndoToast(`Deleted ${snapshot.name}`, () => {
        if (!findSlot(snapshot.id)) {
          state.slots.splice(Math.min(idx, state.slots.length), 0, snapshot);
          saveState();
          renderGrid();
          showToast(`Restored ${snapshot.name}`, 'success');
        }
      });
    } else {
      showToast(`${snapshot.name} deleted`);
    }
  }

  function openSlotQuickMenu(slot) {
    const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);
    const existing = $('slot-quick-menu-overlay');
    if (existing) existing.remove();
    if (window.UXModule && window.UXModule.haptic) window.UXModule.haptic(12);

    const overlay = createEl(
      'div',
      'fixed inset-0 z-50 modal-backdrop flex items-end sm:items-center justify-center p-4'
    );
    overlay.id = 'slot-quick-menu-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', `${slot.name}: ${t('moreActions', 'More actions')}`);

    const sheet = createEl(
      'div',
      'ux-enter modal-panel ds-modal-dialog w-full max-w-xs p-3 space-y-1.5'
    );
    const header = createEl(
      'div',
      'px-2 py-1.5 flex items-center justify-between border-b border-borderSubtle mb-1'
    );
    header.appendChild(createEl('span', 'text-sm font-semibold text-slate-100 truncate', `${slot.emoji} ${slot.name}`));
    const closeBtn = createEl('button', 'ds-btn ds-btn-ghost ds-btn-icon');
    closeBtn.appendChild(createIcon('i-x'));
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close menu');
    closeBtn.addEventListener('click', () => overlay.remove());
    header.appendChild(closeBtn);
    sheet.appendChild(header);

    const addAction = (label, cls, fn) => {
      const btn = createEl(
        'button',
        `w-full min-h-[44px] px-3 rounded-xl text-left text-sm font-medium transition-colors ${cls}`,
        label
      );
      btn.type = 'button';
      btn.addEventListener('click', () => {
        overlay.remove();
        fn();
      });
      sheet.appendChild(btn);
    };

    if (slot.queuedTasks.length > 0) {
      addAction(`Copy prompt queue (${slot.queuedTasks.length})`, 'bg-canvas hover:bg-surfaceHover text-emerald-300', () => {
        copyText(slot.queuedTasks.join('\n\n---\n\n'), `Copied ${slot.queuedTasks.length} queued prompts`);
      });
    }
    addAction(t('markReady', 'Mark ready now'), 'bg-canvas hover:bg-surfaceHover text-slate-100', () => {
      slot.status = 'ready';
      slot.resetAt = null;
      slot.startedAt = null;
      slot.pendingVerify = false;
      saveState();
      renderGrid();
      showToast(`${slot.name} marked Ready`, 'success');
    });
    addAction(t('resetTimer', 'Reset timer (Hit Limit)'), 'bg-canvas hover:bg-surfaceHover text-amber-300', () => openHitLimitModal(slot.id));
    addAction(t('editTool', 'Edit AI Tool'), 'bg-canvas hover:bg-surfaceHover text-slate-200', () => openSlotFormModal(slot.id));
    addAction(t('deleteTool', 'Delete AI Tool'), 'bg-canvas hover:bg-red-500/15 text-red-300', () => deleteSlotWithUndo(slot));

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.remove();
    });
    overlay.appendChild(sheet);
    document.body.appendChild(overlay);
  }

  function buildSlotCard(slot, nowMs) {
    const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);
    const eff = getEffectiveSlotState(slot, nowMs);
    const info = getStatusDisplay(slot);
    const isSlotCooling = slot.status !== 'ready' && slot.resetAt;
    const isAllLimited = !isSlotCooling && eff.allAccountsLimited;
    const isCooling = Boolean(isSlotCooling || isAllLimited);
    const displayResetAt = isSlotCooling ? slot.resetAt : eff.earliestResetAt;
    const remaining = isCooling && displayResetAt ? Math.max(0, displayResetAt - nowMs) : 0;
    const queueLen = slot.queuedTasks.length;
    const isExpanded = expandedSlotIds.has(slot.id);

    const swipeWrap = createEl('div', 'slot-swipe-wrap');

    // Revealed swipe-left quick actions (Edit / Delete / Hit Limit)
    const swipeActions = createEl('div', 'slot-swipe-actions');
    const swHit = createEl('button', 'bg-amber-600 hover:bg-amber-500', 'Hit');
    swHit.type = 'button';
    swHit.setAttribute('aria-label', `Hit limit on ${slot.name}`);
    swHit.addEventListener('click', (e) => {
      e.stopPropagation();
      closeOpenSwipe();
      openHitLimitModal(slot.id);
    });
    const swEdit = createEl('button', 'bg-sky-600 hover:bg-sky-500', 'Edit');
    swEdit.type = 'button';
    swEdit.setAttribute('aria-label', `Edit ${slot.name}`);
    swEdit.addEventListener('click', (e) => {
      e.stopPropagation();
      closeOpenSwipe();
      openSlotFormModal(slot.id);
    });
    const swDel = createEl('button', 'bg-red-600 hover:bg-red-500', 'Delete');
    swDel.type = 'button';
    swDel.setAttribute('aria-label', `Delete ${slot.name}`);
    swDel.addEventListener('click', (e) => {
      e.stopPropagation();
      closeOpenSwipe();
      deleteSlotWithUndo(slot);
    });
    swipeActions.appendChild(swHit);
    swipeActions.appendChild(swEdit);
    swipeActions.appendChild(swDel);
    swipeWrap.appendChild(swipeActions);

    const card = createEl(
      'article',
      `slot-card slot-card-foreground group relative rounded-xl bg-surface border ${info.cardBorder} p-4 sm:p-5 flex flex-col gap-4 transition-colors hover:bg-surfaceHover cursor-pointer overflow-hidden`
    );
    card.dataset.slotId = slot.id;
    card.dataset.status = slot.status;
    card.setAttribute('tabindex', '0');
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `${slot.name}, ${info.label}. Tap for details and queue, or hold for quick menu.`);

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
    const emojiEl = createEl('span', 'ux-emoji text-2xl leading-none shrink-0', slot.emoji);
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

    const rightWrap = createEl('div', 'flex items-start gap-1.5 shrink-0');
    const statusWrap = createEl('div', 'flex flex-col items-end gap-0.5 shrink-0 pt-1');
    const statusBadge = createEl(
      'span',
      `ds-status-chip ${info.textClass}`
    );
    statusBadge.appendChild(createIcon(info.icon, 'ds-icon-sm'));
    statusBadge.appendChild(document.createTextNode(info.label));
    statusBadge.dataset.role = 'status';

    const pctRounded = Math.round(getProgressPercent(slot, nowMs));
    const pctBadge = createEl(
      'span',
      'cb-pct-badge font-mono tabular-nums text-xs font-semibold text-slate-300',
      `${pctRounded}%`
    );
    pctBadge.dataset.role = 'cb-pct';

    // Screen-reader live region updated every 30s (not every second)
    const srStatus = createEl(
      'span',
      'sr-only',
      isCooling ? `${slot.name} ${info.label}, ${formatCountdown(remaining)} remaining` : `${slot.name} ${info.label}`
    );
    srStatus.setAttribute('aria-live', 'polite');
    srStatus.dataset.role = 'sr-status';

    statusWrap.appendChild(statusBadge);
    statusWrap.appendChild(pctBadge);
    statusWrap.appendChild(srStatus);

    const moreMenuBtn = createEl(
      'button',
      'ds-btn ds-btn-secondary ds-btn-icon -mr-1.5 -mt-1'
    );
    moreMenuBtn.appendChild(createIcon('i-more'));
    moreMenuBtn.type = 'button';
    moreMenuBtn.dataset.role = 'quick-menu';
    moreMenuBtn.title = t('moreActions', 'More actions');
    moreMenuBtn.setAttribute('aria-label', `${slot.name}: ${t('moreActions', 'More actions')}`);
    moreMenuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (openSwipeWrap === swipeWrap) closeOpenSwipe();
      openSlotQuickMenu(slot);
    });

    rightWrap.appendChild(statusWrap);
    rightWrap.appendChild(moreMenuBtn);

    topRow.appendChild(identity);
    topRow.appendChild(rightWrap);
    card.appendChild(topRow);

    // Center readout: tap toggles inline queued tasks preview
    const center = createEl('div', 'min-h-[60px] flex flex-col justify-center rounded-lg px-1 -mx-1 hover:bg-canvas/40 transition-colors');
    center.setAttribute('title', queueLen > 0 ? 'Tap to expand queued prompts' : 'Tap to preview queue');
    const coolingTone = 'text-slate-100';
    const timerEl = createEl(
      'p',
      isCooling
        ? `font-mono tabular-nums text-3xl sm:text-[32px] font-semibold leading-tight tracking-tight ${coolingTone}`
        : 'text-3xl sm:text-[32px] font-semibold leading-tight tracking-tight text-emerald-400',
      isCooling
        ? (displayResetAt ? formatCountdown(remaining) : t('statusExhausted', 'Limit hit'))
        : t('statusReady', 'Ready')
    );
    timerEl.dataset.role = 'countdown';

    let subText;
    if (isCooling) {
      if (isAllLimited) {
        subText = displayResetAt
          ? `All ${eff.pools.length} accounts limited · resets ${formatClockTime(displayResetAt)}`
          : `All ${eff.pools.length} accounts hit limit`;
      } else {
        subText = `${t('resetsAt', 'Resets')} ${formatClockTime(displayResetAt)}`;
      }
    } else if (eff.pools.length > 1) {
      subText = `${eff.activePool ? eff.activePool.label : 'No active'} · ${eff.readyPools.length}/${eff.pools.length} ready`;
    } else if (eff.pools.length === 1) {
      subText = `${eff.activePool.label} · ${formatPoolRemainingText(eff.activePool)}`;
    } else {
      subText = queueLen > 0
        ? `${queueLen} ${queueLen === 1 ? 'prompt' : 'prompts'} ready · tap to ${isExpanded ? 'hide' : 'peek'}`
        : t('noQueuedTasks', 'No queued tasks');
    }
    const subEl = createEl(
      'p',
      'ds-cooling-note mt-1 truncate tabular-nums',
      subText
    );
    subEl.dataset.role = 'sub';
    center.appendChild(timerEl);
    center.appendChild(subEl);
    center.addEventListener('click', (e) => {
      e.stopPropagation();
      if (openSwipeWrap === swipeWrap) {
        closeOpenSwipe();
        return;
      }
      if (expandedSlotIds.has(slot.id)) expandedSlotIds.delete(slot.id);
      else expandedSlotIds.add(slot.id);
      renderGrid();
    });
    card.appendChild(center);

    // Inline expandable queued prompt list
    if (isExpanded) {
      const expandBox = createEl(
        'div',
        'slot-inline-expand rounded-xl bg-canvas border border-borderSubtle p-3 space-y-2'
      );
      expandBox.addEventListener('click', (e) => e.stopPropagation());
      if (queueLen === 0) {
        const emptyRow = createEl('div', 'flex items-center justify-between gap-2');
        emptyRow.appendChild(createEl('span', 'text-xs text-slate-400', 'Queue is empty.'));
        const addBtn = createEl('button', 'min-h-[44px] px-3 rounded-lg bg-surface hover:bg-surfaceHover border border-borderSubtle text-xs font-medium text-emerald-300', '+ Add Prompt');
        addBtn.type = 'button';
        addBtn.addEventListener('click', () => openDetailModal(slot.id));
        emptyRow.appendChild(addBtn);
        expandBox.appendChild(emptyRow);
      } else {
        slot.queuedTasks.slice(0, 4).forEach((txt, i) => {
          const item = createEl('div', 'flex items-start justify-between gap-2 rounded-lg bg-surface border border-borderSubtle p-2');
          item.appendChild(createEl('p', 'text-xs text-slate-200 line-clamp-2 flex-1 break-words', `${i + 1}. ${txt}`));
          const cBtn = createEl('button', 'min-h-[44px] px-3 rounded-md bg-canvas hover:bg-surfaceHover border border-borderSubtle text-xs font-medium text-emerald-300 shrink-0', 'Copy');
          cBtn.type = 'button';
          cBtn.setAttribute('aria-label', `Copy queued prompt ${i + 1} for ${slot.name}`);
          cBtn.addEventListener('click', () => {
            if (window.UXModule && window.UXModule.haptic) window.UXModule.haptic(8);
            copyText(txt);
          });
          item.appendChild(cBtn);
          expandBox.appendChild(item);
        });
        if (queueLen > 4) {
          const moreBtn = createEl('button', 'w-full min-h-[44px] text-xs font-medium text-slate-300 hover:text-emerald-300 underline', `View all ${queueLen} queued prompts`);
          moreBtn.type = 'button';
          moreBtn.addEventListener('click', () => openDetailModal(slot.id));
          expandBox.appendChild(moreBtn);
        }
      }
      card.appendChild(expandBox);
    }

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
        'ds-btn ds-btn-secondary ds-btn-icon'
      );
      yesBtn.appendChild(createIcon('i-check', 'ds-icon-sm ds-icon-success'));
      yesBtn.type = 'button';
      yesBtn.setAttribute('aria-label', `Confirm ${slot.name} reset on time`);
      yesBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.UXModule && window.UXModule.haptic) window.UXModule.haptic(10);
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
        'ds-btn ds-btn-secondary ds-btn-icon'
      );
      noBtn.appendChild(createIcon('i-x', 'ds-icon-sm'));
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

    // Inline suggestion when the active account hit its limit but another account for this tool is ready
    if (!isCooling && eff.bestReadyPool && eff.activePool) {
      const switchBanner = createEl(
        'div',
        'rounded-xl bg-amber-500/10 border border-amber-500/35 px-3 py-2.5 flex items-center justify-between gap-2'
      );
      const msgWrap = createEl('div', 'min-w-0');
      msgWrap.appendChild(
        createEl('p', 'text-xs font-medium text-amber-200 truncate', `${eff.activePool.label} hit its limit`)
      );
      msgWrap.appendChild(
        createEl('p', 'text-xs text-slate-300 truncate tabular-nums', `${formatPoolRemainingText(eff.bestReadyPool)}`)
      );
      const useNextBtn = createEl(
        'button',
        'ds-btn ds-btn-primary ds-btn-sm shrink-0',
        `Use ${eff.bestReadyPool.label}`
      );
      useNextBtn.type = 'button';
      useNextBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.UXModule && window.UXModule.haptic) window.UXModule.haptic(8);
        useAccountAndOpen(slot, eff.bestReadyPool);
      });
      switchBanner.appendChild(msgWrap);
      switchBanner.appendChild(useNextBtn);
      card.appendChild(switchBanner);
    }

    // Card footer actions: cooling cards show one calm action ("Go to ready AI")
    const actions = createEl('div', 'mt-auto pt-1 flex items-center gap-2');

    if (isCooling) {
      const readyAlt = state.slots.find((s) => s.id !== slot.id && !getEffectiveSlotState(s, nowMs).isEffectivelyCooling) || null;
      const altBtn = createEl(
        'button',
        'flex-1 ds-btn ds-btn-secondary',
        readyAlt ? `${t('goToReadyAi', 'Go to ready AI')}: ${readyAlt.name}` : t('viewBestAi', 'Find ready AI')
      );
      altBtn.type = 'button';
      altBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.UXModule && window.UXModule.haptic) window.UXModule.haptic(8);
        if (readyAlt) {
          openToolUrl(readyAlt);
        } else {
          switchTab('router');
        }
      });
      actions.appendChild(altBtn);
    } else {
      const hitBtn = createEl(
        'button',
        'flex-1 ds-btn ds-btn-secondary',
        t('hitLimit', 'Hit Limit')
      );
      hitBtn.type = 'button';
      hitBtn.setAttribute('aria-label', `${t('hitLimit', 'Hit Limit')} on ${slot.name}`);
      hitBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.UXModule && window.UXModule.haptic) window.UXModule.haptic(10);
        openHitLimitModal(slot.id);
      });

      const openBtn = createEl(
        'button',
        'flex-1 ds-btn ds-btn-primary',
        t('openTool', 'Open Tool')
      );
      openBtn.type = 'button';
      openBtn.setAttribute('aria-label', `${t('openTool', 'Open Tool')}: ${slot.name}`);
      openBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.UXModule && window.UXModule.haptic) window.UXModule.haptic(8);
        openToolUrl(slot);
      });

      actions.appendChild(openBtn);
      actions.appendChild(hitBtn);

      if (queueLen > 0) {
        const copyBtn = createEl(
          'button',
          'ds-btn ds-btn-secondary ds-btn-icon'
        );
        copyBtn.type = 'button';
        copyBtn.title = 'Copy next queued prompt';
        copyBtn.setAttribute('aria-label', `Copy next queued prompt for ${slot.name}`);
        copyBtn.appendChild(createIcon('i-copy', 'ds-icon-sm'));
        copyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (window.UXModule && window.UXModule.haptic) window.UXModule.haptic(8);
          copyText(slot.queuedTasks[0], `Copied next prompt for ${slot.name}`);
        });
        actions.appendChild(copyBtn);
      }
    }

    card.appendChild(actions);

    // Swipe-left touch gesture to reveal Edit / Delete / Hit Limit
    let touchStartX = 0;
    let touchStartY = 0;
    let swiping = false;
    let longPressTimer = null;
    let longPressTriggered = false;

    const clearLP = () => {
      if (longPressTimer) {
        window.clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    card.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      longPressTriggered = false;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      swiping = false;
      if (e.target.closest('button')) return;
      longPressTimer = window.setTimeout(() => {
        longPressTriggered = true;
        openSlotQuickMenu(slot);
      }, 550);
    }, { passive: true });

    card.addEventListener('touchmove', (e) => {
      if (e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - touchStartX;
      const dy = e.touches[0].clientY - touchStartY;
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) clearLP();
      if (Math.abs(dx) > Math.abs(dy) && dx < -12) {
        swiping = true;
        if (openSwipeWrap && openSwipeWrap !== swipeWrap) closeOpenSwipe();
        const clamped = Math.max(-204, dx);
        card.style.transition = 'none';
        card.style.transform = `translateX(${clamped}px)`;
      }
    }, { passive: true });

    card.addEventListener('touchend', (e) => {
      clearLP();
      if (!swiping) return;
      const endX = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientX : touchStartX;
      const dx = endX - touchStartX;
      card.style.transition = 'transform 160ms ease';
      if (dx < -72) {
        card.style.transform = 'translateX(-204px)';
        openSwipeWrap = swipeWrap;
      } else {
        card.style.transform = 'translateX(0px)';
        if (openSwipeWrap === swipeWrap) openSwipeWrap = null;
      }
    }, { passive: true });

    // Desktop long-press (pointerdown) fallback for quick menu
    card.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      if (e.target.closest('button')) return;
      longPressTriggered = false;
      longPressTimer = window.setTimeout(() => {
        longPressTriggered = true;
        openSlotQuickMenu(slot);
      }, 550);
    });
    card.addEventListener('pointerup', clearLP);
    card.addEventListener('pointerleave', clearLP);
    card.addEventListener('pointermove', clearLP);

    // Open detail modal on card tap or Enter/Space
    card.addEventListener('click', () => {
      if (longPressTriggered) {
        longPressTriggered = false;
        return;
      }
      if (openSwipeWrap === swipeWrap) {
        closeOpenSwipe();
        return;
      }
      openDetailModal(slot.id);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openDetailModal(slot.id);
      }
    });

    swipeWrap.appendChild(card);
    return swipeWrap;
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
      const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);
      hideEl(grid);
      showEl(emptyState);
      if (state.slots.length === 0) {
        $('empty-state-title').textContent = t('noToolsYet', 'No AI tools yet');
        $('empty-state-subtitle').textContent = t('noToolsYetSub', 'Add your favorite AI tools to track cooldowns and queue prompts.');
        $('empty-state-action').textContent = t('addFirstTool', 'Add First AI Tool');
        $('empty-state-action').onclick = () => openSlotFormModal(null);
      } else {
        $('empty-state-title').textContent = `${t('noToolsMatch', 'No AI tools match')} (${activeFilter})`;
        $('empty-state-subtitle').textContent = t('noToolsSubtitle', 'Add an AI tool or switch filters to see everything.');
        $('empty-state-action').textContent = t('showAllTools', 'Show All AI Tools');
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

  function isUserEditing() {
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return false;
    const tag = (el.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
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
      if (isUserEditing()) {
        pendingRerenderAfterEdit = true;
      } else {
        pendingRerenderAfterEdit = false;
        renderActiveView();
        if (activeDetailSlotId && isVisible($('modal-detail'))) {
          renderDetailModalContent(activeDetailSlotId);
        }
        return;
      }
    }

    // Update visible card countdowns in-place without rebuilding DOM
    const shouldAnnounceSr = nowMs - lastSrAnnounceMs >= 30000;
    if (shouldAnnounceSr) lastSrAnnounceMs = nowMs;

    document.querySelectorAll('.slot-card').forEach((card) => {
      const slot = findSlot(card.dataset.slotId);
      if (!slot) return;
      const eff = getEffectiveSlotState(slot, nowMs);
      const targetResetAt = slot.status !== 'ready' && slot.resetAt ? slot.resetAt : eff.allAccountsLimited ? eff.earliestResetAt : null;
      if (!targetResetAt) return;
      const remaining = Math.max(0, targetResetAt - nowMs);
      const timerEl = card.querySelector('[data-role="countdown"]');
      if (timerEl) timerEl.textContent = formatCountdown(remaining);
      if (slot.status !== 'ready' && slot.resetAt) {
        const pct = getProgressPercent(slot, nowMs);
        const fillEl = card.querySelector('[data-role="progress-fill"]');
        if (fillEl) fillEl.style.width = `${pct}%`;
        const pctBadge = card.querySelector('[data-role="cb-pct"]');
        if (pctBadge) pctBadge.textContent = `${Math.round(pct)}%`;
      }
      if (shouldAnnounceSr) {
        const srEl = card.querySelector('[data-role="sr-status"]');
        if (srEl) {
          const info = getStatusDisplay(slot);
          srEl.textContent = `${slot.name} ${eff.allAccountsLimited ? 'Limit hit' : info.label}, ${formatCountdown(remaining)} remaining`;
        }
      }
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

    // Keep Window Radar alert banner fresh every tick
    if (window.RadarModule && typeof window.RadarModule.updateAlertBanner === 'function') {
      window.RadarModule.updateAlertBanner(nowMs);
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Modal Helpers (with Android back button support)                         */
  /* ------------------------------------------------------------------------ */

  const MODAL_TOP_ORDER = [
    'modal-confirm',
    'modal-install-guide',
    'modal-sync-conflict',
    'modal-onboarding',
    'help-drawer',
    'modal-handoff',
    'modal-checkpoint',
    'modal-add-response',
    'modal-task-switch',
    'modal-task-form',
    'modal-roles',
    'modal-switch-account',
    'modal-hit-limit',
    'modal-slot-form',
    'modal-pool-form',
    'modal-chain-form',
    'modal-detail',
  ];

  function getTopmostOpenModal() {
    for (const id of MODAL_TOP_ORDER) {
      const el = $(id);
      if (isVisible(el)) return el;
    }
    return null;
  }

  function getFocusableElements(container) {
    if (!container) return [];
    const selector =
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
    return Array.from(container.querySelectorAll(selector)).filter((el) => {
      if (el.offsetParent === null && el !== document.activeElement) return false;
      return !el.classList.contains('is-hidden') && !el.hidden;
    });
  }

  function openModal(id) {
    const modal = $(id);
    if (!modal) return;
    if (document.activeElement && document.activeElement !== document.body) {
      modalTriggerStack.push({ id, el: document.activeElement });
    }
    showEl(modal);
    document.body.style.overflow = 'hidden';
    // Move keyboard focus inside the newly opened modal
    window.requestAnimationFrame(() => {
      const focusable = getFocusableElements(modal);
      if (focusable.length > 0) {
        focusable[0].focus();
      } else {
        modal.setAttribute('tabindex', '-1');
        modal.focus();
      }
    });
    // Push a lightweight history entry so Android back button dismisses modals
    if (!window.history.state || window.history.state.modal !== id) {
      try {
        window.history.pushState({ modal: id }, '', window.location.hash || '#dashboard');
      } catch {
        // Ignore restricted history environments
      }
    }
  }

  function closeModal(id, fromPopState = false) {
    const modal = $(id);
    if (!modal) return;
    hideEl(modal);
    if (id === 'modal-detail') activeDetailSlotId = null;
    if (id === 'modal-hit-limit') hitLimitSlotId = null;
    if (id === 'modal-slot-form') editingSlotId = null;
    if (id === 'modal-confirm') confirmCallback = null;

    // Return focus to the element that triggered this modal
    for (let i = modalTriggerStack.length - 1; i >= 0; i -= 1) {
      if (modalTriggerStack[i].id === id) {
        const [{ el }] = modalTriggerStack.splice(i, 1);
        if (el && document.contains(el) && typeof el.focus === 'function') {
          window.requestAnimationFrame(() => el.focus());
        }
        break;
      }
    }

    // Only unlock body scroll when no modals remain open
    const anyOpen = MODAL_IDS.some((mid) => isVisible($(mid)));
    if (!anyOpen) {
      document.body.style.overflow = '';
    }
    if (!fromPopState && window.history.state && window.history.state.modal === id) {
      try {
        window.history.back();
      } catch {
        // Ignore
      }
    }
  }

  function closeTopmostModal(fromPopState = false) {
    for (const id of MODAL_TOP_ORDER) {
      if (isVisible($(id))) {
        closeModal(id, fromPopState);
        return true;
      }
    }
    return false;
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
      if (window.UXModule && typeof window.UXModule.bindReorderable === 'function' && slot.queuedTasks.length > 1) {
        window.UXModule.bindReorderable(row, idx, `slot-queue-${slot.id}`, (from, to) => {
          const [moved] = slot.queuedTasks.splice(from, 1);
          slot.queuedTasks.splice(to, 0, moved);
          saveState();
          renderDetailModalContent(slot.id);
          renderGrid();
        });
      }
      const textEl = createEl(
        'p',
        'text-sm text-slate-200 whitespace-pre-wrap break-words leading-relaxed',
        taskText
      );
      row.appendChild(textEl);

      const rowActions = createEl('div', 'flex items-center justify-between gap-2 pt-1');
      const idxWrap = createEl('div', 'flex items-center gap-1.5');
      if (slot.queuedTasks.length > 1) {
        const handle = createEl('span', 'dnd-handle', '⋮⋮');
        handle.setAttribute('aria-hidden', 'true');
        idxWrap.appendChild(handle);
      }
      idxWrap.appendChild(createEl('span', 'text-xs text-slate-500 tabular-nums', `#${idx + 1}`));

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
        const removed = slot.queuedTasks[idx];
        slot.queuedTasks.splice(idx, 1);
        saveState();
        renderDetailModalContent(slot.id);
        renderGrid();
        if (window.UXModule && typeof window.UXModule.showUndoToast === 'function') {
          window.UXModule.showUndoToast('Queued prompt removed', () => {
            slot.queuedTasks.splice(Math.min(idx, slot.queuedTasks.length), 0, removed);
            saveState();
            if (activeDetailSlotId === slot.id && isVisible($('modal-detail'))) {
              renderDetailModalContent(slot.id);
            }
            renderGrid();
          });
        } else {
          showToast('Task removed');
        }
      });

      btns.appendChild(copyBtn);
      btns.appendChild(removeBtn);
      rowActions.appendChild(idxWrap);
      rowActions.appendChild(btns);
      row.appendChild(rowActions);
      list.appendChild(row);
    });
  }

  /* ------------------------------------------------------------------------ */
  /* Modal 2: Hit Limit                                                       */
  /* ------------------------------------------------------------------------ */

  function renderHitLimitAccountPicker(slot, preferredPoolId = null) {
    const wrap = $('hit-limit-account-wrap');
    const list = $('hit-limit-account-list');
    const labelEl = $('hit-limit-account-label');
    if (!wrap || !list) return;
    const pools = getPoolsForSlot(slot.id);
    list.innerHTML = '';
    if (pools.length === 0) {
      hitLimitPoolId = null;
      hideEl(wrap);
      return;
    }

    const nowMs = Date.now();
    const defaultPool =
      (preferredPoolId && pools.find((p) => p.id === preferredPoolId)) ||
      (slot.activeAccountId && pools.find((p) => p.id === slot.activeAccountId)) ||
      pools.find((p) => isPoolReadyStatus(p, nowMs)) ||
      pools[0];
    hitLimitPoolId = defaultPool ? defaultPool.id : null;

    if (labelEl) {
      labelEl.textContent =
        pools.length > 1 ? 'Which account hit its limit?' : 'Account';
    }

    pools.forEach((p) => {
      const isSelected = p.id === hitLimitPoolId;
      const isLimited = isPoolLimited(p, nowMs);
      const btn = createEl(
        'button',
        `w-full min-h-[44px] px-3 py-2 rounded-lg border text-left flex items-center justify-between gap-2 transition-colors ${
          isSelected
            ? 'border-amber-500/60 bg-amber-500/15 text-slate-100'
            : 'border-borderSubtle bg-canvas text-slate-300 hover:bg-surfaceHover'
        }`
      );
      btn.type = 'button';
      btn.dataset.poolId = p.id;
      btn.setAttribute('aria-pressed', String(isSelected));
      const left = createEl('span', 'text-sm font-medium truncate', p.label);
      const right = createEl(
        'span',
        `text-xs tabular-nums shrink-0 ${isLimited ? 'text-red-300' : 'text-slate-400'}`,
        isLimited ? `Limit hit · ${formatClockTime(p.limitedUntil)}` : formatPoolRemainingText(p)
      );
      btn.appendChild(left);
      btn.appendChild(right);
      btn.addEventListener('click', () => {
        hitLimitPoolId = p.id;
        list.querySelectorAll('button').forEach((b) => {
          const sel = b.dataset.poolId === hitLimitPoolId;
          b.setAttribute('aria-pressed', String(sel));
          b.classList.toggle('border-amber-500/60', sel);
          b.classList.toggle('bg-amber-500/15', sel);
          b.classList.toggle('text-slate-100', sel);
          b.classList.toggle('border-borderSubtle', !sel);
          b.classList.toggle('bg-canvas', !sel);
          b.classList.toggle('text-slate-300', !sel);
        });
      });
      list.appendChild(btn);
    });
    showEl(wrap);
  }

  function openHitLimitModal(slotId, preferredPoolId = null) {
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

    renderHitLimitAccountPicker(slot, preferredPoolId);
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

    $('slot-form-title').textContent = isEdit ? 'Edit AI Tool' : 'Add AI Tool';
    $('btn-slot-submit').textContent = isEdit ? 'Save Changes' : 'Add AI Tool';

    $('input-slot-emoji').value = slot ? slot.emoji : '🤖';
    $('input-slot-name').value = slot ? slot.name : '';
    $('input-slot-url').value = slot ? slot.launchUrl : '';
    $('input-slot-rule').value = slot ? slot.resetRule : 'rolling_5h';
    $('input-slot-custom-minutes').value = slot && slot.customMinutes ? slot.customMinutes : 180;

    setFieldError($('input-slot-name'), $('err-slot-name'), '');
    setFieldError($('input-slot-url'), $('err-slot-url'), '');
    setFieldError($('input-slot-custom-minutes'), $('err-slot-custom-minutes'), '');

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

  function isBannerDismissed() {
    try {
      return window.localStorage.getItem('ai_dashboard_install_dismissed') === '1';
    } catch {
      return false;
    }
  }

  async function triggerPwaInstall() {
    if (deferredInstallPrompt) {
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
      return;
    }
    openModal('modal-install-guide');
  }

  function updateInstallUI() {
    const section = $('install-section');
    const installBtn = $('btn-install-pwa');
    const iosGuide = $('ios-install-guide');
    const hint = $('install-hint');
    const sidebarInstall = $('btn-sidebar-install');
    const banner = $('pwa-install-banner');
    const bannerSub = $('pwa-install-banner-sub');

    if (isStandaloneMode()) {
      if (hint) hint.textContent = 'Running as an installed app on this device.';
      if (installBtn) hideEl(installBtn);
      if (iosGuide) hideEl(iosGuide);
      if (sidebarInstall) hideEl(sidebarInstall);
      if (banner) hideEl(banner);
      if (section) showEl(section);
      return;
    }

    if (sidebarInstall) showEl(sidebarInstall);
    if (banner) {
      if (isBannerDismissed()) hideEl(banner);
      else showEl(banner);
    }

    if (deferredInstallPrompt) {
      if (hint) hint.textContent = 'Install AI Master Dashboard for quick home-screen access and offline use.';
      if (bannerSub) bannerSub.textContent = 'One-tap install for Phone & Desktop — launches full-screen and works offline.';
      if (installBtn) showEl(installBtn);
      if (iosGuide) hideEl(iosGuide);
    } else if (isIOSDevice()) {
      if (hint) hint.textContent = 'Install this dashboard directly to your iOS home screen:';
      if (bannerSub) bannerSub.textContent = 'Tap Install App for quick iPhone / iPad home screen steps.';
      if (installBtn) hideEl(installBtn);
      if (iosGuide) showEl(iosGuide);
    } else {
      if (hint) {
        hint.textContent =
          location.protocol === 'file:'
            ? 'Open from HTTPS to install this app to your home screen or desktop.'
            : 'Use your browser menu ("Install app" or "Add to Home Screen") to install.';
      }
      if (bannerSub) bannerSub.textContent = 'Tap Install App for quick Phone & Desktop install steps.';
      if (installBtn) hideEl(installBtn);
      if (iosGuide) hideEl(iosGuide);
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

    const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);

    if (tab === 'dashboard') {
      showEl(btn);
      span.textContent = t('addSlot', 'Add AI Tool');
      btn.setAttribute('aria-label', 'Add AI tool');
    } else if (tab === 'tasks') {
      showEl(btn);
      span.textContent = t('newTask', 'New Task');
      btn.setAttribute('aria-label', 'Create new task');
    } else if (tab === 'pools') {
      showEl(btn);
      span.textContent = t('addPool', 'Add Account');
      btn.setAttribute('aria-label', 'Add account');
    } else if (tab === 'chains') {
      showEl(btn);
      span.textContent = t('addChain', 'Add Chain');
      btn.setAttribute('aria-label', 'Add chain');
    } else {
      // Hide contextual Add button on Log, Best AI (Router), Expiring (Radar), and Settings
      hideEl(btn);
    }
  }

  function updateBackupStats() {
    const el = $('backup-stats');
    if (!el) return;
    const taskCount = Array.isArray(state.tasks) ? state.tasks.length : 0;
    let lastBackupLabel = 'never';
    try {
      const raw = window.localStorage.getItem(LAST_EXPORT_KEY);
      const ts = raw ? Number(raw) : 0;
      if (Number.isFinite(ts) && ts > 0) {
        const days = Math.max(0, Math.floor((Date.now() - ts) / (24 * 60 * 60 * 1000)));
        if (days === 0) lastBackupLabel = 'today';
        else if (days === 1) lastBackupLabel = '1 day ago';
        else lastBackupLabel = `${days} days ago`;
      }
    } catch {
      // Ignore
    }
    el.textContent = `${state.slots.length} AI tools · ${taskCount} tasks · ${state.pools.length} accounts · ${state.usageLog.length} logs · ${state.fallbackChains.length} chains · Last backup: ${lastBackupLabel}`;
  }

  function updateWorkflowSettingsUI() {
    const toggle = $('toggle-window-alerts');
    const knob = $('toggle-window-alerts-knob');
    const minsInput = $('input-window-warn-mins');
    const cfg = state.windowAlerts || { enabled: true, warnMinutesBefore: 60 };

    if (toggle && knob) {
      toggle.setAttribute('aria-checked', String(Boolean(cfg.enabled)));
      toggle.classList.toggle('bg-accent', Boolean(cfg.enabled));
      toggle.classList.toggle('bg-slate-700', !cfg.enabled);
      knob.classList.toggle('translate-x-6', Boolean(cfg.enabled));
      knob.classList.toggle('translate-x-1', !cfg.enabled);
    }
    if (minsInput && document.activeElement !== minsInput) {
      minsInput.value = String(cfg.warnMinutesBefore || 60);
    }

    // Per-pool handoff template editor
    const sel = $('select-handoff-pool');
    const ta = $('input-handoff-template');
    if (sel && ta) {
      const prev = sel.value;
      sel.innerHTML = '';
      if (state.pools.length === 0) {
        const opt = createEl('option', '', 'Add an account first');
        opt.value = '';
        sel.appendChild(opt);
        ta.value = '';
        ta.disabled = true;
      } else {
        ta.disabled = false;
        state.pools.forEach((p) => {
          const slot = findSlot(p.slotId);
          const opt = createEl('option', '', `${slot ? `${slot.emoji} ` : ''}${p.label}`);
          opt.value = p.id;
          if (p.id === prev) opt.selected = true;
          sel.appendChild(opt);
        });
        const tpls = (state.settings && state.settings.handoffTemplates) || {};
        ta.value = tpls[sel.value] || '';
      }
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Accessibility (v3.1)                                                     */
  /* ------------------------------------------------------------------------ */

  const FONT_SCALE_MAP = {
    small: '0.875',
    normal: '1',
    large: '1.15',
  };

  function applyAccessibilitySettings() {
    const cfg = state.settings || {};
    const size = FONT_SCALE_MAP[cfg.fontSize] ? cfg.fontSize : 'normal';
    document.documentElement.dataset.fontSize = size;
    document.documentElement.style.setProperty('--font-scale', FONT_SCALE_MAP[size]);
    document.body.classList.toggle('hc-mode', Boolean(cfg.highContrast));
    document.body.classList.toggle('reduce-motion', Boolean(cfg.reduceMotion));
    document.body.classList.toggle('cb-mode', Boolean(cfg.colorblindMode));
  }

  function setSwitchUI(toggleId, knobId, enabled) {
    const toggle = $(toggleId);
    const knob = $(knobId);
    if (!toggle || !knob) return;
    const on = Boolean(enabled);
    toggle.setAttribute('aria-checked', String(on));
    toggle.classList.toggle('bg-accent', on);
    toggle.classList.toggle('bg-slate-700', !on);
    knob.classList.toggle('translate-x-6', on);
    knob.classList.toggle('translate-x-1', !on);
  }

  function updateAccessibilitySettingsUI() {
    const cfg = state.settings || {};
    const currentSize = FONT_SCALE_MAP[cfg.fontSize] ? cfg.fontSize : 'normal';
    document.querySelectorAll('.font-size-btn').forEach((btn) => {
      const selected = btn.dataset.fontSize === currentSize;
      btn.setAttribute('aria-checked', String(selected));
      btn.classList.toggle('bg-surface', selected);
      btn.classList.toggle('text-slate-100', selected);
      btn.classList.toggle('text-slate-300', !selected);
    });
    const themePref =
      window.ThemePref && typeof window.ThemePref.getPreference === 'function'
        ? window.ThemePref.getPreference()
        : 'dark';
    document.querySelectorAll('.theme-mode-btn').forEach((btn) => {
      const selected = btn.dataset.themePref === themePref;
      btn.setAttribute('aria-checked', String(selected));
      btn.classList.toggle('bg-surface', selected);
      btn.classList.toggle('text-slate-100', selected);
      btn.classList.toggle('text-slate-300', !selected);
    });
    setSwitchUI('toggle-high-contrast', 'toggle-high-contrast-knob', cfg.highContrast);
    setSwitchUI('toggle-reduce-motion', 'toggle-reduce-motion-knob', cfg.reduceMotion);
    setSwitchUI('toggle-colorblind', 'toggle-colorblind-knob', cfg.colorblindMode);
  }

  /* ------------------------------------------------------------------------ */
  /* Personalization Preferences (v3.2)                                       */
  /* ------------------------------------------------------------------------ */

  function updateHomeHowItWorksCard() {
    const card = $('home-how-it-works');
    if (!card) return;
    const seen = Array.isArray(state.settings && state.settings.seenTooltips)
      ? state.settings.seenTooltips
      : [];
    if (seen.includes('home_how_it_works_dismissed')) hideEl(card);
    else showEl(card);
    if (window.UXModule && typeof window.UXModule.renderSuggestions === 'function') {
      window.UXModule.renderSuggestions();
    }
  }

  function applyPreferences() {
    const cfg = state.settings || {};
    document.body.classList.toggle('compact-mode', Boolean(cfg.compactMode));
    if (window.I18nModule && typeof window.I18nModule.applyStaticTranslations === 'function') {
      window.I18nModule.applyStaticTranslations();
    }
    updateHomeHowItWorksCard();
    updateHeaderActionForTab(activeTab);
    updatePreferencesUI();
  }

  function updatePreferencesUI() {
    const cfg = state.settings || {};
    const dtSel = $('pref-default-task-type');
    if (dtSel) dtSel.value = cfg.defaultTaskType || 'coding';
    const drSel = $('pref-default-role');
    if (drSel) drSel.value = cfg.defaultRole || 'executor';
    const langSel = $('pref-language');
    if (langSel) langSel.value = cfg.language === 'hinglish' ? 'hinglish' : 'en';
    const startSel = $('pref-start-screen');
    if (startSel) startSel.value = cfg.startScreen === 'tasks' ? 'tasks' : 'dashboard';
    setSwitchUI('toggle-notif-sound', 'toggle-notif-sound-knob', cfg.notifSound !== false);
    setSwitchUI('toggle-compact-mode', 'toggle-compact-mode-knob', cfg.compactMode);
  }

  function clearAllData() {
    openConfirm({
      title: 'Clear all dashboard data?',
      message: 'This erases ai_dashboard_v3 (AI tools, tasks, accounts, logs, chains, and settings) and old backups on this device (ai_dashboard_v2, ai_dashboard_v1, ai_dashboard_v3_corrupt, and last backup timestamp), then reloads defaults. Export a JSON backup first if you want to keep your data.',
      confirmLabel: 'Clear All Data',
      onConfirm: () => {
        if (storageAvailable) {
          try {
            window.localStorage.removeItem(STORAGE_KEY);
            window.localStorage.removeItem(STORAGE_KEY_V2);
            window.localStorage.removeItem(STORAGE_KEY_V1);
            window.localStorage.removeItem('ai_dashboard_v3_corrupt');
            window.localStorage.removeItem(LAST_EXPORT_KEY);
          } catch {
            // Ignore
          }
        }
        saveState(structuredCloneSafe(DEFAULT_STATE));
        applyAccessibilitySettings();
        applyPreferences();
        notifyDataChanged();
        updateNotificationSettingsUI();
        updateWorkflowSettingsUI();
        updateAccessibilitySettingsUI();
        showToast('All data cleared');
      },
    });
  }

  function renderActiveView() {
    if (activeTab === 'dashboard') {
      renderGrid();
    } else if (activeTab === 'tasks') {
      if (window.TasksModule && typeof window.TasksModule.render === 'function') {
        window.TasksModule.render();
      }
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
    } else if (activeTab === 'radar') {
      if (window.RadarModule && typeof window.RadarModule.render === 'function') {
        window.RadarModule.render();
      }
    } else if (activeTab === 'memory') {
      if (window.MemoryModule && typeof window.MemoryModule.render === 'function') {
        window.MemoryModule.render();
      }
    } else if (activeTab === 'github') {
      if (window.GitHubModule && typeof window.GitHubModule.render === 'function') {
        window.GitHubModule.render();
      }
    } else if (activeTab === 'settings') {
      updateNotificationSettingsUI();
      updateWorkflowSettingsUI();
      updateAccessibilitySettingsUI();
      updatePreferencesUI();
      updateInstallUI();
      updateBackupStats();
    }

    if (window.TasksModule && typeof window.TasksModule.updateActiveTaskPill === 'function') {
      window.TasksModule.updateActiveTaskPill();
    }
    if (window.RadarModule && typeof window.RadarModule.updateAlertBanner === 'function') {
      window.RadarModule.updateAlertBanner();
    }
  }

  function switchTab(tab, updateHash = true) {
    const next = VALID_TABS.includes(tab) ? tab : 'dashboard';
    if (activeTab === 'settings' && next !== 'settings') {
      hideTelegramToken();
    }
    activeTab = next;

    const reduceMotion =
      document.body.classList.contains('reduce-motion') ||
      (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    VALID_TABS.forEach((t) => {
      const view = $(`view-${t}`);
      if (!view) return;
      if (t === next) {
        view.classList.remove('tab-entering');
        showEl(view);
        if (!reduceMotion) {
          void view.offsetWidth;
          view.classList.add('tab-entering');
        }
      } else {
        view.classList.remove('tab-entering');
        hideEl(view);
      }
    });

    // Highlight 'router' (Best AI) nav item when viewing #router, #radar, or #chains
    const navMatch = next === 'chains' || next === 'radar' ? 'router' : next;
    document.querySelectorAll('.nav-tab, .sidebar-nav-btn').forEach((btn) => {
      const isActive = btn.dataset.tab === navMatch;
      if (isActive) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
      btn.removeAttribute('aria-selected');
    });

    if (window.UXModule) {
      if (typeof window.UXModule.updateQuickActionsVisibility === 'function') {
        window.UXModule.updateQuickActionsVisibility(next);
      }
      if (typeof window.UXModule.updateNavIndicator === 'function') {
        window.requestAnimationFrame(() => window.UXModule.updateNavIndicator());
      }
    }
    if (updateHash && window.UXModule && typeof window.UXModule.haptic === 'function') {
      window.UXModule.haptic(6);
    }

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
    const safeState = {
      ...state,
      settings: {
        ...state.settings,
        telegramBotToken: '',
        telegramChatId: '',
      },
    };
    const json = JSON.stringify(safeState, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-dashboard-v3-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    try {
      window.localStorage.setItem(LAST_EXPORT_KEY, String(Date.now()));
    } catch {
      // Ignore
    }
    updateBackupStats();
    showToast('Backup exported (Telegram details not included)', 'success');
  }

  function buildExtensionSnapshot() {
    const tools = (Array.isArray(state.slots) ? state.slots : []).map((s) => ({
      id: typeof s.id === 'string' ? s.id : '',
      name: typeof s.name === 'string' ? s.name : 'Tool',
      launchUrl: typeof s.launchUrl === 'string' ? s.launchUrl : '',
      activeAccountId: typeof s.activeAccountId === 'string' ? s.activeAccountId : '',
    }));
    const accounts = (Array.isArray(state.pools) ? state.pools : []).map((p) => ({
      id: typeof p.id === 'string' ? p.id : '',
      toolId: typeof p.slotId === 'string' ? p.slotId : '',
      label: typeof p.label === 'string' ? p.label : 'Account',
      limitedUntil:
        typeof p.limitedUntil === 'number' && Number.isFinite(p.limitedUntil) ? p.limitedUntil : null,
      quotaTotal:
        typeof p.quotaTotal === 'number' && Number.isFinite(p.quotaTotal) && p.quotaTotal >= 0
          ? Math.floor(p.quotaTotal)
          : 0,
      quotaUsed:
        typeof p.quotaUsed === 'number' && Number.isFinite(p.quotaUsed) && p.quotaUsed >= 0
          ? Math.floor(p.quotaUsed)
          : 0,
      quotaUnit: p.quotaUnit === 'requests' ? 'requests' : 'tokens',
      resetAt: typeof p.resetAt === 'number' && Number.isFinite(p.resetAt) ? p.resetAt : null,
      starred: Boolean(p.starred),
    }));
    return { tools, accounts };
  }

  function postExtensionSnapshot() {
    if (window.location.protocol === 'file:') return;
    const origin = window.location.origin;
    if (!origin || origin === 'null') return;
    try {
      window.postMessage(
        {
          source: 'ai-master-dashboard-app',
          type: 'SNAPSHOT',
          payload: buildExtensionSnapshot(),
        },
        origin
      );
    } catch {
      // Ignore postMessage errors in restricted contexts
    }
  }

  let extensionBridgeInitialized = false;
  function initExtensionBridge() {
    if (extensionBridgeInitialized) return;
    if (window.location.protocol === 'file:') return;
    const origin = window.location.origin;
    if (!origin || origin === 'null') return;
    extensionBridgeInitialized = true;

    window.addEventListener('message', (event) => {
      if (event.source !== window || event.origin !== origin) return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object' || msg.source !== 'ai-master-dashboard-ext') return;

      if (msg.type === 'REQUEST_SNAPSHOT') {
        postExtensionSnapshot();
        return;
      }

      if (msg.type === 'SET_ACTIVE_ACCOUNT') {
        const payload = msg.payload;
        if (!payload || typeof payload !== 'object') return;
        const toolId = typeof payload.toolId === 'string' ? payload.toolId.trim() : '';
        const accountId = typeof payload.accountId === 'string' ? payload.accountId.trim() : '';
        if (!toolId || !accountId) return;

        const slot = findSlot(toolId);
        const pool = state.pools.find((p) => p && p.id === accountId && p.slotId === toolId);
        if (!slot || !pool) return;
        if (slot.activeAccountId === accountId) return;

        slot.activeAccountId = accountId;
        saveState();
        notifyDataChanged();
        return;
      }

      if (msg.type === 'AUTO_USAGE_BATCH') {
        const payload = msg.payload;
        if (!payload || typeof payload !== 'object' || !Array.isArray(payload.events)) return;
        const allowedHosts = new Set([
          'chat.qwen.ai',
          'chatgpt.com',
          'claude.ai',
          'gemini.google.com',
          'chat.deepseek.com',
        ]);
        const ackedIds = [];
        let changed = false;

        payload.events.slice(0, 200).forEach((rawEv) => {
          if (!rawEv || typeof rawEv !== 'object') return;
          const evId = typeof rawEv.id === 'string' ? rawEv.id.trim().slice(0, 64) : '';
          const siteHost = typeof rawEv.siteHost === 'string' ? rawEv.siteHost.trim().toLowerCase() : '';
          if (!evId || !allowedHosts.has(siteHost)) return;

          // Always ACK duplicates so the extension clears them from its queue
          if (state.usageLog.some((e) => e && e.autoEventId === evId)) {
            ackedIds.push(evId);
            return;
          }

          const requests =
            typeof rawEv.requests === 'number' && Number.isFinite(rawEv.requests)
              ? Math.min(1, Math.max(0, Math.floor(rawEv.requests)))
              : 0;
          const estTokens =
            typeof rawEv.estTokens === 'number' && Number.isFinite(rawEv.estTokens)
              ? Math.min(500000, Math.max(0, Math.floor(rawEv.estTokens)))
              : 0;
          const rateLimited = Boolean(rawEv.rateLimited);
          const retryAfterSec =
            typeof rawEv.retryAfterSec === 'number' && Number.isFinite(rawEv.retryAfterSec) && rawEv.retryAfterSec > 0
              ? Math.min(86400, Math.max(1, Math.floor(rawEv.retryAfterSec)))
              : null;
          const evTs =
            typeof rawEv.ts === 'number' && Number.isFinite(rawEv.ts) && rawEv.ts > 0
              ? Math.floor(rawEv.ts)
              : Date.now();

          // Resolve matching pool whose linked tool matches siteHost
          const matchesSite = (slot) => {
            if (!slot || typeof slot.launchUrl !== 'string') return false;
            try {
              const h = new URL(slot.launchUrl).hostname.toLowerCase();
              if (h === siteHost) return true;
              if (siteHost === 'chatgpt.com' && h === 'chat.openai.com') return true;
              return false;
            } catch {
              return false;
            }
          };
          const accountId = typeof rawEv.accountId === 'string' ? rawEv.accountId.trim() : '';
          let pool = accountId ? findPool(accountId) : null;
          if (pool && !matchesSite(findSlot(pool.slotId))) {
            pool = null;
          }
          if (!pool) {
            const matchingSlot = state.slots.find(matchesSite);
            if (matchingSlot) {
              pool = getActivePoolForSlot(matchingSlot) || getPoolsForSlot(matchingSlot.id)[0] || null;
            }
          }
          if (!pool) {
            ackedIds.push(evId);
            return;
          }

          if (requests > 0) {
            const isReq = pool.quotaUnit === 'requests';
            const units = isReq ? requests : estTokens;
            const noteText = rateLimited
              ? `Estimated (auto: ${siteHost} · rate limit)`
              : `Estimated (auto: ${siteHost})`;
            if (window.LogModule && typeof window.LogModule.recordUsage === 'function') {
              window.LogModule.recordUsage({
                poolId: pool.id,
                taskType: 'fast_chat',
                tokensEstimated: estTokens,
                units,
                note: noteText,
                estimated: true,
                autoSource: siteHost,
                autoEventId: evId,
                ts: evTs,
              });
            } else {
              if (!pool.resetAt) {
                pool.resetAt = calculateResetTimestamp(pool.resetRule, pool.customMinutes || null, evTs);
              }
              pool.quotaUsed = Math.max(0, (pool.quotaUsed || 0) + units);
              state.usageLog.unshift({
                id: generateId('log'),
                ts: evTs,
                poolId: pool.id,
                taskType: 'fast_chat',
                tokensEstimated: estTokens,
                units,
                note: noteText,
                cycleResetAt: pool.resetAt,
                estimated: true,
                autoSource: siteHost,
                autoEventId: evId,
              });
            }
            pool.quotaEstimated = true;
            pool.lastAutoSource = siteHost;
            changed = true;
          }

          if (rateLimited) {
            const until = evTs + Math.max(60, retryAfterSec || 3600) * 1000;
            if (!pool.limitedUntil || until > pool.limitedUntil) {
              pool.limitedUntil = until;
              changed = true;
            }
          }

          ackedIds.push(evId);
        });

        if (changed) {
          saveState();
          notifyDataChanged();
        }
        if (ackedIds.length > 0) {
          try {
            window.postMessage(
              {
                source: 'ai-master-dashboard-app',
                type: 'AUTO_USAGE_ACK',
                payload: { ids: ackedIds },
              },
              origin
            );
          } catch {
            // Ignore
          }
        }
      }
    });

    postExtensionSnapshot();
  }

  function notifyDataChanged() {
    renderActiveView();
    if (activeTab !== 'dashboard') {
      renderSummary();
    }
    if (activeDetailSlotId && isVisible($('modal-detail'))) {
      renderDetailModalContent(activeDetailSlotId);
    }
    if (window.UXModule) {
      if (typeof window.UXModule.renderSuggestions === 'function') window.UXModule.renderSuggestions();
      if (typeof window.UXModule.updateLastUpdatedLabel === 'function') window.UXModule.updateLastUpdatedLabel();
    }
    updateBackupStats();
    postExtensionSnapshot();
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
      if (activeTab === 'tasks' && window.TasksModule && typeof window.TasksModule.openTaskFormModal === 'function') {
        window.TasksModule.openTaskFormModal(null);
      } else if (activeTab === 'pools' && window.PoolsModule && typeof window.PoolsModule.openForm === 'function') {
        window.PoolsModule.openForm(null);
      } else if (activeTab === 'chains' && window.RouterModule && typeof window.RouterModule.openChainForm === 'function') {
        window.RouterModule.openChainForm(null);
      } else {
        openSlotFormModal(null);
      }
    });
    $('btn-open-settings').addEventListener('click', () => switchTab('settings'));

    // Window alert banner CTA
    const alertGo = $('btn-window-alert-go');
    if (alertGo) {
      alertGo.addEventListener('click', () => switchTab('radar'));
    }

    // Storage-warning quick export
    $('btn-storage-export').addEventListener('click', exportStateJson);

    // Bottom & desktop sidebar navigation
    document.querySelectorAll('.nav-tab, .sidebar-nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Collapsible desktop sidebar toggle (persisted separately in ai_dashboard_sidebar)
    const sidebarToggle = $('btn-sidebar-toggle');
    if (sidebarToggle) {
      const syncSidebarBtn = (collapsed) => {
        const label = collapsed ? t('expandSidebar', 'Expand sidebar') : t('collapseSidebar', 'Collapse sidebar');
        sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
        sidebarToggle.setAttribute('aria-label', label);
        sidebarToggle.title = label;
      };
      try {
        const saved = localStorage.getItem('ai_dashboard_sidebar') === 'collapsed';
        document.body.classList.toggle('sidebar-collapsed', saved);
        syncSidebarBtn(saved);
      } catch {
        syncSidebarBtn(false);
      }
      sidebarToggle.addEventListener('click', () => {
        const nextCollapsed = !document.body.classList.contains('sidebar-collapsed');
        document.body.classList.toggle('sidebar-collapsed', nextCollapsed);
        syncSidebarBtn(nextCollapsed);
        try {
          localStorage.setItem('ai_dashboard_sidebar', nextCollapsed ? 'collapsed' : 'expanded');
        } catch {
          // Ignore storage quota errors
        }
      });
    }

    // Browser back / forward hash routing + tour & modal dismissal on Android back
    window.addEventListener('popstate', () => {
      if (window.HelpModule && typeof window.HelpModule.isTourOpen === 'function' && window.HelpModule.isTourOpen()) {
        window.HelpModule.finishTour(true, true);
        return;
      }
      if (closeTopmostModal(true)) return;
      switchTab(getTabFromHash(), false);
    });
    window.addEventListener('hashchange', () => {
      switchTab(getTabFromHash(), false);
    });

    // Flush any countdown-expiry redraw that was deferred while the user was typing
    document.addEventListener('focusout', () => {
      if (!pendingRerenderAfterEdit) return;
      window.setTimeout(() => {
        if (!pendingRerenderAfterEdit || isUserEditing()) return;
        pendingRerenderAfterEdit = false;
        renderActiveView();
        if (activeDetailSlotId && isVisible($('modal-detail'))) {
          renderDetailModalContent(activeDetailSlotId);
        }
      }, 0);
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

    // Close open card swipe drawer when tapping outside
    document.addEventListener('click', (e) => {
      if (openSwipeWrap && !openSwipeWrap.contains(e.target)) {
        closeOpenSwipe();
      }
    });

    // Global keyboard handling: Escape, modal focus trap, and shortcuts (N, 1-7, /, ?)
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const quickMenu = $('slot-quick-menu-overlay');
        if (quickMenu) {
          quickMenu.remove();
          return;
        }
        if (window.UXModule && typeof window.UXModule.isWizardOpen === 'function' && window.UXModule.isWizardOpen()) {
          window.UXModule.finishWizard('dashboard');
          return;
        }
        if (window.HelpModule && typeof window.HelpModule.isTourOpen === 'function' && window.HelpModule.isTourOpen()) {
          window.HelpModule.finishTour(true);
          return;
        }
        closeTopmostModal(false);
        return;
      }

      // Focus trap inside the topmost open modal
      if (e.key === 'Tab') {
        const modal = getTopmostOpenModal();
        if (modal) {
          const focusable = getFocusableElements(modal);
          if (focusable.length === 0) {
            e.preventDefault();
            return;
          }
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (e.shiftKey) {
            if (document.activeElement === first || !modal.contains(document.activeElement)) {
              e.preventDefault();
              last.focus();
            }
          } else if (document.activeElement === last || !modal.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
          return;
        }
      }

      // Skip single-key shortcuts when typing inside inputs or holding Ctrl/Meta/Alt
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTyping) return;

      if (e.key === '?') {
        e.preventDefault();
        if (window.HelpModule && typeof window.HelpModule.openHelp === 'function') {
          window.HelpModule.openHelp();
        }
        return;
      }

      // Ignore navigation/creation shortcuts while a modal or tour is open
      if (getTopmostOpenModal()) return;
      if (window.HelpModule && typeof window.HelpModule.isTourOpen === 'function' && window.HelpModule.isTourOpen()) return;

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        switchTab('tasks');
        if (window.TasksModule && typeof window.TasksModule.openTaskFormModal === 'function') {
          window.TasksModule.openTaskFormModal(null);
        }
        return;
      }

      if (e.key === 'g' || e.key === 'G') {
        e.preventDefault();
        switchTab('github');
        return;
      }

      if (e.key >= '1' && e.key <= '7') {
        const map = ['dashboard', 'tasks', 'pools', 'router', 'log', 'memory', 'settings'];
        const dest = map[Number(e.key) - 1];
        if (dest) {
          e.preventDefault();
          switchTab(dest);
        }
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        const activeView = $(`view-${activeTab}`);
        const candidate = activeView
          ? activeView.querySelector('input[type="search"], input[type="text"], textarea')
          : null;
        if (candidate && candidate.offsetParent !== null) {
          candidate.focus();
        } else {
          switchTab('log');
          window.requestAnimationFrame(() => {
            const logInput = $('log-prompt-input');
            if (logInput) logInput.focus();
          });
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
      closeModal('modal-detail');
      deleteSlotWithUndo(slot);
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

    const switchUseBtn = $('btn-switch-account-use');
    if (switchUseBtn) {
      switchUseBtn.addEventListener('click', () => {
        if (!switchAccountTarget) {
          closeModal('modal-switch-account');
          return;
        }
        const slot = findSlot(switchAccountTarget.slotId);
        const pool = findPool(switchAccountTarget.poolId);
        switchAccountTarget = null;
        closeModal('modal-switch-account');
        if (slot && pool) {
          useAccountAndOpen(slot, pool);
        }
      });
    }

    $('form-hit-limit').addEventListener('submit', (e) => {
      e.preventDefault();
      const slot = findSlot(hitLimitSlotId);
      if (!slot) return;

      const customMins = Number($('input-hit-custom-minutes').value);
      if (hitLimitPreset === 'custom' && (!Number.isFinite(customMins) || customMins <= 0)) {
        showToast('Enter a valid number of minutes (at least 1)', 'warning');
        if (window.UXModule && window.UXModule.shakeEl) window.UXModule.shakeEl($('input-hit-custom-minutes'));
        $('input-hit-custom-minutes').focus();
        return;
      }

      const nowMs = Date.now();
      const targetResetAt = calculateResetTimestamp(hitLimitPreset, customMins, nowMs);
      const promptText = $('input-hit-prompt').value.trim();
      if (promptText) {
        slot.queuedTasks.push(promptText);
      }

      const slotPools = getPoolsForSlot(slot.id);
      const targetPool = hitLimitPoolId ? slotPools.find((p) => p.id === hitLimitPoolId) : null;

      if (targetPool) {
        // Only block this account, never the whole tool
        targetPool.limitedUntil = targetResetAt;
        if (slot.activeAccountId === targetPool.id || !slot.activeAccountId) {
          slot.activeAccountId = targetPool.id;
        }
        saveState();
        closeModal('modal-hit-limit');
        notifyDataChanged();
        if (window.TasksModule && typeof window.TasksModule.updateActiveTaskPill === 'function') {
          window.TasksModule.updateActiveTaskPill();
        }
        if (window.RadarModule && typeof window.RadarModule.updateAlertBanner === 'function') {
          window.RadarModule.updateAlertBanner();
        }
        const nextReady = getBestReadyPoolForSlot(slot.id, targetPool.id, nowMs);
        if (nextReady) {
          openSwitchAccountModal(slot, targetPool, nextReady);
        } else {
          showToast(`${targetPool.label} hit its limit — no other ready ${slot.name} account`, 'warning');
        }
        return;
      }

      slot.status = hitLimitType;
      slot.startedAt = nowMs;
      slot.resetAt = targetResetAt;
      slot.pendingVerify = false;

      saveState();
      closeModal('modal-hit-limit');
      if (window.TasksModule && typeof window.TasksModule.onSlotHitLimit === 'function') {
        window.TasksModule.onSlotHitLimit(slot.id);
      }
      renderGrid();
      if (activeDetailSlotId === slot.id && isVisible($('modal-detail'))) {
        renderDetailModalContent(slot.id);
      }
      if (window.TasksModule && typeof window.TasksModule.updateActiveTaskPill === 'function') {
        window.TasksModule.updateActiveTaskPill();
      }
      if (window.RadarModule && typeof window.RadarModule.updateAlertBanner === 'function') {
        window.RadarModule.updateAlertBanner();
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

      setFieldError($('input-slot-name'), $('err-slot-name'), '');
      setFieldError($('input-slot-url'), $('err-slot-url'), '');
      setFieldError($('input-slot-custom-minutes'), $('err-slot-custom-minutes'), '');

      if (!name) {
        setFieldError($('input-slot-name'), $('err-slot-name'), t('errNameRequired', 'Enter a name for this tool.'));
        if (window.UXModule && window.UXModule.shakeEl) window.UXModule.shakeEl($('input-slot-name'));
        $('input-slot-name').focus();
        return;
      }
      if (launchUrl && !getSafeUrl(launchUrl)) {
        setFieldError($('input-slot-url'), $('err-slot-url'), t('errUrlInvalid', 'URL must start with http:// or https://.'));
        if (window.UXModule && window.UXModule.shakeEl) window.UXModule.shakeEl($('input-slot-url'));
        $('input-slot-url').focus();
        return;
      }
      if (resetRule === 'custom_minutes' && (!Number.isFinite(customMinutes) || customMinutes <= 0)) {
        setFieldError($('input-slot-custom-minutes'), $('err-slot-custom-minutes'), t('errCooldownInvalid', 'Enter cooldown minutes (at least 1).'));
        if (window.UXModule && window.UXModule.shakeEl) window.UXModule.shakeEl($('input-slot-custom-minutes'));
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

    // Clear slot form inline errors as user types
    $('input-slot-name').addEventListener('input', () => setFieldError($('input-slot-name'), $('err-slot-name'), ''));
    $('input-slot-url').addEventListener('input', () => setFieldError($('input-slot-url'), $('err-slot-url'), ''));
    $('input-slot-custom-minutes').addEventListener('input', () => setFieldError($('input-slot-custom-minutes'), $('err-slot-custom-minutes'), ''));

    // Telegram reminder settings (never logs token; auto-hides revealed token after 10s)
    const resetTelegramTestState = () => {
      const btn = $('btn-test-telegram');
      const errEl = $('err-telegram-test');
      if (btn && !btn.classList.contains('is-loading')) {
        btn.textContent = 'Send Test Message';
      }
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('is-hidden');
      }
    };

    $('input-telegram-token').addEventListener('input', (e) => {
      state.settings.telegramBotToken = e.target.value.trim();
      saveState();
      resetTelegramTestState();
      updateTelegramSettingsUI();
    });

    $('input-telegram-chat-id').addEventListener('input', (e) => {
      state.settings.telegramChatId = e.target.value.trim();
      saveState();
      resetTelegramTestState();
      updateTelegramSettingsUI();
    });

    $('btn-toggle-telegram-token').addEventListener('click', (e) => {
      const input = $('input-telegram-token');
      const isHidden = input.type === 'password';
      if (isHidden) {
        input.type = 'text';
        e.currentTarget.textContent = t('hideToken', 'Hide');
        e.currentTarget.setAttribute('aria-pressed', 'true');
        if (telegramRevealTimerId) window.clearTimeout(telegramRevealTimerId);
        telegramRevealTimerId = window.setTimeout(hideTelegramToken, TELEGRAM_REVEAL_MS);
      } else {
        hideTelegramToken();
      }
    });

    $('btn-test-telegram').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const errEl = $('err-telegram-test');
      if (btn.classList.contains('is-loading')) return;

      btn.disabled = true;
      btn.classList.add('is-loading');
      btn.setAttribute('aria-busy', 'true');
      btn.textContent = t('sending', 'Sending…');
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('is-hidden');
      }

      const result = await sendTelegramRequest('⏰ AI Master Dashboard test reminder');

      btn.classList.remove('is-loading');
      btn.removeAttribute('aria-busy');
      updateTelegramSettingsUI();

      if (result.ok) {
        btn.textContent = 'Send Test Message';
        showToast(t('telegramSent', 'Test message sent'), 'success');
      } else {
        btn.textContent = t('tryAgain', 'Try again');
        const msg =
          result.reason === 'timeout'
            ? t('telegramTimeout', 'Timed out after 10s. Check your connection and try again.')
            : result.reason === 'network'
              ? t('telegramNetworkErr', 'Could not reach Telegram. Try again.')
              : t('telegramFailed', 'Telegram rejected the request. Check token and chat ID.');
        if (errEl) {
          errEl.textContent = msg;
          errEl.classList.remove('is-hidden');
        }
        showToast(msg, 'warning');
      }
    });

    $('btn-install-pwa').addEventListener('click', triggerPwaInstall);

    const sidebarInstallBtn = $('btn-sidebar-install');
    if (sidebarInstallBtn) sidebarInstallBtn.addEventListener('click', triggerPwaInstall);

    const bannerInstallBtn = $('btn-banner-install');
    if (bannerInstallBtn) bannerInstallBtn.addEventListener('click', triggerPwaInstall);

    const bannerDismissBtn = $('btn-banner-install-dismiss');
    if (bannerDismissBtn) {
      bannerDismissBtn.addEventListener('click', () => {
        try {
          window.localStorage.setItem('ai_dashboard_install_dismissed', '1');
        } catch {
          // ignore storage errors
        }
        const banner = $('pwa-install-banner');
        if (banner) hideEl(banner);
      });
    }

    const openGitHubBtn = $('btn-open-github');
    if (openGitHubBtn) openGitHubBtn.addEventListener('click', () => switchTab('github'));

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
          message: `Replace current data with ${sanitized.slots.length} AI tools, ${sanitized.pools.length} accounts, ${sanitized.usageLog.length} logs, and ${sanitized.fallbackChains.length} chains?`,
          confirmLabel: 'Import Backup',
          onConfirm: () => {
            if (!sanitized.settings.telegramBotToken && state.settings.telegramBotToken) {
              sanitized.settings.telegramBotToken = state.settings.telegramBotToken;
            }
            if (!sanitized.settings.telegramChatId && state.settings.telegramChatId) {
              sanitized.settings.telegramChatId = state.settings.telegramChatId;
            }
            saveState(sanitized);
            applyAccessibilitySettings();
            applyPreferences();
            notifyDataChanged();
            updateNotificationSettingsUI();
            updateWorkflowSettingsUI();
            updateAccessibilitySettingsUI();
            showToast(`Imported backup (${sanitized.slots.length} AI tools, ${sanitized.pools.length} accounts)`, 'success');
          },
        });
      };
      reader.onerror = () => showToast('Could not read file', 'error');
      reader.readAsText(file);
    });

    $('btn-reset-defaults').addEventListener('click', () => {
      openConfirm({
        title: 'Restore default state?',
        message: 'This resets AI tools to Gemini, Claude, Grok, and AI Studio and clears tasks, accounts, logs, and chains in ai_dashboard_v3. Any v1/v2 backup keys are untouched.',
        confirmLabel: 'Restore Defaults',
        onConfirm: () => {
          saveState(structuredCloneSafe(DEFAULT_STATE));
          applyAccessibilitySettings();
          applyPreferences();
          notifyDataChanged();
          updateNotificationSettingsUI();
          updateWorkflowSettingsUI();
          updateAccessibilitySettingsUI();
          showToast('Default dashboard restored');
        },
      });
    });

    const clearAllBtn = $('btn-clear-all-data');
    if (clearAllBtn) {
      clearAllBtn.addEventListener('click', () => clearAllData());
    }

    const resetCacheBtn = $('btn-reset-cache');
    if (resetCacheBtn) {
      resetCacheBtn.addEventListener('click', async () => {
        resetCacheBtn.disabled = true;
        showToast('Refreshing app cache…', 'info');
        try {
          if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.unregister()));
          }
          if ('caches' in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
          }
        } catch {
          // continue reload even if storage APIs are restricted
        }
        const url = new URL(window.location.href);
        url.searchParams.set('v', String(Date.now()));
        window.location.replace(url.toString());
      });
    }

    const hiwTourBtn = $('btn-home-start-tour');
    if (hiwTourBtn) {
      hiwTourBtn.addEventListener('click', () => {
        if (window.HelpModule && typeof window.HelpModule.startTour === 'function') {
          window.HelpModule.startTour(true);
        }
      });
    }
    const hiwGoalToolsBtn = $('btn-home-goal-tools');
    if (hiwGoalToolsBtn) {
      hiwGoalToolsBtn.addEventListener('click', () => {
        const grid = $('slots-grid');
        if (grid && typeof grid.scrollIntoView === 'function') {
          grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }
    const hiwGoalTasksBtn = $('btn-home-goal-tasks');
    if (hiwGoalTasksBtn) {
      hiwGoalTasksBtn.addEventListener('click', () => switchTab('tasks'));
    }
    const hiwGoalMemoryBtn = $('btn-home-goal-memory');
    if (hiwGoalMemoryBtn) {
      hiwGoalMemoryBtn.addEventListener('click', () => switchTab('memory'));
    }
    const hiwHelpBtn = $('btn-home-open-help');
    if (hiwHelpBtn) {
      hiwHelpBtn.addEventListener('click', () => {
        if (window.HelpModule && typeof window.HelpModule.openHelp === 'function') {
          window.HelpModule.openHelp('start');
        }
      });
    }
    const hiwDismissBtn = $('btn-home-dismiss-hiw');
    if (hiwDismissBtn) {
      hiwDismissBtn.addEventListener('click', () => {
        if (!state.settings) state.settings = {};
        if (!Array.isArray(state.settings.seenTooltips)) state.settings.seenTooltips = [];
        if (!state.settings.seenTooltips.includes('home_how_it_works_dismissed')) {
          state.settings.seenTooltips.push('home_how_it_works_dismissed');
        }
        saveState();
        updateHomeHowItWorksCard();
      });
    }

    // Window Radar Alerts & Default Roles settings
    const waToggle = $('toggle-window-alerts');
    if (waToggle) {
      waToggle.addEventListener('click', () => {
        if (!state.windowAlerts) state.windowAlerts = { enabled: true, warnMinutesBefore: 60 };
        state.windowAlerts.enabled = !state.windowAlerts.enabled;
        saveState();
        updateWorkflowSettingsUI();
        if (window.RadarModule) window.RadarModule.updateAlertBanner();
      });
    }
    const waMins = $('input-window-warn-mins');
    if (waMins) {
      waMins.addEventListener('change', () => {
        const val = Math.max(5, Math.min(720, Math.round(Number(waMins.value) || 60)));
        if (!state.windowAlerts) state.windowAlerts = { enabled: true, warnMinutesBefore: 60 };
        state.windowAlerts.warnMinutesBefore = val;
        waMins.value = String(val);
        saveState();
        if (window.RadarModule) window.RadarModule.updateAlertBanner();
      });
    }
    const rolesBtn = $('btn-open-default-roles');
    if (rolesBtn) {
      rolesBtn.addEventListener('click', () => {
        if (window.RolesModule) window.RolesModule.openDefaultRolesModal();
      });
    }

    // Per-pool handoff template settings
    const hSel = $('select-handoff-pool');
    const hTa = $('input-handoff-template');
    if (hSel && hTa) {
      hSel.addEventListener('change', () => {
        const tpls = (state.settings && state.settings.handoffTemplates) || {};
        hTa.value = tpls[hSel.value] || '';
      });
    }
    const hSave = $('btn-save-handoff-template');
    if (hSave && hSel && hTa) {
      hSave.addEventListener('click', () => {
        if (!hSel.value) return;
        if (!state.settings.handoffTemplates) state.settings.handoffTemplates = {};
        const val = hTa.value.trim();
        if (val) state.settings.handoffTemplates[hSel.value] = val;
        else delete state.settings.handoffTemplates[hSel.value];
        saveState();
        showToast('Handoff template saved', 'success');
      });
    }
    const hClear = $('btn-clear-handoff-template');
    if (hClear && hSel && hTa) {
      hClear.addEventListener('click', () => {
        if (!hSel.value) return;
        if (state.settings.handoffTemplates) delete state.settings.handoffTemplates[hSel.value];
        hTa.value = '';
        saveState();
        showToast('Reset to default handoff template');
      });
    }

    // Theme selector (System / Light / Dark, separate key: ai_dashboard_theme)
    document.querySelectorAll('.theme-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pref = btn.dataset.themePref;
        if (window.ThemePref && typeof window.ThemePref.setPreference === 'function') {
          window.ThemePref.setPreference(pref);
        }
        updateAccessibilitySettingsUI();
      });
    });

    if (window.matchMedia) {
      const lightQuery = window.matchMedia('(prefers-color-scheme: light)');
      const onSchemeChange = () => {
        if (window.ThemePref && window.ThemePref.getPreference() === 'system') {
          window.ThemePref.applyTheme('system');
        }
      };
      if (typeof lightQuery.addEventListener === 'function') {
        lightQuery.addEventListener('change', onSchemeChange);
      } else if (typeof lightQuery.addListener === 'function') {
        lightQuery.addListener(onSchemeChange);
      }
    }

    // Accessibility & Help settings
    document.querySelectorAll('.font-size-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const size = btn.dataset.fontSize;
        if (!FONT_SCALE_MAP[size]) return;
        state.settings.fontSize = size;
        saveState();
        applyAccessibilitySettings();
        updateAccessibilitySettingsUI();
      });
    });

    const hcToggle = $('toggle-high-contrast');
    if (hcToggle) {
      hcToggle.addEventListener('click', () => {
        state.settings.highContrast = !state.settings.highContrast;
        saveState();
        applyAccessibilitySettings();
        updateAccessibilitySettingsUI();
      });
    }

    const rmToggle = $('toggle-reduce-motion');
    if (rmToggle) {
      rmToggle.addEventListener('click', () => {
        state.settings.reduceMotion = !state.settings.reduceMotion;
        saveState();
        applyAccessibilitySettings();
        updateAccessibilitySettingsUI();
      });
    }

    const cbToggle = $('toggle-colorblind');
    if (cbToggle) {
      cbToggle.addEventListener('click', () => {
        state.settings.colorblindMode = !state.settings.colorblindMode;
        saveState();
        applyAccessibilitySettings();
        updateAccessibilitySettingsUI();
        renderGrid();
      });
    }

    const replayTourBtn = $('btn-replay-tour');
    if (replayTourBtn) {
      replayTourBtn.addEventListener('click', () => {
        if (window.HelpModule && typeof window.HelpModule.startTour === 'function') {
          window.HelpModule.startTour(true);
        }
      });
    }

    const settingsHelpBtn = $('btn-settings-open-help');
    if (settingsHelpBtn) {
      settingsHelpBtn.addEventListener('click', () => {
        if (window.HelpModule && typeof window.HelpModule.openHelp === 'function') {
          window.HelpModule.openHelp();
        }
      });
    }
    const settingsQuickStartBtn = $('btn-settings-show-quickstart');
    if (settingsQuickStartBtn) {
      settingsQuickStartBtn.addEventListener('click', () => {
        if (!state.settings) state.settings = {};
        if (Array.isArray(state.settings.seenTooltips)) {
          state.settings.seenTooltips = state.settings.seenTooltips.filter(
            (id) => id !== 'home_how_it_works_dismissed'
          );
        }
        saveState();
        switchTab('dashboard');
        updateHomeHowItWorksCard();
        showToast('Quick Start guide restored on Home');
      });
    }

    // Live Settings search & auto-expand
    const settingsSearch = $('settings-search-input');
    const settingsClear = $('settings-search-clear');
    const settingsReset = $('settings-search-reset');
    const settingsEmpty = $('settings-search-empty');
    const runSettingsSearch = () => {
      if (!settingsSearch) return;
      const q = settingsSearch.value.trim().toLowerCase();
      if (settingsClear) settingsClear.classList.toggle('is-hidden', !q);
      const sections = document.querySelectorAll('#view-settings [data-settings-section]');
      let shown = 0;
      sections.forEach((sec) => {
        const hay = `${sec.dataset.settingsKeywords || ''} ${sec.textContent || ''}`.toLowerCase();
        const match = !q || hay.includes(q);
        sec.classList.toggle('is-hidden', !match);
        if (match) {
          shown += 1;
          if (q && sec.tagName === 'DETAILS') sec.open = true;
        }
      });
      if (settingsEmpty) settingsEmpty.classList.toggle('is-hidden', !q || shown > 0);
    };
    const clearSettingsSearch = () => {
      if (!settingsSearch) return;
      settingsSearch.value = '';
      runSettingsSearch();
      settingsSearch.focus();
    };
    if (settingsSearch) settingsSearch.addEventListener('input', runSettingsSearch);
    if (settingsClear) settingsClear.addEventListener('click', clearSettingsSearch);
    if (settingsReset) settingsReset.addEventListener('click', clearSettingsSearch);

    // Personalization Preferences (v3.2)
    const replayWizardBtn = $('btn-replay-onboarding');
    if (replayWizardBtn) {
      replayWizardBtn.addEventListener('click', () => {
        if (window.UXModule && typeof window.UXModule.openWizard === 'function') {
          window.UXModule.openWizard(true);
        }
      });
    }
    const prefTaskType = $('pref-default-task-type');
    if (prefTaskType) {
      prefTaskType.addEventListener('change', () => {
        state.settings.defaultTaskType = prefTaskType.value;
        saveState();
      });
    }
    const prefRole = $('pref-default-role');
    if (prefRole) {
      prefRole.addEventListener('change', () => {
        state.settings.defaultRole = prefRole.value;
        saveState();
      });
    }
    const prefLang = $('pref-language');
    if (prefLang) {
      prefLang.addEventListener('change', () => {
        state.settings.language = prefLang.value === 'hinglish' ? 'hinglish' : 'en';
        saveState();
        applyPreferences();
        notifyDataChanged();
      });
    }
    const prefStart = $('pref-start-screen');
    if (prefStart) {
      prefStart.addEventListener('change', () => {
        state.settings.startScreen = prefStart.value === 'tasks' ? 'tasks' : 'dashboard';
        saveState();
      });
    }
    const soundToggle = $('toggle-notif-sound');
    if (soundToggle) {
      soundToggle.addEventListener('click', () => {
        state.settings.notifSound = !(state.settings.notifSound !== false);
        saveState();
        updatePreferencesUI();
        if (state.settings.notifSound && window.UXModule && window.UXModule.playChime) {
          window.UXModule.playChime();
        }
      });
    }
    const compactToggle = $('toggle-compact-mode');
    if (compactToggle) {
      compactToggle.addEventListener('click', () => {
        state.settings.compactMode = !state.settings.compactMode;
        saveState();
        applyPreferences();
        if (window.UXModule && window.UXModule.updateNavIndicator) {
          window.requestAnimationFrame(() => window.UXModule.updateNavIndicator());
        }
      });
    }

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
        applyAccessibilitySettings();
        applyPreferences();
        notifyDataChanged();
        updateNotificationSettingsUI();
        updateWorkflowSettingsUI();
        updateAccessibilitySettingsUI();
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

    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      reloading = true;
      window.location.reload();
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { scope: './', updateViaCache: 'none' })
        .then((registration) => registration.update())
        .catch(() => {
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
    createIcon,
    getSafeUrl,
    generateId,
    formatCompactNumber,
    formatNumber,
    formatRelativeReset,
    formatDateTime,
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
    setFieldError,
    getState: () => state,
    saveState,
    findSlot,
    findPool,
    getPoolsForSlot,
    isPoolLimited,
    isPoolQuotaFull,
    isPoolReadyStatus,
    getPoolRemaining,
    formatPoolRemainingText,
    getActivePoolForSlot,
    getBestReadyPoolForSlot,
    setActivePoolForSlot,
    useAccountAndOpen,
    getEffectiveSlotState,
    openHitLimitModal,
    openSwitchAccountModal,
    applySyncedState,
    sanitizeState,
    notifyDataChanged,
    switchTab,
    getActiveTab: () => activeTab,
    clearAllData,
    applyPreferences,
    applyAccessibilitySettings,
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
    if (window.RolesModule && typeof window.RolesModule.init === 'function') {
      window.RolesModule.init();
    }
    if (window.RadarModule && typeof window.RadarModule.init === 'function') {
      window.RadarModule.init();
    }
    if (window.TasksModule && typeof window.TasksModule.init === 'function') {
      window.TasksModule.init();
    }
    if (window.HelpModule && typeof window.HelpModule.init === 'function') {
      window.HelpModule.init();
    }

    applyAccessibilitySettings();
    applyPreferences();
    updateNotificationSettingsUI();
    updateWorkflowSettingsUI();
    updateAccessibilitySettingsUI();
    updateInstallUI();
    updateBackupStats();

    // Respect user's preferred start screen when URL hash is empty
    const rawHash = window.location.hash.replace('#', '').trim().toLowerCase();
    const initialTab = rawHash ? activeTab : state.settings.startScreen === 'tasks' ? 'tasks' : 'dashboard';
    switchTab(initialTab, false);

    if (window.UXModule && typeof window.UXModule.init === 'function') {
      window.UXModule.init();
    }
    if (window.SyncModule && typeof window.SyncModule.init === 'function') {
      window.SyncModule.init();
    }
    if (window.MemoryModule && typeof window.MemoryModule.init === 'function') {
      window.MemoryModule.init();
    }
    if (window.GitHubModule && typeof window.GitHubModule.init === 'function') {
      window.GitHubModule.init();
    }
    updateInstallUI();
    initExtensionBridge();

    if (migratedFrom === 'v2') {
      showToast('Migrated v2 data to v3 workflow model', 'success');
    } else if (migratedFrom === 'v1') {
      showToast('Migrated v1 AI tools & settings to v3', 'success');
    }

    if (tickIntervalId) clearInterval(tickIntervalId);
    tickIntervalId = window.setInterval(tick, 1000);

    registerServiceWorker();
  }

  if (document.readyState !== 'complete') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
