/**
 * AI Master Dashboard — Pools & Quota Ledger Module (pools.js)
 * Manages quota pools linked to AI slots, auto-reset cycles, >80% warnings,
 * and 24-hour burn-rate forecasting (both on the Pools tab and Dashboard widget).
 */

(() => {
  'use strict';

  const API = () => window.AIDashboard;
  const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);
  const HOUR_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * HOUR_MS;

  let editingPoolId = null;
  let initialized = false;
  let poolSearch = '';
  let poolSearchTimer = null;
  let poolFilter = 'all'; // 'all' | 'ready' | 'cooldown'

  function isReducedMotion() {
    return (
      document.body.classList.contains('reduce-motion') ||
      (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    );
  }

  function makeInlineEdit(displayEl, initialValue, { numeric = false, label = 'Edit value', onSave }) {
    displayEl.classList.add('inline-editable');
    displayEl.setAttribute('title', `Tap to edit ${label}`);
    displayEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const input = document.createElement('input');
      input.type = numeric ? 'text' : 'text';
      if (numeric) input.inputMode = 'numeric';
      input.className = 'inline-edit-input';
      input.setAttribute('aria-label', label);
      input.value = String(initialValue);
      displayEl.replaceWith(input);
      input.focus();
      input.select();

      let done = false;
      const finish = (commit) => {
        if (done) return;
        done = true;
        if (commit) {
          onSave(input.value.trim());
        } else {
          render();
        }
      };
      input.addEventListener('blur', () => finish(true));
      input.addEventListener('keydown', (ke) => {
        if (ke.key === 'Enter') {
          ke.preventDefault();
          finish(true);
        } else if (ke.key === 'Escape') {
          ke.preventDefault();
          finish(false);
        }
      });
    });
  }

  function createPoolRing(pool, slot, pct, nowMs) {
    const api = API();
    const isUnlimited = pct === null;
    const clampedPct = isUnlimited ? 0 : Math.max(0, Math.min(100, pct));
    const r = 21;
    const circ = 2 * Math.PI * r;
    const targetOffset = circ * (1 - clampedPct / 100);
    const strokeColor = clampedPct > 90 ? '#f28b82' : clampedPct >= 70 ? '#fde293' : '#7da2ff';

    const btn = api.createEl('button', 'pool-ring-btn');
    btn.type = 'button';
    btn.setAttribute(
      'aria-label',
      isUnlimited
        ? `${pool.label} unlimited quota. Tap for details.`
        : `${pool.label} ${clampedPct}% used. Tap for details.`
    );

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 52 52');
    svg.setAttribute('class', 'pool-ring-svg');
    svg.setAttribute('aria-hidden', 'true');

    const track = document.createElementNS(svgNS, 'circle');
    track.setAttribute('cx', '26');
    track.setAttribute('cy', '26');
    track.setAttribute('r', String(r));
    track.setAttribute('class', 'pool-ring-track');

    const fill = document.createElementNS(svgNS, 'circle');
    fill.setAttribute('cx', '26');
    fill.setAttribute('cy', '26');
    fill.setAttribute('r', String(r));
    fill.setAttribute('class', 'pool-ring-fill');
    fill.setAttribute('stroke', strokeColor);
    fill.setAttribute('stroke-dasharray', String(circ));
    fill.setAttribute('stroke-dashoffset', isReducedMotion() ? String(targetOffset) : String(circ));

    svg.appendChild(track);
    svg.appendChild(fill);
    btn.appendChild(svg);

    const initials = (pool.label || 'AI').slice(0, 2).toUpperCase();
    const icon = api.createEl('span', 'pool-ring-icon', slot ? slot.emoji : initials);
    icon.setAttribute('aria-hidden', 'true');
    if (document.body.classList.contains('compact-mode')) icon.textContent = initials;
    btn.appendChild(icon);

    if (!isReducedMotion()) {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          fill.setAttribute('stroke-dashoffset', String(targetOffset));
        });
      });
    }

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (window.UXModule && window.UXModule.haptic) window.UXModule.haptic(8);
      const unitLabel = pool.quotaUnit === 'requests' ? 'req' : '';
      const usedTxt = api.formatCompactNumber(pool.quotaUsed);
      const totalTxt = isUnlimited ? 'Unlimited' : api.formatCompactNumber(pool.quotaTotal);
      let resetTxt = 'no reset timer';
      if (pool.resetAt && pool.resetAt > nowMs) {
        const diffMins = Math.max(0, Math.round((pool.resetAt - nowMs) / 60000));
        const h = Math.floor(diffMins / 60);
        const m = diffMins % 60;
        resetTxt = `resets in ${h > 0 ? `${h}h ` : ''}${m}m`;
      }
      const msg = isUnlimited
        ? `${usedTxt}${unitLabel ? ' ' + unitLabel : ''} used · Unlimited · ${resetTxt}`
        : `${usedTxt} / ${totalTxt}${unitLabel ? ' ' + unitLabel : ''} used · ${resetTxt}`;
      api.showToast(msg, clampedPct >= 90 ? 'error' : clampedPct >= 70 ? 'warning' : 'success');
    });

    return btn;
  }

  function quickAddClaudePool() {
    const api = API();
    const state = api.getState();
    let claude = api.findSlot('claude');
    if (!claude) {
      claude = {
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
        pendingVerify: false,
      };
      state.slots.push(claude);
    }
    const pool = {
      id: api.generateId('pool-claude'),
      slotId: claude.id,
      label: 'Claude Free #1',
      keyHint: '',
      taskTypes: ['coding', 'writing', 'reasoning'],
      quotaTotal: 100000,
      quotaUsed: 0,
      quotaUnit: 'tokens',
      resetRule: 'rolling_5h',
      resetAt: null,
      rpmLimit: 0,
      rpdLimit: 0,
      notes: 'Quick-added example account',
      starred: true,
    };
    state.pools.push(pool);
    api.saveState();
    api.notifyDataChanged();
    api.showToast('Added Claude Free #1 account', 'success');
  }

  /* ------------------------------------------------------------------------ */
  /* Burn-Rate & Quota Helpers                                                */
  /* ------------------------------------------------------------------------ */

  function isRollingRule(rule) {
    return rule === 'rolling_5h' || rule === 'custom_minutes';
  }

  /**
   * Computes average usage/hour over the last 24h from usageLog and projects
   * exhaustion time against remaining quota and resetAt.
   */
  function computeBurnRate(pool, nowMs = Date.now()) {
    const api = API();
    const state = api.getState();
    const cutoff = nowMs - DAY_MS;

    const total24h = state.usageLog.reduce((sum, entry) => {
      if (entry.poolId === pool.id && entry.ts >= cutoff && entry.ts <= nowMs) {
        const amount = typeof entry.units === 'number' ? entry.units : entry.tokensEstimated;
        return sum + (Number(amount) || 0);
      }
      return sum;
    }, 0);

    const avgPerHour = total24h / 24;
    const isUnlimited = !pool.quotaTotal || pool.quotaTotal <= 0;
    const remaining = isUnlimited ? Infinity : Math.max(0, pool.quotaTotal - pool.quotaUsed);

    if (total24h <= 0 || avgPerHour <= 0) {
      return {
        hasUsage: false,
        total24h: 0,
        avgPerHour: 0,
        hoursLeft: null,
        projectedExhaustAt: null,
        willExhaustBeforeReset: false,
        label: 'No recent usage',
      };
    }

    if (isUnlimited) {
      return {
        hasUsage: true,
        total24h,
        avgPerHour,
        hoursLeft: null,
        projectedExhaustAt: null,
        willExhaustBeforeReset: false,
        label: `~${api.formatCompactNumber(avgPerHour)}/hr (unlimited)`,
      };
    }

    if (remaining <= 0) {
      return {
        hasUsage: true,
        total24h,
        avgPerHour,
        hoursLeft: 0,
        projectedExhaustAt: nowMs,
        willExhaustBeforeReset: Boolean(pool.resetAt && pool.resetAt > nowMs),
        label: 'Exhausted',
      };
    }

    const hoursLeft = remaining / avgPerHour;
    const projectedExhaustAt = nowMs + hoursLeft * HOUR_MS;
    const willExhaustBeforeReset = Boolean(pool.resetAt && projectedExhaustAt < pool.resetAt);

    let timeText;
    if (hoursLeft < 1) {
      timeText = `~${Math.max(1, Math.round(hoursLeft * 60))}m`;
    } else if (hoursLeft > 999) {
      timeText = `~${Math.round(hoursLeft / 24)}d`;
    } else {
      timeText = `~${hoursLeft < 10 ? hoursLeft.toFixed(1) : Math.round(hoursLeft)}h`;
    }

    return {
      hasUsage: true,
      total24h,
      avgPerHour,
      hoursLeft,
      projectedExhaustAt,
      willExhaustBeforeReset,
      label: `Will exhaust in ${timeText}`,
    };
  }

  /** Checks all pools for expired resetAt; zeroes quotaUsed & rolls resetAt forward. */
  function checkResets(nowMs = Date.now()) {
    const api = API();
    const state = api.getState();
    let changed = false;

    state.pools.forEach((pool) => {
      if (pool.resetAt && pool.resetAt <= nowMs) {
        pool.quotaUsed = 0;
        delete pool.quotaEstimated;
        delete pool.lastAutoSource;
        pool.resetAt = isRollingRule(pool.resetRule)
          ? null
          : api.calculateResetTimestamp(pool.resetRule, pool.customMinutes || null, nowMs);
        changed = true;
      }
      if (typeof pool.limitedUntil === 'number' && pool.limitedUntil <= nowMs) {
        delete pool.limitedUntil;
        changed = true;
      }
    });

    return changed;
  }

  function getPercentUsed(pool) {
    if (!pool.quotaTotal || pool.quotaTotal <= 0) return null;
    return Math.min(100, Math.round((pool.quotaUsed / pool.quotaTotal) * 100));
  }

  /* ------------------------------------------------------------------------ */
  /* Dashboard Burn-Rate Forecast Widget                                      */
  /* ------------------------------------------------------------------------ */

  function renderBurnRateWidget() {
    const api = API();
    const container = api.$('burn-rate-widget');
    if (!container) return;

    const state = api.getState();
    container.innerHTML = '';

    if (state.pools.length === 0) {
      return;
    }

    const nowMs = Date.now();
    const header = api.createEl('div', 'flex items-center justify-between gap-3 mb-3');
    const titleRow = api.createEl('div', 'flex items-center gap-1');
    titleRow.appendChild(api.createEl('h2', 'text-sm font-semibold text-slate-200', t('usageForecast', 'Usage Forecast')));
    if (window.HelpModule && typeof window.HelpModule.createTooltipButton === 'function') {
      titleRow.appendChild(
        window.HelpModule.createTooltipButton(
          'burn_rate',
          'Sums your logged usage over the last 24h divided by 24 to project when remaining quota will run out.'
        )
      );
    }
    header.appendChild(titleRow);
    const manageBtn = api.createEl(
      'button',
      'min-h-[44px] px-2.5 text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors whitespace-nowrap',
      t('viewAccounts', 'View Accounts')
    );
    manageBtn.type = 'button';
    manageBtn.addEventListener('click', () => api.switchTab('pools'));
    header.appendChild(manageBtn);
    container.appendChild(header);

    const grid = api.createEl('div', 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3');
    state.pools.forEach((pool) => {
      const forecast = computeBurnRate(pool, nowMs);
      const slot = api.findSlot(pool.slotId);
      const pct = getPercentUsed(pool);

      const card = api.createEl(
        'div',
        `rounded-xl bg-surface border ${
          forecast.willExhaustBeforeReset ? 'border-amber-500/40' : 'border-borderSubtle'
        } p-3.5 flex flex-col gap-2`
      );

      const top = api.createEl('div', 'flex items-center justify-between gap-2');
      const titleText = `${slot ? `${slot.emoji} ` : ''}${pool.label}`;
      top.appendChild(api.createEl('span', 'text-sm font-medium text-slate-100 truncate', titleText));

      if (forecast.willExhaustBeforeReset) {
        const warn = api.createEl(
          'span',
          'inline-flex items-center gap-1 text-xs font-semibold text-amber-400 whitespace-nowrap shrink-0'
        );
        if (api.createIcon) warn.appendChild(api.createIcon('i-alert', 'ds-icon-sm'));
        warn.appendChild(document.createTextNode(pct !== null ? `Early exhaust (${pct}%)` : 'Early exhaust'));
        top.appendChild(warn);
      } else if (pct !== null) {
        top.appendChild(
          api.createEl(
            'span',
            `text-xs tabular-nums whitespace-nowrap shrink-0 ${
              pct > 90 ? 'text-red-300 font-semibold' : pct >= 70 ? 'text-amber-300 font-semibold' : 'text-slate-400'
            }`,
            `${pct}% used`
          )
        );
      } else {
        top.appendChild(api.createEl('span', 'text-xs text-slate-400 whitespace-nowrap shrink-0', 'Unlimited'));
      }
      card.appendChild(top);

      const rateText = forecast.hasUsage
        ? `${forecast.label} · ${api.formatCompactNumber(forecast.avgPerHour)}/hr (24h avg)`
        : 'No recent usage';
      card.appendChild(
        api.createEl(
          'p',
          `text-xs tabular-nums ${forecast.willExhaustBeforeReset ? 'text-amber-300' : 'text-slate-400'}`,
          rateText
        )
      );

      if (pct !== null) {
        const track = api.createEl('div', 'h-1.5 rounded-full bg-canvas overflow-hidden');
        const fill = api.createEl(
          'div',
          `h-full rounded-full transition-[width] duration-300 ${
            pct > 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-500' : 'bg-slate-400'
          }`
        );
        fill.style.width = `${pct}%`;
        track.appendChild(fill);
        card.appendChild(track);
      }

      grid.appendChild(card);
    });

    container.appendChild(grid);
  }

  /* ------------------------------------------------------------------------ */
  /* Pools Tab Rendering                                                      */
  /* ------------------------------------------------------------------------ */

  function render() {
    const api = API();
    const view = api.$('view-pools');
    if (!view) return;

    const state = api.getState();
    const nowMs = Date.now();
    view.innerHTML = '';

    // Header row (Add button lives in top header to avoid duplicates)
    const head = api.createEl('div', 'mb-5');
    head.appendChild(api.createEl('h2', 'text-xl font-semibold text-slate-100', t('accountsTitle', 'Accounts')));
    head.appendChild(
      api.createEl('p', 'text-sm text-slate-400 mt-0.5', t('accountsSubtitle', 'Track free limits, reset times, and usage for each AI account.'))
    );
    view.appendChild(head);

    // Warning banner if any limited pool is at >= 70% quota
    const highUsagePools = state.pools.filter((p) => p.quotaTotal > 0 && p.quotaUsed / p.quotaTotal >= 0.7);
    if (highUsagePools.length > 0) {
      const names = highUsagePools.map((p) => p.label).join(', ');
      const hasDanger = highUsagePools.some((p) => p.quotaUsed / p.quotaTotal > 0.9);
      const banner = api.createEl(
        'div',
        `ds-banner ${hasDanger ? 'ds-banner-danger' : 'ds-banner-warning'}`
      );
      const inner = api.createEl('span', 'inline-flex items-center gap-2 text-sm');
      if (api.createIcon) inner.appendChild(api.createIcon('i-alert', 'ds-icon-sm'));
      inner.appendChild(document.createTextNode(hasDanger ? `Near limit (>90%): ${names}` : `High usage (70–90%): ${names}`));
      banner.appendChild(inner);
      banner.setAttribute('role', 'status');
      view.appendChild(banner);
    }

    // Smart empty state with quick-add Claude example
    if (state.pools.length === 0) {
      const empty = api.createEl(
        'div',
        'mt-4 py-12 px-6 rounded-xl border border-dashed border-borderSubtle bg-surface/50 text-center space-y-4'
      );
      empty.appendChild(api.createEl('p', 'text-base font-semibold text-slate-200', 'No accounts yet'));
      empty.appendChild(
        api.createEl('p', 'text-sm text-slate-400', 'Add your first AI account to start tracking limits and resets.')
      );
      const btnRow = api.createEl('div', 'flex flex-wrap items-center justify-center gap-2.5 pt-1');
      const cta = api.createEl(
        'button',
        'min-h-[44px] px-5 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold transition-colors',
        `+ ${t('addPool', 'Add Account')}`
      );
      cta.type = 'button';
      cta.addEventListener('click', () => openForm(null));
      btnRow.appendChild(cta);
      empty.appendChild(btnRow);

      const exBtn = api.createEl(
        'button',
        'mx-auto max-w-sm w-full min-h-[44px] px-4 py-3 rounded-xl border border-emerald-500/35 bg-canvas hover:bg-surfaceHover text-xs text-slate-200 flex items-center justify-between gap-2 transition-colors'
      );
      exBtn.type = 'button';
      exBtn.appendChild(api.createEl('span', 'text-left', 'Try adding Claude →'));
      exBtn.appendChild(api.createEl('span', 'font-semibold text-emerald-300 whitespace-nowrap', 'Quick-add Claude'));
      exBtn.addEventListener('click', quickAddClaudePool);
      empty.appendChild(exBtn);

      view.appendChild(empty);
      return;
    }

    const listContainer = api.createEl('div');
    listContainer.id = 'pool-list-container';

    // Search + Filter bar (appears when >5 accounts exist)
    if (state.pools.length > 5) {
      const bar = api.createEl('div', 'mb-4 flex flex-col sm:flex-row sm:items-center gap-2.5');
      const search = api.createEl(
        'input',
        'flex-1 min-h-[44px] rounded-xl bg-surface border border-borderSubtle px-3.5 text-sm text-slate-100 placeholder:text-slate-500'
      );
      search.type = 'search';
      search.placeholder = t('searchAccountsPlaceholder', 'Search accounts…');
      search.setAttribute('aria-label', 'Search accounts');
      search.value = poolSearch;
      search.addEventListener('input', () => {
        poolSearch = search.value;
        if (poolSearchTimer) window.clearTimeout(poolSearchTimer);
        poolSearchTimer = window.setTimeout(() => {
          poolSearchTimer = null;
          populatePoolList(listContainer, Date.now());
        }, 300);
      });
      search.id = 'pool-search-input';
      bar.appendChild(search);

      const chips = api.createEl('div', 'inline-flex items-center p-1 rounded-xl bg-surface border border-borderSubtle shrink-0');
      const chipBtns = [];
      [
        ['all', t('filterAll', 'All')],
        ['ready', t('filterReady', 'Ready')],
        ['cooldown', t('filterCooldown', 'Cooldown')],
      ].forEach(([k, lbl]) => {
        const active = poolFilter === k;
        const b = api.createEl(
          'button',
          `min-h-[44px] px-3 rounded-lg text-xs font-medium whitespace-nowrap ${
            active ? 'bg-canvas text-slate-100' : 'text-slate-400 hover:text-slate-100'
          }`,
          lbl
        );
        b.type = 'button';
        b.dataset.poolFilter = k;
        b.addEventListener('click', () => {
          poolFilter = k;
          chipBtns.forEach((btn) => {
            const isSel = btn.dataset.poolFilter === poolFilter;
            btn.classList.toggle('bg-canvas', isSel);
            btn.classList.toggle('text-slate-100', isSel);
            btn.classList.toggle('text-slate-400', !isSel);
          });
          populatePoolList(listContainer, Date.now());
        });
        chipBtns.push(b);
        chips.appendChild(b);
      });
      bar.appendChild(chips);
      view.appendChild(bar);
    }

    populatePoolList(listContainer, nowMs);
    view.appendChild(listContainer);
  }

  function populatePoolList(container, nowMs) {
    const api = API();
    const state = api.getState();
    container.innerHTML = '';

    const q = poolSearch.trim().toLowerCase();
    const visiblePools = state.pools.filter((p) => {
      if (state.pools.length > 5 && q && !p.label.toLowerCase().includes(q)) return false;
      if (state.pools.length > 5 && poolFilter !== 'all') {
        const ready = typeof api.isPoolReadyStatus === 'function'
          ? api.isPoolReadyStatus(p, nowMs)
          : Boolean(api.findSlot(p.slotId) && api.findSlot(p.slotId).status === 'ready') &&
            !(p.quotaTotal > 0 && p.quotaUsed >= p.quotaTotal) &&
            !(typeof p.limitedUntil === 'number' && p.limitedUntil > nowMs);
        if (poolFilter === 'ready' && !ready) return false;
        if (poolFilter === 'cooldown' && ready) return false;
      }
      return true;
    });

    if (visiblePools.length === 0) {
      const empty = api.createEl(
        'div',
        'py-12 px-6 rounded-xl border border-dashed border-borderSubtle bg-surface/50 text-center space-y-3'
      );
      empty.appendChild(api.createEl('p', 'text-base font-semibold text-slate-200', t('noAccountsMatch', 'No accounts match')));
      empty.appendChild(api.createEl('p', 'text-sm text-slate-400', t('noAccountsMatchSub', 'Try a different search or filter.')));
      const clearBtn = api.createEl(
        'button',
        'min-h-[44px] px-5 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold transition-colors',
        t('clearFilters', 'Clear')
      );
      clearBtn.type = 'button';
      clearBtn.addEventListener('click', () => {
        poolSearch = '';
        poolFilter = 'all';
        render();
      });
      empty.appendChild(clearBtn);
      container.appendChild(empty);
      return;
    }

    // Group accounts by AI tool (preserving slot order, unlinked group last)
    const groupMap = new Map();
    visiblePools.forEach((pool) => {
      const slot = api.findSlot(pool.slotId);
      const key = slot ? slot.id : '__unlinked__';
      if (!groupMap.has(key)) {
        groupMap.set(key, { slot, pools: [] });
      }
      groupMap.get(key).pools.push(pool);
    });

    const orderedGroups = [];
    state.slots.forEach((s) => {
      if (groupMap.has(s.id)) orderedGroups.push(groupMap.get(s.id));
    });
    if (groupMap.has('__unlinked__')) orderedGroups.push(groupMap.get('__unlinked__'));

    const groupsWrap = api.createEl('div', 'space-y-6');
    let globalIdx = 0;

    orderedGroups.forEach((group) => {
      const section = api.createEl('section', 'space-y-3');
      const groupSlot = group.slot;
      const readyCount = group.pools.filter((p) =>
        typeof api.isPoolReadyStatus === 'function'
          ? api.isPoolReadyStatus(p, nowMs)
          : !(typeof p.limitedUntil === 'number' && p.limitedUntil > nowMs)
      ).length;

      const groupHead = api.createEl('div', 'flex items-center justify-between gap-2 pb-1 border-b border-borderSubtle');
      const groupTitle = api.createEl('div', 'flex items-center gap-2 min-w-0');
      if (groupSlot) {
        const em = api.createEl('span', 'ux-emoji text-lg leading-none shrink-0', groupSlot.emoji);
        em.setAttribute('aria-hidden', 'true');
        groupTitle.appendChild(em);
      }
      groupTitle.appendChild(
        api.createEl('h3', 'text-sm font-semibold text-slate-100 truncate', groupSlot ? groupSlot.name : 'Unlinked AI tool')
      );
      groupHead.appendChild(groupTitle);
      groupHead.appendChild(
        api.createEl(
          'span',
          `text-xs font-medium tabular-nums shrink-0 ${readyCount > 0 ? 'text-emerald-400' : 'text-red-300'}`,
          `${readyCount}/${group.pools.length} ready`
        )
      );
      section.appendChild(groupHead);

      // Pool cards grid within this tool group
      const grid = api.createEl('div', 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4');

      group.pools.forEach((pool) => {
        const pIdx = globalIdx++;
        const slot = groupSlot;
        const isUnlimited = !pool.quotaTotal || pool.quotaTotal <= 0;
        const pct = getPercentUsed(pool);
        const remaining = isUnlimited ? null : Math.max(0, pool.quotaTotal - pool.quotaUsed);
        const isWarning = pct !== null && pct >= 70 && pct <= 90;
        const isDanger = pct !== null && pct > 90;
        const isExhausted = pct !== null && pool.quotaUsed >= pool.quotaTotal;
        const isLimited = typeof api.isPoolLimited === 'function'
          ? api.isPoolLimited(pool, nowMs)
          : Boolean(typeof pool.limitedUntil === 'number' && pool.limitedUntil > nowMs);
        const isReady = typeof api.isPoolReadyStatus === 'function'
          ? api.isPoolReadyStatus(pool, nowMs)
          : !isLimited && !isExhausted && (!slot || slot.status === 'ready');
        const isActive = Boolean(slot && slot.activeAccountId === pool.id);
        const forecast = computeBurnRate(pool, nowMs);

        const card = api.createEl(
          'article',
          `pool-card ${pIdx === 0 ? 'ux-enter' : ''} rounded-xl bg-surface border ${
            isLimited || isDanger ? 'border-red-500/35' : isWarning ? 'border-amber-500/35' : isActive ? 'border-emerald-500/40' : 'border-borderSubtle'
          } p-4 sm:p-5 flex flex-col gap-3.5`
        );
        card.dataset.poolId = pool.id;

      // Top row: SVG progress ring + inline-editable label + star button
      const top = api.createEl('div', 'flex items-start justify-between gap-2.5');
      const leftId = api.createEl('div', 'flex items-center gap-3 min-w-0 flex-1');
      leftId.appendChild(createPoolRing(pool, slot, pct, nowMs));

      const idBlock = api.createEl('div', 'min-w-0 flex-1');
      const titleEl = api.createEl('h3', 'text-base font-semibold text-slate-100 truncate px-1 -mx-1', pool.label);
      makeInlineEdit(titleEl, pool.label, {
        label: 'account label',
        onSave: (val) => {
          if (val && val !== pool.label) {
            pool.label = val.slice(0, 50);
            api.saveState();
            api.notifyDataChanged();
            api.showToast('Account renamed', 'success');
          } else {
            render();
          }
        },
      });
      idBlock.appendChild(titleEl);

      const metaParts = [slot ? slot.name : 'Unlinked AI tool'];
      if (pool.keyHint) metaParts.push(`Key ${pool.keyHint}`);
      metaParts.push(api.getResetRuleLabel(pool));
      idBlock.appendChild(api.createEl('p', 'text-xs text-slate-400 truncate mt-0.5', metaParts.join(' · ')));

      const badgeRow = api.createEl('div', 'flex flex-wrap items-center gap-2 mt-1');
      const statusChip = api.createEl(
        'span',
        `inline-flex items-center gap-1 text-xs font-semibold ${isReady ? 'text-emerald-400' : 'text-red-300'}`
      );
      if (api.createIcon) {
        statusChip.appendChild(api.createIcon(isReady ? 'i-check-circle' : 'i-alert', 'ds-icon-sm'));
      }
      statusChip.appendChild(document.createTextNode(isReady ? 'Ready' : 'Limit hit'));
      badgeRow.appendChild(statusChip);
      if (isActive) {
        badgeRow.appendChild(api.createEl('span', 'text-xs font-medium text-sky-300', 'Active'));
      }
      idBlock.appendChild(badgeRow);
      leftId.appendChild(idBlock);

      const starBtn = api.createEl(
        'button',
        `ds-btn ds-btn-icon ${
          pool.starred
            ? 'ds-btn-secondary ds-star-active'
            : 'ds-btn-ghost'
        }`
      );
      if (api.createIcon) {
        starBtn.appendChild(api.createIcon(pool.starred ? 'i-star-filled' : 'i-star', 'ds-icon-sm'));
      } else {
        starBtn.textContent = pool.starred ? 'Starred' : 'Star';
      }
      starBtn.type = 'button';
      starBtn.title = pool.starred ? 'Preferred account (click to unstar)' : 'Mark as preferred for Router';
      starBtn.setAttribute('aria-label', pool.starred ? `Unstar ${pool.label}` : `Star ${pool.label}`);
      starBtn.addEventListener('click', () => {
        pool.starred = !pool.starred;
        api.saveState();
        render();
      });

      top.appendChild(leftId);
      top.appendChild(starBtn);
      card.appendChild(top);

      // Quota display: large single-line remaining ("37,550 left") + small total ("of 50,000 tokens") + unified bar
      const fmtNum = api.formatNumber || ((n) => String(Math.round(Number(n) || 0)));
      const unitWord = pool.quotaUnit === 'requests' ? 'requests' : 'tokens';
      const quotaBlock = api.createEl('div', 'space-y-2');

      if (isUnlimited) {
        quotaBlock.appendChild(
          api.createEl('p', 'text-2xl font-semibold text-slate-100 leading-tight tracking-tight', t('unlimited', 'Unlimited'))
        );
        const unlEl = api.createEl(
          'p',
          'font-mono tabular-nums text-xs text-slate-400 px-1 -mx-1',
          `${fmtNum(pool.quotaUsed)} ${unitWord} used${pool.quotaEstimated ? ' · Estimated' : ''}`
        );
        makeInlineEdit(unlEl, pool.quotaUsed, {
          numeric: true,
          label: 'quota used',
          onSave: (val) => {
            const n = Math.max(0, Math.round(Number(val.replace(/[^\d.]/g, ''))));
            if (Number.isFinite(n)) {
              pool.quotaUsed = n;
              if (n > 0 && !pool.resetAt) {
                pool.resetAt = api.calculateResetTimestamp(pool.resetRule, pool.customMinutes || null, Date.now());
              }
              api.saveState();
              api.notifyDataChanged();
            } else {
              render();
            }
          },
        });
        quotaBlock.appendChild(unlEl);
      } else {
        // Large primary remaining line (e.g. "37,550 left") + small total line below (e.g. "of 50,000 tokens")
        const heroWrap = api.createEl('div', 'space-y-0.5');
        const heroLine = api.createEl(
          'p',
          'font-mono tabular-nums text-2xl font-semibold text-slate-100 leading-tight tracking-tight whitespace-nowrap truncate',
          `${fmtNum(remaining)} left`
        );
        const totalLine = api.createEl(
          'p',
          'font-mono tabular-nums text-xs text-slate-400',
          `of ${fmtNum(pool.quotaTotal)} ${unitWord}${pool.quotaEstimated ? ' · Estimated' : ''}`
        );
        heroWrap.appendChild(heroLine);
        heroWrap.appendChild(totalLine);
        quotaBlock.appendChild(heroWrap);

        // Status word + icon (never color alone) + inline-editable used count
        const statusRow = api.createEl('div', 'flex items-center justify-between gap-2 text-xs');
        const statusWord = api.createEl(
          'span',
          `inline-flex items-center gap-1 font-medium ${
            isDanger ? 'text-red-300' : isWarning ? 'text-amber-300' : 'text-slate-400'
          }`
        );
        if (api.createIcon) {
          statusWord.appendChild(api.createIcon(isDanger || isWarning ? 'i-alert' : 'i-check-circle', 'ds-icon-sm'));
        }
        statusWord.appendChild(
          document.createTextNode(
            isExhausted
              ? `Limit reached · ${pct}% used`
              : isDanger
                ? `Almost full · ${pct}% used`
                : isWarning
                  ? `Warning · ${pct}% used`
                  : `${pct}% used`
          )
        );
        statusRow.appendChild(statusWord);

        const usedWrap = api.createEl('span', 'font-mono tabular-nums text-slate-400 inline-flex items-center gap-1');
        const usedSpan = api.createEl('span', 'px-0.5 underline decoration-dotted', fmtNum(pool.quotaUsed));
        makeInlineEdit(usedSpan, pool.quotaUsed, {
          numeric: true,
          label: 'quota used',
          onSave: (val) => {
            const n = Math.max(0, Math.round(Number(val.replace(/[^\d.]/g, ''))));
            if (Number.isFinite(n)) {
              pool.quotaUsed = n;
              if (n > 0 && !pool.resetAt) {
                pool.resetAt = api.calculateResetTimestamp(pool.resetRule, pool.customMinutes || null, Date.now());
              }
              api.saveState();
              api.notifyDataChanged();
            } else {
              render();
            }
          },
        });
        usedWrap.appendChild(usedSpan);
        usedWrap.appendChild(document.createTextNode('used'));
        statusRow.appendChild(usedWrap);
        quotaBlock.appendChild(statusRow);

        // Unified progress bar: neutral <70%, warning 70-90%, danger >90%
        const track = api.createEl('div', 'h-2 rounded-full bg-canvas overflow-hidden');
        const barFillColor = isDanger ? 'bg-red-500' : isWarning ? 'bg-amber-500' : 'bg-slate-400';
        const fill = api.createEl('div', `h-full rounded-full transition-[width] duration-300 ${barFillColor}`);
        fill.dataset.role = 'progress-fill';
        fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
        track.appendChild(fill);
        quotaBlock.appendChild(track);
      }
      card.appendChild(quotaBlock);

      // Single calm reset line using Intl.RelativeTimeFormat
      const metaBlock = api.createEl('div', 'space-y-1 text-xs');
      if (isLimited) {
        const limRow = api.createEl('p', 'text-red-300 font-medium tabular-nums');
        limRow.dataset.role = 'pool-limited';
        limRow.textContent = `Limit hit · resets ${api.formatClockTime(pool.limitedUntil)} (${api.formatCountdown(pool.limitedUntil - nowMs)})`;
        metaBlock.appendChild(limRow);
      }
      const resetRow = api.createEl('p', 'text-slate-400 tabular-nums');
      resetRow.dataset.role = 'pool-reset';
      resetRow.textContent = pool.resetAt
        ? (api.formatRelativeReset ? api.formatRelativeReset(pool.resetAt, nowMs) : `Resets ${api.formatClockTime(pool.resetAt)}`)
        : isRollingRule(pool.resetRule)
          ? 'Window starts on first use'
          : 'Reset cycle starts on first use';
      metaBlock.appendChild(resetRow);

      if (forecast.hasUsage && !isExhausted) {
        metaBlock.appendChild(
          api.createEl(
            'p',
            `tabular-nums ${forecast.willExhaustBeforeReset ? 'text-amber-300' : 'text-slate-400'}`,
            `${forecast.label} · ${api.formatCompactNumber(forecast.avgPerHour)}/hr`
          )
        );
      }

      if (pool.rpmLimit > 0 || pool.rpdLimit > 0) {
        const limits = [];
        if (pool.rpmLimit > 0) limits.push(`${fmtNum(pool.rpmLimit)} RPM`);
        if (pool.rpdLimit > 0) limits.push(`${fmtNum(pool.rpdLimit)} RPD`);
        metaBlock.appendChild(api.createEl('p', 'text-slate-400 tabular-nums', `Limits: ${limits.join(' · ')}`));
      }
      card.appendChild(metaBlock);

      // Limit reached: calm single line + one action ("Show another AI")
      if (isExhausted) {
        const altRow = api.createEl('div', 'flex items-center justify-between gap-2 pt-1');
        altRow.appendChild(api.createEl('span', 'text-xs text-slate-400', 'Switch to an available account.'));
        const showAltBtn = api.createEl('button', 'ds-btn ds-btn-primary ds-btn-sm', t('showAnotherAi', 'Show another AI'));
        showAltBtn.type = 'button';
        showAltBtn.addEventListener('click', () => api.switchTab('router'));
        altRow.appendChild(showAltBtn);
        card.appendChild(altRow);
      }

      // Task types unboxed list
      const tasksText = pool.taskTypes.map((t) => api.TASK_TYPE_LABELS[t] || t).join(' · ');
      card.appendChild(api.createEl('p', 'text-xs text-slate-400 truncate', tasksText));

      if (pool.notes) {
        card.appendChild(api.createEl('p', 'text-xs text-slate-500 leading-relaxed break-words', pool.notes));
      }

      // Per-account quick action row (Use / Limit hit / Clear limit)
      const accActions = api.createEl('div', 'mt-auto pt-1 flex flex-wrap items-center gap-2');
      if (slot && isReady && !isActive && typeof api.useAccountAndOpen === 'function') {
        const useBtn = api.createEl(
          'button',
          'flex-1 min-h-[44px] px-3 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap truncate',
          `Use ${pool.label}`
        );
        useBtn.type = 'button';
        useBtn.addEventListener('click', () => api.useAccountAndOpen(slot, pool));
        accActions.appendChild(useBtn);
      }
      if (isLimited) {
        const clearLimBtn = api.createEl(
          'button',
          'min-h-[44px] px-3 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-medium text-emerald-300 transition-colors whitespace-nowrap',
          'Clear limit'
        );
        clearLimBtn.type = 'button';
        clearLimBtn.addEventListener('click', () => {
          delete pool.limitedUntil;
          api.saveState();
          api.notifyDataChanged();
          api.showToast(`${pool.label} is Ready again`, 'success');
        });
        accActions.appendChild(clearLimBtn);
      } else if (slot && typeof api.openHitLimitModal === 'function') {
        const hitAccBtn = api.createEl(
          'button',
          'min-h-[44px] px-3 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-medium text-amber-200 transition-colors whitespace-nowrap',
          'Limit hit'
        );
        hitAccBtn.type = 'button';
        hitAccBtn.addEventListener('click', () => api.openHitLimitModal(slot.id, pool.id));
        accActions.appendChild(hitAccBtn);
      }
      if (accActions.childNodes.length > 0) {
        card.appendChild(accActions);
      }

      // Footer actions
      const actions = api.createEl('div', `${accActions.childNodes.length > 0 ? '' : 'mt-auto '}pt-1 flex items-center gap-2`);
      const resetBtn = api.createEl(
        'button',
        'min-h-[44px] px-3 rounded-lg border border-borderSubtle bg-canvas hover:bg-surfaceHover text-xs font-medium text-slate-200 transition-colors whitespace-nowrap',
        'Zero Used'
      );
      resetBtn.type = 'button';
      resetBtn.addEventListener('click', () => {
        pool.quotaUsed = 0;
        delete pool.limitedUntil;
        delete pool.quotaEstimated;
        delete pool.lastAutoSource;
        pool.resetAt = isRollingRule(pool.resetRule)
          ? null
          : api.calculateResetTimestamp(pool.resetRule, pool.customMinutes || null, Date.now());
        api.saveState();
        api.notifyDataChanged();
        api.showToast(`${pool.label} reset to 0`, 'success');
      });

      const editBtn = api.createEl(
        'button',
        'flex-1 min-h-[44px] px-3 rounded-lg border border-borderSubtle bg-canvas hover:bg-surfaceHover text-xs font-medium text-slate-200 transition-colors whitespace-nowrap',
        'Edit'
      );
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => openForm(pool.id));

      const delBtn = api.createEl(
        'button',
        'min-h-[44px] px-3 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-xs font-medium text-red-300 transition-colors whitespace-nowrap',
        'Delete'
      );
      delBtn.type = 'button';
      delBtn.addEventListener('click', () => {
        const st = api.getState();
        const idx = st.pools.findIndex((p) => p.id === pool.id);
        if (idx === -1) return;
        const snapshot = JSON.parse(JSON.stringify(pool));
        const wasActiveSlot = slot && slot.activeAccountId === pool.id ? slot.id : null;
        const chainPositions = st.fallbackChains
          .map((c) => ({ chainId: c.id, pos: c.order.indexOf(pool.id) }))
          .filter((x) => x.pos >= 0);

        st.pools.splice(idx, 1);
        if (wasActiveSlot && slot) delete slot.activeAccountId;
        st.fallbackChains.forEach((c) => {
          c.order = c.order.filter((id) => id !== pool.id);
        });
        api.saveState();
        api.notifyDataChanged();

        if (window.UXModule && typeof window.UXModule.showUndoToast === 'function') {
          window.UXModule.showUndoToast(`Deleted ${snapshot.label}`, () => {
            if (!api.findPool(snapshot.id)) {
              st.pools.splice(Math.min(idx, st.pools.length), 0, snapshot);
              if (wasActiveSlot) {
                const sRestore = api.findSlot(wasActiveSlot);
                if (sRestore) sRestore.activeAccountId = snapshot.id;
              }
              chainPositions.forEach(({ chainId, pos }) => {
                const c = st.fallbackChains.find((ch) => ch.id === chainId);
                if (c && !c.order.includes(snapshot.id)) {
                  c.order.splice(Math.min(pos, c.order.length), 0, snapshot.id);
                }
              });
              api.saveState();
              api.notifyDataChanged();
              api.showToast(`Restored ${snapshot.label}`, 'success');
            }
          });
        } else {
          api.showToast(`Deleted ${snapshot.label}`);
        }
      });

      actions.appendChild(resetBtn);
      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      card.appendChild(actions);

      grid.appendChild(card);
      });

      section.appendChild(grid);
      groupsWrap.appendChild(section);
    });

    container.appendChild(groupsWrap);
  }

  /** Updates pool reset countdown labels in place every second when Pools tab is active. */
  function tick(nowMs = Date.now()) {
    const api = API();
    document.querySelectorAll('.pool-card').forEach((card) => {
      const pool = api.findPool(card.dataset.poolId);
      if (!pool) return;
      if (pool.resetAt) {
        const el = card.querySelector('[data-role="pool-reset"]');
        if (el) {
          el.textContent = api.formatRelativeReset
            ? api.formatRelativeReset(pool.resetAt, nowMs)
            : `${api.formatClockTime(pool.resetAt)} (${api.formatCountdown(pool.resetAt - nowMs)})`;
        }
      }
      if (typeof pool.limitedUntil === 'number' && pool.limitedUntil > nowMs) {
        const limEl = card.querySelector('[data-role="pool-limited"]');
        if (limEl) {
          limEl.textContent = `Limit hit · resets ${api.formatClockTime(pool.limitedUntil)} (${api.formatCountdown(pool.limitedUntil - nowMs)})`;
        }
      }
    });
  }

  /* ------------------------------------------------------------------------ */
  /* Add / Edit Pool Modal                                                    */
  /* ------------------------------------------------------------------------ */

  function openForm(poolId = null) {
    const api = API();
    const state = api.getState();
    const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);
    editingPoolId = poolId;

    const pool = poolId ? api.findPool(poolId) : null;
    api.$('pool-form-title').textContent = pool ? t('editAccountTitle', 'Edit Account') : t('addAccountTitle', 'Add Account');
    api.$('btn-pool-submit').textContent = pool ? 'Save Changes' : t('addAccountTitle', 'Add Account');

    const container = api.$('pool-form-fields');
    container.innerHTML = '';

    // 1. Linked AI tool
    const slotWrap = api.createEl('div');
    slotWrap.appendChild(makeLabel('pool-slot-id', t('aiToolLabel', 'AI tool')));
    const slotSel = api.createEl(
      'select',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100'
    );
    slotSel.id = 'pool-slot-id';
    if (state.slots.length === 0) {
      const opt = api.createEl('option', '', 'No AI tools available');
      opt.value = '';
      slotSel.appendChild(opt);
    } else {
      state.slots.forEach((s) => {
        const opt = api.createEl('option', '', `${s.emoji} ${s.name}`);
        opt.value = s.id;
        if (pool && pool.slotId === s.id) opt.selected = true;
        slotSel.appendChild(opt);
      });
    }
    slotWrap.appendChild(slotSel);
    container.appendChild(slotWrap);

    // 2. Account name
    const labelWrap = api.createEl('div');
    labelWrap.appendChild(makeLabel('pool-label', t('accountNameLabel', 'Account name')));
    const labelInput = api.createEl(
      'input',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100 placeholder:text-slate-500'
    );
    labelInput.id = 'pool-label';
    labelInput.type = 'text';
    labelInput.required = true;
    labelInput.maxLength = 50;
    labelInput.placeholder = 'e.g. Qwen Personal, Gemini Free #1';
    labelInput.value = pool ? pool.label : '';
    const labelErr = api.createEl('p', 'ds-field-error is-hidden');
    labelErr.id = 'err-pool-label';
    labelErr.setAttribute('role', 'alert');
    labelInput.addEventListener('input', () => {
      if (typeof api.setFieldError === 'function') api.setFieldError(labelInput, labelErr, '');
    });
    labelWrap.appendChild(labelInput);
    labelWrap.appendChild(labelErr);
    container.appendChild(labelWrap);

    // 3. Limit + Unit
    const quotaGrid = api.createEl('div', 'grid grid-cols-1 sm:grid-cols-2 gap-3');
    const totalWrap = api.createEl('div');
    totalWrap.appendChild(makeLabel('pool-quota-total', t('limitLabel', 'Limit (0 = unlimited)')));
    const totalInput = makeNumberInput('pool-quota-total', pool ? pool.quotaTotal : 1000000, '1000000');
    totalWrap.appendChild(totalInput);

    const unitWrap = api.createEl('div');
    const unitHead = api.createEl('div', 'flex items-center justify-between gap-1');
    unitHead.appendChild(makeLabel('pool-quota-unit', t('unitLabel', 'Unit')));
    if (window.HelpModule && typeof window.HelpModule.createTooltipButton === 'function') {
      unitHead.appendChild(
        window.HelpModule.createTooltipButton(
          'quota_unit',
          'Track this account by approximate tokens (e.g. 1M) or request count (e.g. 1,500/day).'
        )
      );
    }
    unitWrap.appendChild(unitHead);
    const unitSel = api.createEl(
      'select',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100'
    );
    unitSel.id = 'pool-quota-unit';
    ['tokens', 'requests'].forEach((u) => {
      const opt = api.createEl('option', '', u === 'tokens' ? 'Tokens' : 'Requests');
      opt.value = u;
      if (pool && pool.quotaUnit === u) opt.selected = true;
      unitSel.appendChild(opt);
    });
    unitWrap.appendChild(unitSel);

    quotaGrid.appendChild(totalWrap);
    quotaGrid.appendChild(unitWrap);
    container.appendChild(quotaGrid);

    // 4. Reset rule + custom minutes (shown when custom_minutes is chosen)
    const ruleGrid = api.createEl('div', 'grid grid-cols-1 sm:grid-cols-2 gap-3');
    const ruleWrap = api.createEl('div');
    ruleWrap.appendChild(makeLabel('pool-reset-rule', t('resetRuleLabel', 'Reset rule')));
    const ruleSel = api.createEl(
      'select',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100'
    );
    ruleSel.id = 'pool-reset-rule';
    [
      ['daily_utc', 'Daily at 00:00 UTC'],
      ['daily_ist', 'Daily at 00:00 IST (UTC+5:30)'],
      ['rolling_5h', 'Rolling 5 hours'],
      ['custom_minutes', 'Custom minutes'],
    ].forEach(([val, txt]) => {
      const opt = api.createEl('option', '', txt);
      opt.value = val;
      if ((pool ? pool.resetRule : 'daily_utc') === val) opt.selected = true;
      ruleSel.appendChild(opt);
    });
    ruleWrap.appendChild(ruleSel);

    const customWrap = api.createEl('div', ruleSel.value === 'custom_minutes' ? '' : 'is-hidden');
    customWrap.id = 'pool-custom-min-wrap';
    customWrap.appendChild(makeLabel('pool-custom-min', 'Custom Minutes'));
    customWrap.appendChild(
      makeNumberInput('pool-custom-min', pool && pool.customMinutes ? pool.customMinutes : 180, '180')
    );

    ruleSel.addEventListener('change', () => {
      if (ruleSel.value === 'custom_minutes') api.showEl(customWrap);
      else api.hideEl(customWrap);
    });

    ruleGrid.appendChild(ruleWrap);
    ruleGrid.appendChild(customWrap);
    container.appendChild(ruleGrid);

    // Collapsed "More options" section
    const moreDetails = api.createEl(
      'details',
      'help-faq-item rounded-xl border border-borderSubtle bg-canvas/60 overflow-hidden'
    );
    moreDetails.id = 'pool-more-options';
    const moreSummary = api.createEl(
      'summary',
      'min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-2 text-sm font-medium text-slate-200 select-none'
    );
    const moreText = api.createEl('span', 'flex items-center gap-2 min-w-0');
    moreText.appendChild(api.createEl('span', '', t('moreOptions', 'More options')));
    moreText.appendChild(api.createEl('span', 'text-xs text-slate-400 truncate', t('moreOptionsSub', 'Optional details')));
    moreSummary.appendChild(moreText);
    moreSummary.appendChild(api.createEl('span', 'help-faq-chevron text-slate-400 transition-transform shrink-0', '▾'));
    moreDetails.appendChild(moreSummary);

    const moreBody = api.createEl('div', 'px-3.5 pb-3.5 pt-2 border-t border-borderSubtle space-y-4');

    // Used quota
    const usedWrap = api.createEl('div');
    usedWrap.appendChild(makeLabel('pool-quota-used', 'Quota Used'));
    usedWrap.appendChild(makeNumberInput('pool-quota-used', pool ? pool.quotaUsed : 0, '0'));
    moreBody.appendChild(usedWrap);

    // Optional keyHint (last 4 chars ONLY)
    const hintWrap = api.createEl('div');
    hintWrap.appendChild(makeLabel('pool-key-hint', 'Key Hint (optional)'));
    const hintInput = api.createEl(
      'input',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100 font-mono placeholder:text-slate-500'
    );
    hintInput.id = 'pool-key-hint';
    hintInput.type = 'text';
    hintInput.maxLength = 8;
    hintInput.autocomplete = 'off';
    hintInput.spellcheck = false;
    hintInput.placeholder = 'abcd';
    hintInput.value = pool && pool.keyHint ? pool.keyHint.replace(/^…+/, '') : '';
    hintWrap.appendChild(hintInput);
    hintWrap.appendChild(
      api.createEl(
        'p',
        'mt-1 text-xs text-amber-300/90',
        'Store only last 4 characters, never the full key.'
      )
    );
    moreBody.appendChild(hintWrap);

    // Task types multi-select
    const taskWrap = api.createEl('div');
    taskWrap.appendChild(api.createEl('p', 'text-sm font-medium text-slate-200 mb-2', 'Best For Task Types'));
    const taskGrid = api.createEl('div', 'grid grid-cols-2 sm:grid-cols-3 gap-2');
    const currentTasks = pool ? pool.taskTypes : ['coding', 'fast_chat'];
    api.TASK_TYPES.forEach((tt) => {
      const lbl = api.createEl(
        'label',
        'min-h-[44px] px-3 rounded-lg border border-borderSubtle bg-canvas flex items-center gap-2 text-xs font-medium text-slate-200 cursor-pointer select-none'
      );
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.name = 'pool-task-type';
      cb.value = tt;
      cb.checked = currentTasks.includes(tt);
      cb.className = 'w-4 h-4 accent-emerald-500 rounded';
      lbl.appendChild(cb);
      lbl.appendChild(api.createEl('span', '', api.TASK_TYPE_LABELS[tt] || tt));
      taskGrid.appendChild(lbl);
    });
    taskWrap.appendChild(taskGrid);
    moreBody.appendChild(taskWrap);

    // RPM / RPD limits
    const limGrid = api.createEl('div', 'grid grid-cols-2 gap-3');
    const rpmWrap = api.createEl('div');
    rpmWrap.appendChild(makeLabel('pool-rpm', 'RPM Limit (optional)'));
    rpmWrap.appendChild(makeNumberInput('pool-rpm', pool ? pool.rpmLimit : 15, '15'));
    const rpdWrap = api.createEl('div');
    rpdWrap.appendChild(makeLabel('pool-rpd', 'RPD Limit (optional)'));
    rpdWrap.appendChild(makeNumberInput('pool-rpd', pool ? pool.rpdLimit : 1500, '1500'));
    limGrid.appendChild(rpmWrap);
    limGrid.appendChild(rpdWrap);
    moreBody.appendChild(limGrid);

    // Preferred star toggle
    const starLabel = api.createEl(
      'label',
      'min-h-[44px] px-3 rounded-lg border border-borderSubtle bg-canvas flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer select-none'
    );
    const starCb = document.createElement('input');
    starCb.id = 'pool-starred';
    starCb.type = 'checkbox';
    starCb.checked = Boolean(pool && pool.starred);
    starCb.className = 'w-4 h-4 accent-amber-400 rounded';
    starLabel.appendChild(starCb);
    starLabel.appendChild(api.createEl('span', '', 'Star as preferred account in Best AI'));
    moreBody.appendChild(starLabel);

    // Notes
    const notesWrap = api.createEl('div');
    notesWrap.appendChild(makeLabel('pool-notes', 'Notes (optional)'));
    const notesInput = api.createEl(
      'textarea',
      'w-full rounded-lg bg-canvas border border-borderSubtle px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 resize-y'
    );
    notesInput.id = 'pool-notes';
    notesInput.rows = 2;
    notesInput.maxLength = 300;
    notesInput.placeholder = 'e.g. Free tier account B — best for refactoring';
    notesInput.value = pool ? pool.notes : '';
    notesWrap.appendChild(notesInput);
    moreBody.appendChild(notesWrap);

    moreDetails.appendChild(moreBody);
    container.appendChild(moreDetails);

    api.openModal('modal-pool-form');
  }

  function makeLabel(forId, text) {
    const lbl = API().createEl('label', 'block text-xs font-medium text-slate-300 mb-1', text);
    lbl.setAttribute('for', forId);
    return lbl;
  }

  function makeNumberInput(id, value, placeholder) {
    const input = API().createEl(
      'input',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100 tabular-nums placeholder:text-slate-500'
    );
    input.id = id;
    input.type = 'number';
    input.min = '0';
    input.step = '1';
    input.placeholder = placeholder;
    input.value = value !== null && value !== undefined ? String(value) : '';
    return input;
  }

  function handleFormSubmit(e) {
    e.preventDefault();
    const api = API();
    const state = api.getState();

    const labelEl = api.$('pool-label');
    const labelErr = api.$('err-pool-label');
    const label = labelEl.value.trim();
    if (!label) {
      if (typeof api.setFieldError === 'function') {
        api.setFieldError(labelEl, labelErr, t('errNameRequired', 'Enter a name for this account.'));
      } else {
        api.showToast('Please enter an account name', 'warning');
      }
      labelEl.focus();
      return;
    }

    const slotId = api.$('pool-slot-id').value;
    const rawHint = api.$('pool-key-hint').value.trim();
    if (rawHint.replace(/^…+/, '').replace(/\s+/g, '').length > 4) {
      api.showToast('Key hint saved using last 4 characters only', 'warning');
    }
    const keyHint = api.sanitizeKeyHint(rawHint);

    const taskTypes = Array.from(document.querySelectorAll('input[name="pool-task-type"]:checked')).map(
      (cb) => cb.value
    );
    if (taskTypes.length === 0) {
      const moreEl = api.$('pool-more-options');
      if (moreEl) moreEl.open = true;
      api.showToast('Select at least one task type', 'warning');
      return;
    }

    const quotaTotal = Math.max(0, Math.floor(Number(api.$('pool-quota-total').value) || 0));
    const quotaUsed = Math.max(0, Math.floor(Number(api.$('pool-quota-used').value) || 0));
    const quotaUnit = api.$('pool-quota-unit').value === 'requests' ? 'requests' : 'tokens';
    const resetRule = api.$('pool-reset-rule').value;
    const customMinutes = Math.max(1, Math.min(43200, Math.round(Number(api.$('pool-custom-min').value) || 180)));
    const rpmLimit = Math.max(0, Math.floor(Number(api.$('pool-rpm').value) || 0));
    const rpdLimit = Math.max(0, Math.floor(Number(api.$('pool-rpd').value) || 0));
    const starred = Boolean(api.$('pool-starred').checked);
    const notes = api.$('pool-notes').value.trim().slice(0, 300);

    const nowMs = Date.now();
    if (editingPoolId) {
      const pool = api.findPool(editingPoolId);
      if (pool) {
        const ruleChanged = pool.resetRule !== resetRule || (resetRule === 'custom_minutes' && pool.customMinutes !== customMinutes);
        pool.slotId = slotId;
        pool.label = label;
        pool.keyHint = keyHint;
        pool.taskTypes = taskTypes;
        pool.quotaTotal = quotaTotal;
        pool.quotaUsed = quotaUsed;
        pool.quotaUnit = quotaUnit;
        pool.resetRule = resetRule;
        if (resetRule === 'custom_minutes') pool.customMinutes = customMinutes;
        else delete pool.customMinutes;
        if (ruleChanged || !pool.resetAt) {
          pool.resetAt =
            isRollingRule(resetRule) && quotaUsed === 0
              ? null
              : api.calculateResetTimestamp(resetRule, customMinutes, nowMs);
        }
        pool.rpmLimit = rpmLimit;
        pool.rpdLimit = rpdLimit;
        pool.starred = starred;
        pool.notes = notes;
        api.showToast(`${label} updated`, 'success');
      }
    } else {
      const newPool = {
        id: api.generateId('pool'),
        slotId,
        label,
        keyHint,
        taskTypes,
        quotaTotal,
        quotaUsed,
        quotaUnit,
        resetRule,
        resetAt:
          isRollingRule(resetRule) && quotaUsed === 0
            ? null
            : api.calculateResetTimestamp(resetRule, customMinutes, nowMs),
        rpmLimit,
        rpdLimit,
        notes,
        starred,
      };
      if (resetRule === 'custom_minutes') newPool.customMinutes = customMinutes;
      state.pools.push(newPool);
      api.showToast(`${label} added`, 'success');
    }

    editingPoolId = null;
    api.saveState();
    api.closeModal('modal-pool-form');
    api.notifyDataChanged();
  }

  function init() {
    if (initialized) return;
    initialized = true;
    const form = API().$('form-pool');
    if (form) {
      form.addEventListener('submit', handleFormSubmit);
    }
  }

  window.PoolsModule = {
    init,
    render,
    renderBurnRateWidget,
    checkResets,
    computeBurnRate,
    tick,
    openForm,
  };
})();
