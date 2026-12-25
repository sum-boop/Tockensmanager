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
      navPools: 'Accounts',
      navLog: 'Log',
      navRouter: 'Best AI',
      navRadar: 'Expiring',
      navSettings: 'Settings',
      subBestAi: 'Best AI',
      subExpiring: 'Expiring',
      subChains: 'Chains',
      addSlot: 'Add AI Tool',
      newTask: 'New Task',
      addPool: 'Add Account',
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
      homeSubtitle: 'See which AI tools are ready or cooling down right now.',
      tasksTitle: 'Tasks',
      tasksSubtitle: 'Keep your goal, notes, and prompts safe when switching AIs.',
      accountsTitle: 'Accounts',
      accountsSubtitle: 'Track free limits, reset times, and usage for each AI account.',
      logTitle: 'Usage Log',
      logSubtitle: 'Estimate prompt size and track how much you used.',
      bestAiTitle: 'Best AI',
      bestAiSubtitle: 'Pick the best ready account based on expiry time and free limit left.',
      expiringTitle: 'Expiring',
      expiringSubtitle: 'Accounts sorted by how soon their free window resets.',
      chainsTitle: 'Chains',
      chainsSubtitle: 'Backup account order — picks the first ready account automatically.',
      settingsTitle: 'Settings',
      settingsSubtitle: 'Alerts, Telegram, language, display, and local backups.',
      usageForecast: 'Usage Forecast',
      viewAccounts: 'View Accounts',
      openExpiring: 'View Expiring',
      noToolsMatch: 'No AI tools match',
      noToolsSubtitle: 'Add an AI tool or switch filters to see everything.',
      showAllTools: 'Show All AI Tools',
      defaultRoles: 'Default Roles',
      exportCsv: 'Export CSV',
      openTasks: 'Open Tasks',
      moreActions: 'More actions',
      statusReady: 'Ready',
      resetsAt: 'Resets',
      markReady: 'Mark ready now',
      resetTimer: 'Reset timer (Hit Limit)',
      editTool: 'Edit AI Tool',
      deleteTool: 'Delete AI Tool',
      noToolsYet: 'No AI tools yet',
      noToolsYetSub: 'Add your favorite AI tools to track cooldowns and queue prompts.',
      addFirstTool: 'Add First AI Tool',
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
      navPools: 'Accounts',
      navLog: 'Log',
      navRouter: 'Best AI',
      navRadar: 'Expiring',
      navSettings: 'Settings',
      subBestAi: 'Best AI',
      subExpiring: 'Expiring',
      subChains: 'Chains',
      addSlot: 'AI Tool Jodo',
      newTask: 'Naya Task',
      addPool: 'Account Jodo',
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
      homeSubtitle: 'Dekho kaunse AI tools abhi ready hain ya cooldown me hain.',
      tasksTitle: 'Tasks',
      tasksSubtitle: 'AI badalte waqt apna goal, notes aur prompts safe rakho.',
      accountsTitle: 'Accounts',
      accountsSubtitle: 'Har AI account ki free limit, reset time aur usage dekho.',
      logTitle: 'Usage Log',
      logSubtitle: 'Prompt size ka andaza lagao aur apna usage record karo.',
      bestAiTitle: 'Best AI',
      bestAiSubtitle: 'Expiry time aur bachi hui limit ke hisaab se best account chuno.',
      expiringTitle: 'Expiring',
      expiringSubtitle: 'Jinka free window jaldi khatam hoga wo upar dikhenge.',
      chainsTitle: 'Chains',
      chainsSubtitle: 'Backup account order — pehla ready account apne aap chunta hai.',
      settingsTitle: 'Settings',
      settingsSubtitle: 'Alerts, Telegram, bhasha, display aur local backup.',
      usageForecast: 'Usage Andaza',
      viewAccounts: 'Accounts Dekho',
      openExpiring: 'Expiring Dekho',
      noToolsMatch: 'Koi AI tool nahi mila',
      noToolsSubtitle: 'Naya AI tool jodo ya filter badal kar sab dekho.',
      showAllTools: 'Sab AI Tools Dikhao',
      defaultRoles: 'Default Roles',
      exportCsv: 'CSV Export',
      openTasks: 'Tasks Kholo',
      moreActions: 'Aur options',
      statusReady: 'Ready',
      resetsAt: 'Reset',
      markReady: 'Abhi Ready karo',
      resetTimer: 'Timer reset (Limit Lag Gaya)',
      editTool: 'AI Tool Badlo',
      deleteTool: 'AI Tool Hatao',
      noToolsYet: 'Abhi koi AI tool nahi hai',
      noToolsYetSub: 'Cooldown aur prompts track karne ke liye apne AI tools jodo.',
      addFirstTool: 'Pehla AI Tool Jodo',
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
