/**
 * AI Master Dashboard — Router & Fallback Chains Module (router.js)
 * Implements:
 *  - Best-Free-App Router (ranked by expiring soonest -> lowest burn % -> starred)
 *  - Named Fallback Chains with up/down reordering and one-tap Run Chain
 */

(() => {
  'use strict';

  const API = () => window.AIDashboard;
  const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);

  let routerTaskType = 'coding';
  let routerPrompt = '';
  let routerCustomTokens = '';
  let chainPrompts = {}; // chainId -> draft prompt string
  let editingChainId = null;
  let draftChainOrder = [];
  let initialized = false;

  /* ------------------------------------------------------------------------ */
  /* Pool Eligibility & Ranking                                               */
  /* ------------------------------------------------------------------------ */

  function isPoolReady(pool, nowMs = Date.now()) {
    const api = API();
    if (typeof api.isPoolReadyStatus === 'function') return api.isPoolReadyStatus(pool, nowMs);
    const slot = api.findSlot(pool.slotId);
    if (!slot || slot.status !== 'ready') return false;
    if (typeof pool.limitedUntil === 'number' && pool.limitedUntil > nowMs) return false;
    if (pool.quotaTotal > 0 && pool.quotaUsed >= pool.quotaTotal) return false;
    return true;
  }

  function getBurnFraction(pool) {
    if (!pool.quotaTotal || pool.quotaTotal <= 0) return 0;
    return pool.quotaUsed / pool.quotaTotal;
  }

  /**
   * Returns eligible pools for a task type ranked by:
   *   1. Quota expiring soonest (use-it-or-lose-it)
   *   2. Lowest burn % (quotaUsed / quotaTotal)
   *   3. User-preferred (starred)
   */
  function rankPools(taskType, nowMs = Date.now()) {
    const api = API();
    const state = api.getState();

    const eligible = state.pools.filter((pool) => {
      if (!pool.taskTypes.includes(taskType)) return false;
      return isPoolReady(pool);
    });

    eligible.sort((a, b) => {
      // 1. Expiring soonest (pools with a future resetAt come before null)
      const aExp = a.resetAt && a.resetAt > nowMs ? a.resetAt : Infinity;
      const bExp = b.resetAt && b.resetAt > nowMs ? b.resetAt : Infinity;
      if (aExp !== bExp) return aExp - bExp;

      // 2. Lowest burn percentage
      const aBurn = getBurnFraction(a);
      const bBurn = getBurnFraction(b);
      if (Math.abs(aBurn - bBurn) > 0.0001) return aBurn - bBurn;

      // 3. Starred (user-preferred)
      if (a.starred !== b.starred) return a.starred ? -1 : 1;

      return a.label.localeCompare(b.label);
    });

    return eligible;
  }

  /** Finds earliest upcoming ready/reset timestamp among unavailable pools. */
  function findEarliestAvailability(pools, nowMs = Date.now()) {
    const api = API();
    let best = null;
    pools.forEach((pool) => {
      const slot = api.findSlot(pool.slotId);
      const slotCooling = slot && slot.status !== 'ready' && slot.resetAt && slot.resetAt > nowMs;
      const accLimited = typeof pool.limitedUntil === 'number' && pool.limitedUntil > nowMs;
      const quotaExhausted = pool.quotaTotal > 0 && pool.quotaUsed >= pool.quotaTotal;

      let readyAt = null;
      let reason = '';
      const times = [];
      const reasons = [];
      if (slotCooling) {
        times.push(slot.resetAt);
        reasons.push(slot.status === 'exhausted' ? 'AI tool exhausted' : 'AI tool in cooldown');
      }
      if (accLimited) {
        times.push(pool.limitedUntil);
        reasons.push('limit hit');
      }
      if (quotaExhausted && pool.resetAt && pool.resetAt > nowMs) {
        times.push(pool.resetAt);
        reasons.push('quota exhausted');
      }
      if (times.length > 0) {
        readyAt = Math.max(...times);
        reason = reasons.join(' & ');
      }

      if (readyAt && (!best || readyAt < best.readyAt)) {
        best = { pool, slot, readyAt, reason };
      }
    });
    return best;
  }

  /* ------------------------------------------------------------------------ */
  /* Router Tab Rendering                                                     */
  /* ------------------------------------------------------------------------ */

  function buildSubNav(activeKey) {
    const api = API();
    const wrap = api.createEl(
      'div',
      'mb-5 inline-flex items-center p-1 rounded-xl bg-surface border border-borderSubtle'
    );
    wrap.setAttribute('role', 'tablist');
    [
      ['router', t('subBestAi', 'Best AI')],
      ['radar', t('subExpiring', 'Expiring')],
      ['chains', t('subChains', 'Chains')],
    ].forEach(([key, label]) => {
      const selected = activeKey === key;
      const btn = api.createEl(
        'button',
        `min-h-[44px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
          selected ? 'bg-canvas text-slate-100' : 'text-slate-400 hover:text-slate-100'
        }`,
        label
      );
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(selected));
      btn.addEventListener('click', () => api.switchTab(key));
      wrap.appendChild(btn);
    });
    return wrap;
  }

  function renderRouter() {
    const api = API();
    const view = api.$('view-router');
    if (!view) return;

    const state = api.getState();
    const nowMs = Date.now();
    view.innerHTML = '';

    view.appendChild(buildSubNav('router'));

    // Heading
    const head = api.createEl('div', 'mb-5');
    head.appendChild(api.createEl('h2', 'text-xl font-semibold text-slate-100', t('bestAiTitle', 'Best AI')));
    head.appendChild(
      api.createEl(
        'p',
        'text-sm text-slate-400 mt-0.5',
        t('bestAiSubtitle', 'Pick the best ready account based on expiry time and free limit left.')
      )
    );
    view.appendChild(head);

    // Input card
    const inputCard = api.createEl('div', 'rounded-xl bg-surface border border-borderSubtle p-4 sm:p-5 space-y-4 mb-6');

    // Task type selector
    const taskWrap = api.createEl('div');
    taskWrap.appendChild(api.createEl('p', 'text-xs font-medium text-slate-300 mb-2', 'Task Type'));
    const taskBar = api.createEl('div', 'flex flex-wrap gap-2');
    api.TASK_TYPES.forEach((tt) => {
      const selected = tt === routerTaskType;
      const btn = api.createEl(
        'button',
        `min-h-[40px] px-3.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
          selected
            ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
            : 'border-borderSubtle bg-canvas text-slate-300 hover:text-slate-100'
        }`,
        api.TASK_TYPE_LABELS[tt] || tt
      );
      btn.type = 'button';
      btn.addEventListener('click', () => {
        routerTaskType = tt;
        renderRouter();
      });
      taskBar.appendChild(btn);
    });
    taskWrap.appendChild(taskBar);
    inputCard.appendChild(taskWrap);

    // Optional prompt textarea + token override
    const promptWrap = api.createEl('div');
    const pRow = api.createEl('div', 'flex flex-wrap items-baseline justify-between gap-2 mb-1.5');
    const pLbl = api.createEl('label', 'text-xs font-medium text-slate-300', 'Paste your message (optional — copies automatically when you pick an AI)');
    pLbl.setAttribute('for', 'router-prompt-input');
    const estEl = api.createEl('span', 'text-xs font-mono tabular-nums text-emerald-400');
    estEl.id = 'router-est-label';
    pRow.appendChild(pLbl);
    pRow.appendChild(estEl);

    const promptArea = api.createEl(
      'textarea',
      'w-full rounded-xl bg-canvas border border-borderSubtle px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 resize-y'
    );
    promptArea.id = 'router-prompt-input';
    promptArea.rows = 3;
    promptArea.placeholder = 'Paste your prompt to estimate size, copy automatically, and log usage in one tap...';
    promptArea.value = routerPrompt;
    promptWrap.appendChild(pRow);
    promptWrap.appendChild(promptArea);
    inputCard.appendChild(promptWrap);

    const sizeWrap = api.createEl('div', 'flex flex-col sm:flex-row sm:items-center gap-2');
    const sizeLbl = api.createEl('label', 'text-xs font-medium text-slate-400 whitespace-nowrap', 'Override estimate (tokens):');
    sizeLbl.setAttribute('for', 'router-size-input');
    const sizeInput = api.createEl(
      'input',
      'w-full sm:w-44 min-h-[40px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100 font-mono tabular-nums placeholder:text-slate-500'
    );
    sizeInput.id = 'router-size-input';
    sizeInput.type = 'number';
    sizeInput.min = '0';
    sizeInput.step = '1';
    sizeInput.placeholder = 'Auto from prompt';
    sizeInput.value = routerCustomTokens;
    sizeWrap.appendChild(sizeLbl);
    sizeWrap.appendChild(sizeInput);
    inputCard.appendChild(sizeWrap);

    function getEstTokens() {
      if (routerCustomTokens !== '' && Number(routerCustomTokens) >= 0) {
        return Math.round(Number(routerCustomTokens));
      }
      if (window.LogModule && typeof window.LogModule.estimateTokens === 'function') {
        return window.LogModule.estimateTokens(routerPrompt).estimate;
      }
      return Math.ceil(routerPrompt.length / 4);
    }

    function updateEstLabel() {
      const est = getEstTokens();
      estEl.textContent = est > 0 ? `~${est.toLocaleString()} tokens` : '0 tokens';
    }
    updateEstLabel();

    promptArea.addEventListener('input', () => {
      routerPrompt = promptArea.value;
      updateEstLabel();
    });
    sizeInput.addEventListener('input', () => {
      routerCustomTokens = sizeInput.value;
      updateEstLabel();
    });

    view.appendChild(inputCard);

    // No pools configured at all
    if (state.pools.length === 0) {
      const empty = api.createEl(
        'div',
        'py-12 px-6 rounded-xl border border-dashed border-borderSubtle bg-surface/50 text-center'
      );
      empty.appendChild(api.createEl('p', 'text-base font-semibold text-slate-200', 'No accounts yet'));
      empty.appendChild(
        api.createEl('p', 'mt-1.5 text-sm text-slate-400', 'Add at least one account so the Router can rank your best option.')
      );
      const goBtn = api.createEl(
        'button',
        'mt-5 min-h-[44px] px-5 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold transition-colors',
        'Go to Accounts'
      );
      goBtn.type = 'button';
      goBtn.addEventListener('click', () => api.switchTab('pools'));
      empty.appendChild(goBtn);
      view.appendChild(empty);
      return;
    }

    const ranked = rankPools(routerTaskType, nowMs);
    const matchingAll = state.pools.filter((p) => p.taskTypes.includes(routerTaskType));

    if (ranked.length === 0) {
      const earliest = findEarliestAvailability(matchingAll, nowMs);
      const msg =
        matchingAll.length === 0
          ? `No accounts are tagged for "${api.TASK_TYPE_LABELS[routerTaskType]}". Edit an account to include this task type.`
          : earliest
            ? `All matching accounts are currently unavailable. Next up: ${earliest.pool.label} (${earliest.reason}) — ${api.formatClockTime(earliest.readyAt)} (${api.formatCountdown(earliest.readyAt - nowMs)}).`
            : 'All matching accounts are currently in cooldown or out of quota.';

      const empty = api.createEl(
        'div',
        'py-10 px-6 rounded-xl border border-amber-500/30 bg-amber-500/10 text-center text-sm text-amber-200'
      );
      empty.appendChild(api.createEl('p', 'leading-relaxed', msg));
      view.appendChild(empty);
      return;
    }

    const resultsHeading = api.createEl(
      'h3',
      'text-sm font-semibold text-slate-200 mb-3 tabular-nums',
      `Recommended Accounts (${ranked.length})`
    );
    view.appendChild(resultsHeading);

    const list = api.createEl('div', 'space-y-3');
    ranked.forEach((pool, idx) => {
      const slot = api.findSlot(pool.slotId);
      const isUnlimited = !pool.quotaTotal || pool.quotaTotal <= 0;
      const pct = isUnlimited ? 0 : Math.min(100, Math.round((pool.quotaUsed / pool.quotaTotal) * 100));
      const remaining = isUnlimited ? null : Math.max(0, pool.quotaTotal - pool.quotaUsed);
      const forecast =
        window.PoolsModule && typeof window.PoolsModule.computeBurnRate === 'function'
          ? window.PoolsModule.computeBurnRate(pool, nowMs)
          : null;

      const card = api.createEl(
        'div',
        `rounded-xl bg-surface border ${
          idx === 0 ? 'border-emerald-500/45' : 'border-borderSubtle'
        } p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4`
      );

      const left = api.createEl('div', 'min-w-0 flex-1 space-y-1.5');
      const titleRow = api.createEl('div', 'flex flex-wrap items-center gap-2');
      titleRow.appendChild(
        api.createEl(
          'span',
          `font-mono text-xs font-semibold ${idx === 0 ? 'text-emerald-400' : 'text-slate-400'}`,
          `#${idx + 1}`
        )
      );
      titleRow.appendChild(
        api.createEl('h4', 'text-base font-semibold text-slate-100 truncate', `${slot ? `${slot.emoji} ` : ''}${pool.label}`)
      );
      if (pool.starred) {
        const pref = api.createEl('span', 'inline-flex items-center gap-1 text-xs text-amber-300');
        if (api.createIcon) pref.appendChild(api.createIcon('i-star-filled', 'ds-icon-sm'));
        pref.appendChild(document.createTextNode('Preferred'));
        titleRow.appendChild(pref);
      }
      if (idx === 0) {
        titleRow.appendChild(api.createEl('span', 'text-xs font-semibold text-emerald-400', 'Best match'));
      }
      left.appendChild(titleRow);

      const isReqPool = pool.quotaUnit === 'requests';
      const unitWord = isReqPool ? 'requests' : 'tokens';
      const fmtNum = api.formatNumber || api.formatCompactNumber;
      const reasons = [];
      if (pool.resetAt && pool.resetAt > nowMs) {
        reasons.push(api.formatRelativeReset ? api.formatRelativeReset(pool.resetAt, nowMs) : `Resets in ${api.formatCountdown(pool.resetAt - nowMs)}`);
      } else {
        reasons.push('No expiry set');
      }
      if (isUnlimited) {
        reasons.push('Unlimited');
      } else {
        const tierWord = pct > 90 ? 'Almost full' : pct >= 70 ? 'Warning' : 'OK';
        reasons.push(`${tierWord} · ${fmtNum(remaining)} ${unitWord} left (${pct}% used)`);
      }
      if (forecast && forecast.hasUsage) {
        reasons.push(forecast.willExhaustBeforeReset ? `Warning: ${forecast.label}` : forecast.label);
      }
      if (window.RolesModule && typeof window.RolesModule.getTasksQueuedForPool === 'function') {
        const waitingTasks = window.RolesModule.getTasksQueuedForPool(pool.id).length;
        if (waitingTasks > 0) {
          reasons.push(`${waitingTasks} ${waitingTasks === 1 ? 'task' : 'tasks'} waiting`);
        }
      }
      left.appendChild(api.createEl('p', 'text-xs text-slate-400 tabular-nums', reasons.join(' · ')));

      const estNow = getEstTokens();
      if (!isUnlimited) {
        if (isReqPool) {
          if (1 > remaining) {
            const w = api.createEl('p', 'inline-flex items-center gap-1.5 text-xs text-amber-300');
            if (api.createIcon) w.appendChild(api.createIcon('i-alert', 'ds-icon-sm'));
            w.appendChild(document.createTextNode(`1 request exceeds remaining quota (${fmtNum(remaining)} requests).`));
            left.appendChild(w);
          }
        } else if (estNow > 0 && estNow > remaining) {
          const w = api.createEl('p', 'inline-flex items-center gap-1.5 text-xs text-amber-300');
          if (api.createIcon) w.appendChild(api.createIcon('i-alert', 'ds-icon-sm'));
          w.appendChild(document.createTextNode(`Prompt (~${fmtNum(estNow)}) exceeds remaining quota (${fmtNum(remaining)} tokens).`));
          left.appendChild(w);
        }
      }

      const useBtn = api.createEl(
        'button',
        `min-h-[44px] px-5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
          idx === 0
            ? 'bg-accent hover:bg-accentHover text-slate-950'
            : 'border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300'
        }`,
        'Use This Account'
      );
      useBtn.type = 'button';
      useBtn.addEventListener('click', () => {
        const promptToCopy = routerPrompt.trim();
        const tokensToLog = getEstTokens();

        if (promptToCopy) {
          api.copyText(promptToCopy, `Prompt copied for ${pool.label}`);
        }
        if (tokensToLog > 0 && window.LogModule && typeof window.LogModule.recordUsage === 'function') {
          window.LogModule.recordUsage({
            poolId: pool.id,
            taskType: routerTaskType,
            tokensEstimated: tokensToLog,
            note: `Routed via Router`,
          });
        }
        if (slot) {
          if (typeof api.setActivePoolForSlot === 'function') {
            api.setActivePoolForSlot(slot.id, pool.id);
          }
          api.openToolUrl(slot);
        }
        if (promptToCopy || tokensToLog > 0) {
          routerPrompt = '';
          routerCustomTokens = '';
        }
        api.notifyDataChanged();
        api.showToast(
          tokensToLog > 0
            ? `Opened ${pool.label} & logged ${api.formatCompactNumber(tokensToLog)} tokens`
            : `Opened ${pool.label}`,
          'success'
        );
      });

      card.appendChild(left);
      card.appendChild(useBtn);
      list.appendChild(card);
    });

    view.appendChild(list);
  }

  /* ------------------------------------------------------------------------ */
  /* Fallback Chains Tab Rendering                                            */
  /* ------------------------------------------------------------------------ */

  function renderChains() {
    const api = API();
    const view = api.$('view-chains');
    if (!view) return;

    const state = api.getState();
    const nowMs = Date.now();
    view.innerHTML = '';

    view.appendChild(buildSubNav('chains'));

    // Heading (Add button lives in top header to avoid duplicates)
    const head = api.createEl('div', 'mb-5');
    head.appendChild(api.createEl('h2', 'text-xl font-semibold text-slate-100', t('chainsTitle', 'Chains')));
    head.appendChild(
      api.createEl('p', 'text-sm text-slate-400 mt-0.5', t('chainsSubtitle', 'Backup account order — picks the first ready account automatically.'))
    );
    view.appendChild(head);

    if (state.fallbackChains.length === 0) {
      const empty = api.createEl(
        'div',
        'py-12 px-6 rounded-xl border border-dashed border-borderSubtle bg-surface/50 text-center space-y-4'
      );
      empty.appendChild(api.createEl('p', 'text-base font-semibold text-slate-200', 'No fallback chains yet'));
      empty.appendChild(
        api.createEl(
          'p',
          'text-sm text-slate-400',
          'No fallback chains yet. Create one to auto-pick ready AIs.'
        )
      );
      const cta = api.createEl(
        'button',
        'min-h-[44px] px-5 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold transition-colors',
        '+ New Chain'
      );
      cta.type = 'button';
      cta.addEventListener('click', () => openChainForm(null));
      empty.appendChild(cta);

      const tplBtn = api.createEl(
        'button',
        'mx-auto max-w-md w-full min-h-[44px] px-4 py-3 rounded-xl border border-emerald-500/35 bg-canvas hover:bg-surfaceHover text-xs text-slate-200 flex items-center justify-between gap-2 transition-colors'
      );
      tplBtn.type = 'button';
      tplBtn.appendChild(api.createEl('span', 'text-left', 'Try: Coding = Groq → Gemini → Claude'));
      tplBtn.appendChild(api.createEl('span', 'font-semibold text-emerald-300 whitespace-nowrap shrink-0', 'Use template'));
      tplBtn.addEventListener('click', () => {
        const st = api.getState();
        const ensureSlotAndPool = (id, name, emoji, url, rule) => {
          let slot = api.findSlot(id);
          if (!slot) {
            slot = {
              id,
              name,
              emoji,
              launchUrl: url,
              resetRule: rule,
              status: 'ready',
              resetAt: null,
              startedAt: null,
              queuedTasks: [],
              verifiedCount: 0,
              pendingVerify: false,
            };
            st.slots.push(slot);
          }
          let pool = st.pools.find((p) => p.slotId === id);
          if (!pool) {
            pool = {
              id: api.generateId(`pool-${id}`),
              slotId: id,
              label: `${name} Free #1`,
              keyHint: '',
              taskTypes: ['coding', 'fast_chat'],
              quotaTotal: 0,
              quotaUsed: 0,
              quotaUnit: 'tokens',
              resetRule: rule,
              resetAt: null,
              rpmLimit: 0,
              rpdLimit: 0,
              notes: 'Created from Coding chain template',
              starred: false,
            };
            st.pools.push(pool);
          }
          return pool.id;
        };

        const order = [
          ensureSlotAndPool('groq', 'Groq', '🚀', 'https://console.groq.com', 'daily_utc'),
          ensureSlotAndPool('gemini', 'Gemini', '✨', 'https://gemini.google.com', 'rolling_5h'),
          ensureSlotAndPool('claude', 'Claude', '🧠', 'https://claude.ai', 'rolling_5h'),
        ];
        st.fallbackChains.push({
          id: api.generateId('chain-coding'),
          name: 'Coding Fallback',
          taskType: 'coding',
          order,
        });
        api.saveState();
        api.notifyDataChanged();
        api.showToast('Created Coding = Groq → Gemini → Claude', 'success');
      });
      empty.appendChild(tplBtn);

      view.appendChild(empty);
      return;
    }

    const list = api.createEl('div', 'space-y-4');
    state.fallbackChains.forEach((chain) => {
      const pools = chain.order.map((pid) => api.findPool(pid)).filter(Boolean);
      const firstReady = pools.find((p) => isPoolReady(p)) || null;
      const earliest = !firstReady ? findEarliestAvailability(pools, nowMs) : null;

      const card = api.createEl('article', 'rounded-xl bg-surface border border-borderSubtle p-4 sm:p-5 space-y-4');

      // Chain header
      const top = api.createEl('div', 'flex items-start justify-between gap-3');
      const titleBlock = api.createEl('div', 'min-w-0');
      titleBlock.appendChild(api.createEl('h3', 'text-base font-semibold text-slate-100 truncate', chain.name));
      titleBlock.appendChild(
        api.createEl(
          'p',
          'text-xs text-slate-400 mt-0.5',
          `${api.TASK_TYPE_LABELS[chain.taskType] || chain.taskType} · ${pools.length} ${pools.length === 1 ? 'account' : 'accounts'}`
        )
      );
      top.appendChild(titleBlock);

      const topActions = api.createEl('div', 'flex items-center gap-2 shrink-0');
      const editBtn = api.createEl(
        'button',
        'min-h-[40px] px-3 rounded-lg border border-borderSubtle bg-canvas hover:bg-surfaceHover text-xs font-medium text-slate-200 transition-colors',
        'Edit'
      );
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => openChainForm(chain.id));

      const delBtn = api.createEl(
        'button',
        'min-h-[40px] px-3 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-xs font-medium text-red-300 transition-colors',
        'Delete'
      );
      delBtn.type = 'button';
      delBtn.addEventListener('click', () => {
        api.openConfirm({
          title: `Delete chain "${chain.name}"?`,
          message: 'Your accounts and AI tools will not be affected.',
          confirmLabel: 'Delete Chain',
          onConfirm: () => {
            const st = api.getState();
            st.fallbackChains = st.fallbackChains.filter((c) => c.id !== chain.id);
            api.saveState();
            api.notifyDataChanged();
            api.showToast(`Deleted chain ${chain.name}`);
          },
        });
      });

      topActions.appendChild(editBtn);
      topActions.appendChild(delBtn);
      top.appendChild(topActions);
      card.appendChild(top);

      // Ordered pool steps with quick up/down reorder
      if (pools.length === 0) {
        card.appendChild(
          api.createEl('p', 'text-xs text-slate-400', 'No accounts in this chain yet. Tap Edit to add accounts.')
        );
      } else {
        const steps = api.createEl('div', 'space-y-2');
        pools.forEach((pool, idx) => {
          const slot = api.findSlot(pool.slotId);
          const ready = isPoolReady(pool);
          const isNext = firstReady && firstReady.id === pool.id;

          const row = api.createEl(
            'div',
            `rounded-xl bg-canvas border ${
              isNext ? 'border-emerald-500/45' : 'border-borderSubtle'
            } px-3 py-2 flex items-center justify-between gap-2`
          );
          if (window.UXModule && typeof window.UXModule.bindReorderable === 'function' && pools.length > 1) {
            window.UXModule.bindReorderable(row, idx, `chain-${chain.id}`, (from, to) => {
              const [moved] = chain.order.splice(from, 1);
              chain.order.splice(to, 0, moved);
              api.saveState();
              renderChains();
            });
          }

          const info = api.createEl('div', 'min-w-0 flex items-center gap-2');
          if (pools.length > 1) {
            const handle = api.createEl('span', 'dnd-handle', '⋮⋮');
            handle.setAttribute('aria-hidden', 'true');
            info.appendChild(handle);
          }
          info.appendChild(
            api.createEl('span', 'font-mono text-xs text-slate-500 w-5 shrink-0', `${idx + 1}.`)
          );
          const textBlock = api.createEl('div', 'min-w-0');
          textBlock.appendChild(
            api.createEl(
              'p',
              'text-sm font-medium text-slate-100 truncate',
              `${slot ? `${slot.emoji} ` : ''}${pool.label}`
            )
          );

          let statusStr;
          let statusClass;
          if (ready) {
            statusStr = isNext ? 'Ready · Next up' : 'Ready';
            statusClass = 'text-emerald-400';
          } else if (typeof pool.limitedUntil === 'number' && pool.limitedUntil > nowMs) {
            statusStr = `Limit hit · ${api.formatCountdown(pool.limitedUntil - nowMs)}`;
            statusClass = 'text-red-400';
          } else if (slot && slot.status !== 'ready' && slot.resetAt) {
            statusStr = `Cooldown · ${api.formatCountdown(slot.resetAt - nowMs)}`;
            statusClass = slot.status === 'exhausted' ? 'text-red-400' : 'text-amber-400';
          } else if (pool.quotaTotal > 0 && pool.quotaUsed >= pool.quotaTotal) {
            statusStr = pool.resetAt
              ? `Quota full · resets ${api.formatCountdown(pool.resetAt - nowMs)}`
              : 'Quota full';
            statusClass = 'text-red-400';
          } else {
            statusStr = 'Unavailable';
            statusClass = 'text-slate-400';
          }

          textBlock.appendChild(api.createEl('p', `text-xs tabular-nums ${statusClass}`, statusStr));
          info.appendChild(textBlock);

          const arrows = api.createEl('div', 'flex items-center gap-1 shrink-0');
          const upBtn = api.createEl(
            'button',
            'min-h-[44px] min-w-[44px] rounded-lg border border-borderSubtle bg-surface hover:bg-surfaceHover text-slate-300 text-sm transition-colors disabled:opacity-30',
            '↑'
          );
          upBtn.type = 'button';
          upBtn.disabled = idx === 0;
          upBtn.setAttribute('aria-label', `Move ${pool.label} up`);
          upBtn.addEventListener('click', () => {
            const tmp = chain.order[idx - 1];
            chain.order[idx - 1] = chain.order[idx];
            chain.order[idx] = tmp;
            api.saveState();
            renderChains();
          });

          const downBtn = api.createEl(
            'button',
            'min-h-[44px] min-w-[44px] rounded-lg border border-borderSubtle bg-surface hover:bg-surfaceHover text-slate-300 text-sm transition-colors disabled:opacity-30',
            '↓'
          );
          downBtn.type = 'button';
          downBtn.disabled = idx === pools.length - 1;
          downBtn.setAttribute('aria-label', `Move ${pool.label} down`);
          downBtn.addEventListener('click', () => {
            const tmp = chain.order[idx + 1];
            chain.order[idx + 1] = chain.order[idx];
            chain.order[idx] = tmp;
            api.saveState();
            renderChains();
          });

          arrows.appendChild(upBtn);
          arrows.appendChild(downBtn);
          row.appendChild(info);
          row.appendChild(arrows);
          steps.appendChild(row);
        });
        card.appendChild(steps);
      }

      // Status banner if no pool is ready
      if (pools.length > 0 && !firstReady) {
        const noticeText = earliest
          ? `All accounts in this chain are cooling or exhausted. Next up: ${earliest.pool.label} — ${api.formatClockTime(earliest.readyAt)} (${api.formatCountdown(earliest.readyAt - nowMs)}).`
          : 'All accounts in this chain are currently unavailable.';
        card.appendChild(
          api.createEl(
            'p',
            'px-3 py-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-200 text-xs leading-relaxed tabular-nums',
            noticeText
          )
        );
      }

      // Prompt + Run Chain row
      const runRow = api.createEl('div', 'flex flex-col sm:flex-row gap-2.5 pt-1');
      const promptInput = api.createEl(
        'input',
        'flex-1 min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100 placeholder:text-slate-500'
      );
      promptInput.type = 'text';
      promptInput.placeholder = 'Optional prompt to copy on Run Chain...';
      promptInput.value = chainPrompts[chain.id] || '';
      promptInput.addEventListener('input', () => {
        chainPrompts[chain.id] = promptInput.value;
      });

      const runBtn = api.createEl(
        'button',
        `min-h-[44px] px-5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
          firstReady
            ? 'bg-accent hover:bg-accentHover text-slate-950'
            : 'border border-borderSubtle bg-canvas text-slate-400 hover:text-slate-200'
        }`,
        firstReady ? `Run Chain` : 'Check Availability'
      );
      runBtn.type = 'button';
      runBtn.addEventListener('click', () => {
        const target = pools.find((p) => isPoolReady(p));
        if (!target) {
          const nextAvail = findEarliestAvailability(pools, Date.now());
          const msg = nextAvail
            ? `No account ready — ${nextAvail.pool.label} is next ${api.formatClockTime(nextAvail.readyAt).toLowerCase()}`
            : 'No account in this chain is ready right now';
          api.showToast(msg, 'warning');
          return;
        }
        const promptText = (chainPrompts[chain.id] || '').trim();
        if (promptText) {
          api.copyText(promptText, `Prompt copied for ${target.label}`);
        }
        const targetSlot = api.findSlot(target.slotId);
        if (targetSlot) {
          api.openToolUrl(targetSlot);
        }
        api.showToast(`Running ${chain.name} → ${target.label}`, 'success');
      });

      runRow.appendChild(promptInput);
      runRow.appendChild(runBtn);
      card.appendChild(runRow);

      list.appendChild(card);
    });

    view.appendChild(list);
  }

  /* ------------------------------------------------------------------------ */
  /* Add / Edit Chain Modal                                                   */
  /* ------------------------------------------------------------------------ */

  function openChainForm(chainId = null) {
    const api = API();
    editingChainId = chainId;
    const chain = chainId ? api.getState().fallbackChains.find((c) => c.id === chainId) : null;

    api.$('chain-form-title').textContent = chain ? 'Edit Chain' : 'Add Chain';
    api.$('btn-chain-submit').textContent = chain ? 'Save Changes' : 'Save Chain';
    draftChainOrder = chain ? chain.order.filter((id) => Boolean(api.findPool(id))) : [];

    renderChainFormFields(chain ? chain.name : '', chain ? chain.taskType : 'coding');
    api.openModal('modal-chain-form');
  }

  function renderChainFormFields(currentName, currentTaskType) {
    const api = API();
    const state = api.getState();
    const container = api.$('chain-form-fields');
    container.innerHTML = '';

    const nameWrap = api.createEl('div');
    const nameLbl = api.createEl('label', 'block text-xs font-medium text-slate-300 mb-1', 'Chain Name');
    nameLbl.setAttribute('for', 'chain-name-input');
    const nameInput = api.createEl(
      'input',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100 placeholder:text-slate-500'
    );
    nameInput.id = 'chain-name-input';
    nameInput.type = 'text';
    nameInput.required = true;
    nameInput.maxLength = 50;
    nameInput.placeholder = 'e.g. Coding';
    nameInput.value = currentName;
    nameWrap.appendChild(nameLbl);
    nameWrap.appendChild(nameInput);
    container.appendChild(nameWrap);

    const taskWrap = api.createEl('div');
    const taskLbl = api.createEl('label', 'block text-xs font-medium text-slate-300 mb-1', 'Task Type');
    taskLbl.setAttribute('for', 'chain-task-select');
    const taskSel = api.createEl(
      'select',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100'
    );
    taskSel.id = 'chain-task-select';
    api.TASK_TYPES.forEach((tt) => {
      const opt = api.createEl('option', '', api.TASK_TYPE_LABELS[tt] || tt);
      opt.value = tt;
      if (tt === currentTaskType) opt.selected = true;
      taskSel.appendChild(opt);
    });
    taskWrap.appendChild(taskLbl);
    taskWrap.appendChild(taskSel);
    container.appendChild(taskWrap);

    // Selected ordered pools
    const orderWrap = api.createEl('div', 'space-y-2');
    orderWrap.appendChild(api.createEl('p', 'text-xs font-medium text-slate-300', 'Account Order (top = tried first)'));
    if (draftChainOrder.length === 0) {
      orderWrap.appendChild(
        api.createEl(
          'p',
          'py-3 px-3 rounded-lg border border-dashed border-borderSubtle text-xs text-slate-400 text-center',
          'No accounts added yet — pick one below.'
        )
      );
    } else {
      draftChainOrder.forEach((pid, idx) => {
        const pool = api.findPool(pid);
        if (!pool) return;
        const row = api.createEl(
          'div',
          'px-3 py-2 rounded-lg bg-canvas border border-borderSubtle flex items-center justify-between gap-2'
        );
        row.appendChild(api.createEl('span', 'text-sm text-slate-100 truncate', `${idx + 1}. ${pool.label}`));

        const controls = api.createEl('div', 'flex items-center gap-1 shrink-0');
        const up = api.createEl('button', 'min-h-[36px] min-w-[36px] rounded bg-surface border border-borderSubtle text-slate-300 text-xs disabled:opacity-30', '↑');
        up.type = 'button';
        up.disabled = idx === 0;
        up.addEventListener('click', () => {
          const name = nameInput.value;
          const tt = taskSel.value;
          const t = draftChainOrder[idx - 1];
          draftChainOrder[idx - 1] = draftChainOrder[idx];
          draftChainOrder[idx] = t;
          renderChainFormFields(name, tt);
        });

        const down = api.createEl('button', 'min-h-[36px] min-w-[36px] rounded bg-surface border border-borderSubtle text-slate-300 text-xs disabled:opacity-30', '↓');
        down.type = 'button';
        down.disabled = idx === draftChainOrder.length - 1;
        down.addEventListener('click', () => {
          const name = nameInput.value;
          const tt = taskSel.value;
          const t = draftChainOrder[idx + 1];
          draftChainOrder[idx + 1] = draftChainOrder[idx];
          draftChainOrder[idx] = t;
          renderChainFormFields(name, tt);
        });

        const rm = api.createEl('button', 'ds-btn ds-btn-destructive ds-btn-icon');
        if (api.createIcon) {
          rm.appendChild(api.createIcon('i-x', 'ds-icon-sm'));
        } else {
          rm.textContent = 'Remove';
        }
        rm.setAttribute('aria-label', 'Remove item');
        rm.type = 'button';
        rm.addEventListener('click', () => {
          const name = nameInput.value;
          const tt = taskSel.value;
          draftChainOrder.splice(idx, 1);
          renderChainFormFields(name, tt);
        });

        controls.appendChild(up);
        controls.appendChild(down);
        controls.appendChild(rm);
        row.appendChild(controls);
        orderWrap.appendChild(row);
      });
    }
    container.appendChild(orderWrap);

    // Picker to add remaining pools
    const available = state.pools.filter((p) => !draftChainOrder.includes(p.id));
    if (available.length > 0) {
      const addWrap = api.createEl('div', 'flex gap-2');
      const addSel = api.createEl(
        'select',
        'flex-1 min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100'
      );
      available.forEach((p) => {
        const opt = api.createEl('option', '', p.label);
        opt.value = p.id;
        addSel.appendChild(opt);
      });
      const addPoolBtn = api.createEl(
        'button',
        'min-h-[44px] px-4 rounded-lg border border-borderSubtle bg-canvas hover:bg-surfaceHover text-xs font-medium text-emerald-300 whitespace-nowrap shrink-0',
        '+ Add Account'
      );
      addPoolBtn.type = 'button';
      addPoolBtn.addEventListener('click', () => {
        const pid = addSel.value;
        if (!pid) return;
        const name = nameInput.value;
        const tt = taskSel.value;
        draftChainOrder.push(pid);
        renderChainFormFields(name, tt);
      });
      addWrap.appendChild(addSel);
      addWrap.appendChild(addPoolBtn);
      container.appendChild(addWrap);
    } else if (state.pools.length === 0) {
      container.appendChild(
        api.createEl('p', 'text-xs text-amber-300', 'Add accounts in the Accounts tab before adding steps to a chain.')
      );
    }
  }

  function handleChainSubmit(e) {
    e.preventDefault();
    const api = API();
    const state = api.getState();
    const name = api.$('chain-name-input').value.trim();
    const taskType = api.$('chain-task-select').value;

    if (!name) {
      api.showToast('Please enter a chain name', 'warning');
      api.$('chain-name-input').focus();
      return;
    }

    if (editingChainId) {
      const chain = state.fallbackChains.find((c) => c.id === editingChainId);
      if (chain) {
        chain.name = name;
        chain.taskType = taskType;
        chain.order = [...draftChainOrder];
        api.showToast(`${name} updated`, 'success');
      }
    } else {
      state.fallbackChains.push({
        id: api.generateId('chain'),
        name,
        taskType,
        order: [...draftChainOrder],
      });
      api.showToast(`Chain "${name}" created`, 'success');
    }

    editingChainId = null;
    api.saveState();
    api.closeModal('modal-chain-form');
    api.notifyDataChanged();
  }

  function init() {
    if (initialized) return;
    initialized = true;
    const form = API().$('form-chain');
    if (form) {
      form.addEventListener('submit', handleChainSubmit);
    }
  }

  window.RouterModule = {
    init,
    renderRouter,
    renderChains,
    openChainForm,
    rankPools,
    buildSubNav,
  };
})();
