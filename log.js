/**
 * AI Master Dashboard — Usage Log & Token Estimator Module (log.js)
 * Provides live approximate token estimation, usage logging tied to pools,
 * filtering, pagination (100 rows at a time), safe deletion, and CSV export.
 */

(() => {
  'use strict';

  const API = () => window.AIDashboard;
  const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);
  const PAGE_SIZE = 100;

  let draftPrompt = '';
  let draftPoolId = '';
  let draftTaskType = 'coding';
  let draftNote = '';
  let filterPoolId = 'all';
  let filterTaskType = 'all';
  let filterRange = 'all'; // 'all' | '24h' | '7d' | '30d'
  let visibleCount = PAGE_SIZE;

  /* ------------------------------------------------------------------------ */
  /* Token Estimator & Shared Logging Helper                                  */
  /* ------------------------------------------------------------------------ */

  /**
   * Approximate token count heuristic for English text (~1 token per 4 chars).
   * Returns { estimate, min, max, chars }.
   */
  function estimateTokens(text) {
    const chars = String(text || '').length;
    if (chars === 0) return { estimate: 0, min: 0, max: 0, chars: 0 };
    return {
      estimate: Math.ceil(chars / 4),
      min: Math.ceil(chars / 4),
      max: Math.ceil(chars / 3),
      chars,
    };
  }

  /**
   * Appends a usage log entry and increments the pool's quotaUsed.
   * Reused by both Log tab and Router "Use This Pool" action.
   */
  function recordUsage({ poolId, taskType, tokensEstimated, note = '', units, estimated, autoSource, autoEventId, ts }) {
    const api = API();
    const state = api.getState();
    const pool = api.findPool(poolId);
    const tokens = Math.max(0, Math.round(Number(tokensEstimated) || 0));
    const hasExplicitUnits = typeof units === 'number' && Number.isFinite(units) && units >= 0;
    const charged = hasExplicitUnits
      ? Math.round(units)
      : pool && pool.quotaUnit === 'requests'
        ? 1
        : tokens;
    const entryTs = typeof ts === 'number' && Number.isFinite(ts) && ts > 0 ? Math.floor(ts) : Date.now();

    const entry = {
      id: api.generateId('log'),
      ts: entryTs,
      poolId: poolId || '',
      taskType: api.TASK_TYPES.includes(taskType) ? taskType : 'fast_chat',
      tokensEstimated: tokens,
      units: charged,
      note: String(note || '').trim().slice(0, 300),
    };
    if (estimated === true) {
      entry.estimated = true;
    }
    if (typeof autoSource === 'string' && autoSource.trim()) {
      entry.autoSource = autoSource.trim().slice(0, 40);
    }
    if (typeof autoEventId === 'string' && autoEventId.trim()) {
      entry.autoEventId = autoEventId.trim().slice(0, 64);
    }

    if (pool) {
      if (!pool.resetAt) {
        pool.resetAt = api.calculateResetTimestamp(pool.resetRule, pool.customMinutes || null, entry.ts);
      }
      pool.quotaUsed = Math.max(0, (pool.quotaUsed || 0) + charged);
      entry.cycleResetAt = pool.resetAt;
    }

    state.usageLog.unshift(entry);
    api.saveState();
    return entry;
  }

  function getFilteredLogs() {
    const api = API();
    const state = api.getState();
    const nowMs = Date.now();
    let cutoff = 0;
    if (filterRange === '24h') cutoff = nowMs - 24 * 3600 * 1000;
    else if (filterRange === '7d') cutoff = nowMs - 7 * 24 * 3600 * 1000;
    else if (filterRange === '30d') cutoff = nowMs - 30 * 24 * 3600 * 1000;

    return state.usageLog.filter((entry) => {
      if (filterPoolId !== 'all' && entry.poolId !== filterPoolId) return false;
      if (filterTaskType !== 'all' && entry.taskType !== filterTaskType) return false;
      if (cutoff > 0 && entry.ts < cutoff) return false;
      return true;
    });
  }

  /* ------------------------------------------------------------------------ */
  /* CSV Export                                                               */
  /* ------------------------------------------------------------------------ */

  function escapeCsvCell(val) {
    let str = String(val === null || val === undefined ? '' : val);
    // Guard against spreadsheet formula injection
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function exportCsv() {
    const api = API();
    const state = api.getState();
    const rows = [['timestamp', 'pool', 'task', 'tokens', 'units', 'unit', 'estimated', 'note']];

    state.usageLog.forEach((entry) => {
      const pool = api.findPool(entry.poolId);
      const poolName = pool ? pool.label : entry.poolId || 'Deleted account';
      const units = typeof entry.units === 'number' ? entry.units : entry.tokensEstimated;
      const unit = pool ? (pool.quotaUnit === 'requests' ? 'req' : 'tok') : '';
      rows.push([
        new Date(entry.ts).toISOString(),
        poolName,
        api.TASK_TYPE_LABELS[entry.taskType] || entry.taskType,
        entry.tokensEstimated,
        units,
        unit,
        entry.estimated ? 'yes' : 'no',
        entry.note || '',
      ]);
    });

    const csv = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-usage-log-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    api.showToast(`Exported ${state.usageLog.length} log entries to CSV`, 'success');
  }

  /* ------------------------------------------------------------------------ */
  /* Rendering                                                                */
  /* ------------------------------------------------------------------------ */

  function render() {
    const api = API();
    const view = api.$('view-log');
    if (!view) return;

    const state = api.getState();
    view.innerHTML = '';

    // Page heading + CSV export button
    const head = api.createEl('div', 'mb-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3');
    const titleWrap = api.createEl('div');
    titleWrap.appendChild(api.createEl('h2', 'text-xl font-semibold text-slate-100', t('logTitle', 'Usage Log')));
    titleWrap.appendChild(
      api.createEl('p', 'text-sm text-slate-400 mt-0.5', t('logEstimateNote', 'Amounts are rough estimates logged manually.'))
    );
    head.appendChild(titleWrap);

    const csvBtn = api.createEl(
      'button',
      'min-h-[44px] px-4 rounded-lg border border-borderSubtle bg-surface hover:bg-surfaceHover text-slate-200 text-sm font-medium transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto',
      t('exportCsv', 'Export CSV')
    );
    csvBtn.type = 'button';
    csvBtn.addEventListener('click', exportCsv);
    head.appendChild(csvBtn);
    view.appendChild(head);

    // Estimator + Log Usage Form card
    const formCard = api.createEl('form', 'rounded-xl bg-surface border border-borderSubtle p-4 sm:p-5 space-y-4 mb-6');

    const promptWrap = api.createEl('div');
    const pLabelRow = api.createEl('div', 'flex flex-wrap items-baseline justify-between gap-2 mb-1.5');
    const pLabel = api.createEl('label', 'text-sm font-medium text-slate-200', 'Paste prompt to estimate tokens');
    pLabel.setAttribute('for', 'log-prompt-input');
    const estBadge = api.createEl('span', 'text-xs font-mono tabular-nums text-emerald-400');
    estBadge.id = 'log-estimate-readout';
    pLabelRow.appendChild(pLabel);
    pLabelRow.appendChild(estBadge);

    const promptInput = api.createEl(
      'textarea',
      'w-full rounded-xl bg-canvas border border-borderSubtle px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 resize-y min-h-[88px]'
    );
    promptInput.id = 'log-prompt-input';
    promptInput.rows = 3;
    promptInput.placeholder = 'Paste your prompt here for an instant approximate token estimate (~1 token per 3–4 chars)...';
    promptInput.value = draftPrompt;
    promptWrap.appendChild(pLabelRow);
    promptWrap.appendChild(promptInput);
    formCard.appendChild(promptWrap);

    // Pool, Task Type, Tokens
    const controls = api.createEl('div', 'grid grid-cols-1 sm:grid-cols-3 gap-3');

    const poolWrap = api.createEl('div');
    const poolLbl = api.createEl('label', 'block text-xs font-medium text-slate-300 mb-1', 'Account');
    poolLbl.setAttribute('for', 'log-pool-select');
    const poolSel = api.createEl(
      'select',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100'
    );
    poolSel.id = 'log-pool-select';
    if (state.pools.length === 0) {
      const opt = api.createEl('option', '', 'Add an account first');
      opt.value = '';
      poolSel.appendChild(opt);
    } else {
      if (!draftPoolId || !api.findPool(draftPoolId)) {
        draftPoolId = state.pools[0].id;
      }
      state.pools.forEach((p) => {
        const slot = api.findSlot(p.slotId);
        const opt = api.createEl('option', '', `${slot ? `${slot.emoji} ` : ''}${p.label}`);
        opt.value = p.id;
        if (p.id === draftPoolId) opt.selected = true;
        poolSel.appendChild(opt);
      });
    }
    poolWrap.appendChild(poolLbl);
    poolWrap.appendChild(poolSel);

    const taskWrap = api.createEl('div');
    const taskLbl = api.createEl('label', 'block text-xs font-medium text-slate-300 mb-1', 'Task Type');
    taskLbl.setAttribute('for', 'log-task-select');
    const taskSel = api.createEl(
      'select',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100'
    );
    taskSel.id = 'log-task-select';
    api.TASK_TYPES.forEach((tt) => {
      const opt = api.createEl('option', '', api.TASK_TYPE_LABELS[tt] || tt);
      opt.value = tt;
      if (tt === draftTaskType) opt.selected = true;
      taskSel.appendChild(opt);
    });
    taskWrap.appendChild(taskLbl);
    taskWrap.appendChild(taskSel);

    const initialPool = api.findPool(draftPoolId);
    const isInitialReq = Boolean(initialPool && initialPool.quotaUnit === 'requests');
    const tokWrap = api.createEl('div');
    const tokLbl = api.createEl(
      'label',
      'block text-xs font-medium text-slate-300 mb-1',
      isInitialReq ? 'Requests' : 'Estimated Tokens / Units'
    );
    tokLbl.setAttribute('for', 'log-tokens-input');
    const tokInput = api.createEl(
      'input',
      'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100 tabular-nums font-mono'
    );
    tokInput.id = 'log-tokens-input';
    tokInput.type = 'number';
    tokInput.min = '0';
    tokInput.step = '1';
    tokInput.value = isInitialReq ? '1' : String(estimateTokens(draftPrompt).estimate || 0);
    tokWrap.appendChild(tokLbl);
    tokWrap.appendChild(tokInput);

    controls.appendChild(poolWrap);
    controls.appendChild(taskWrap);
    controls.appendChild(tokWrap);
    formCard.appendChild(controls);

    // Note + submit row
    const bottomRow = api.createEl('div', 'flex flex-col sm:flex-row gap-3');
    const noteInput = api.createEl(
      'input',
      'flex-1 min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100 placeholder:text-slate-500'
    );
    noteInput.id = 'log-note-input';
    noteInput.type = 'text';
    noteInput.maxLength = 300;
    noteInput.placeholder = 'Short note (e.g. refactor function X)';
    noteInput.value = draftNote;

    const submitBtn = api.createEl(
      'button',
      'min-h-[44px] px-5 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold transition-colors whitespace-nowrap shrink-0',
      'Log Usage'
    );
    submitBtn.type = 'submit';
    if (state.pools.length === 0) {
      submitBtn.disabled = true;
      submitBtn.classList.add('opacity-40', 'cursor-not-allowed');
    }

    bottomRow.appendChild(noteInput);
    bottomRow.appendChild(submitBtn);
    formCard.appendChild(bottomRow);

    if (state.pools.length === 0) {
      const linkRow = api.createEl('div', 'text-xs text-amber-300 flex items-center gap-2');
      linkRow.appendChild(api.createEl('span', '', 'Add an account before logging usage.'));
      const goBtn = api.createEl('button', 'min-h-[44px] px-2 underline font-semibold hover:text-amber-200 inline-flex items-center', 'Go to Accounts');
      goBtn.type = 'button';
      goBtn.addEventListener('click', () => api.switchTab('pools'));
      linkRow.appendChild(goBtn);
      formCard.appendChild(linkRow);
    }

    // Estimator live update helper
    function updateEstimator() {
      const est = estimateTokens(promptInput.value);
      estBadge.textContent =
        est.chars > 0 ? `~${est.estimate} tokens (${est.min}–${est.max} · ${est.chars} chars)` : '0 tokens';
    }
    updateEstimator();

    function syncUnitField() {
      const selected = api.findPool(poolSel.value);
      const isReq = Boolean(selected && selected.quotaUnit === 'requests');
      tokLbl.textContent = isReq ? 'Requests' : 'Estimated Tokens / Units';
      tokInput.value = isReq ? '1' : String(estimateTokens(promptInput.value).estimate || 0);
    }

    promptInput.addEventListener('input', () => {
      draftPrompt = promptInput.value;
      const selected = api.findPool(poolSel.value);
      if (!selected || selected.quotaUnit !== 'requests') {
        const est = estimateTokens(draftPrompt);
        tokInput.value = String(est.estimate);
      }
      updateEstimator();
    });
    poolSel.addEventListener('change', () => {
      draftPoolId = poolSel.value;
      syncUnitField();
    });
    taskSel.addEventListener('change', () => {
      draftTaskType = taskSel.value;
    });
    noteInput.addEventListener('input', () => {
      draftNote = noteInput.value;
    });

    formCard.addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.pools.length === 0) return;
      const inputVal = Math.max(0, Math.round(Number(tokInput.value) || 0));
      if (inputVal <= 0) {
        api.showToast('Enter at least 1 token/unit to log', 'warning');
        tokInput.focus();
        return;
      }
      const pool = api.findPool(poolSel.value);
      const isReq = Boolean(pool && pool.quotaUnit === 'requests');
      const entry = recordUsage(
        isReq
          ? {
              poolId: poolSel.value,
              taskType: taskSel.value,
              tokensEstimated: estimateTokens(promptInput.value).estimate,
              units: inputVal,
              note: noteInput.value,
            }
          : {
              poolId: poolSel.value,
              taskType: taskSel.value,
              tokensEstimated: inputVal,
              note: noteInput.value,
            }
      );
      const loggedAmount = typeof entry.units === 'number' ? entry.units : entry.tokensEstimated;
      const unitLabel = isReq
        ? (loggedAmount === 1 ? 'request' : 'requests')
        : (loggedAmount === 1 ? 'token' : 'tokens');
      draftPrompt = '';
      draftNote = '';
      visibleCount = PAGE_SIZE;
      api.notifyDataChanged();
      api.showToast(
        `Logged ${typeof api.formatNumber === 'function' ? api.formatNumber(loggedAmount) : loggedAmount} ${unitLabel} to ${pool ? pool.label : 'account'}`,
        'success'
      );
    });

    view.appendChild(formCard);

    // Inline SVG usage chart (Daily/Weekly, Tokens/Requests, strictly separated)
    const chartHost = api.createEl('div');
    chartHost.id = 'log-chart-host';
    view.appendChild(chartHost);
    if (window.UsageChartModule && typeof window.UsageChartModule.render === 'function') {
      window.UsageChartModule.render(chartHost, state.usageLog);
    }

    // Filter bar for log history
    const filterRow = api.createEl('div', 'mb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5');
    const filteredLogs = getFilteredLogs();
    filterRow.appendChild(
      api.createEl(
        'h3',
        'text-sm font-semibold text-slate-200 tabular-nums',
        `History (${filteredLogs.length} ${filteredLogs.length === 1 ? 'entry' : 'entries'})`
      )
    );

    const filters = api.createEl('div', 'flex flex-wrap items-center gap-2');

    const fPool = api.createEl(
      'select',
      'min-h-[40px] rounded-lg bg-surface border border-borderSubtle px-2.5 text-xs text-slate-200'
    );
    fPool.setAttribute('aria-label', 'Filter logs by account');
    const allPoolOpt = api.createEl('option', '', 'All accounts');
    allPoolOpt.value = 'all';
    fPool.appendChild(allPoolOpt);
    state.pools.forEach((p) => {
      const opt = api.createEl('option', '', p.label);
      opt.value = p.id;
      if (p.id === filterPoolId) opt.selected = true;
      fPool.appendChild(opt);
    });
    fPool.addEventListener('change', () => {
      filterPoolId = fPool.value;
      visibleCount = PAGE_SIZE;
      render();
    });

    const fTask = api.createEl(
      'select',
      'min-h-[40px] rounded-lg bg-surface border border-borderSubtle px-2.5 text-xs text-slate-200'
    );
    fTask.setAttribute('aria-label', 'Filter logs by task type');
    const allTaskOpt = api.createEl('option', '', 'All tasks');
    allTaskOpt.value = 'all';
    fTask.appendChild(allTaskOpt);
    api.TASK_TYPES.forEach((tt) => {
      const opt = api.createEl('option', '', api.TASK_TYPE_LABELS[tt] || tt);
      opt.value = tt;
      if (tt === filterTaskType) opt.selected = true;
      fTask.appendChild(opt);
    });
    fTask.addEventListener('change', () => {
      filterTaskType = fTask.value;
      visibleCount = PAGE_SIZE;
      render();
    });

    const fRange = api.createEl(
      'select',
      'min-h-[40px] rounded-lg bg-surface border border-borderSubtle px-2.5 text-xs text-slate-200'
    );
    fRange.setAttribute('aria-label', 'Filter logs by date range');
    [
      ['all', 'All time'],
      ['24h', 'Last 24h'],
      ['7d', 'Last 7d'],
      ['30d', 'Last 30d'],
    ].forEach(([val, txt]) => {
      const opt = api.createEl('option', '', txt);
      opt.value = val;
      if (val === filterRange) opt.selected = true;
      fRange.appendChild(opt);
    });
    fRange.addEventListener('change', () => {
      filterRange = fRange.value;
      visibleCount = PAGE_SIZE;
      render();
    });

    filters.appendChild(fPool);
    filters.appendChild(fTask);
    filters.appendChild(fRange);
    filterRow.appendChild(filters);
    view.appendChild(filterRow);

    // Log list (capped to visibleCount, default 100, with Load More)
    if (filteredLogs.length === 0) {
      const empty = api.createEl(
        'div',
        'py-10 px-6 rounded-xl border border-dashed border-borderSubtle bg-surface/50 text-center space-y-4'
      );
      empty.appendChild(
        api.createEl(
          'p',
          'text-sm text-slate-300',
          state.usageLog.length === 0
            ? 'No usage logged. Paste text to estimate tokens and log.'
            : 'No log entries match your active filters.'
        )
      );
      if (state.usageLog.length === 0) {
        const estCta = api.createEl(
          'button',
          'min-h-[44px] px-5 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold transition-colors',
          'Open Token Estimator'
        );
        estCta.type = 'button';
        estCta.addEventListener('click', () => {
          const inp = api.$('log-prompt-input');
          if (inp) {
            inp.scrollIntoView({ behavior: 'auto', block: 'center' });
            inp.focus();
          }
        });
        empty.appendChild(estCta);
      }
      view.appendChild(empty);
      return;
    }

    const listCard = api.createEl('div', 'rounded-xl bg-surface border border-borderSubtle divide-y divide-borderSubtle overflow-hidden');
    const slice = filteredLogs.slice(0, visibleCount);

    slice.forEach((entry) => {
      const pool = api.findPool(entry.poolId);
      const row = api.createEl('div', 'px-4 py-3 flex items-start justify-between gap-3');

      const info = api.createEl('div', 'min-w-0 flex-1');
      const amountVal = typeof entry.units === 'number' ? entry.units : entry.tokensEstimated;
      const isReqEntry = pool && pool.quotaUnit === 'requests';
      const unitWord = isReqEntry
        ? (amountVal === 1 ? 'request' : 'requests')
        : (amountVal === 1 ? 'token' : 'tokens');
      const formattedAmt = typeof api.formatNumber === 'function'
        ? api.formatNumber(amountVal)
        : Number(amountVal || 0).toLocaleString();
      const timeStr = typeof api.formatDateTime === 'function'
        ? api.formatDateTime(entry.ts)
        : new Date(entry.ts).toLocaleString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          });

      const top = api.createEl('div', 'flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-sm');
      const metaLeft = api.createEl('div', 'flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0');
      metaLeft.appendChild(
        api.createEl('span', 'font-medium text-slate-100 truncate', pool ? pool.label : 'Deleted account')
      );
      const sep1 = api.createEl('span', 'text-slate-600', '·');
      sep1.setAttribute('aria-hidden', 'true');
      metaLeft.appendChild(sep1);
      metaLeft.appendChild(
        api.createEl('span', 'text-xs text-slate-300', api.TASK_TYPE_LABELS[entry.taskType] || entry.taskType)
      );
      if (entry.estimated === true) {
        const sepEst = api.createEl('span', 'text-slate-600', '·');
        sepEst.setAttribute('aria-hidden', 'true');
        metaLeft.appendChild(sepEst);
        metaLeft.appendChild(api.createEl('span', 'text-xs text-amber-300 font-medium', 'Estimated'));
      }
      top.appendChild(metaLeft);
      top.appendChild(
        api.createEl(
          'span',
          'font-mono tabular-nums text-xs font-semibold text-emerald-400 whitespace-nowrap',
          `${formattedAmt} ${unitWord}`
        )
      );
      info.appendChild(top);

      info.appendChild(api.createEl('p', 'text-xs text-slate-400 mt-0.5 tabular-nums', timeStr));
      if (entry.note) {
        info.appendChild(api.createEl('p', 'text-xs text-slate-300 mt-1 break-words', entry.note));
      }

      const delBtn = api.createEl(
        'button',
        'min-h-[44px] px-3 rounded-lg border border-borderSubtle bg-canvas hover:bg-red-500/15 hover:border-red-500/35 text-xs font-medium text-slate-400 hover:text-red-300 transition-colors shrink-0',
        'Delete'
      );
      delBtn.type = 'button';
      delBtn.setAttribute('aria-label', 'Delete log entry');
      delBtn.addEventListener('click', () => {
        const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);
        const st = api.getState();
        const deletedEntry = { ...entry };
        const originalIndex = st.usageLog.findIndex((item) => item.id === entry.id);
        let deductedAmount = 0;
        let deductedPoolId = '';
        let deductedResetAt = null;
        const targetPool = api.findPool(entry.poolId);
        if (targetPool) {
          const sameOrLegacyCycle =
            typeof entry.cycleResetAt !== 'number' || entry.cycleResetAt === targetPool.resetAt;
          if (sameOrLegacyCycle) {
            const deduct = typeof entry.units === 'number' ? entry.units : (entry.tokensEstimated || 0);
            const prevUsed = targetPool.quotaUsed || 0;
            const nextUsed = Math.max(0, prevUsed - deduct);
            deductedAmount = prevUsed - nextUsed;
            deductedPoolId = targetPool.id;
            deductedResetAt = targetPool.resetAt;
            targetPool.quotaUsed = nextUsed;
          }
        }
        st.usageLog = st.usageLog.filter((item) => item.id !== entry.id);
        api.saveState();
        api.notifyDataChanged();

        const msg = t('logDeleted', 'Log entry deleted');
        if (window.UXModule && typeof window.UXModule.showUndoToast === 'function') {
          window.UXModule.showUndoToast(msg, () => {
            const freshState = api.getState();
            if (!Array.isArray(freshState.usageLog)) freshState.usageLog = [];
            if (freshState.usageLog.some((item) => item.id === deletedEntry.id)) return;
            const insertAt = originalIndex >= 0 ? Math.min(originalIndex, freshState.usageLog.length) : 0;
            freshState.usageLog.splice(insertAt, 0, deletedEntry);
            if (deductedAmount > 0 && deductedPoolId) {
              const freshPool = api.findPool(deductedPoolId);
              if (freshPool && freshPool.resetAt === deductedResetAt) {
                freshPool.quotaUsed = (freshPool.quotaUsed || 0) + deductedAmount;
              }
            }
            api.saveState();
            api.notifyDataChanged();
            api.showToast(t('logRestored', 'Log entry restored'), 'success');
          });
        } else {
          api.showToast(msg);
        }
      });

      row.appendChild(info);
      row.appendChild(delBtn);
      listCard.appendChild(row);
    });

    view.appendChild(listCard);

    if (filteredLogs.length > visibleCount) {
      const remaining = filteredLogs.length - visibleCount;
      const loadMoreWrap = api.createEl('div', 'mt-4 flex justify-center');
      const loadMoreBtn = api.createEl(
        'button',
        'min-h-[44px] px-5 rounded-lg border border-borderSubtle bg-surface hover:bg-surfaceHover text-sm font-medium text-slate-200 transition-colors tabular-nums',
        `Load More (${remaining} remaining)`
      );
      loadMoreBtn.type = 'button';
      loadMoreBtn.addEventListener('click', () => {
        visibleCount += PAGE_SIZE;
        render();
      });
      loadMoreWrap.appendChild(loadMoreBtn);
      view.appendChild(loadMoreWrap);
    }
  }

  function init() {
    // No static listeners needed; view renders lazily and binds fresh handlers.
  }

  window.LogModule = {
    init,
    render,
    estimateTokens,
    recordUsage,
    exportCsv,
  };
})();
