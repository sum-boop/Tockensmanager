/**
 * AI Master Dashboard — Role Router Module (roles.js)
 * Manages role separation (prompt_writer | executor | reviewer), default global
 * role fallback chains, per-task overrides, next-available computation, and
 * deleted-pool detection.
 */

(() => {
  'use strict';

  const API = () => window.AIDashboard;

  const ROLE_KEYS = ['prompt_writer', 'executor', 'reviewer'];
  const ROLE_LABELS = {
    prompt_writer: 'Prompt Writer',
    executor: 'Executor',
    reviewer: 'Reviewer',
  };
  const ROLE_DESCRIPTIONS = {
    prompt_writer: 'Shapes prompts, specs, and architecture before execution.',
    executor: 'Writes code, drafts content, or runs heavy implementation.',
    reviewer: 'Audits diffs, finds edge cases, and verifies outputs.',
  };

  let draftRoles = { prompt_writer: [], executor: [], reviewer: [] };
  let initialized = false;

  /* ------------------------------------------------------------------------ */
  /* Pool Availability & Role Resolution                                      */
  /* ------------------------------------------------------------------------ */

  function isPoolAvailable(pool, nowMs = Date.now()) {
    if (!pool) return false;
    const api = API();
    const slot = api.findSlot(pool.slotId);
    if (!slot) return false;
    if (slot.status !== 'ready') {
      // If slot resetAt already passed before tick ran, treat as ready
      if (!(slot.resetAt && slot.resetAt <= nowMs)) return false;
    }
    if (typeof pool.limitedUntil === 'number' && pool.limitedUntil > nowMs) {
      return false;
    }
    if (pool.quotaTotal > 0 && pool.quotaUsed >= pool.quotaTotal) {
      if (!(pool.resetAt && pool.resetAt <= nowMs)) return false;
    }
    return true;
  }

  function getPoolUnavailableReason(pool, nowMs = Date.now()) {
    const api = API();
    if (!pool) return { readyAt: null, label: 'Missing account' };
    const slot = api.findSlot(pool.slotId);
    if (!slot) return { readyAt: null, label: 'No linked AI tool' };

    const accLimited = typeof pool.limitedUntil === 'number' && pool.limitedUntil > nowMs;
    const slotCooling = slot.status !== 'ready' && slot.resetAt && slot.resetAt > nowMs;
    const quotaFull = pool.quotaTotal > 0 && pool.quotaUsed >= pool.quotaTotal;

    if (accLimited) {
      return {
        readyAt: pool.limitedUntil,
        label: `limit hit, ${formatShortDuration(pool.limitedUntil - nowMs)} left`,
      };
    }
    if (slotCooling && quotaFull && pool.resetAt && pool.resetAt > nowMs) {
      const readyAt = Math.max(slot.resetAt, pool.resetAt);
      return {
        readyAt,
        label: `cooldown & full (${formatShortDuration(readyAt - nowMs)})`,
      };
    }
    if (slotCooling) {
      return {
        readyAt: slot.resetAt,
        label: `${slot.status === 'exhausted' ? 'exhausted' : 'cooldown'}, ${formatShortDuration(slot.resetAt - nowMs)} left`,
      };
    }
    if (quotaFull) {
      if (pool.resetAt && pool.resetAt > nowMs) {
        return {
          readyAt: pool.resetAt,
          label: `quota full, resets ${formatShortDuration(pool.resetAt - nowMs)}`,
        };
      }
      return { readyAt: null, label: 'quota full' };
    }
    return { readyAt: null, label: 'ready' };
  }

  function formatShortDuration(ms) {
    const totalMins = Math.max(0, Math.ceil(ms / 60000));
    if (totalMins < 60) return `${totalMins}m`;
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  }

  function formatClockHHMM(epochMs) {
    if (!epochMs) return '';
    return new Date(epochMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  /** Returns the effective ordered pool ID chain for a task + role (override or default). */
  function getEffectiveRoleChain(task, role) {
    const api = API();
    const state = api.getState();
    const taskChain =
      task && task.roleChains && Array.isArray(task.roleChains[role]) ? task.roleChains[role] : [];
    if (taskChain.length > 0) return taskChain;
    const defaultChain =
      state.roles && Array.isArray(state.roles[role]) ? state.roles[role] : [];
    return defaultChain;
  }

  function hasAnyRoleChainConfigured() {
    const state = API().getState();
    if (!state.roles) return false;
    return ROLE_KEYS.some((r) => Array.isArray(state.roles[r]) && state.roles[r].length > 0);
  }

  /** Returns the first available pool in the role chain (excluding optional poolId). */
  function findNextAvailableForRole(task, role, excludePoolId = null, nowMs = Date.now()) {
    const api = API();
    const chain = getEffectiveRoleChain(task, role);
    for (const pid of chain) {
      if (excludePoolId && pid === excludePoolId) continue;
      const pool = api.findPool(pid);
      if (pool && isPoolAvailable(pool, nowMs)) return pool;
    }
    return null;
  }

  /** Returns the earliest-ready unavailable pool in the role chain. */
  function findEarliestForRole(task, role, excludePoolId = null, nowMs = Date.now()) {
    const api = API();
    const chain = getEffectiveRoleChain(task, role);
    let best = null;
    for (const pid of chain) {
      if (excludePoolId && pid === excludePoolId) continue;
      const pool = api.findPool(pid);
      if (!pool) continue;
      if (isPoolAvailable(pool, nowMs)) continue;
      const info = getPoolUnavailableReason(pool, nowMs);
      if (info.readyAt && (!best || info.readyAt < best.readyAt)) {
        best = {
          pool,
          slot: api.findSlot(pool.slotId),
          readyAt: info.readyAt,
          label: info.label,
        };
      }
    }
    return best;
  }

  /** Returns summary objects for all 3 roles on a task for the Role Router bar. */
  function getRoleSummary(task, nowMs = Date.now()) {
    const api = API();
    return ROLE_KEYS.map((role) => {
      const chain = getEffectiveRoleChain(task, role);
      const nextReady = findNextAvailableForRole(task, role, null, nowMs);
      if (nextReady) {
        return {
          role,
          roleLabel: ROLE_LABELS[role],
          chain,
          pool: nextReady,
          slot: api.findSlot(nextReady.slotId),
          ready: true,
          statusText: 'ready',
          readyAt: null,
        };
      }
      const earliest = findEarliestForRole(task, role, null, nowMs);
      if (earliest) {
        return {
          role,
          roleLabel: ROLE_LABELS[role],
          chain,
          pool: earliest.pool,
          slot: earliest.slot,
          ready: false,
          statusText: earliest.label,
          readyAt: earliest.readyAt,
        };
      }
      const firstExisting = chain.map((pid) => api.findPool(pid)).find(Boolean) || null;
      return {
        role,
        roleLabel: ROLE_LABELS[role],
        chain,
        pool: firstExisting,
        slot: firstExisting ? api.findSlot(firstExisting.slotId) : null,
        ready: false,
        statusText: chain.length === 0 ? 'unconfigured' : 'unavailable',
        readyAt: null,
      };
    });
  }

  /** Counts active/paused/waiting tasks currently assigned to or queued for a pool. */
  function getTasksQueuedForPool(poolId) {
    const state = API().getState();
    const tasks = Array.isArray(state.tasks) ? state.tasks : [];
    return tasks.filter((t) => {
      if (t.status === 'complete') return false;
      if (t.currentPoolId === poolId) return true;
      const chain = getEffectiveRoleChain(t, t.currentRole || 'executor');
      return chain.includes(poolId);
    });
  }

  /** Returns true if a task references a pool ID that no longer exists. */
  function getMissingPoolReferences(task) {
    const api = API();
    const missing = [];
    if (task.currentPoolId && !api.findPool(task.currentPoolId)) {
      missing.push(task.currentPoolId);
    }
    if (task.roleChains && typeof task.roleChains === 'object') {
      ROLE_KEYS.forEach((role) => {
        const list = Array.isArray(task.roleChains[role]) ? task.roleChains[role] : [];
        list.forEach((pid) => {
          if (pid && !api.findPool(pid) && !missing.includes(pid)) {
            missing.push(pid);
          }
        });
      });
    }
    return missing;
  }

  /* ------------------------------------------------------------------------ */
  /* Default Roles Configuration Modal                                        */
  /* ------------------------------------------------------------------------ */

  function openDefaultRolesModal() {
    const api = API();
    const state = api.getState();
    draftRoles = {
      prompt_writer: Array.isArray(state.roles.prompt_writer)
        ? state.roles.prompt_writer.filter((pid) => Boolean(api.findPool(pid)))
        : [],
      executor: Array.isArray(state.roles.executor)
        ? state.roles.executor.filter((pid) => Boolean(api.findPool(pid)))
        : [],
      reviewer: Array.isArray(state.roles.reviewer)
        ? state.roles.reviewer.filter((pid) => Boolean(api.findPool(pid)))
        : [],
    };
    renderDefaultRolesBody();
    api.openModal('modal-roles');
  }

  function renderDefaultRolesBody() {
    const api = API();
    const state = api.getState();
    const container = api.$('roles-form-fields');
    if (!container) return;
    container.innerHTML = '';

    if (state.pools.length === 0) {
      const box = api.createEl(
        'div',
        'py-8 px-4 rounded-xl border border-dashed border-borderSubtle text-center text-sm text-slate-400 space-y-3'
      );
      box.appendChild(
        api.createEl('p', '', 'Create accounts in the Accounts tab first, then assign default role chains here.')
      );
      const goBtn = api.createEl(
        'button',
        'min-h-[44px] px-4 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold transition-colors',
        'Go to Accounts'
      );
      goBtn.type = 'button';
      goBtn.addEventListener('click', () => {
        api.closeModal('modal-roles');
        api.switchTab('pools');
      });
      box.appendChild(goBtn);
      container.appendChild(box);
      return;
    }

    const tipRow = api.createEl('div', 'flex items-center justify-between gap-2 text-xs text-slate-400');
    tipRow.appendChild(api.createEl('span', '', 'Ordered fallback accounts tried top-to-bottom per role.'));
    if (window.HelpModule && typeof window.HelpModule.createTooltipButton === 'function') {
      tipRow.appendChild(
        window.HelpModule.createTooltipButton(
          'role_chain',
          'Ordered backup accounts tried in sequence when an AI hits its limit in Prompt Writer, Executor, or Reviewer.'
        )
      );
    }
    container.appendChild(tipRow);

    ROLE_KEYS.forEach((role) => {
      const section = api.createEl('div', 'rounded-xl bg-canvas border border-borderSubtle p-3.5 space-y-2.5');
      const head = api.createEl('div');
      head.appendChild(api.createEl('h3', 'text-sm font-semibold text-slate-100', ROLE_LABELS[role]));
      head.appendChild(api.createEl('p', 'text-xs text-slate-400 mt-0.5', ROLE_DESCRIPTIONS[role]));
      section.appendChild(head);

      const list = draftRoles[role];
      if (list.length === 0) {
        section.appendChild(
          api.createEl('p', 'text-xs text-slate-500 italic', 'No accounts assigned yet — pick one below.')
        );
      } else {
        const rows = api.createEl('div', 'space-y-1.5');
        list.forEach((pid, idx) => {
          const pool = api.findPool(pid);
          if (!pool) return;
          const slot = api.findSlot(pool.slotId);
          const row = api.createEl(
            'div',
            'px-3 py-1.5 rounded-lg bg-surface border border-borderSubtle flex items-center justify-between gap-2'
          );
          if (window.UXModule && typeof window.UXModule.bindReorderable === 'function' && list.length > 1) {
            window.UXModule.bindReorderable(row, idx, `role-${role}`, (from, to) => {
              const [moved] = list.splice(from, 1);
              list.splice(to, 0, moved);
              renderDefaultRolesBody();
            });
          }
          const leftWrap = api.createEl('div', 'flex items-center gap-1.5 min-w-0');
          if (list.length > 1) {
            const handle = api.createEl('span', 'dnd-handle', '⋮⋮');
            handle.setAttribute('aria-hidden', 'true');
            leftWrap.appendChild(handle);
          }
          leftWrap.appendChild(
            api.createEl('span', 'text-xs font-medium text-slate-100 truncate', `${idx + 1}. ${slot ? `${slot.emoji} ` : ''}${pool.label}`)
          );
          row.appendChild(leftWrap);
          const btns = api.createEl('div', 'flex items-center gap-1 shrink-0');

          const up = api.createEl(
            'button',
            'min-h-[44px] min-w-[44px] rounded bg-canvas border border-borderSubtle text-slate-300 text-xs disabled:opacity-30',
            '↑'
          );
          up.type = 'button';
          up.setAttribute('aria-label', `Move ${pool.label} up in ${ROLE_LABELS[role]}`);
          up.disabled = idx === 0;
          up.addEventListener('click', () => {
            const tmp = list[idx - 1];
            list[idx - 1] = list[idx];
            list[idx] = tmp;
            renderDefaultRolesBody();
          });

          const down = api.createEl(
            'button',
            'min-h-[44px] min-w-[44px] rounded bg-canvas border border-borderSubtle text-slate-300 text-xs disabled:opacity-30',
            '↓'
          );
          down.type = 'button';
          down.setAttribute('aria-label', `Move ${pool.label} down in ${ROLE_LABELS[role]}`);
          down.disabled = idx === list.length - 1;
          down.addEventListener('click', () => {
            const tmp = list[idx + 1];
            list[idx + 1] = list[idx];
            list[idx] = tmp;
            renderDefaultRolesBody();
          });

          const rm = api.createEl(
            'button',
            'ds-btn ds-btn-destructive ds-btn-icon'
          );
          if (api.createIcon) {
            rm.appendChild(api.createIcon('i-x', 'ds-icon-sm'));
          } else {
            rm.textContent = 'Remove';
          }
          rm.type = 'button';
          rm.setAttribute('aria-label', `Remove ${pool.label} from ${ROLE_LABELS[role]}`);
          rm.addEventListener('click', () => {
            list.splice(idx, 1);
            renderDefaultRolesBody();
          });

          btns.appendChild(up);
          btns.appendChild(down);
          btns.appendChild(rm);
          row.appendChild(btns);
          rows.appendChild(row);
        });
        section.appendChild(rows);
      }

      const available = state.pools.filter((p) => !list.includes(p.id));
      if (available.length > 0) {
        const addRow = api.createEl('div', 'flex gap-2');
        const sel = api.createEl(
          'select',
          'flex-1 min-h-[40px] rounded-lg bg-surface border border-borderSubtle px-2.5 text-xs text-slate-100'
        );
        available.forEach((p) => {
          const slot = api.findSlot(p.slotId);
          const opt = api.createEl('option', '', `${slot ? `${slot.emoji} ` : ''}${p.label}`);
          opt.value = p.id;
          sel.appendChild(opt);
        });
        const addBtn = api.createEl(
          'button',
          'min-h-[40px] px-3 rounded-lg border border-borderSubtle bg-surface hover:bg-surfaceHover text-xs font-medium text-emerald-300 whitespace-nowrap shrink-0',
          '+ Add'
        );
        addBtn.type = 'button';
        addBtn.addEventListener('click', () => {
          if (!sel.value) return;
          list.push(sel.value);
          renderDefaultRolesBody();
        });
        addRow.appendChild(sel);
        addRow.appendChild(addBtn);
        section.appendChild(addRow);
      }

      container.appendChild(section);
    });
  }

  function handleSaveDefaultRoles(e) {
    e.preventDefault();
    const api = API();
    const state = api.getState();
    state.roles = {
      prompt_writer: [...draftRoles.prompt_writer],
      executor: [...draftRoles.executor],
      reviewer: [...draftRoles.reviewer],
    };
    api.saveState();
    api.closeModal('modal-roles');
    api.notifyDataChanged();
    api.showToast('Default role chains saved', 'success');
  }

  function init() {
    if (initialized) return;
    initialized = true;
    const form = API().$('form-roles');
    if (form) {
      form.addEventListener('submit', handleSaveDefaultRoles);
    }
  }

  window.RolesModule = {
    ROLE_KEYS,
    ROLE_LABELS,
    ROLE_DESCRIPTIONS,
    init,
    isPoolAvailable,
    getPoolUnavailableReason,
    formatShortDuration,
    formatClockHHMM,
    getEffectiveRoleChain,
    hasAnyRoleChainConfigured,
    findNextAvailableForRole,
    findEarliestForRole,
    getRoleSummary,
    getTasksQueuedForPool,
    getMissingPoolReferences,
    openDefaultRolesModal,
  };
})();
