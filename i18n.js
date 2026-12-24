/**
 * AI Master Dashboard — Minimal i18n Dictionary (i18n.js)
 * Supports English ('en') and Hinglish ('hinglish') with automatic English fallback.
 */

(() => {
  'use strict';

  const DICT = {
    en: {
      appTitle: 'AI Master Dashboard',
      navHome: 'Home',
      navTasks: 'Tasks',
      navPools: 'Pools',
      navLog: 'Log',
      navRouter: 'Router',
      navRadar: 'Radar',
      navSettings: 'Settings',
      addSlot: 'Add Slot',
      newTask: 'New Task',
      addPool: 'Add Pool',
      addChain: 'Add Chain',
      filterAll: 'All',
      filterReady: 'Ready',
      filterCooldown: 'Cooldown',
      filterQueued: 'Queued',
      hitLimit: 'Hit Limit',
      openTool: 'Open Tool',
      qaTask: '+ Task',
      qaLog: 'Log usage',
      qaLaunch: 'Launch ready AI',
      available: 'Available',
      noQueuedTasks: 'No queued tasks',
      pullToRefresh: 'Pull to refresh',
      refreshing: 'Refreshing…',
      lastUpdated: 'Last updated',
      justNow: 'just now',
      preferencesTitle: 'Preferences',
      preferencesDesc: 'Defaults for new tasks, sounds, language, start screen, and compact density.',
      defaultTaskType: 'Default task type',
      defaultRole: 'Default starting role',
      notifSound: 'Notification sound',
      language: 'Language',
      startScreen: 'Start screen',
      compactMode: 'Compact mode',
      compactModeDesc: 'Denser cards, hide decorative emojis',
      onboardingTitle: 'Welcome to AI Master Dashboard',
      skipManual: "Skip — I'll add manually",
    },
    hinglish: {
      appTitle: 'AI Master Dashboard',
      navHome: 'Home',
      navTasks: 'Tasks',
      navPools: 'Pools',
      navLog: 'Log',
      navRouter: 'Router',
      navRadar: 'Radar',
      navSettings: 'Settings',
      addSlot: 'Slot Jodo',
      newTask: 'Naya Task',
      addPool: 'Pool Jodo',
      addChain: 'Chain Jodo',
      filterAll: 'Sab',
      filterReady: 'Ready',
      filterCooldown: 'Cooldown',
      filterQueued: 'Queue me',
      hitLimit: 'Limit Lag Gaya',
      openTool: 'Tool Kholo',
      qaTask: '+ Task',
      qaLog: 'Usage likho',
      qaLaunch: 'Ready AI kholo',
      available: 'Available hai',
      noQueuedTasks: 'Koi task queue me nahi',
      pullToRefresh: 'Refresh ke liye neeche kheecho',
      refreshing: 'Refresh ho raha hai…',
      lastUpdated: 'Aakhri update',
      justNow: 'abhi',
      preferencesTitle: 'Preferences',
      preferencesDesc: 'Naye tasks, sound, bhasha, start screen aur compact mode ke defaults.',
      defaultTaskType: 'Default task type',
      defaultRole: 'Default shuruati role',
      notifSound: 'Notification sound',
      language: 'Bhasha (Language)',
      startScreen: 'Start screen',
      compactMode: 'Compact mode',
      compactModeDesc: 'Chhote cards, emojis chhupao',
      onboardingTitle: 'AI Master Dashboard me Swagat hai',
      skipManual: 'Skip karo — main khud add karunga',
    },
  };

  function getLang() {
    const api = window.AIDashboard;
    const state = api && typeof api.getState === 'function' ? api.getState() : null;
    const lang = state && state.settings && state.settings.language;
    return DICT[lang] ? lang : 'en';
  }

  function t(key, fallback = null) {
    const lang = getLang();
    if (DICT[lang] && DICT[lang][key] !== undefined) return DICT[lang][key];
    if (DICT.en[key] !== undefined) return DICT.en[key];
    return fallback !== null ? fallback : key;
  }

  function applyStaticTranslations() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.dataset.i18n;
      const val = t(key, el.textContent);
      if (val) el.textContent = val;
    });
    document.documentElement.lang = getLang() === 'hinglish' ? 'en-IN' : 'en';
  }

  window.I18nModule = {
    DICT,
    getLang,
    t,
    applyStaticTranslations,
  };
})();
