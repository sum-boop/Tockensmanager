/**
 * AI Master Dashboard — Window Radar Module (radar.js)
 * Ranks all quota pools by urgency to use before reset, boosts pools that have
 * queued workflow tasks, renders both the Radar tab and compact Tasks widget,
 * and drives the top-of-app closing-window alert banner.
 */

(() => {
  'use strict';

  const API = () => window.AIDashboard;
  const Roles = () => window.RolesModule;
  const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);
  const HOUR_MS = 60 * 60 * 1000;

  /* ------------------------------------------------------------------------ */
  /* Urgency Scoring & Recommendations                                        */
  /* ------------------------------------------------------------------------ */

  function getPoolRadarEntries(nowMs = Date.now()) {
    const api = API();
    const roles = Roles();
    const state = api.getState();

    const entries = state.pools.map((pool) => {
      const slot = api.findSlot(pool.slotId);
      const accLimited = typeof pool.limitedUntil === 'number' && pool.limitedUntil > nowMs;
      const isCooling = accLimited || (slot && slot.status !== 'ready' && slot.resetAt && slot.resetAt > nowMs);
      const coolingUntil = accLimited ? pool.limitedUntil : (slot && slot.resetAt ? slot.resetAt : null);
      const quotaFull = pool.quotaTotal > 0 && pool.quotaUsed >= pool.quotaTotal;
      const isUnlimited = !pool.quotaTotal || pool.quotaTotal <= 0;
      const pct = isUnlimited ? 0 : Math.min(100, Math.round((pool.quotaUsed / pool.quotaTotal) * 100));

      const queuedTasks = roles ? roles.getTasksQueuedForPool(pool.id) : [];
      const activeDirectCount = queuedTasks.filter((t) => t.currentPoolId === pool.id).length;
      const taskCount = queuedTasks.length;

      const closesInMs =
        pool.resetAt && pool.resetAt > nowMs ? pool.resetAt - nowMs : null;
      const closeDuration =
        closesInMs !== null && roles ? roles.formatShortDuration(closesInMs) : null;

      // Urgency score: lower score sorts first (most urgent)
      let score;
      if (isCooling || quotaFull) {
        score = 1e14 + (coolingUntil ? coolingUntil - nowMs : 1e12);
      } else {
        const base = closesInMs !== null ? closesInMs : 48 * HOUR_MS;
        // Boost pools with queued tasks so they jump to the top
        const taskBoost = taskCount > 0 ? Math.min(base * 0.6, taskCount * 4 * HOUR_MS) : 0;
        score = base - taskBoost;
      }

      // Urgency color & recommendation chip
      let urgency = 'fresh'; // 'urgent' | 'soon' | 'fresh' | 'cooling'
      let borderClass = 'border-borderSubtle';
      let chipClass = 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30';
      let chipIcon = 'i-check-circle';
      let chipText = '';
      let barClass = 'bg-accent';

      if (isCooling) {
        urgency = 'cooling';
        borderClass = accLimited ? 'border-red-500/35' : 'border-borderSubtle';
        chipClass = accLimited ? 'text-red-300 bg-red-500/10 border-red-500/35' : 'text-slate-300 bg-canvas border-borderSubtle';
        chipIcon = 'i-pause';
        chipText = accLimited
          ? `Limit hit until ${roles ? roles.formatClockHHMM(coolingUntil) : ''}`
          : `Cooldown until ${roles ? roles.formatClockHHMM(coolingUntil) : ''}`;
        barClass = accLimited ? 'bg-red-500' : 'bg-slate-600';
      } else if (quotaFull) {
        urgency = 'cooling';
        borderClass = 'border-red-500/35';
        chipClass = 'text-red-300 bg-red-500/10 border-red-500/35';
        chipIcon = 'i-pause';
        chipText = pool.resetAt && pool.resetAt > nowMs
          ? `Quota full until ${roles ? roles.formatClockHHMM(pool.resetAt) : ''}`
          : 'Quota full';
        barClass = 'bg-red-500';
      } else if (closesInMs !== null && closesInMs < HOUR_MS && taskCount > 0) {
        urgency = 'urgent';
        borderClass = 'border-red-500/45';
        chipClass = 'text-red-200 bg-red-500/15 border-red-500/45';
        chipIcon = 'i-flame';
        chipText = `USE NOW — ${taskCount} ${taskCount === 1 ? 'task' : 'tasks'} queued, closes in ${closeDuration}`;
        barClass = 'bg-red-500';
      } else if (closesInMs !== null && closesInMs < HOUR_MS) {
        urgency = 'urgent';
        borderClass = 'border-red-500/35';
        chipClass = 'text-red-300 bg-red-500/10 border-red-500/35';
        chipIcon = 'i-alert';
        chipText = 'Closing soon — no tasks queued';
        barClass = 'bg-red-500';
      } else if (closesInMs !== null && closesInMs < 3 * HOUR_MS && taskCount > 0) {
        urgency = 'soon';
        borderClass = 'border-amber-500/45';
        chipClass = 'text-amber-200 bg-amber-500/15 border-amber-500/45';
        chipIcon = 'i-flame';
        chipText = `USE NOW — ${taskCount} ${taskCount === 1 ? 'task' : 'tasks'} queued, closes in ${closeDuration}`;
        barClass = 'bg-amber-500';
      } else if (closesInMs !== null && closesInMs < 3 * HOUR_MS) {
        urgency = 'soon';
        borderClass = 'border-amber-500/35';
        chipClass = 'text-amber-300 bg-amber-500/10 border-amber-500/35';
        chipIcon = 'i-alert';
        chipText = 'Closing soon — no tasks queued';
        barClass = 'bg-amber-500';
      } else {
        urgency = 'fresh';
        borderClass = taskCount > 0 ? 'border-emerald-500/35' : 'border-borderSubtle';
        chipClass = 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30';
        chipIcon = 'i-check-circle';
        chipText = closeDuration
          ? `Fresh — ${closeDuration} left`
          : 'Ready — no reset timer';
        barClass = pct > 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-500' : 'bg-slate-400';
      }

      return {
        pool,
        slot,
        isCooling,
        quotaFull,
        isUnlimited,
        pct,
        queuedTasks,
        activeDirectCount,
        taskCount,
        closesInMs,
        closeDuration,
        score,
        urgency,
        borderClass,
        chipClass,
        chipIcon,
        chipText,
        barClass,
      };
    });

    entries.sort((a, b) => a.score - b.score);
    return entries;
  }

  /* ------------------------------------------------------------------------ */
  /* Top-of-App Closing Window Alert Banner                                   */
  /* ------------------------------------------------------------------------ */

  function updateAlertBanner(nowMs = Date.now()) {
    const api = API();
    const banner = api.$('window-alert-banner');
    if (!banner) return;

    const state = api.getState();
    const cfg = state.windowAlerts || { enabled: true, warnMinutesBefore: 60 };
    if (!cfg.enabled) {
      api.hideEl(banner);
      return;
    }

    const warnMs = Math.max(5, Number(cfg.warnMinutesBefore) || 60) * 60 * 1000;
    const entries = getPoolRadarEntries(nowMs);
    const urgent = entries.find(
      (e) =>
        !e.isCooling &&
        !e.quotaFull &&
        e.taskCount > 0 &&
        e.closesInMs !== null &&
        e.closesInMs <= warnMs
    );

    if (!urgent) {
      api.hideEl(banner);
      return;
    }

    const textEl = api.$('window-alert-text');
    if (textEl) {
      textEl.textContent = `${urgent.pool.label} closes in ${urgent.closeDuration} — ${urgent.taskCount} ${urgent.taskCount === 1 ? 'task' : 'tasks'} queued. Switch now?`;
    }
    api.showEl(banner);
  }

  /* ------------------------------------------------------------------------ */
  /* Row Builder (shared by full tab & compact Tasks widget)                  */
  /* ------------------------------------------------------------------------ */

  function buildRadarRow(entry, compact = false) {
    const api = API();
    const { pool, slot, isUnlimited, pct, taskCount, closeDuration, isCooling, borderClass, chipClass, chipText, barClass } = entry;

    const row = api.createEl(
      'div',
      `rounded-xl bg-surface border ${borderClass} ${compact ? 'p-3' : 'p-4'} flex flex-col gap-2`
    );

    const top = api.createEl('div', 'flex items-center justify-between gap-2');
    const nameWrap = api.createEl('div', 'flex items-center gap-2 min-w-0');
    if (slot) {
      const em = api.createEl('span', compact ? 'text-base leading-none shrink-0' : 'text-lg leading-none shrink-0', slot.emoji);
      em.setAttribute('aria-hidden', 'true');
      nameWrap.appendChild(em);
    }
    nameWrap.appendChild(
      api.createEl('span', `${compact ? 'text-sm' : 'text-base'} font-semibold text-slate-100 truncate`, pool.label)
    );
    if (taskCount > 0) {
      nameWrap.appendChild(
        api.createEl(
          'span',
          'px-2 py-0.5 rounded-md bg-canvas border border-borderSubtle text-xs font-medium text-amber-300 whitespace-nowrap shrink-0 tabular-nums',
          `${taskCount} ${taskCount === 1 ? 'task' : 'tasks'} queued`
        )
      );
    }
    top.appendChild(nameWrap);

    const closeLabel = isCooling
      ? 'Cooling'
      : closeDuration
        ? `Closes in ${closeDuration}`
        : 'No expiry';
    const closeColor =
      entry.urgency === 'urgent'
        ? 'text-red-400'
        : entry.urgency === 'soon'
          ? 'text-amber-400'
          : isCooling
            ? 'text-slate-400'
            : 'text-emerald-400';
    top.appendChild(
      api.createEl('span', `text-xs font-mono tabular-nums whitespace-nowrap shrink-0 ${closeColor}`, closeLabel)
    );
    row.appendChild(top);

    // Recommendation chip
    const chipRow = api.createEl('div', 'flex flex-wrap items-center justify-between gap-2');
    const chip = api.createEl('span', `inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium ${chipClass}`);
    if (api.createIcon && entry.chipIcon) chip.appendChild(api.createIcon(entry.chipIcon, 'ds-icon-sm'));
    chip.appendChild(document.createTextNode(chipText));
    chipRow.appendChild(chip);

    if (!compact && slot && !isCooling && !entry.quotaFull) {
      const openBtn = api.createEl(
        'button',
        'min-h-[38px] px-3 rounded-lg border border-borderSubtle bg-canvas hover:bg-surfaceHover text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0',
        'Open Tool'
      );
      openBtn.type = 'button';
      openBtn.addEventListener('click', () => api.openToolUrl(slot));
      chipRow.appendChild(openBtn);
    }
    row.appendChild(chipRow);

    // Quota used progress bar
    if (!isUnlimited) {
      const qWrap = api.createEl('div', 'space-y-1');
      qWrap.appendChild(
        api.createEl(
          'div',
          'flex justify-between text-xs text-slate-400 tabular-nums',
          null
        )
      );
      const fmtNum = api.formatNumber || api.formatCompactNumber;
      const unitWord = pool.quotaUnit === 'requests' ? 'requests' : 'tokens';
      const qMeta = qWrap.firstChild;
      const tierWord = pct > 90 ? 'Almost full' : pct >= 70 ? 'Warning' : 'OK';
      qMeta.appendChild(api.createEl('span', '', `${tierWord} · ${pct}% used`));
      qMeta.appendChild(
        api.createEl(
          'span',
          'font-mono',
          `${fmtNum(pool.quotaUsed)} / ${fmtNum(pool.quotaTotal)} ${unitWord}`
        )
      );
      const track = api.createEl('div', 'h-1.5 rounded-full bg-canvas overflow-hidden');
      const fill = api.createEl('div', `h-full rounded-full transition-[width] duration-300 ${barClass}`);
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      qWrap.appendChild(track);
      row.appendChild(qWrap);
    } else if (!compact) {
      row.appendChild(
        api.createEl(
          'p',
          'text-xs text-slate-400 tabular-nums',
          `Unlimited quota · ${api.formatCompactNumber(pool.quotaUsed)} used`
        )
      );
    }

    return row;
  }

  /* ------------------------------------------------------------------------ */
  /* Compact Widget (embedded at top of Tasks tab)                            */
  /* ------------------------------------------------------------------------ */

  function renderCompactWidget(container) {
    if (!container) return;
    const api = API();
    const state = api.getState();
    container.innerHTML = '';

    if (state.pools.length === 0) return;

    const entries = getPoolRadarEntries(Date.now());
    const topEntries = entries.slice(0, 3);

    const wrap = api.createEl('section', 'mb-5');
    const head = api.createEl('div', 'flex items-center justify-between gap-2 mb-2.5');
    head.appendChild(api.createEl('h3', 'text-sm font-semibold text-slate-200', t('expiringTitle', 'Expiring')));
    const viewAll = api.createEl(
      'button',
      'min-h-[44px] px-2 text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors whitespace-nowrap',
      `View all (${entries.length})`
    );
    viewAll.type = 'button';
    viewAll.addEventListener('click', () => api.switchTab('radar'));
    head.appendChild(viewAll);
    wrap.appendChild(head);

    const grid = api.createEl('div', 'grid grid-cols-1 md:grid-cols-3 gap-2.5');
    topEntries.forEach((entry) => grid.appendChild(buildRadarRow(entry, true)));
    wrap.appendChild(grid);
    container.appendChild(wrap);
  }

  /* ------------------------------------------------------------------------ */
  /* Full Radar Tab                                                           */
  /* ------------------------------------------------------------------------ */

  function render() {
    const api = API();
    const view = api.$('view-radar');
    if (!view) return;

    const state = api.getState();
    const nowMs = Date.now();
    view.innerHTML = '';

    if (window.RouterModule && typeof window.RouterModule.buildSubNav === 'function') {
      view.appendChild(window.RouterModule.buildSubNav('radar'));
    }

    const head = api.createEl('div', 'mb-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3');
    const titleWrap = api.createEl('div');
    titleWrap.appendChild(api.createEl('h2', 'text-xl font-semibold text-slate-100', t('expiringTitle', 'Expiring')));
    titleWrap.appendChild(
      api.createEl(
        'p',
        'text-sm text-slate-400 mt-0.5',
        t('expiringSubtitle', 'Accounts sorted by how soon their free window resets.')
      )
    );
    head.appendChild(titleWrap);

    const tasksBtn = api.createEl(
      'button',
      'min-h-[44px] px-4 rounded-lg border border-borderSubtle bg-surface hover:bg-surfaceHover text-sm font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto',
      t('openTasks', 'Open Tasks')
    );
    tasksBtn.type = 'button';
    tasksBtn.addEventListener('click', () => api.switchTab('tasks'));
    head.appendChild(tasksBtn);
    view.appendChild(head);

    // Alert threshold summary
    const cfg = state.windowAlerts || { enabled: true, warnMinutesBefore: 60 };
    const infoBar = api.createEl(
      'div',
      'mb-4 px-4 py-2.5 rounded-xl bg-surface border border-borderSubtle flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300'
    );
    infoBar.appendChild(
      api.createEl(
        'span',
        '',
        cfg.enabled
          ? `Window alerts active · warns ${cfg.warnMinutesBefore}m before close when tasks are queued`
          : 'Window alerts paused in Settings'
      )
    );
    const tuneBtn = api.createEl('button', 'text-emerald-400 hover:text-emerald-300 font-medium underline', 'Adjust in Settings');
    tuneBtn.type = 'button';
    tuneBtn.addEventListener('click', () => api.switchTab('settings'));
    infoBar.appendChild(tuneBtn);
    view.appendChild(infoBar);

    if (state.pools.length === 0) {
      const empty = api.createEl(
        'div',
        'py-14 px-6 rounded-xl border border-dashed border-borderSubtle bg-surface/50 text-center'
      );
      empty.appendChild(api.createEl('p', 'text-base font-semibold text-slate-200', 'No accounts to track yet'));
      empty.appendChild(
        api.createEl('p', 'mt-1.5 text-sm text-slate-400', 'Add accounts so Window Radar can show expiring time windows.')
      );
      const goBtn = api.createEl(
        'button',
        'mt-5 min-h-[44px] px-5 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold transition-colors',
        'Add First Account'
      );
      goBtn.type = 'button';
      goBtn.addEventListener('click', () => api.switchTab('pools'));
      empty.appendChild(goBtn);
      view.appendChild(empty);
      return;
    }

    const entries = getPoolRadarEntries(nowMs);
    const list = api.createEl('div', 'space-y-3');
    entries.forEach((entry) => list.appendChild(buildRadarRow(entry, false)));
    view.appendChild(list);

    updateAlertBanner(nowMs);
  }

  function init() {
    updateAlertBanner();
  }

  window.RadarModule = {
    init,
    render,
    renderCompactWidget,
    getPoolRadarEntries,
    updateAlertBanner,
  };
})();
