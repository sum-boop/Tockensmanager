/**
 * AI Master Dashboard — Pools & Quota Ledger Module (pools.js)
 * Manages quota pools linked to AI slots, auto-reset cycles, >80% warnings,
 * and 24-hour burn-rate forecasting (both on the Pools tab and Dashboard widget).
 */

(() => {
  'use strict';

  const API = () => window.AIDashboard;
  const HOUR_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * HOUR_MS;

  let editingPoolId = null;
  let initialized = false;

  /* ------------------------------------------------------------------------ */
  /* Burn-Rate & Quota Helpers                                                */
  /* ------------------------------------------------------------------------ */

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
        return sum + (Number(entry.tokensEstimated) || 0);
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
        pool.resetAt = api.calculateResetTimestamp(pool.resetRule, pool.customMinutes || null, nowMs);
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
    titleRow.appendChild(api.createEl('h2', 'text-sm font-semibold text-slate-200', 'Burn-Rate Forecast'));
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
      'View Pools'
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
          'text-xs font-semibold text-amber-400 whitespace-nowrap shrink-0',
          pct !== null ? `⚠ Early exhaust (${pct}%)` : '⚠ Early exhaust'
        );
        top.appendChild(warn);
      } else if (pct !== null) {
        top.appendChild(
          api.createEl(
            'span',
            `text-xs tabular-nums whitespace-nowrap shrink-0 ${pct > 80 ? 'text-amber-400 font-semibold' : 'text-slate-400'}`,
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
            pct >= 100 ? 'bg-red-500' : pct > 80 ? 'bg-amber-500' : 'bg-accent'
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

    // Header row
    const head = api.createEl('div', 'mb-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3');
    const titleWrap = api.createEl('div');
    titleWrap.appendChild(api.createEl('h2', 'text-xl font-semibold text-slate-100', 'Quota Pools'));
    titleWrap.appendChild(
      api.createEl('p', 'text-sm text-slate-400 mt-0.5', 'Track free-tier account quotas, reset cycles, and burn rate.')
    );
    head.appendChild(titleWrap);

    const addBtn = api.createEl(
      'button',
      'min-h-[44px] px-4 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto',
      '+ Add Pool'
    );
    addBtn.type = 'button';
    addBtn.addEventListener('click', () => openForm(null));
    head.appendChild(addBtn);
    view.appendChild(head);

    // >80% warning banner if any pool exceeds 80% quota
    const highUsagePools = state.pools.filter((p) => p.quotaTotal > 0 && p.quotaUsed / p.quotaTotal > 0.8);
    if (highUsagePools.length > 0) {
      const names = highUsagePools.map((p) => p.label).join(', ');
      const banner = api.createEl(
        'div',
        'mb-5 px-4 py-3 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-200 text-sm',
        `⚠ High quota usage (>80%): ${names}`
      );
      banner.setAttribute('role', 'status');
      view.appendChild(banner);
    }

    // Empty state
    if (state.pools.length === 0) {
      const empty = api.createEl(
        'div',
        'mt-4 py-14 px-6 rounded-2xl border border-dashed border-borderSubtle bg-surface/50 text-center'
      );
      empty.appendChild(api.createEl('p', 'text-base font-semibold text-slate-200', 'No pools yet'));
      empty.appendChild(
        api.createEl('p', 'mt-1.5 text-sm text-slate-400', 'No pools yet. Add your first AI account to start tracking.')
      );
      const cta = api.createEl(
        'button',
        'mt-5 min-h-[44px] px-5 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold transition-colors',
        '+ Add Pool'
      );
      cta.type = 'button';
      cta.addEventListener('click', () => openForm(null));
      empty.appendChild(cta);
      view.appendChild(empty);
      return;
    }

    // Pool cards grid
    const grid = api.createEl('div', 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4');

    state.pools.forEach((pool) => {
      const slot = api.findSlot(pool.slotId);
      const isUnlimited = !pool.quotaTotal || pool.quotaTotal <= 0;
      const pct = getPercentUsed(pool);
      const remaining = isUnlimited ? null : Math.max(0, pool.quotaTotal - pool.quotaUsed);
      const isHigh = pct !== null && pct > 80;
      const isExhausted = pct !== null && pool.quotaUsed >= pool.quotaTotal;
      const forecast = computeBurnRate(pool, nowMs);

      const card = api.createEl(
        'article',
        `pool-card rounded-2xl bg-surface border ${
          isExhausted ? 'border-red-500/40' : isHigh ? 'border-amber-500/40' : 'border-borderSubtle'
        } p-4 sm:p-5 flex flex-col gap-3.5`
      );
      card.dataset.poolId = pool.id;

      // Top row: label + keyHint + star button
      const top = api.createEl('div', 'flex items-start justify-between gap-2');
      const idBlock = api.createEl('div', 'min-w-0');
      const titleRow = api.createEl('div', 'flex items-center gap-2 min-w-0');
      if (slot) {
        const em = api.createEl('span', 'text-xl leading-none shrink-0', slot.emoji);
        em.setAttribute('aria-hidden', 'true');
        titleRow.appendChild(em);
      }
      titleRow.appendChild(api.createEl('h3', 'text-base font-semibold text-slate-100 truncate', pool.label));
      idBlock.appendChild(titleRow);

      const metaParts = [slot ? slot.name : 'Unlinked slot'];
      if (pool.keyHint) metaParts.push(`Key ${pool.keyHint}`);
      metaParts.push(api.getResetRuleLabel(pool));
      idBlock.appendChild(api.createEl('p', 'text-xs text-slate-400 truncate mt-0.5', metaParts.join(' · ')));

      const starBtn = api.createEl(
        'button',
        `min-h-[44px] min-w-[44px] rounded-lg border transition-colors inline-flex items-center justify-center shrink-0 text-base ${
          pool.starred
            ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
            : 'border-borderSubtle bg-canvas text-slate-500 hover:text-slate-200'
        }`,
        pool.starred ? '★' : '☆'
      );
      starBtn.type = 'button';
      starBtn.title = pool.starred ? 'Preferred pool (click to unstar)' : 'Mark as preferred for Router';
      starBtn.setAttribute('aria-label', pool.starred ? `Unstar ${pool.label}` : `Star ${pool.label}`);
      starBtn.addEventListener('click', () => {
        pool.starred = !pool.starred;
        api.saveState();
        render();
      });

      top.appendChild(idBlock);
      top.appendChild(starBtn);
      card.appendChild(top);

      // High-usage inline warning
      if (isHigh) {
        card.appendChild(
          api.createEl(
            'p',
            `text-xs font-medium px-2.5 py-1.5 rounded-lg border ${
              isExhausted
                ? 'border-red-500/35 bg-red-500/10 text-red-300'
                : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
            }`,
            isExhausted ? '⚠ Quota exhausted for this cycle' : `⚠ ${pct}% of cycle quota used`
          )
        );
      }

      // Quota stats + smooth progress bar (hidden if quotaTotal === 0 / unlimited)
      const unitLabel = pool.quotaUnit === 'requests' ? 'req' : 'tokens';
      const quotaBlock = api.createEl('div', 'space-y-1.5');
      if (isUnlimited) {
        quotaBlock.appendChild(
          api.createEl(
            'p',
            'font-mono tabular-nums text-sm font-semibold text-emerald-400',
            `Unlimited · ${api.formatCompactNumber(pool.quotaUsed)} ${unitLabel} used`
          )
        );
      } else {
        const statsRow = api.createEl('div', 'flex items-baseline justify-between gap-2');
        statsRow.appendChild(
          api.createEl(
            'span',
            'font-mono tabular-nums text-sm font-semibold text-slate-100',
            `${api.formatCompactNumber(remaining)} ${unitLabel} left`
          )
        );
        statsRow.appendChild(
          api.createEl(
            'span',
            `font-mono tabular-nums text-xs ${isExhausted ? 'text-red-400' : isHigh ? 'text-amber-400' : 'text-slate-400'}`,
            `${pct}% used (${api.formatCompactNumber(pool.quotaUsed)}/${api.formatCompactNumber(pool.quotaTotal)})`
          )
        );
        quotaBlock.appendChild(statsRow);

        const track = api.createEl('div', 'h-2 rounded-full bg-canvas overflow-hidden');
        const fill = api.createEl(
          'div',
          `h-full rounded-full transition-[width] duration-300 ${
            isExhausted ? 'bg-red-500' : isHigh ? 'bg-amber-500' : 'bg-accent'
          }`
        );
        fill.style.width = `${pct}%`;
        track.appendChild(fill);
        quotaBlock.appendChild(track);
      }
      card.appendChild(quotaBlock);

      // Burn-rate forecast & reset countdown
      const metaBlock = api.createEl('div', 'space-y-1 text-xs');
      const burnRow = api.createEl(
        'p',
        `tabular-nums ${forecast.willExhaustBeforeReset ? 'text-amber-300 font-medium' : 'text-slate-400'}`,
        forecast.hasUsage
          ? `${forecast.willExhaustBeforeReset ? '⚠ ' : ''}${forecast.label} · ${api.formatCompactNumber(forecast.avgPerHour)}/hr avg`
          : 'No recent usage'
      );
      metaBlock.appendChild(burnRow);

      const resetRow = api.createEl('p', 'text-slate-400 tabular-nums');
      resetRow.dataset.role = 'pool-reset';
      resetRow.textContent = pool.resetAt
        ? `${api.formatClockTime(pool.resetAt)} (${api.formatCountdown(pool.resetAt - nowMs)})`
        : 'Reset cycle starts on first log or edit';
      metaBlock.appendChild(resetRow);

      if (pool.rpmLimit > 0 || pool.rpdLimit > 0) {
        const limits = [];
        if (pool.rpmLimit > 0) limits.push(`${pool.rpmLimit} RPM`);
        if (pool.rpdLimit > 0) limits.push(`${pool.rpdLimit} RPD`);
        metaBlock.appendChild(api.createEl('p', 'text-slate-500 tabular-nums', `Limits: ${limits.join(' · ')}`));
      }
      card.appendChild(metaBlock);

      // Task types unboxed list
      const tasksText = pool.taskTypes.map((t) => api.TASK_TYPE_LABELS[t] || t).join(' · ');
      card.appendChild(api.createEl('p', 'text-xs text-slate-400 truncate', tasksText));

      if (pool.notes) {
        card.appendChild(api.createEl('p', 'text-xs text-slate-500 leading-relaxed break-words', pool.notes));
      }

      // Footer actions
      const actions = api.createEl('div', 'mt-auto pt-1 flex items-center gap-2');
      const resetBtn = api.createEl(
        'button',
        'min-h-[44px] px-3 rounded-lg border border-borderSubtle bg-canvas hover:bg-surfaceHover text-xs font-medium text-slate-200 transition-colors whitespace-nowrap',
        'Zero Used'
      );
      resetBtn.type = 'button';
      resetBtn.addEventListener('click', () => {
        pool.quotaUsed = 0;
        pool.resetAt = api.calculateResetTimestamp(pool.resetRule, pool.customMinutes || null, Date.now());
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
        api.openConfirm({
          title: `Delete pool "${pool.label}"?`,
          message: 'This removes the pool and strips it from fallback chains. Log history is kept; any tasks referencing this pool will show a reassignment notice.',
          confirmLabel: 'Delete Pool',
          onConfirm: () => {
            const st = api.getState();
            st.pools = st.pools.filter((p) => p.id !== pool.id);
            st.fallbackChains.forEach((c) => {
              c.order = c.order.filter((id) => id !== pool.id);
            });
            api.saveState();
            api.notifyDataChanged();
            api.showToast(`Deleted ${pool.label}`);
          },
        });
      });

      actions.appendChild(resetBtn);
      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      card.appendChild(actions);

      grid.appendChild(card);
    });

    view.appendChild(grid);
  }

  /** Updates pool reset countdown labels in place every second when Pools tab is active. */
  function tick(nowMs = Date.now()) {
    const api = API();
    document.querySelectorAll('.pool-card').forEach((card) => {
      const pool = api.findPool(card.dataset.poolId);
      if (!pool || !pool.resetAt) return;
      const el = card.querySelector('[data-role="pool-reset"]');
      if (el) {
        el.textContent = `${api.formatClockTime(pool.resetAt)} (${api.formatCountdown(pool.resetAt - nowMs)})`;
      }
    });
  }

  /* ------------------------------------------------------------------------ */
  /* Add / Edit Pool Modal                                                    */
  /* ------------------------------------------------------------------------ */

  function openForm(poolId = null) {
    const api = API();
    const state = api.getState();
    editingPoolId = poolId;

    const pool = poolId ? api.findPool(poolId) : null;
    api.$('pool-form-title').textContent = pool ? 'Edit Pool' : 'Add Pool';
    api.$('btn-pool-submit').textContent = pool ? 'Save Changes' : 'Add Pool';

    const container = api.$('pool-form-fields');
    container.innerHTML = '';

    // Linked slot
    const slotWrap = api.createEl('div');
    slotWrap.appendChild(makeLabel('pool-slot-id', 'Linked AI Slot'));
    const slotSel = api.createEl(
      'select',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100'
    );
    slotSel.id = 'pool-slot-id';
    if (state.slots.length === 0) {
      const opt = api.createEl('option', '', 'No slots available');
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

    // Label
    const labelWrap = api.createEl('div');
    labelWrap.appendChild(makeLabel('pool-label', 'Account Label'));
    const labelInput = api.createEl(
      'input',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100 placeholder:text-slate-500'
    );
    labelInput.id = 'pool-label';
    labelInput.type = 'text';
    labelInput.required = true;
    labelInput.maxLength = 50;
    labelInput.placeholder = 'e.g. Gemini Free #1';
    labelInput.value = pool ? pool.label : '';
    labelWrap.appendChild(labelInput);
    container.appendChild(labelWrap);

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
    container.appendChild(hintWrap);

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
    container.appendChild(taskWrap);

    // Quota Total + Used + Unit
    const quotaGrid = api.createEl('div', 'grid grid-cols-1 sm:grid-cols-3 gap-3');
    const totalWrap = api.createEl('div');
    totalWrap.appendChild(makeLabel('pool-quota-total', 'Quota Total (0 = unlimited)'));
    const totalInput = makeNumberInput('pool-quota-total', pool ? pool.quotaTotal : 1000000, '1000000');
    totalWrap.appendChild(totalInput);

    const usedWrap = api.createEl('div');
    usedWrap.appendChild(makeLabel('pool-quota-used', 'Quota Used'));
    const usedInput = makeNumberInput('pool-quota-used', pool ? pool.quotaUsed : 0, '0');
    usedWrap.appendChild(usedInput);

    const unitWrap = api.createEl('div');
    const unitHead = api.createEl('div', 'flex items-center justify-between gap-1');
    unitHead.appendChild(makeLabel('pool-quota-unit', 'Unit'));
    if (window.HelpModule && typeof window.HelpModule.createTooltipButton === 'function') {
      unitHead.appendChild(
        window.HelpModule.createTooltipButton(
          'quota_unit',
          'Track this pool by approximate tokens (e.g. 1M) or request count (e.g. 1,500/day).'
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
    quotaGrid.appendChild(usedWrap);
    quotaGrid.appendChild(unitWrap);
    container.appendChild(quotaGrid);

    // Reset rule + custom minutes
    const ruleGrid = api.createEl('div', 'grid grid-cols-1 sm:grid-cols-2 gap-3');
    const ruleWrap = api.createEl('div');
    ruleWrap.appendChild(makeLabel('pool-reset-rule', 'Reset Rule'));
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
    container.appendChild(limGrid);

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
    starLabel.appendChild(api.createEl('span', '', '★ Star as preferred pool in Router'));
    container.appendChild(starLabel);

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
    container.appendChild(notesWrap);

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

    const label = api.$('pool-label').value.trim();
    if (!label) {
      api.showToast('Please enter a pool label', 'warning');
      api.$('pool-label').focus();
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
          pool.resetAt = api.calculateResetTimestamp(resetRule, customMinutes, nowMs);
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
        resetAt: api.calculateResetTimestamp(resetRule, customMinutes, nowMs),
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
