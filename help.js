/**
 * AI Master Dashboard — Help System, FAQ, First-Run Tour & Contextual Tooltips (help.js)
 * Zero external dependencies. Works offline and via file://.
 */

(() => {
  'use strict';

  const API = () => window.AIDashboard;
  const APP_VERSION = 'v3.1';
  const LAST_UPDATED = 'December 2026';

  const FAQ_ITEMS = [
    {
      q: "Why can't the app read my real token balance?",
      a: 'Most AI web apps and free tiers do not expose a browser-accessible balance API. You log approximate usage manually (or via the built-in estimator) so everything stays private and local.',
    },
    {
      q: 'Does it send prompts to AI automatically?',
      a: 'No. The app only copies your prompt to the clipboard and opens the tool in a new tab. You always stay in control and paste/send manually.',
    },
    {
      q: 'Where is my data stored?',
      a: 'Everything is saved exclusively in your browser localStorage on this device (key: ai_dashboard_v3). There is no backend, account, or cloud database.',
    },
    {
      q: 'How do I sync across devices?',
      a: 'Open Settings → Local Backup & Export → Export JSON (v3), transfer the file to your other device, and use Import JSON.',
    },
    {
      q: 'Is my API key safe?',
      a: 'Yes — never paste full API keys here. The optional Key Hint field automatically keeps only the last 4 characters so you can identify which account is which.',
    },
    {
      q: "What's the difference between slot and pool?",
      a: 'A Slot is an AI tool (like Gemini, Claude, or Grok) with a cooldown timer. A Pool is a specific account or quota bucket linked to that tool (for example, Gemini Free #1 and #2).',
    },
    {
      q: 'How does burn rate work?',
      a: 'Burn rate sums your logged usage over the last 24 hours per pool, divides by 24 to find tokens/hour, and projects when the remaining quota will run out compared to the reset timer.',
    },
    {
      q: 'Can I use multiple accounts?',
      a: 'Yes. Go to Pools and add as many pools as you need, linking each one to the same slot (e.g., two Gemini accounts) and optionally starring your preferred one.',
    },
    {
      q: 'What happens when limit resets?',
      a: 'When a slot countdown reaches 00:00:00, it automatically flips to Ready, shows a verification prompt ("Reset on time? ✓ / ✗"), and fires an optional browser or Telegram alert.',
    },
    {
      q: 'How do I backup?',
      a: 'Go to Settings → Export JSON (v3) for a complete snapshot of slots, tasks, pools, logs, chains, and preferences, or Export Logs CSV for spreadsheet history.',
    },
  ];

  const TOUR_STEPS = [
    {
      selector: '#slots-grid',
      fallbackSelector: '#view-dashboard',
      tab: 'dashboard',
      title: 'Welcome to your Dashboard',
      text: 'This is your Dashboard — all your AI slots here with live cooldown timers and queued prompts.',
    },
    {
      selector: '.slot-card',
      fallbackSelector: '#slots-grid',
      tab: 'dashboard',
      title: 'Manage a Slot',
      text: 'Tap a slot to see details, or Hit Limit when you run out to start a countdown and flag active tasks.',
    },
    {
      selector: '.nav-tab[data-tab="tasks"]',
      fallbackSelector: '#bottom-nav',
      tab: 'dashboard',
      title: 'Tasks Workspace',
      text: 'Tasks tab — the heart of the app. Track every task, role chain, checkpoint, and AI handoff here.',
    },
    {
      selector: '.nav-tab[data-tab="radar"]',
      fallbackSelector: '#bottom-nav',
      tab: 'dashboard',
      title: 'Window Radar',
      text: 'Window Radar — never waste a time slot again. See which pools are closing soon with queued tasks.',
    },
    {
      selector: '#btn-open-help',
      fallbackSelector: 'header',
      tab: 'dashboard',
      title: 'Always Here to Help',
      text: 'Need help? Tap ? icon anytime for the Quick Start, FAQ, keyboard shortcuts, or to replay this tour.',
    },
  ];

  const SHORTCUTS = [
    ['N', 'Create a new workflow task'],
    ['1 – 7', 'Switch tabs (Home, Tasks, Pools, Log, Router, Radar, Settings)'],
    ['/', 'Focus prompt / search input in the current view'],
    ['?', 'Open this Help drawer'],
    ['Esc', 'Close the topmost modal, Help drawer, or tour'],
  ];

  let tourIndex = 0;
  let activeHighlightEl = null;
  let activeTooltipEl = null;
  let initialized = false;

  /* ------------------------------------------------------------------------ */
  /* Help Drawer Rendering                                                    */
  /* ------------------------------------------------------------------------ */

  function renderHelpContent() {
    const api = API();
    const container = api.$('help-drawer-body');
    if (!container) return;
    container.innerHTML = '';

    // Quick Start (3 steps)
    const qs = api.createEl('section', 'space-y-2.5');
    qs.appendChild(api.createEl('h3', 'text-sm font-semibold text-emerald-400', 'Quick Start'));
    const steps = api.createEl('ol', 'space-y-2 text-sm text-slate-200 list-decimal list-inside leading-relaxed');
    [
      'Add a pool in Pools (links an account and quota to an AI tool slot).',
      'Create a task in Tasks with your goal and optional role chains.',
      'Send your prompt — Copy + Open AI logs usage and auto-saves checkpoints.',
    ].forEach((s) => steps.appendChild(api.createEl('li', '', s)));
    qs.appendChild(steps);
    container.appendChild(qs);

    // How it works
    const hiw = api.createEl('section', 'pt-4 border-t border-borderSubtle space-y-2.5');
    hiw.appendChild(api.createEl('h3', 'text-sm font-semibold text-slate-100', 'How It Works'));
    const features = [
      ['Tasks', 'Keep long projects alive across multiple AIs. Store your goal, running summary, open questions, code snippets, queued sub-prompts, and checkpoints. Switching AIs generates a ready-to-paste handoff prompt.'],
      ['Pools', 'Track quota limits per account (tokens or requests), auto-reset cycles, preferred stars, and >80% usage warnings. Keep only the last 4 characters of any key as a hint.'],
      ['Log', 'Paste any prompt for an approximate token estimate (~1 token per 4 chars), record usage directly into a pool, filter history, or export a CSV spreadsheet.'],
      ['Router', 'Ranks available pools for a chosen task type by expiring soonest (use-it-or-lose-it), lowest burn percentage, and starred preference.'],
      ['Radar', 'Sorts all pools by closing urgency and queued workflow tasks, with red (<1h), amber (<3h), and green (>3h) chips plus an optional top-of-app alert banner.'],
      ['Chains', 'Build ordered fallback chains (accessible inside the Router view or at #chains). Tap Run Chain to jump straight to the first ready pool with quota.'],
    ];
    features.forEach(([name, desc]) => {
      const p = api.createEl('p', 'text-xs text-slate-300 leading-relaxed');
      p.appendChild(api.createEl('strong', 'text-slate-100 font-semibold', `${name}: `));
      p.appendChild(document.createTextNode(desc));
      hiw.appendChild(p);
    });
    container.appendChild(hiw);

    // FAQ (10 collapsible questions)
    const faq = api.createEl('section', 'pt-4 border-t border-borderSubtle space-y-2');
    faq.appendChild(api.createEl('h3', 'text-sm font-semibold text-slate-100', 'Frequently Asked Questions'));
    const faqList = api.createEl('div', 'space-y-2');
    FAQ_ITEMS.forEach((item) => {
      const details = api.createEl(
        'details',
        'help-faq-item rounded-xl border border-borderSubtle bg-canvas overflow-hidden'
      );
      const summary = api.createEl(
        'summary',
        'min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm font-medium text-slate-100 select-none'
      );
      summary.appendChild(api.createEl('span', '', item.q));
      const chev = api.createEl('span', 'help-faq-chevron text-slate-400 text-xs transition-transform shrink-0', '▾');
      chev.setAttribute('aria-hidden', 'true');
      summary.appendChild(chev);
      details.appendChild(summary);
      details.appendChild(
        api.createEl('p', 'px-3.5 pb-3 text-xs text-slate-300 leading-relaxed border-t border-borderSubtle pt-2.5', item.a)
      );
      faqList.appendChild(details);
    });
    faq.appendChild(faqList);
    container.appendChild(faq);

    // Keyboard shortcuts
    const sc = api.createEl('section', 'pt-4 border-t border-borderSubtle space-y-2');
    sc.appendChild(api.createEl('h3', 'text-sm font-semibold text-slate-100', 'Keyboard Shortcuts'));
    const scList = api.createEl('div', 'rounded-xl border border-borderSubtle bg-canvas divide-y divide-borderSubtle');
    SHORTCUTS.forEach(([key, desc]) => {
      const row = api.createEl('div', 'px-3.5 py-2 flex items-center justify-between gap-3 text-xs');
      row.appendChild(api.createEl('kbd', 'px-2 py-1 rounded border border-borderSubtle bg-surface font-mono font-semibold text-emerald-300 whitespace-nowrap shrink-0', key));
      row.appendChild(api.createEl('span', 'text-slate-300 text-right', desc));
      scList.appendChild(row);
    });
    sc.appendChild(scList);
    container.appendChild(sc);

    // Data & Privacy Note
    const priv = api.createEl('section', 'pt-4 border-t border-borderSubtle space-y-1.5');
    priv.appendChild(api.createEl('h3', 'text-sm font-semibold text-slate-100', 'Data & Privacy'));
    priv.appendChild(
      api.createEl(
        'p',
        'text-xs text-slate-300 leading-relaxed',
        'All tasks, cooldown timers, pools, usage logs, and optional Telegram credentials stay exclusively in your browser localStorage on this device. Nothing is uploaded or shared with any server unless you explicitly trigger a Telegram reminder.'
      )
    );
    container.appendChild(priv);

    // Footer metadata + Replay Tour + GitHub link + Clear All Data
    const foot = api.createEl('section', 'pt-4 border-t border-borderSubtle space-y-3 pb-4');
    foot.appendChild(
      api.createEl('p', 'text-xs text-slate-400 tabular-nums', `Version ${APP_VERSION} · Last updated ${LAST_UPDATED}`)
    );

    const actions = api.createEl('div', 'flex flex-wrap gap-2');
    const tourBtn = api.createEl(
      'button',
      'min-h-[44px] px-3.5 rounded-lg border border-borderSubtle bg-canvas hover:bg-surfaceHover text-xs font-medium text-emerald-300 transition-colors',
      'Replay Guided Tour'
    );
    tourBtn.type = 'button';
    tourBtn.addEventListener('click', () => {
      closeHelp();
      startTour(true);
    });
    actions.appendChild(tourBtn);

    if (window.location.hostname.endsWith('.github.io')) {
      const repoName = window.location.pathname.split('/').filter(Boolean)[0] || '';
      const user = window.location.hostname.replace(/\.github\.io$/, '');
      if (user && repoName) {
        const ghLink = api.createEl(
          'a',
          'min-h-[44px] px-3.5 rounded-lg border border-borderSubtle bg-canvas hover:bg-surfaceHover text-xs font-medium text-slate-200 inline-flex items-center',
          'View on GitHub'
        );
        ghLink.href = `https://github.com/${user}/${repoName}`;
        ghLink.target = '_blank';
        ghLink.rel = 'noopener noreferrer';
        actions.appendChild(ghLink);
      }
    }

    const clearBtn = api.createEl(
      'button',
      'min-h-[44px] px-3.5 rounded-lg border border-red-500/35 bg-red-500/10 hover:bg-red-500/20 text-xs font-medium text-red-300 transition-colors',
      'Clear all data'
    );
    clearBtn.type = 'button';
    clearBtn.addEventListener('click', () => {
      if (typeof api.clearAllData === 'function') {
        closeHelp();
        api.clearAllData();
      }
    });
    actions.appendChild(clearBtn);

    foot.appendChild(actions);
    container.appendChild(foot);
  }

  function openHelp() {
    renderHelpContent();
    API().openModal('help-drawer');
  }

  function closeHelp() {
    API().closeModal('help-drawer');
  }

  /* ------------------------------------------------------------------------ */
  /* First-Run 5-Step Guided Tour                                             */
  /* ------------------------------------------------------------------------ */

  function clearTourHighlight() {
    if (activeHighlightEl) {
      activeHighlightEl.classList.remove('tour-highlight');
      activeHighlightEl = null;
    }
  }

  function positionTourCard(targetEl) {
    const card = API().$('tour-card');
    if (!card) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = Math.min(340, vw - 24);
    const cardH = card.offsetHeight || 180;

    if (!targetEl) {
      card.style.left = `${Math.max(12, (vw - cardW) / 2)}px`;
      card.style.top = `${Math.max(12, (vh - cardH) / 2)}px`;
      return;
    }

    const rect = targetEl.getBoundingClientRect();
    let left = Math.max(12, Math.min(vw - cardW - 12, rect.left + rect.width / 2 - cardW / 2));
    // Prefer below target if space allows, otherwise above target
    let top;
    if (vh - rect.bottom > cardH + 24) {
      top = rect.bottom + 14;
    } else if (rect.top > cardH + 24) {
      top = rect.top - cardH - 14;
    } else {
      top = Math.max(12, (vh - cardH) / 2);
    }
    card.style.left = `${left}px`;
    card.style.top = `${Math.max(12, Math.min(vh - cardH - 12, top))}px`;
  }

  function renderTourStep() {
    const api = API();
    const overlay = api.$('tour-overlay');
    if (!overlay) return;

    const step = TOUR_STEPS[tourIndex];
    if (!step) {
      finishTour(true);
      return;
    }

    if (step.tab && api.getActiveTab() !== step.tab) {
      api.switchTab(step.tab, false);
    }

    clearTourHighlight();
    const target =
      document.querySelector(step.selector) ||
      (step.fallbackSelector ? document.querySelector(step.fallbackSelector) : null);

    if (target) {
      target.scrollIntoView({ behavior: 'auto', block: 'nearest' });
      target.classList.add('tour-highlight');
      activeHighlightEl = target;
    }

    api.$('tour-step-count').textContent = `Step ${tourIndex + 1} of ${TOUR_STEPS.length}`;
    api.$('tour-title').textContent = step.title;
    api.$('tour-text').textContent = step.text;
    api.$('btn-tour-next').textContent = tourIndex === TOUR_STEPS.length - 1 ? 'Done' : 'Next';

    api.showEl(overlay);
    window.requestAnimationFrame(() => positionTourCard(target));
  }

  function startTour(force = false) {
    const api = API();
    const state = api.getState();
    if (!force && state.settings && state.settings.tourShown) return;
    tourIndex = 0;
    renderTourStep();
  }

  function finishTour(markShown = true) {
    const api = API();
    clearTourHighlight();
    api.hideEl(api.$('tour-overlay'));
    if (markShown) {
      const state = api.getState();
      if (!state.settings) state.settings = {};
      state.settings.tourShown = true;
      api.saveState();
    }
  }

  function isTourOpen() {
    const overlay = API().$('tour-overlay');
    return Boolean(overlay && !overlay.classList.contains('is-hidden'));
  }

  /* ------------------------------------------------------------------------ */
  /* Contextual Tooltips (first-time unseen dot, always tappable)             */
  /* ------------------------------------------------------------------------ */

  function closeActiveTooltip() {
    if (activeTooltipEl) {
      activeTooltipEl.remove();
      activeTooltipEl = null;
    }
  }

  function createTooltipButton(tooltipId, explanation) {
    const api = API();
    const state = api.getState();
    const seen = Array.isArray(state.settings && state.settings.seenTooltips)
      ? state.settings.seenTooltips
      : [];

    const wrap = api.createEl('span', 'ctx-tooltip-wrap');
    const btn = api.createEl(
      'button',
      `ctx-tooltip-btn ${seen.includes(tooltipId) ? '' : 'is-unseen'}`,
      '?'
    );
    btn.type = 'button';
    btn.setAttribute('aria-label', `Info: ${explanation}`);
    btn.title = explanation;

    const showTip = () => {
      closeActiveTooltip();
      const pop = api.createEl('span', 'ctx-tooltip-popover', explanation);
      pop.setAttribute('role', 'tooltip');
      wrap.appendChild(pop);
      activeTooltipEl = pop;

      // Record tooltip as seen once
      const st = api.getState();
      if (!Array.isArray(st.settings.seenTooltips)) st.settings.seenTooltips = [];
      if (!st.settings.seenTooltips.includes(tooltipId)) {
        st.settings.seenTooltips.push(tooltipId);
        btn.classList.remove('is-unseen');
        api.saveState();
      }
    };

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (activeTooltipEl && activeTooltipEl.parentElement === wrap) {
        closeActiveTooltip();
      } else {
        showTip();
      }
    });
    btn.addEventListener('mouseenter', showTip);
    btn.addEventListener('mouseleave', closeActiveTooltip);

    wrap.appendChild(btn);
    return wrap;
  }

  function init() {
    if (initialized) return;
    initialized = true;
    const api = API();

    const helpBtn = api.$('btn-open-help');
    if (helpBtn) helpBtn.addEventListener('click', openHelp);

    const tourNext = api.$('btn-tour-next');
    if (tourNext) {
      tourNext.addEventListener('click', () => {
        tourIndex += 1;
        if (tourIndex >= TOUR_STEPS.length) finishTour(true);
        else renderTourStep();
      });
    }

    const tourSkip = api.$('btn-tour-skip');
    if (tourSkip) {
      tourSkip.addEventListener('click', () => finishTour(true));
    }

    document.addEventListener('click', (e) => {
      if (activeTooltipEl && !e.target.closest('.ctx-tooltip-wrap')) {
        closeActiveTooltip();
      }
    });

    window.addEventListener('resize', () => {
      if (isTourOpen() && activeHighlightEl) {
        positionTourCard(activeHighlightEl);
      }
    });
  }

  window.HelpModule = {
    APP_VERSION,
    SHORTCUTS,
    init,
    openHelp,
    closeHelp,
    startTour,
    finishTour,
    isTourOpen,
    createTooltipButton,
    renderHelpContent,
  };
})();
