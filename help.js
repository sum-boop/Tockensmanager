/**
 * AI Master Dashboard — Help System, FAQ, Guided Tour & Contextual Tooltips (help.js)
 * Zero external dependencies. Supports English ('en') and Hinglish ('hinglish').
 */

(() => {
  'use strict';

  const API = () => window.AIDashboard;
  const APP_VERSION = (() => {
    try {
      const script = document.querySelector('script[src*="help.js"]');
      if (script && script.src) {
        const match = script.src.match(/[?&]v=([^&#]+)/);
        if (match && match[1]) {
          const v = decodeURIComponent(match[1]);
          return v.startsWith('v') ? v : `v${v}`;
        }
      }
    } catch (_) {}
    return 'v3.19.11';
  })();
  const LAST_UPDATED = 'December 2026';

  const SHORTCUTS = [
    ['N', 'Create a new task'],
    ['1 – 7', 'Switch tabs (Home, Tasks, Accounts, Best AI, Log, Memory, Settings)'],
    ['/', 'Focus search / prompt input on the current screen'],
    ['?', 'Open Help (auto-opens section for this screen)'],
    ['Esc', 'Close the top modal, Help drawer, or Tour'],
  ];

  const COPY = {
    en: {
      drawerTitle: 'Help & Guide',
      drawerSubtitle: 'Short guides, FAQ, and tips for this screen',
      replayTour: 'Replay Tour',
      viewGithub: 'View on GitHub',
      stepOf: (cur, total) => `Step ${cur} of ${total}`,
      skipTour: 'Skip',
      back: 'Back',
      next: 'Next',
      done: 'Done',
      sections: {
        start: {
          title: 'Start here',
          steps: [
            'Add your AI tools on Home (or use the ones already there).',
            'Add your accounts and limits in Accounts → Add Account.',
            'When an AI stops replying, tap Hit Limit → pick a reset timer → open Tasks or Best AI to switch to the next ready tool.',
            'When the countdown reaches 00:00:00, the card flips back to Ready and asks "Reset on time?" (tap ✓ or ✗).',
          ],
        },
        what: {
          title: 'What is what',
          items: [
            ['Home', 'Your AI tools right now. Green means Ready with a primary Open Tool button; amber/red shows the time left until reset.'],
            ['Tasks', 'Keep your goal, notes, and prompts safe when switching between AIs. Tap a task title to open it and generate a handoff prompt.'],
            ['Accounts', 'Track free limits (tokens or requests), reset rules, and usage for each AI account. Extra fields live under More options.'],
            ['Best AI', 'Ranks ready accounts by expiry time and limit left. Includes Expiring and Chains sub-tabs at the top.'],
            ['Expiring', 'Shows accounts sorted by how soon their free window resets so you do not waste quota.'],
            ['Chains', 'Backup order for accounts. Tap Run Chain to jump straight to the first ready account.'],
            ['Log', 'Estimate prompt size (~1 token per 4 chars), record usage, filter history, or export CSV.'],
            ['Memory', 'Your personal notebook for notes, prompts, and a simple To-Do board. Use Simple mode for everyday writing, or toggle Pro Tools for AI app connections (MCP).'],
            ['Settings', 'Alerts, Telegram, language, display, backups, and Danger zone (Restore Defaults / Clear all data).'],
          ],
        },
        hidden: {
          title: 'Hidden actions',
          bullets: [
            'Tap ⋯ on any Home card to mark ready, reset timer, edit, or delete.',
            'On phone, swipe left on a Home card or press and hold it for quick actions.',
            'Tap a card’s status/timer area to peek at queued prompts right inside the card.',
            'Pull down on Home to refresh status and timestamps.',
            'Deleting a log entry shows a 5-second Undo button to restore both the entry and same-cycle quota.',
          ],
        },
        telegram: {
          title: 'Telegram setup',
          steps: [
            'Open Telegram, message @BotFather, send /newbot, and copy the Bot Token.',
            'Find your Chat ID (for example by messaging @userinfobot).',
            'Paste both in Settings → Alerts & Telegram and tap Send Test Message.',
            'Your token and Chat ID stay only in this browser and are removed from JSON backup exports.',
          ],
        },
        backup: {
          title: 'Backup and restore',
          bullets: [
            'Everything saves locally on this device (localStorage key: ai_dashboard_v3).',
            'Settings → Backup & Install → Export JSON saves a backup file without your Telegram token or Chat ID.',
            'Import JSON restores your data and keeps any Telegram token/Chat ID already saved on this device.',
            'Export Logs CSV saves your usage history for spreadsheets.',
            'Restore Defaults and Clear all data are inside Settings → Danger zone.',
          ],
        },
        faq: {
          title: 'FAQ',
          items: [
            {
              q: "Why can't the app see my real AI limit?",
              a: 'Free web AI apps do not let browsers read your balance. You log usage manually (or with the Log estimator) so everything stays private.',
            },
            {
              q: 'Does it send prompts automatically?',
              a: 'No. It copies your prompt and opens the tool in a new tab. You always paste and send yourself.',
            },
            {
              q: 'AI Tool vs Account — what is the difference?',
              a: 'An AI Tool on Home tracks the cooldown timer (like Gemini or Claude). An Account in Accounts tracks a specific free quota bucket linked to that tool.',
            },
            {
              q: 'Where did Expiring (Radar) and Chains go?',
              a: 'Open Best AI from the bottom bar — use the Best AI | Expiring | Chains tabs at the top.',
            },
            {
              q: 'Where are the extra Account and Task fields?',
              a: 'Tap More options inside the Add/Edit Account or New Task form to show optional fields.',
            },
            {
              q: 'Where is Clear all data?',
              a: 'It moved to Settings → Danger zone to prevent accidental taps.',
            },
            {
              q: 'Is my API key safe?',
              a: 'Never paste a full key here. The optional Key Hint field keeps only the last 4 characters.',
            },
            {
              q: 'What is "Connect AI" (MCP) inside Memory?',
              a: 'It is an optional feature that lets other AI apps (like Claude Code or Cursor) safely read or search your saved notes. You do not need to set it up to use this dashboard.',
            },
            {
              q: 'What is Simple vs Pro Tools in Memory?',
              a: 'Simple mode (the default) shows only easy buttons and plain English so anyone can write notes or use the Board. Pro Tools unlocks advanced options like file paths, version diffs, folder rules, activity logs, and all 42 MCP tools.',
            },
            {
              q: 'What does "Safe — Ask me first" do?',
              a: 'When you connect an AI app in Safe mode, it can read your notes, but any change or delete waits for you to tap Allow first.',
            },
          ],
        },
        shortcuts: {
          title: 'Keyboard shortcuts',
          items: SHORTCUTS,
        },
      },
      tour: [
        {
          selector: '#slots-grid',
          fallbackSelector: '#view-dashboard',
          tab: 'dashboard',
          title: 'Home screen',
          text: 'See which AI tools are Ready or cooling down. Tap Open Tool to launch a ready AI, or Hit Limit to start its timer.',
        },
        {
          selector: '.slot-card',
          fallbackSelector: '#slots-grid',
          tab: 'dashboard',
          title: 'Card quick menu',
          text: 'Tap ⋯ on any card (or swipe left / hold) to mark it ready, reset its timer, edit, or delete.',
        },
        {
          selector: '.nav-tab[data-tab="tasks"]',
          fallbackSelector: '#bottom-nav',
          tab: 'dashboard',
          title: 'Tasks',
          text: 'Save your goal, notes, and prompts here. Tap a title to open the task and build a handoff prompt.',
        },
        {
          selector: '.nav-tab[data-tab="pools"]',
          fallbackSelector: '#bottom-nav',
          tab: 'dashboard',
          title: 'Accounts',
          text: 'Track free limits, reset times, and usage for each AI account.',
        },
        {
          selector: '.nav-tab[data-tab="router"]',
          fallbackSelector: '#bottom-nav',
          tab: 'dashboard',
          title: 'Best AI, Expiring & Chains',
          text: 'Pick the best ready account, check what resets soon, and jump through backup chains.',
        },
        {
          selector: '.nav-tab[data-tab="memory"]',
          fallbackSelector: '#bottom-nav',
          tab: 'dashboard',
          title: 'Memory & Notes',
          text: 'Write notes, organize cards on a simple board, or optionally connect AI apps safely in 3 easy steps.',
        },
        {
          selector: '#btn-open-help',
          fallbackSelector: 'header',
          tab: 'dashboard',
          title: 'Help anytime',
          text: 'Tap ? for short guides on the current screen, Telegram setup, backups, and to replay this tour.',
        },
      ],
    },
    hinglish: {
      drawerTitle: 'Help & Guide',
      drawerSubtitle: 'Is screen ke liye chhoti guides, FAQ aur tips',
      replayTour: 'Tour dobara dekho',
      viewGithub: 'GitHub par dekho',
      stepOf: (cur, total) => `Step ${cur} / ${total}`,
      skipTour: 'Skip',
      back: 'Peeche',
      next: 'Aage',
      done: 'Done',
      sections: {
        start: {
          title: 'Yahan se shuru karein',
          steps: [
            'Home par apne AI tools add karo (ya pehle se maujood tools use karo).',
            'Accounts → Add Account me apna account aur free limit daalo.',
            'Jab AI limit lag jaye, Hit Limit dabao → reset time chuno → Tasks ya Best AI se agla ready tool kholo.',
            'Jab countdown 00:00:00 hoga, card apne aap Ready ho jayega aur "Reset on time?" poochega (✓ ya ✗ dabao).',
          ],
        },
        what: {
          title: 'Kya kya hai',
          items: [
            ['Home', 'Sabhi AI tools ka live status. Green ka matlab Ready (bada Open Tool button); amber/red me reset hone me bacha time dikhta hai.'],
            ['Tasks', 'AI badalte waqt apna goal, notes aur prompts safe rakho. Title tap karne se task khulega aur handoff prompt banega.'],
            ['Accounts', 'Har AI account ki free limit (tokens ya requests), reset rule aur usage track karo. Extra fields More options me hain.'],
            ['Best AI', 'Ready accounts ko expiry time aur bachi limit ke hisaab se upar dikhata hai. Upar Expiring aur Chains tabs bhi hain.'],
            ['Expiring', 'Jinka free window jaldi khatam hoga wo upar dikhenge taaki quota waste na ho.'],
            ['Chains', 'Backup accounts ka order. Run Chain dabao aur seedha pehle ready account par jao.'],
            ['Log', 'Prompt size ka andaza lagao (~1 token / 4 chars), usage record karo, history filter karo ya CSV export karo.'],
            ['Memory', 'Notes, prompts aur simple To-Do board ke liye aapki personal notebook. Rozana use ke liye Simple mode rakho, ya Pro Tools on karke AI apps (MCP) connect karo.'],
            ['Settings', 'Alerts, Telegram, bhasha, display, backup aur Danger zone (Restore Defaults / Clear all data).'],
          ],
        },
        hidden: {
          title: 'Chhupe hue shortcuts',
          bullets: [
            'Kisi bhi Home card par ⋯ dabao: mark ready, reset timer, edit ya delete ke liye.',
            'Phone par Home card ko left swipe karo ya dabaye rakho quick menu ke liye.',
            'Card ke status/timer area par tap karke queued prompts wahi dekh sakte ho.',
            'Home par neeche pull karke refresh karo.',
            'Log entry delete karne par 5-second Undo button milta hai — entry aur same-cycle quota dono wapas aa jayenge.',
          ],
        },
        telegram: {
          title: 'Telegram setup',
          steps: [
            'Telegram me @BotFather ko /newbot bhejo aur Bot Token copy karo.',
            'Apna Chat ID nikalo (jaise @userinfobot ko message karke).',
            'Dono ko Settings → Alerts & Telegram me daalo aur Send Test Message dabao.',
            'Token aur Chat ID sirf is browser me saved rehte hain — JSON backup me export nahi hote.',
          ],
        },
        backup: {
          title: 'Backup aur restore',
          bullets: [
            'Saara data is device ke browser me save hota hai (key: ai_dashboard_v3).',
            'Settings → Backup & Install → Export JSON se backup file save hoti hai (bina Telegram token/Chat ID ke).',
            'Import JSON se data wapas aata hai aur device me saved Telegram token/Chat ID safe rehta hai.',
            'Export Logs CSV se usage history spreadsheet me save hoti hai.',
            'Restore Defaults aur Clear all data Settings → Danger zone me hain.',
          ],
        },
        faq: {
          title: 'FAQ (Sawal-Jawab)',
          items: [
            {
              q: 'App mera asli AI limit khud kyun nahi padhta?',
              a: 'Free web AI apps browser ko balance API nahi dete. Isliye aap manually ya Log estimator se usage note karte ho — sab private rehta hai.',
            },
            {
              q: 'Kya ye prompts apne aap bhejta hai?',
              a: 'Nahi. Ye sirf prompt copy karke AI tool naye tab me kholta hai. Paste aur send aap khud karte ho.',
            },
            {
              q: 'AI Tool aur Account me kya farq hai?',
              a: 'Home par AI Tool cooldown timer track karta hai (jaise Gemini, Claude). Accounts me har free account ki limit track hoti hai.',
            },
            {
              q: 'Expiring (Radar) aur Chains kahan gaye?',
              a: 'Bottom bar me Best AI kholo — upar Best AI | Expiring | Chains tabs milenge.',
            },
            {
              q: 'Account aur Task form ke baaki fields kahan hain?',
              a: 'Form me More options par tap karo to saare optional fields khul jayenge.',
            },
            {
              q: 'Clear all data kahan hai?',
              a: 'Galti se tap na ho isliye usko Settings → Danger zone me move kar diya hai.',
            },
            {
              q: 'Kya mera API key safe hai?',
              a: 'Kabhi full key mat daalna. Key Hint me sirf aakhri 4 characters save hote hain.',
            },
            {
              q: 'Memory me "Connect AI" (MCP) kya hai?',
              a: 'Ye optional feature hai jisse doosre AI apps (jaise Claude Code ya Cursor) aapke notes safely padh sakte hain. Normal use ke liye iska setup zaroori nahi hai.',
            },
            {
              q: 'Memory me Simple aur Pro Tools me kya farq hai?',
              a: 'Simple mode (default) me sirf aasaan buttons aur seedhi bhasha milti hai. Pro Tools on karne se file paths, version diff, folder rules, logs aur saare 42 MCP tools khul jaate hain.',
            },
            {
              q: '"Safe — Ask me first" mode kya karta hai?',
              a: 'Safe mode me connected AI app aapke notes padh sakta hai, par kuch bhi edit ya delete karne se pehle aapki Allow permission lega.',
            },
          ],
        },
        shortcuts: {
          title: 'Keyboard shortcuts',
          items: [
            ['N', 'Naya task banao'],
            ['1 – 7', 'Tabs badlo (Home, Tasks, Accounts, Best AI, Log, Memory, Settings)'],
            ['/', 'Current screen ka search / prompt focus karo'],
            ['?', 'Help kholo (is screen ka section khula milega)'],
            ['Esc', 'Top modal, Help ya Tour band karo'],
          ],
        },
      },
      tour: [
        {
          selector: '#slots-grid',
          fallbackSelector: '#view-dashboard',
          tab: 'dashboard',
          title: 'Home screen',
          text: 'Yahan dekho kaunse AI tools Ready hain ya cooldown me. Ready tool ke liye Open Tool dabao, limit lagne par Hit Limit.',
        },
        {
          selector: '.slot-card',
          fallbackSelector: '#slots-grid',
          tab: 'dashboard',
          title: 'Card quick menu',
          text: 'Kisi bhi card par ⋯ dabao (ya swipe / hold karo) mark ready, timer reset, edit ya delete ke liye.',
        },
        {
          selector: '.nav-tab[data-tab="tasks"]',
          fallbackSelector: '#bottom-nav',
          tab: 'dashboard',
          title: 'Tasks',
          text: 'Apna goal, notes aur prompts yahan rakho. Title tap karne se task khulega aur handoff prompt milega.',
        },
        {
          selector: '.nav-tab[data-tab="pools"]',
          fallbackSelector: '#bottom-nav',
          tab: 'dashboard',
          title: 'Accounts',
          text: 'Har AI account ki free limit, reset time aur usage yahan track hota hai.',
        },
        {
          selector: '.nav-tab[data-tab="router"]',
          fallbackSelector: '#bottom-nav',
          tab: 'dashboard',
          title: 'Best AI, Expiring & Chains',
          text: 'Best ready account chuno, jaldi expire hone wale accounts dekho, aur backup chains chalao.',
        },
        {
          selector: '.nav-tab[data-tab="memory"]',
          fallbackSelector: '#bottom-nav',
          tab: 'dashboard',
          title: 'Memory aur Notes',
          text: 'Apne notes likho, simple board par cards rakho, ya 3 aasaan steps me AI apps safely connect karo.',
        },
        {
          selector: '#btn-open-help',
          fallbackSelector: 'header',
          tab: 'dashboard',
          title: 'Kabhi bhi Help lo',
          text: 'Current screen ki guide, Telegram setup, backup info aur tour dobara dekhne ke liye ? dabao.',
        },
      ],
    },
  };

  let tourIndex = 0;
  let activeHighlightEl = null;
  let activeElevatedParent = null;
  let activeTooltipEl = null;
  let tourPushedHistory = false;
  let initialized = false;

  function getLang() {
    if (window.I18nModule && typeof window.I18nModule.getLang === 'function') {
      const lang = window.I18nModule.getLang();
      return COPY[lang] ? lang : 'en';
    }
    return 'en';
  }

  function getCopy() {
    return COPY[getLang()] || COPY.en;
  }

  function isMouseDevice() {
    return Boolean(
      window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches
    );
  }

  function sectionForTab(tab) {
    if (tab === 'settings') return 'backup';
    if (tab === 'log') return 'hidden';
    if (tab === 'memory') return 'faq';
    if (tab === 'tasks' || tab === 'pools' || tab === 'router' || tab === 'radar' || tab === 'chains') {
      return 'what';
    }
    return 'start';
  }

  /* ------------------------------------------------------------------------ */
  /* Help Drawer Rendering                                                    */
  /* ------------------------------------------------------------------------ */

  function makeCollapsibleSection(api, id, title, openDefault) {
    const details = api.createEl(
      'details',
      'help-faq-item rounded-xl border border-borderSubtle bg-canvas overflow-hidden'
    );
    details.dataset.helpSection = id;
    if (openDefault) details.open = true;

    const summary = api.createEl(
      'summary',
      'min-h-[44px] px-4 py-2.5 flex items-center justify-between gap-3 text-sm font-semibold text-slate-100 select-none hover:bg-surfaceHover/60 transition-colors'
    );
    summary.appendChild(api.createEl('span', '', title));
    const chev = api.createEl('span', 'help-faq-chevron text-slate-400 text-xs transition-transform shrink-0', '▾');
    chev.setAttribute('aria-hidden', 'true');
    summary.appendChild(chev);
    details.appendChild(summary);

    const body = api.createEl('div', 'px-4 pb-3.5 pt-2.5 border-t border-borderSubtle space-y-2.5');
    details.appendChild(body);
    return { details, body };
  }

  function renderHelpContent(openSectionId = null) {
    const api = API();
    const container = api.$('help-drawer-body');
    if (!container) return;
    container.innerHTML = '';

    const c = getCopy();
    const targetSection = openSectionId || sectionForTab(api.getActiveTab());

    const titleEl = api.$('help-drawer-title');
    if (titleEl) titleEl.textContent = c.drawerTitle;
    const subEl = api.$('help-drawer-subtitle');
    if (subEl) subEl.textContent = c.drawerSubtitle;

    // 1. Start here (includes Hit Limit flow)
    {
      const { details, body } = makeCollapsibleSection(api, 'start', c.sections.start.title, targetSection === 'start');
      const list = api.createEl('ol', 'space-y-2 text-xs text-slate-200 list-decimal list-inside leading-relaxed');
      c.sections.start.steps.forEach((s) => list.appendChild(api.createEl('li', '', s)));
      body.appendChild(list);
      container.appendChild(details);
    }

    // 2. What is what
    {
      const { details, body } = makeCollapsibleSection(api, 'what', c.sections.what.title, targetSection === 'what');
      c.sections.what.items.forEach(([name, desc]) => {
        const p = api.createEl('p', 'text-xs text-slate-300 leading-relaxed');
        p.appendChild(api.createEl('strong', 'text-emerald-300 font-semibold', `${name}: `));
        p.appendChild(document.createTextNode(desc));
        body.appendChild(p);
      });
      container.appendChild(details);
    }

    // 3. Hidden actions
    {
      const { details, body } = makeCollapsibleSection(api, 'hidden', c.sections.hidden.title, targetSection === 'hidden');
      const list = api.createEl('ul', 'space-y-1.5 text-xs text-slate-300 list-disc list-inside leading-relaxed');
      c.sections.hidden.bullets.forEach((b) => list.appendChild(api.createEl('li', '', b)));
      body.appendChild(list);
      container.appendChild(details);
    }

    // 4. Telegram setup
    {
      const { details, body } = makeCollapsibleSection(api, 'telegram', c.sections.telegram.title, targetSection === 'telegram');
      const list = api.createEl('ol', 'space-y-1.5 text-xs text-slate-300 list-decimal list-inside leading-relaxed');
      c.sections.telegram.steps.forEach((s) => list.appendChild(api.createEl('li', '', s)));
      body.appendChild(list);
      container.appendChild(details);
    }

    // 5. Backup and restore
    {
      const { details, body } = makeCollapsibleSection(api, 'backup', c.sections.backup.title, targetSection === 'backup');
      const list = api.createEl('ul', 'space-y-1.5 text-xs text-slate-300 list-disc list-inside leading-relaxed');
      c.sections.backup.bullets.forEach((b) => list.appendChild(api.createEl('li', '', b)));
      body.appendChild(list);
      container.appendChild(details);
    }

    // 6. FAQ
    {
      const { details, body } = makeCollapsibleSection(api, 'faq', c.sections.faq.title, targetSection === 'faq');
      const faqList = api.createEl('div', 'space-y-2');
      c.sections.faq.items.forEach((item) => {
        const qBox = api.createEl('details', 'help-faq-item rounded-lg border border-borderSubtle bg-surface overflow-hidden');
        const qSum = api.createEl(
          'summary',
          'min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-xs font-medium text-slate-100 select-none'
        );
        qSum.appendChild(api.createEl('span', '', item.q));
        const chev = api.createEl('span', 'help-faq-chevron text-slate-400 text-xs transition-transform shrink-0', '▾');
        chev.setAttribute('aria-hidden', 'true');
        qSum.appendChild(chev);
        qBox.appendChild(qSum);
        qBox.appendChild(
          api.createEl('p', 'px-3 pb-2.5 pt-2 text-xs text-slate-300 leading-relaxed border-t border-borderSubtle', item.a)
        );
        faqList.appendChild(qBox);
      });
      body.appendChild(faqList);
      container.appendChild(details);
    }

    // 7. Keyboard shortcuts — mouse devices only
    if (isMouseDevice()) {
      const { details, body } = makeCollapsibleSection(api, 'shortcuts', c.sections.shortcuts.title, targetSection === 'shortcuts');
      const scList = api.createEl('div', 'divide-y divide-borderSubtle');
      c.sections.shortcuts.items.forEach(([key, desc]) => {
        const row = api.createEl('div', 'py-2 flex items-center justify-between gap-3 text-xs');
        row.appendChild(
          api.createEl(
            'kbd',
            'px-2 py-1 rounded border border-borderSubtle bg-surface font-mono font-semibold text-emerald-300 whitespace-nowrap shrink-0',
            key
          )
        );
        row.appendChild(api.createEl('span', 'text-slate-300 text-right', desc));
        scList.appendChild(row);
      });
      body.appendChild(scList);
      container.appendChild(details);
    }

    // Footer metadata + Replay Tour + GitHub link
    const foot = api.createEl('section', 'pt-4 border-t border-borderSubtle space-y-3 pb-4');
    foot.appendChild(
      api.createEl('p', 'text-xs text-slate-400 tabular-nums', `Version ${APP_VERSION} · ${LAST_UPDATED}`)
    );

    const actions = api.createEl('div', 'flex flex-wrap gap-2');
    const tourBtn = api.createEl(
      'button',
      'ds-btn ds-btn-secondary ds-btn-md',
      c.replayTour
    );
    tourBtn.type = 'button';
    tourBtn.addEventListener('click', () => {
      closeHelp();
      startTour(true);
    });
    actions.appendChild(tourBtn);

    const qsBtn = api.createEl(
      'button',
      'ds-btn ds-btn-secondary ds-btn-md',
      getLang() === 'hinglish' ? 'Quick Start Dikhao' : 'Show Quick Start'
    );
    qsBtn.type = 'button';
    qsBtn.addEventListener('click', () => {
      const st = api.getState();
      if (st.settings && Array.isArray(st.settings.seenTooltips)) {
        st.settings.seenTooltips = st.settings.seenTooltips.filter(
          (id) => id !== 'home_how_it_works_dismissed'
        );
        api.saveState();
      }
      closeHelp();
      api.switchTab('dashboard');
      if (typeof api.applyPreferences === 'function') api.applyPreferences();
      const card = api.$('home-how-it-works');
      if (card) card.classList.remove('is-hidden');
    });
    actions.appendChild(qsBtn);

    if (window.location.hostname.endsWith('.github.io')) {
      const repoName = window.location.pathname.split('/').filter(Boolean)[0] || '';
      const user = window.location.hostname.replace(/\.github\.io$/, '');
      if (user && repoName) {
        const ghLink = api.createEl(
          'a',
          'ds-btn ds-btn-secondary ds-btn-md',
          c.viewGithub
        );
        ghLink.href = `https://github.com/${user}/${repoName}`;
        ghLink.target = '_blank';
        ghLink.rel = 'noopener noreferrer';
        actions.appendChild(ghLink);
      }
    }

    foot.appendChild(actions);
    container.appendChild(foot);
  }

  function openHelp(sectionId = null) {
    const api = API();
    const targetSection = sectionId || sectionForTab(api.getActiveTab());
    renderHelpContent(targetSection);
    api.openModal('help-drawer');
    window.requestAnimationFrame(() => {
      const el = document.querySelector(`#help-drawer-body [data-help-section="${targetSection}"]`);
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'auto', block: 'nearest' });
      }
    });
  }

  function closeHelp() {
    API().closeModal('help-drawer');
  }

  /* ------------------------------------------------------------------------ */
  /* Guided Tour (6 Steps, Back button, Android Back, Stacking-Context Fix)   */
  /* ------------------------------------------------------------------------ */

  function clearTourHighlight() {
    if (activeHighlightEl) {
      activeHighlightEl.classList.remove('tour-highlight');
      activeHighlightEl = null;
    }
    if (activeElevatedParent) {
      activeElevatedParent.classList.remove('tour-elevated-parent');
      activeElevatedParent = null;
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
    const left = Math.max(12, Math.min(vw - cardW - 12, rect.left + rect.width / 2 - cardW / 2));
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

    const c = getCopy();
    const steps = c.tour;
    const step = steps[tourIndex];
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
      const parentBar = typeof target.closest === 'function' ? target.closest('header, #bottom-nav') : null;
      if (parentBar) {
        parentBar.classList.add('tour-elevated-parent');
        activeElevatedParent = parentBar;
      }
      target.scrollIntoView({ behavior: 'auto', block: 'nearest' });
      target.classList.add('tour-highlight');
      activeHighlightEl = target;
    }

    api.$('tour-step-count').textContent = c.stepOf(tourIndex + 1, steps.length);
    api.$('tour-title').textContent = step.title;
    api.$('tour-text').textContent = step.text;
    const skipBtn = api.$('btn-tour-skip');
    if (skipBtn) skipBtn.textContent = c.skipTour;
    const backBtn = api.$('btn-tour-back');
    if (backBtn) {
      backBtn.textContent = c.back;
      backBtn.classList.toggle('is-hidden', tourIndex === 0);
      backBtn.disabled = tourIndex === 0;
    }
    api.$('btn-tour-next').textContent = tourIndex === steps.length - 1 ? c.done : c.next;

    api.showEl(overlay);
    window.requestAnimationFrame(() => positionTourCard(target));
  }

  function startTour(force = false) {
    const api = API();
    const state = api.getState();
    if (!force && state.settings && state.settings.tourShown) return;
    tourIndex = 0;
    if (!tourPushedHistory) {
      try {
        window.history.pushState({ tour: true }, '', window.location.href);
        tourPushedHistory = true;
      } catch {
        tourPushedHistory = false;
      }
    }
    renderTourStep();
  }

  function finishTour(markShown = true, fromPopState = false) {
    const api = API();
    clearTourHighlight();
    api.hideEl(api.$('tour-overlay'));
    const shouldPop = !fromPopState && tourPushedHistory && window.history.state && window.history.state.tour;
    tourPushedHistory = false;
    if (markShown) {
      const state = api.getState();
      if (!state.settings) state.settings = {};
      state.settings.tourShown = true;
      api.saveState();
    }
    if (shouldPop) {
      try {
        window.history.back();
      } catch {
        // Ignore
      }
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
    if (helpBtn) helpBtn.addEventListener('click', () => openHelp());

    const tourBack = api.$('btn-tour-back');
    if (tourBack) {
      tourBack.addEventListener('click', () => {
        if (tourIndex > 0) {
          tourIndex -= 1;
          renderTourStep();
        }
      });
    }

    const tourNext = api.$('btn-tour-next');
    if (tourNext) {
      tourNext.addEventListener('click', () => {
        const total = getCopy().tour.length;
        tourIndex += 1;
        if (tourIndex >= total) finishTour(true);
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
    sectionForTab,
  };
})();
