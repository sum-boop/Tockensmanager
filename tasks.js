/**
 * AI Master Dashboard — Workflow Tasks Module (tasks.js)
 * Solves context loss and waiting when switching between AI tools:
 *  - Task Workspace (list, filter, create, edit, delete, complete)
 *  - Task Detail View (goal, role router bar, debounced context, files, sub-prompts)
 *  - Handoff Prompt Generator (structured template, per-pool overrides, Copy + Open AI)
 *  - Smart Switching when a slot hits limit (flags active tasks & suggests fallback)
 *  - Global "Now Working On" pill + quick task switcher (auto-checkpoints)
 *  - Checkpoints (auto + manual + restore with confirm) & paginated history timeline
 */

(() => {
  'use strict';

  const API = () => window.AIDashboard;
  const Roles = () => window.RolesModule;
  const Radar = () => window.RadarModule;
  const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);

  const WORKFLOW_TASK_TYPES = ['coding', 'writing', 'reasoning', 'review', 'prompt'];
  const WORKFLOW_TYPE_LABELS = {
    coding: 'Coding',
    writing: 'Writing',
    reasoning: 'Reasoning',
    review: 'Review',
    prompt: 'Prompting',
  };
  const STATUS_META = {
    active: { label: 'Active', cls: 'text-emerald-400 border-emerald-500/35 bg-emerald-500/10' },
    paused: { label: 'Paused', cls: 'text-amber-300 border-amber-500/35 bg-amber-500/10' },
    waiting: { label: 'Waiting', cls: 'text-sky-300 border-sky-500/35 bg-sky-500/10' },
    blocked: { label: 'Blocked', cls: 'text-red-300 border-red-500/35 bg-red-500/10' },
    complete: { label: 'Complete', cls: 'text-slate-400 border-borderSubtle bg-canvas' },
  };
  const HISTORY_PAGE_SIZE = 100;

  let taskFilter = 'active'; // 'active' | 'attention' | 'complete' | 'all'
  let taskSearch = '';
  let taskSearchTimer = null;
  let taskTypeFilter = 'all';
  let taskRoleFilter = 'all';
  let openTaskId = null; // null = list view, string = detail view
  let editingTaskId = null;
  let draftRoleOverrides = { prompt_writer: [], executor: [], reviewer: [] };
  let historyVisibleCount = HISTORY_PAGE_SIZE;
  let handoffContext = null; // { taskId, targetPoolId, targetRole, promptText }
  let responseTaskId = null;
  let checkpointTaskId = null;
  let autosaveTimer = null;
  let initialized = false;

  function makeInlineTitleEdit(el, task) {
    el.classList.add('inline-editable');
    el.setAttribute('title', 'Tap to rename task');
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'inline-edit-input';
      input.setAttribute('aria-label', 'Edit task title');
      input.maxLength = 80;
      input.value = task.title;
      el.replaceWith(input);
      input.focus();
      input.select();

      let done = false;
      const finish = (commit) => {
        if (done) return;
        done = true;
        const nextVal = input.value.trim();
        if (commit && nextVal && nextVal !== task.title) {
          task.title = nextVal.slice(0, 80);
          task.updatedAt = Date.now();
          API().saveState();
          API().showToast('Task renamed', 'success');
        }
        API().notifyDataChanged();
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

  /* ------------------------------------------------------------------------ */
  /* Helpers                                                                  */
  /* ------------------------------------------------------------------------ */

  function findTask(taskId) {
    const state = API().getState();
    return (state.tasks || []).find((t) => t.id === taskId) || null;
  }

  function formatRelativeTime(ts) {
    if (!ts) return 'just now';
    const diffMs = Math.max(0, Date.now() - ts);
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    return `${days}d ago`;
  }

  function formatShortTime(ts) {
    if (!ts) return '';
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function mapWorkflowTypeToPoolTaskType(wfType) {
    if (wfType === 'coding' || wfType === 'writing' || wfType === 'reasoning') return wfType;
    if (wfType === 'review') return 'reasoning';
    return 'fast_chat';
  }

  function getPoolDisplayName(poolId) {
    const api = API();
    if (!poolId) return 'Unassigned';
    const pool = api.findPool(poolId);
    if (!pool) return 'Deleted account';
    const slot = api.findSlot(pool.slotId);
    return `${slot ? `${slot.emoji} ` : ''}${pool.label}`;
  }

  function getShortPoolName(poolId) {
    const api = API();
    if (!poolId) return 'AI';
    const pool = api.findPool(poolId);
    if (!pool) return 'Deleted AI';
    return pool.label;
  }

  /** Deep snapshot of mutable task content for checkpoints (excludes checkpoints array itself). */
  function createTaskSnapshot(task) {
    return JSON.parse(
      JSON.stringify({
        title: task.title,
        type: task.type,
        status: task.status,
        goal: task.goal,
        currentRole: task.currentRole,
        currentPoolId: task.currentPoolId,
        roleChains: task.roleChains,
        context: task.context,
        history: task.history,
        queuedSubprompts: task.queuedSubprompts,
        needsSwitch: Boolean(task.needsSwitch),
        switchReason: task.switchReason || '',
      })
    );
  }

  function addCheckpoint(task, label = 'Auto-checkpoint') {
    if (!task) return;
    if (!Array.isArray(task.checkpoints)) task.checkpoints = [];
    task.checkpoints.unshift({
      ts: Date.now(),
      label: String(label || 'Checkpoint').trim().slice(0, 80),
      snapshot: createTaskSnapshot(task),
    });
    // Keep last 25 checkpoints per task to protect localStorage quota
    if (task.checkpoints.length > 25) {
      task.checkpoints.length = 25;
    }
  }

  function appendHistory(task, entry) {
    if (!Array.isArray(task.history)) task.history = [];
    task.history.unshift({
      ts: Date.now(),
      role: entry.role || task.currentRole || 'executor',
      poolId: entry.poolId !== undefined ? entry.poolId : task.currentPoolId || '',
      action: entry.action || 'note', // 'sent' | 'response' | 'switched' | 'status'
      text: String(entry.text || '').slice(0, 8000),
      response: entry.response ? String(entry.response).slice(0, 8000) : '',
      tokens: Math.max(0, Math.round(Number(entry.tokens) || 0)),
    });
    task.updatedAt = Date.now();
  }

  function logTokensIfPossible(poolId, task, text) {
    const pool = API().findPool(poolId);
    if (!pool || !text) return 0;
    const tokens =
      window.LogModule && typeof window.LogModule.estimateTokens === 'function'
        ? window.LogModule.estimateTokens(text).estimate
        : Math.ceil(String(text).length / 4);
    if (tokens > 0 && window.LogModule && typeof window.LogModule.recordUsage === 'function') {
      window.LogModule.recordUsage({
        poolId: pool.id,
        taskType: mapWorkflowTypeToPoolTaskType(task.type),
        tokensEstimated: tokens,
        note: `Task: ${task.title}`,
      });
    }
    return tokens;
  }

  function getLastResponse(task) {
    if (!task || !Array.isArray(task.history)) return '';
    for (const h of task.history) {
      if (h.action === 'response' && (h.response || h.text)) {
        return (h.response || h.text).slice(0, 2000);
      }
      if (h.response) {
        return String(h.response).slice(0, 2000);
      }
    }
    return '';
  }

  function buildHandoffPrompt(task, targetPoolId, nextStepText = '') {
    const api = API();
    const state = api.getState();
    const goal = (task.goal || '').trim() || '(No goal provided)';
    const summary = (task.context && task.context.runningSummary || '').trim() || '(Starting fresh — nothing summarized yet)';

    const questionsArr =
      task.context && Array.isArray(task.context.openQuestions)
        ? task.context.openQuestions.filter((q) => String(q).trim())
        : [];
    const questions = questionsArr.length > 0 ? questionsArr.map((q) => `- ${q}`).join('\n') : '- None listed';

    const filesArr =
      task.context && Array.isArray(task.context.files)
        ? task.context.files.filter((f) => f && (f.name || f.content))
        : [];
    const filesText =
      filesArr.length > 0
        ? filesArr.map((f) => `### ${f.name || 'snippet'}\n\`\`\`\n${f.content || ''}\n\`\`\``).join('\n\n')
        : '(None attached)';

    const lastResponse = getLastResponse(task);
    const nextStep =
      (nextStepText || '').trim() ||
      (task.queuedSubprompts && task.queuedSubprompts.length > 0 ? task.queuedSubprompts[0] : '') ||
      (task.context && task.context.originalPrompt ? task.context.originalPrompt : '') ||
      'Continue the task based on the context above.';

    const customTemplates =
      state.settings && state.settings.handoffTemplates && typeof state.settings.handoffTemplates === 'object'
        ? state.settings.handoffTemplates
        : {};
    const customTpl = targetPoolId ? customTemplates[targetPoolId] : '';

    if (customTpl && String(customTpl).trim()) {
      return String(customTpl)
        .replace(/\{\{GOAL\}\}/g, goal)
        .replace(/\{\{SUMMARY\}\}/g, summary)
        .replace(/\{\{QUESTIONS\}\}/g, questions)
        .replace(/\{\{FILES\}\}/g, filesText)
        .replace(/\{\{LAST_RESPONSE\}\}/g, lastResponse || '(None yet)')
        .replace(/\{\{NEXT_STEP\}\}/g, nextStep);
    }

    const parts = [
      '---',
      '[HANDOFF — continuing task from another AI]',
      '',
      `GOAL: ${goal}`,
      '',
      "WHAT'S BEEN DONE:",
      summary,
      '',
      'OPEN QUESTIONS:',
      questions,
      '',
      'FILES / SNIPPETS:',
      filesText,
    ];

    if (lastResponse) {
      parts.push('', 'LAST AI PRODUCED:', lastResponse);
    }

    parts.push(
      '',
      'NEXT STEP NEEDED:',
      nextStep,
      '',
      'Please continue from here. Do not re-explain basics.',
      '---'
    );

    return parts.join('\n');
  }

  /* ------------------------------------------------------------------------ */
  /* Smart Switching Hook (called by app.js when a slot hits limit)           */
  /* ------------------------------------------------------------------------ */

  function onSlotHitLimit(slotId) {
    const api = API();
    const roles = Roles();
    const state = api.getState();
    const nowMs = Date.now();
    const affectedPoolIds = new Set(
      state.pools.filter((p) => p.slotId === slotId).map((p) => p.id)
    );
    if (affectedPoolIds.size === 0) return;

    let flaggedCount = 0;
    let blockedCount = 0;

    (state.tasks || []).forEach((task) => {
      if (task.status === 'complete') return;
      if (!affectedPoolIds.has(task.currentPoolId)) return;

      const role = task.currentRole || 'executor';
      const fallback = roles ? roles.findNextAvailableForRole(task, role, task.currentPoolId, nowMs) : null;
      const earliest = roles ? roles.findEarliestForRole(task, role, null, nowMs) : null;

      task.needsSwitch = true;
      if (fallback) {
        task.status = 'paused';
        task.switchReason = `${getShortPoolName(task.currentPoolId)} hit limit → switch to ${fallback.label} (ready)`;
      } else {
        task.status = earliest ? 'blocked' : 'waiting';
        task.switchReason = earliest
          ? `All ${roles ? roles.ROLE_LABELS[role].toLowerCase() : role}s cooling down. Next ready: ${earliest.pool.label} ${roles.formatClockHHMM(earliest.readyAt)}`
          : 'No fallback AI available for this role.';
        blockedCount += 1;
      }
      addCheckpoint(task, `AI limit hit (${getShortPoolName(task.currentPoolId)})`);
      task.updatedAt = nowMs;
      flaggedCount += 1;
    });

    if (flaggedCount > 0) {
      api.saveState();
      api.showToast(
        blockedCount > 0
          ? `${flaggedCount} task${flaggedCount === 1 ? '' : 's'} flagged (${blockedCount} blocked)`
          : `${flaggedCount} active task${flaggedCount === 1 ? '' : 's'} ready to switch AI`,
        'warning'
      );
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Global "Now Working On" Pill & Quick-Switch Modal                        */
  /* ------------------------------------------------------------------------ */

  function updateActiveTaskPill() {
    const api = API();
    const pill = api.$('active-task-pill');
    const label = api.$('active-task-pill-label');
    if (!pill || !label) return;

    const state = api.getState();
    const activeTasks = (state.tasks || []).filter((t) => t.status !== 'complete');

    if (activeTasks.length === 0) {
      api.hideEl(pill);
      return;
    }

    const current = findTask(state.activeTaskId);
    if (current && current.status !== 'complete') {
      label.textContent = `Now: ${current.title}`;
      pill.classList.toggle('border-amber-500/50', Boolean(current.needsSwitch));
      pill.classList.toggle('text-amber-200', Boolean(current.needsSwitch));
      pill.classList.toggle('border-borderSubtle', !current.needsSwitch);
      pill.classList.toggle('text-slate-200', !current.needsSwitch);
    } else {
      label.textContent = `${activeTasks.length} active ${activeTasks.length === 1 ? 'task' : 'tasks'}`;
      pill.classList.remove('border-amber-500/50', 'text-amber-200');
      pill.classList.add('border-borderSubtle', 'text-slate-200');
    }
    api.showEl(pill);
  }

  function openQuickSwitchModal() {
    const api = API();
    const state = api.getState();
    const list = api.$('task-switch-list');
    if (!list) return;
    list.innerHTML = '';

    const activeTasks = (state.tasks || []).filter((t) => t.status !== 'complete');
    if (activeTasks.length === 0) {
      list.appendChild(
        api.createEl('p', 'py-6 text-center text-sm text-slate-400', 'No active tasks yet.')
      );
      api.openModal('modal-task-switch');
      return;
    }

    activeTasks.forEach((task) => {
      const isCurrent = state.activeTaskId === task.id;
      const meta = STATUS_META[task.status] || STATUS_META.active;
      const btn = api.createEl(
        'button',
        `w-full text-left rounded-xl p-3 border transition-colors flex items-center justify-between gap-3 ${
          isCurrent
            ? 'border-emerald-500/50 bg-emerald-500/10'
            : 'border-borderSubtle bg-canvas hover:bg-surfaceHover'
        }`
      );
      btn.type = 'button';

      const left = api.createEl('div', 'min-w-0');
      left.appendChild(api.createEl('p', 'text-sm font-semibold text-slate-100 truncate', task.title));
      left.appendChild(
        api.createEl(
          'p',
          'text-xs text-slate-400 truncate mt-0.5',
          `${getPoolDisplayName(task.currentPoolId)} · ${formatRelativeTime(task.updatedAt)}`
        )
      );
      btn.appendChild(left);

      const badge = api.createEl(
        'span',
        `px-2 py-0.5 rounded-md border text-xs font-medium whitespace-nowrap shrink-0 ${meta.cls}`,
        isCurrent ? 'Current' : meta.label
      );
      btn.appendChild(badge);

      btn.addEventListener('click', () => {
        switchActiveTask(task.id);
        api.closeModal('modal-task-switch');
      });
      list.appendChild(btn);
    });

    api.openModal('modal-task-switch');
  }

  function switchActiveTask(newTaskId) {
    const api = API();
    const state = api.getState();
    const prev = state.activeTaskId ? findTask(state.activeTaskId) : null;
    if (prev && prev.id !== newTaskId && prev.status !== 'complete') {
      addCheckpoint(prev, 'Auto-saved before task switch');
    }
    state.activeTaskId = newTaskId;
    openTaskId = newTaskId;
    historyVisibleCount = HISTORY_PAGE_SIZE;
    api.saveState();
    updateActiveTaskPill();
    api.switchTab('tasks');
  }

  /* ------------------------------------------------------------------------ */
  /* Handoff Modal                                                            */
  /* ------------------------------------------------------------------------ */

  function openHandoffModal(task, targetPoolId, targetRole = null, nextStepText = '') {
    const api = API();
    const role = targetRole || task.currentRole || 'executor';
    const promptText = buildHandoffPrompt(task, targetPoolId, nextStepText);
    handoffContext = {
      taskId: task.id,
      targetPoolId,
      targetRole: role,
    };

    const subtitle = api.$('handoff-subtitle');
    if (subtitle) {
      subtitle.textContent = `${getPoolDisplayName(task.currentPoolId)} → ${getPoolDisplayName(targetPoolId)} [${Roles() ? Roles().ROLE_LABELS[role] : role}]`;
    }
    const ta = api.$('handoff-textarea');
    if (ta) ta.value = promptText;

    api.openModal('modal-handoff');
  }

  function executeHandoff(openTool = true) {
    if (!handoffContext) return;
    const api = API();
    const task = findTask(handoffContext.taskId);
    if (!task) {
      api.closeModal('modal-handoff');
      return;
    }

    const ta = api.$('handoff-textarea');
    const text = ta ? ta.value : '';
    const targetPoolId = handoffContext.targetPoolId;
    const targetRole = handoffContext.targetRole;
    const targetPool = api.findPool(targetPoolId);
    const targetSlot = targetPool ? api.findSlot(targetPool.slotId) : null;

    api.copyText(text, `Handoff prompt copied for ${targetPool ? targetPool.label : 'AI'}`);

    const prevPoolName = getShortPoolName(task.currentPoolId);
    const tokens = logTokensIfPossible(targetPoolId, task, text);

    task.currentPoolId = targetPoolId;
    task.currentRole = targetRole;
    task.status = 'active';
    task.needsSwitch = false;
    task.switchReason = '';
    API().getState().activeTaskId = task.id;

    appendHistory(task, {
      role: targetRole,
      poolId: targetPoolId,
      action: 'switched',
      text: `Switched from ${prevPoolName} to ${targetPool ? targetPool.label : 'AI'} · handoff prompt copied`,
      tokens,
    });
    addCheckpoint(task, `Switched to ${targetPool ? targetPool.label : 'AI'}`);
    api.saveState();

    if (openTool && targetSlot) {
      api.openToolUrl(targetSlot);
    }

    handoffContext = null;
    api.closeModal('modal-handoff');
    api.notifyDataChanged();
  }

  /* ------------------------------------------------------------------------ */
  /* Primary Tab Renderer (Dispatches between Task List and Task Detail)      */
  /* ------------------------------------------------------------------------ */

  function render() {
    updateActiveTaskPill();
    const view = API().$('view-tasks');
    if (!view) return;

    if (openTaskId) {
      const task = findTask(openTaskId);
      if (task) {
        renderDetailView(view, task);
        return;
      }
      openTaskId = null;
    }
    renderListView(view);
  }

  /* ------------------------------------------------------------------------ */
  /* Task List View                                                           */
  /* ------------------------------------------------------------------------ */

  function renderListView(view) {
    const api = API();
    const roles = Roles();
    const radar = Radar();
    const state = api.getState();
    const nowMs = Date.now();
    view.innerHTML = '';

    // Heading + actions (New Task button lives in top header to avoid duplicates)
    const head = api.createEl('div', 'mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3');
    const titleWrap = api.createEl('div');
    titleWrap.appendChild(api.createEl('h2', 'text-xl font-semibold text-slate-100', t('tasksTitle', 'Tasks')));
    titleWrap.appendChild(
      api.createEl('p', 'text-sm text-slate-400 mt-0.5', t('tasksSubtitle', 'Keep your goal, notes, and prompts safe when switching AIs.'))
    );
    head.appendChild(titleWrap);

    const headBtns = api.createEl('div', 'flex items-center gap-2 shrink-0');
    const rolesBtn = api.createEl(
      'button',
      'min-h-[44px] px-3.5 rounded-lg border border-borderSubtle bg-surface hover:bg-surfaceHover text-xs font-medium text-slate-200 transition-colors whitespace-nowrap',
      t('defaultRoles', 'Default Roles')
    );
    rolesBtn.type = 'button';
    rolesBtn.addEventListener('click', () => {
      if (roles) roles.openDefaultRolesModal();
    });

    headBtns.appendChild(rolesBtn);
    head.appendChild(headBtns);
    view.appendChild(head);

    // Prompt user gently if no default role chains configured yet
    if (state.pools.length > 0 && roles && !roles.hasAnyRoleChainConfigured()) {
      const tip = api.createEl(
        'div',
        'mb-4 px-4 py-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2'
      );
      tip.appendChild(api.createEl('span', '', 'No default role chains set yet. Configure Prompt Writer, Executor, and Reviewer accounts for smart switching.'));
      const cfgBtn = api.createEl('button', 'min-h-[44px] px-2 underline font-semibold hover:text-amber-100 whitespace-nowrap inline-flex items-center', 'Configure Roles');
      cfgBtn.type = 'button';
      cfgBtn.addEventListener('click', () => roles.openDefaultRolesModal());
      tip.appendChild(cfgBtn);
      view.appendChild(tip);
    }

    // Filter tabs
    const allTasks = Array.isArray(state.tasks) ? state.tasks : [];
    const counts = {
      active: allTasks.filter((t) => t.status === 'active' || t.status === 'paused').length,
      attention: allTasks.filter((t) => t.needsSwitch || t.status === 'waiting' || t.status === 'blocked').length,
      complete: allTasks.filter((t) => t.status === 'complete').length,
      all: allTasks.length,
    };

    const filterBar = api.createEl(
      'div',
      'mb-4 inline-flex items-center p-1 rounded-xl bg-surface border border-borderSubtle overflow-x-auto max-w-full'
    );
    [
      ['active', `Active (${counts.active})`],
      ['attention', `Switch/Wait (${counts.attention})`],
      ['complete', `Complete (${counts.complete})`],
      ['all', `All (${counts.all})`],
    ].forEach(([key, label]) => {
      const isSelected = taskFilter === key;
      const btn = api.createEl(
        'button',
        `min-h-[38px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
          isSelected ? 'bg-canvas text-slate-100' : 'text-slate-400 hover:text-slate-100'
        }`,
        label
      );
      btn.type = 'button';
      btn.addEventListener('click', () => {
        taskFilter = key;
        renderListView(view);
      });
      filterBar.appendChild(btn);
    });
    view.appendChild(filterBar);

    // Search + Type/Role filter bar (appears when >5 tasks exist)
    const listContainer = api.createEl('div');
    listContainer.id = 'task-list-container';

    if (allTasks.length > 5) {
      const sBar = api.createEl('div', 'mb-4 grid grid-cols-1 sm:grid-cols-3 gap-2');
      const sIn = api.createEl(
        'input',
        'min-h-[44px] rounded-xl bg-surface border border-borderSubtle px-3.5 text-sm text-slate-100 placeholder:text-slate-500'
      );
      sIn.id = 'task-search-input';
      sIn.type = 'search';
      sIn.placeholder = t('searchTasksPlaceholder', 'Search task title…');
      sIn.setAttribute('aria-label', 'Search tasks by title');
      sIn.value = taskSearch;
      sIn.addEventListener('input', () => {
        taskSearch = sIn.value;
        if (taskSearchTimer) window.clearTimeout(taskSearchTimer);
        taskSearchTimer = window.setTimeout(() => {
          taskSearchTimer = null;
          populateTaskList(listContainer, api.getState().tasks || [], Date.now(), view);
        }, 300);
      });
      sBar.appendChild(sIn);

      const tSel = api.createEl('select', 'min-h-[44px] rounded-xl bg-surface border border-borderSubtle px-3 text-xs text-slate-200');
      tSel.setAttribute('aria-label', 'Filter by task type');
      [['all', 'All types'], ...WORKFLOW_TASK_TYPES.map((tt) => [tt, WORKFLOW_TYPE_LABELS[tt]])].forEach(([val, lbl]) => {
        const opt = api.createEl('option', '', lbl);
        opt.value = val;
        if (taskTypeFilter === val) opt.selected = true;
        tSel.appendChild(opt);
      });
      tSel.addEventListener('change', () => {
        taskTypeFilter = tSel.value;
        populateTaskList(listContainer, api.getState().tasks || [], Date.now(), view);
      });
      sBar.appendChild(tSel);

      const rSel = api.createEl('select', 'min-h-[44px] rounded-xl bg-surface border border-borderSubtle px-3 text-xs text-slate-200');
      rSel.setAttribute('aria-label', 'Filter by role');
      const roleOpts = [['all', 'All roles']];
      if (roles) roles.ROLE_KEYS.forEach((rk) => roleOpts.push([rk, roles.ROLE_LABELS[rk]]));
      roleOpts.forEach(([val, lbl]) => {
        const opt = api.createEl('option', '', lbl);
        opt.value = val;
        if (taskRoleFilter === val) opt.selected = true;
        rSel.appendChild(opt);
      });
      rSel.addEventListener('change', () => {
        taskRoleFilter = rSel.value;
        populateTaskList(listContainer, api.getState().tasks || [], Date.now(), view);
      });
      sBar.appendChild(rSel);

      view.appendChild(sBar);
    }

    populateTaskList(listContainer, allTasks, nowMs, view);
    view.appendChild(listContainer);
  }

  function populateTaskList(container, allTasks, nowMs, view) {
    const api = API();
    const radar = Radar();
    container.innerHTML = '';

    const q = taskSearch.trim().toLowerCase();
    const filtered = allTasks
      .filter((item) => {
        if (taskFilter === 'active' && !(item.status === 'active' || item.status === 'paused')) return false;
        if (taskFilter === 'attention' && !(item.needsSwitch || item.status === 'waiting' || item.status === 'blocked')) return false;
        if (taskFilter === 'complete' && item.status !== 'complete') return false;
        if (allTasks.length > 5) {
          if (q && !item.title.toLowerCase().includes(q)) return false;
          if (taskTypeFilter !== 'all' && item.type !== taskTypeFilter) return false;
          if (taskRoleFilter !== 'all' && item.currentRole !== taskRoleFilter) return false;
        }
        return true;
      })
      .sort((a, b) => (b.needsSwitch ? 1 : 0) - (a.needsSwitch ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0));

    if (filtered.length === 0) {
      const empty = api.createEl(
        'div',
        'py-12 px-6 rounded-xl border border-dashed border-borderSubtle bg-surface/50 text-center space-y-4'
      );
      empty.appendChild(
        api.createEl('p', 'text-base font-semibold text-slate-200', allTasks.length === 0 ? 'No tasks yet' : 'No tasks in this view')
      );
      empty.appendChild(
        api.createEl(
          'p',
          'text-sm text-slate-400',
          allTasks.length === 0
            ? 'No tasks yet. Create one to track your work across AIs.'
            : 'Switch filters above or create a new task.'
        )
      );
      const cta = api.createEl(
        'button',
        'min-h-[44px] px-5 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold transition-colors',
        allTasks.length === 0 ? '+ New Task' : t('clearFilters', 'Clear')
      );
      cta.type = 'button';
      cta.addEventListener('click', () => {
        if (allTasks.length === 0) openTaskFormModal(null);
        else {
          taskFilter = 'all';
          taskSearch = '';
          taskTypeFilter = 'all';
          taskRoleFilter = 'all';
          renderListView(view);
        }
      });
      empty.appendChild(cta);

      if (allTasks.length === 0) {
        const exCard = api.createEl(
          'button',
          'mx-auto max-w-md w-full min-h-[44px] px-4 py-3 rounded-xl border border-emerald-500/35 bg-canvas hover:bg-surfaceHover text-xs text-slate-200 flex items-center justify-between gap-2 transition-colors'
        );
        exCard.type = 'button';
        exCard.appendChild(api.createEl('span', 'text-left', "Try: 'Build a login form' — tap to use"));
        exCard.appendChild(api.createEl('span', 'font-semibold text-emerald-300 shrink-0', 'Use →'));
        exCard.addEventListener('click', () => {
          openTaskFormModal(null);
          window.requestAnimationFrame(() => {
            const titleIn = api.$('tf-title');
            const goalIn = api.$('tf-goal');
            if (titleIn) titleIn.value = 'Build a login form';
            if (goalIn) goalIn.value = 'Create a responsive email + password login form with validation and error states.';
          });
        });
        empty.appendChild(exCard);
      }

      container.appendChild(empty);
      if (radar && typeof radar.renderCompactWidget === 'function') {
        const radarSlot = api.createEl('div', 'mt-6');
        radar.renderCompactWidget(radarSlot);
        container.appendChild(radarSlot);
      }
      return;
    }

    const grid = api.createEl('div', 'grid grid-cols-1 lg:grid-cols-2 gap-3.5');
    filtered.forEach((task, idx) => grid.appendChild(buildTaskCard(task, nowMs, idx === 0)));
    container.appendChild(grid);

    if (radar && typeof radar.renderCompactWidget === 'function') {
      const radarSlot = api.createEl('div', 'mt-6');
      radar.renderCompactWidget(radarSlot);
      container.appendChild(radarSlot);
    }
  }

  function buildTaskCard(task, nowMs, isFirst = false) {
    const api = API();
    const roles = Roles();
    const statusMeta = STATUS_META[task.status] || STATUS_META.active;
    const pool = api.findPool(task.currentPoolId);
    const poolReady = pool && roles ? roles.isPoolAvailable(pool, nowMs) : false;
    const missingRefs = roles ? roles.getMissingPoolReferences(task) : [];
    const role = task.currentRole || 'executor';
    const nextFallback = roles ? roles.findNextAvailableForRole(task, role, task.currentPoolId, nowMs) : null;

    const card = api.createEl(
      'article',
      `task-card ${isFirst ? 'ux-enter' : ''} rounded-xl bg-surface border ${
        task.needsSwitch
          ? 'border-amber-500/35'
          : task.status === 'blocked'
            ? 'border-red-500/35'
            : 'border-borderSubtle'
      } p-4 flex flex-col gap-3 transition-colors hover:bg-surfaceHover cursor-pointer`
    );

    // Header row (tapping title opens task; rename lives inside task detail)
    const top = api.createEl('div', 'flex items-start justify-between gap-2');
    const titleBlock = api.createEl('div', 'min-w-0 flex-1');
    const h3 = api.createEl('h3', 'text-base font-semibold text-slate-100 truncate', task.title);
    titleBlock.appendChild(h3);
    titleBlock.appendChild(
      api.createEl(
        'p',
        'text-xs text-slate-400 mt-0.5 truncate',
        `${WORKFLOW_TYPE_LABELS[task.type] || task.type} · ${roles ? roles.ROLE_LABELS[role] : role} · ${getPoolDisplayName(task.currentPoolId)}`
      )
    );
    top.appendChild(titleBlock);
    top.appendChild(
      api.createEl('span', `px-2 py-0.5 rounded-md border text-xs font-medium whitespace-nowrap shrink-0 ${statusMeta.cls}`, statusMeta.label)
    );
    card.appendChild(top);

    // Truncated goal preview (>500 chars truncated in list)
    if (task.goal) {
      const truncated = task.goal.length > 180 ? `${task.goal.slice(0, 180).trim()}…` : task.goal;
      card.appendChild(api.createEl('p', 'text-xs text-slate-300 leading-relaxed line-clamp-2', truncated));
    }

    // Deleted pool warning
    if (missingRefs.length > 0) {
      const warnEl = api.createEl(
        'p',
        'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-red-500/35 bg-red-500/10 text-red-200 text-xs'
      );
      if (api.createIcon) warnEl.appendChild(api.createIcon('i-alert', 'ds-icon-sm'));
      warnEl.appendChild(document.createTextNode('Referenced account was deleted — open task to reassign.'));
      card.appendChild(warnEl);
    }

    // Smart switch banner
    if (task.needsSwitch && task.status !== 'complete') {
      const switchRow = api.createEl(
        'div',
        'px-3 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 flex items-center justify-between gap-2'
      );
      switchRow.addEventListener('click', (e) => e.stopPropagation());
      switchRow.appendChild(
        api.createEl(
          'span',
          'text-xs text-amber-200 font-medium leading-snug',
          task.switchReason || `${getShortPoolName(task.currentPoolId)} hit limit — switch AI.`
        )
      );
      if (nextFallback) {
        const swBtn = api.createEl(
          'button',
          'min-h-[36px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0',
          'Switch'
        );
        swBtn.type = 'button';
        swBtn.addEventListener('click', () => openHandoffModal(task, nextFallback.id, role));
        switchRow.appendChild(swBtn);
      }
      card.appendChild(switchRow);
    }

    // Footer metadata + primary button
    const foot = api.createEl('div', 'mt-auto pt-1 flex items-center justify-between gap-2');
    foot.appendChild(
      api.createEl(
        'span',
        'text-xs text-slate-500 tabular-nums',
        `${formatRelativeTime(task.updatedAt)}${task.queuedSubprompts && task.queuedSubprompts.length ? ` · ${task.queuedSubprompts.length} sub-prompt${task.queuedSubprompts.length === 1 ? '' : 's'}` : ''}`
      )
    );

    const ctaText =
      task.status === 'complete'
        ? 'View'
        : task.needsSwitch && nextFallback
          ? `Switch to ${nextFallback.label}`
          : pool
            ? `Continue in ${pool.label}`
            : 'Open Task';

    const ctaBtn = api.createEl(
      'button',
      `min-h-[40px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
        task.status === 'complete'
          ? 'border border-borderSubtle bg-canvas text-slate-300'
          : poolReady || (task.needsSwitch && nextFallback)
            ? 'bg-accent hover:bg-accentHover text-slate-950'
            : 'border border-amber-500/35 bg-amber-500/10 text-amber-200'
      }`,
      ctaText
    );
    ctaBtn.type = 'button';
    ctaBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (task.needsSwitch && nextFallback) {
        openHandoffModal(task, nextFallback.id, role);
      } else {
        openTaskDetail(task.id);
      }
    });
    foot.appendChild(ctaBtn);
    card.appendChild(foot);

    card.addEventListener('click', () => openTaskDetail(task.id));
    return card;
  }

  /* ------------------------------------------------------------------------ */
  /* Task Detail View                                                         */
  /* ------------------------------------------------------------------------ */

  function openTaskDetail(taskId) {
    const api = API();
    const state = api.getState();
    openTaskId = taskId;
    state.activeTaskId = taskId;
    historyVisibleCount = HISTORY_PAGE_SIZE;
    api.saveState();
    updateActiveTaskPill();
    render();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function renderDetailView(view, task) {
    const api = API();
    const roles = Roles();
    const state = api.getState();
    const nowMs = Date.now();
    view.innerHTML = '';

    // Back bar + actions
    const topBar = api.createEl('div', 'mb-4 flex flex-wrap items-center justify-between gap-2');
    const backBtn = api.createEl(
      'button',
      'min-h-[40px] px-3 rounded-lg border border-borderSubtle bg-surface hover:bg-surfaceHover text-xs font-medium text-slate-200 transition-colors inline-flex items-center gap-1.5',
      '← All Tasks'
    );
    backBtn.type = 'button';
    backBtn.addEventListener('click', () => {
      openTaskId = null;
      render();
    });
    topBar.appendChild(backBtn);

    const topBtns = api.createEl('div', 'flex items-center gap-2');
    const editBtn = api.createEl(
      'button',
      'min-h-[40px] px-3 rounded-lg border border-borderSubtle bg-surface hover:bg-surfaceHover text-xs font-medium text-slate-200',
      'Edit'
    );
    editBtn.type = 'button';
    editBtn.addEventListener('click', () => openTaskFormModal(task.id));

    const completeBtn = api.createEl(
      'button',
      'min-h-[40px] px-3 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-medium text-emerald-300',
      task.status === 'complete' ? 'Reopen' : 'Complete Task'
    );
    completeBtn.type = 'button';
    completeBtn.addEventListener('click', () => {
      const becomingComplete = task.status !== 'complete';
      task.status = becomingComplete ? 'complete' : 'active';
      task.completedAt = becomingComplete ? Date.now() : null;
      task.needsSwitch = false;
      appendHistory(task, { action: 'status', text: `Status changed to ${task.status}` });
      addCheckpoint(task, `Marked ${task.status}`);
      api.saveState();
      api.notifyDataChanged();
      if (becomingComplete) {
        if (window.UXModule && typeof window.UXModule.celebrateTaskComplete === 'function') {
          window.UXModule.celebrateTaskComplete();
        }
        api.showToast('Task completed', 'success');
      } else {
        api.showToast('Task reopened', 'success');
      }
    });

    const delBtn = api.createEl(
      'button',
      'min-h-[40px] px-3 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-xs font-medium text-red-300',
      'Delete'
    );
    delBtn.type = 'button';
    delBtn.addEventListener('click', () => {
      const idx = state.tasks.findIndex((t) => t.id === task.id);
      if (idx === -1) return;
      const snapshot = JSON.parse(JSON.stringify(task));
      const wasActive = state.activeTaskId === task.id;
      state.tasks.splice(idx, 1);
      if (wasActive) state.activeTaskId = null;
      openTaskId = null;
      api.saveState();
      api.notifyDataChanged();
      if (window.UXModule && typeof window.UXModule.showUndoToast === 'function') {
        window.UXModule.showUndoToast(`Deleted "${snapshot.title}"`, () => {
          if (!findTask(snapshot.id)) {
            state.tasks.splice(Math.min(idx, state.tasks.length), 0, snapshot);
            if (wasActive) state.activeTaskId = snapshot.id;
            api.saveState();
            api.notifyDataChanged();
            api.showToast('Task restored', 'success');
          }
        });
      } else {
        api.showToast('Task deleted');
      }
    });

    topBtns.appendChild(editBtn);
    topBtns.appendChild(completeBtn);
    topBtns.appendChild(delBtn);
    topBar.appendChild(topBtns);
    view.appendChild(topBar);

    // Goal & header card (inline-editable title)
    const statusMeta = STATUS_META[task.status] || STATUS_META.active;
    const goalCard = api.createEl('section', 'rounded-xl bg-surface border border-borderSubtle p-4 sm:p-5 mb-4 space-y-2.5');
    const titleRow = api.createEl('div', 'flex flex-wrap items-center justify-between gap-2');
    const h2 = api.createEl('h2', 'text-xl font-semibold text-slate-100 px-1 -mx-1', task.title);
    makeInlineTitleEdit(h2, task);
    titleRow.appendChild(h2);
    titleRow.appendChild(api.createEl('span', `px-2.5 py-0.5 rounded-md border text-xs font-medium ${statusMeta.cls}`, statusMeta.label));
    goalCard.appendChild(titleRow);
    goalCard.appendChild(
      api.createEl(
        'p',
        'text-xs text-slate-400',
        `${WORKFLOW_TYPE_LABELS[task.type] || task.type} · Role: ${roles ? roles.ROLE_LABELS[task.currentRole] : task.currentRole} · Current AI: ${getPoolDisplayName(task.currentPoolId)}`
      )
    );
    goalCard.appendChild(
      api.createEl('p', 'text-sm text-slate-200 whitespace-pre-wrap leading-relaxed pt-1 border-t border-borderSubtle', task.goal || '(No goal written yet)')
    );
    view.appendChild(goalCard);

    // Missing pool warning banner
    const missingRefs = roles ? roles.getMissingPoolReferences(task) : [];
    if (missingRefs.length > 0) {
      const missBanner = api.createEl(
        'div',
        'mb-4 px-4 py-3 rounded-xl border border-red-500/40 bg-red-500/10 text-red-200 text-xs flex flex-wrap items-center justify-between gap-2'
      );
      missBanner.appendChild(
        api.createEl('span', '', 'Needs role reassignment: one or more accounts referenced by this task were deleted.')
      );
      const fixBtn = api.createEl('button', 'underline font-semibold hover:text-red-100', 'Edit Task Chains');
      fixBtn.type = 'button';
      fixBtn.addEventListener('click', () => openTaskFormModal(task.id));
      missBanner.appendChild(fixBtn);
      view.appendChild(missBanner);
    }

    // Role Router bar (Prompt-writer | Executor | Reviewer)
    if (roles) {
      const summary = roles.getRoleSummary(task, nowMs);
      const roleCard = api.createEl('section', 'rounded-xl bg-surface border border-borderSubtle p-4 mb-4 space-y-2.5');
      const rHead = api.createEl('div', 'flex items-center justify-between gap-2');
      const rTitleWrap = api.createEl('div', 'flex items-center gap-1');
      rTitleWrap.appendChild(api.createEl('h3', 'text-sm font-semibold text-slate-200', 'Role Router'));
      if (window.HelpModule && typeof window.HelpModule.createTooltipButton === 'function') {
        rTitleWrap.appendChild(
          window.HelpModule.createTooltipButton(
            'role_chain',
            'Ordered backup accounts tried in sequence when an AI hits its limit in Prompt Writer, Executor, or Reviewer.'
          )
        );
      }
      rHead.appendChild(rTitleWrap);
      const cfgRoles = api.createEl('button', 'min-h-[44px] px-2 text-xs text-emerald-400 hover:text-emerald-300 font-medium inline-flex items-center', 'Edit defaults');
      cfgRoles.type = 'button';
      cfgRoles.addEventListener('click', () => roles.openDefaultRolesModal());
      rHead.appendChild(cfgRoles);
      roleCard.appendChild(rHead);

      const roleGrid = api.createEl('div', 'grid grid-cols-1 md:grid-cols-3 gap-2.5');
      summary.forEach((info) => {
        const isCurrentRole = task.currentRole === info.role;
        const box = api.createEl(
          'div',
          `rounded-xl p-3 border flex flex-col gap-2 ${
            isCurrentRole ? 'border-emerald-500/45 bg-canvas' : 'border-borderSubtle bg-canvas/70'
          }`
        );
        box.appendChild(api.createEl('p', 'text-xs font-semibold text-slate-300', info.roleLabel));
        box.appendChild(
          api.createEl(
            'p',
            `text-xs tabular-nums ${info.ready ? 'text-emerald-400' : info.pool ? 'text-amber-300' : 'text-slate-500'}`,
            info.pool ? `${info.pool.label} (${info.statusText})` : 'Unassigned'
          )
        );
        if (info.pool) {
          const useRoleBtn = api.createEl(
            'button',
            `mt-auto min-h-[38px] px-2.5 rounded-lg text-xs font-medium transition-colors ${
              info.ready
                ? 'border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300'
                : 'border border-borderSubtle bg-surface text-slate-400'
            }`,
            task.currentPoolId === info.pool.id && isCurrentRole ? 'Active Role AI' : 'Use for this role'
          );
          useRoleBtn.type = 'button';
          useRoleBtn.addEventListener('click', () => {
            if (task.currentPoolId && task.currentPoolId !== info.pool.id) {
              openHandoffModal(task, info.pool.id, info.role);
            } else {
              task.currentRole = info.role;
              task.currentPoolId = info.pool.id;
              task.status = info.ready ? 'active' : 'waiting';
              task.needsSwitch = false;
              api.saveState();
              api.notifyDataChanged();
              api.showToast(`Switched role to ${info.roleLabel}`, 'success');
            }
          });
          box.appendChild(useRoleBtn);
        }
        roleGrid.appendChild(box);
      });
      roleCard.appendChild(roleGrid);
      view.appendChild(roleCard);
    }

    // Running context editor (auto-saved debounced on every keystroke)
    const ctxCard = api.createEl('section', 'rounded-xl bg-surface border border-borderSubtle p-4 sm:p-5 mb-4 space-y-4');
    const ctxHead = api.createEl('div', 'flex items-center justify-between gap-2');
    ctxHead.appendChild(api.createEl('h3', 'text-sm font-semibold text-slate-200', 'Context for Handoffs'));
    const saveBadge = api.createEl('span', 'text-xs text-slate-500', 'Auto-saves');
    saveBadge.id = 'task-autosave-status';
    ctxHead.appendChild(saveBadge);
    ctxCard.appendChild(ctxHead);

    // Running summary
    const sumWrap = api.createEl('div');
    sumWrap.appendChild(api.createEl('label', 'block text-xs font-medium text-slate-300 mb-1', "What's been done (running summary)"));
    const sumTa = api.createEl(
      'textarea',
      'w-full rounded-lg bg-canvas border border-borderSubtle px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 resize-y'
    );
    sumTa.rows = 3;
    sumTa.placeholder = 'Brief summary of progress so far so the next AI picks up cleanly...';
    sumTa.value = (task.context && task.context.runningSummary) || '';
    sumTa.addEventListener('input', () => {
      if (!task.context) task.context = { originalPrompt: '', runningSummary: '', openQuestions: [], files: [] };
      task.context.runningSummary = sumTa.value;
      scheduleAutoSave(task);
    });
    sumWrap.appendChild(sumTa);
    ctxCard.appendChild(sumWrap);

    // Open questions
    const qWrap = api.createEl('div', 'space-y-2');
    qWrap.appendChild(api.createEl('p', 'text-xs font-medium text-slate-300', 'Open Questions'));
    const qList = (task.context && Array.isArray(task.context.openQuestions)) ? task.context.openQuestions : [];
    qList.forEach((qText, idx) => {
      const qRow = api.createEl('div', 'flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-canvas border border-borderSubtle text-xs text-slate-200');
      qRow.appendChild(api.createEl('span', 'break-words min-w-0', `• ${qText}`));
      const rmQ = api.createEl('button', 'ds-btn ds-btn-ghost ds-btn-icon');
      if (api.createIcon) {
        rmQ.appendChild(api.createIcon('i-x', 'ds-icon-sm'));
      } else {
        rmQ.textContent = 'Remove';
      }
      rmQ.setAttribute('aria-label', 'Remove open question');
      rmQ.type = 'button';
      rmQ.addEventListener('click', () => {
        task.context.openQuestions.splice(idx, 1);
        task.updatedAt = Date.now();
        api.saveState();
        renderDetailView(view, task);
      });
      qRow.appendChild(rmQ);
      qWrap.appendChild(qRow);
    });
    const addQForm = api.createEl('form', 'flex gap-2');
    const qInput = api.createEl('input', 'flex-1 min-h-[40px] rounded-lg bg-canvas border border-borderSubtle px-3 text-xs text-slate-100 placeholder:text-slate-500');
    qInput.type = 'text';
    qInput.placeholder = 'Add an open question...';
    const qBtn = api.createEl('button', 'min-h-[40px] px-3 rounded-lg border border-borderSubtle bg-canvas hover:bg-surfaceHover text-xs font-medium text-emerald-300 shrink-0', 'Add');
    qBtn.type = 'submit';
    addQForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = qInput.value.trim();
      if (!val) return;
      task.context.openQuestions.push(val);
      task.updatedAt = Date.now();
      api.saveState();
      renderDetailView(view, task);
    });
    addQForm.appendChild(qInput);
    addQForm.appendChild(qBtn);
    qWrap.appendChild(addQForm);
    ctxCard.appendChild(qWrap);

    // Pasted files / snippets
    const fWrap = api.createEl('div', 'space-y-2');
    fWrap.appendChild(api.createEl('p', 'text-xs font-medium text-slate-300', 'Files / Snippets'));
    const fList = (task.context && Array.isArray(task.context.files)) ? task.context.files : [];
    fList.forEach((f, idx) => {
      const fBox = api.createEl('div', 'rounded-lg bg-canvas border border-borderSubtle p-2.5 space-y-1.5');
      const fTop = api.createEl('div', 'flex items-center justify-between gap-2');
      fTop.appendChild(api.createEl('span', 'text-xs font-mono font-semibold text-emerald-300 truncate', f.name || `snippet-${idx + 1}`));
      const rmF = api.createEl('button', 'text-xs text-slate-500 hover:text-red-300 shrink-0', 'Remove');
      rmF.type = 'button';
      rmF.addEventListener('click', () => {
        task.context.files.splice(idx, 1);
        task.updatedAt = Date.now();
        api.saveState();
        renderDetailView(view, task);
      });
      fTop.appendChild(rmF);
      fBox.appendChild(fTop);
      fBox.appendChild(
        api.createEl(
          'pre',
          'text-xs font-mono text-slate-300 whitespace-pre-wrap break-words max-h-28 overflow-y-auto',
          (f.content || '').slice(0, 600) + ((f.content || '').length > 600 ? '\n…' : '')
        )
      );
      fWrap.appendChild(fBox);
    });
    const addFileForm = api.createEl('form', 'space-y-2 pt-1');
    const fNameIn = api.createEl('input', 'w-full min-h-[38px] rounded-lg bg-canvas border border-borderSubtle px-3 text-xs font-mono text-slate-100 placeholder:text-slate-500');
    fNameIn.type = 'text';
    fNameIn.placeholder = 'Filename (e.g. auth.js)';
    const fContentIn = api.createEl('textarea', 'w-full rounded-lg bg-canvas border border-borderSubtle px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-500 resize-y');
    fContentIn.rows = 2;
    fContentIn.placeholder = 'Paste relevant code or notes snippet...';
    const fAddBtn = api.createEl('button', 'min-h-[38px] px-3 rounded-lg border border-borderSubtle bg-canvas hover:bg-surfaceHover text-xs font-medium text-emerald-300', '+ Attach Snippet');
    fAddBtn.type = 'submit';
    addFileForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = fNameIn.value.trim() || 'snippet.txt';
      const content = fContentIn.value;
      if (!content.trim()) return;
      task.context.files.push({ name, content });
      task.updatedAt = Date.now();
      api.saveState();
      renderDetailView(view, task);
      api.showToast(`Attached ${name}`, 'success');
    });
    addFileForm.appendChild(fNameIn);
    addFileForm.appendChild(fContentIn);
    addFileForm.appendChild(fAddBtn);
    fWrap.appendChild(addFileForm);
    ctxCard.appendChild(fWrap);
    view.appendChild(ctxCard);

    // Queued Sub-prompts
    const spCard = api.createEl('section', 'rounded-xl bg-surface border border-borderSubtle p-4 sm:p-5 mb-4 space-y-3');
    spCard.appendChild(
      api.createEl('h3', 'text-sm font-semibold text-slate-200', `Queued Sub-prompts (${(task.queuedSubprompts || []).length})`)
    );
    const spForm = api.createEl('form', 'flex flex-col sm:flex-row gap-2');
    const spTa = api.createEl('textarea', 'flex-1 rounded-lg bg-canvas border border-borderSubtle px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 resize-y min-h-[44px]');
    spTa.rows = 2;
    spTa.placeholder = 'Queue the next sub-task to send when your AI is ready...';
    const spAddBtn = api.createEl('button', 'min-h-[44px] px-4 rounded-lg border border-borderSubtle bg-canvas hover:bg-surfaceHover text-xs font-medium text-emerald-300 shrink-0 sm:self-end', 'Add Sub-prompt');
    spAddBtn.type = 'submit';
    spForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = spTa.value.trim();
      if (!text) return;
      if (!Array.isArray(task.queuedSubprompts)) task.queuedSubprompts = [];
      task.queuedSubprompts.push(text);
      task.updatedAt = Date.now();
      api.saveState();
      renderDetailView(view, task);
      api.showToast('Sub-prompt queued', 'success');
    });
    spForm.appendChild(spTa);
    spForm.appendChild(spAddBtn);
    spCard.appendChild(spForm);

    if ((task.queuedSubprompts || []).length === 0) {
      spCard.appendChild(api.createEl('p', 'text-xs text-slate-500', 'No queued sub-prompts yet.'));
    } else {
      task.queuedSubprompts.forEach((spText, idx) => {
        const spRow = api.createEl('div', 'rounded-xl bg-canvas border border-borderSubtle p-3 flex flex-col gap-2');
        spRow.appendChild(api.createEl('p', 'text-xs text-slate-200 whitespace-pre-wrap break-words', spText));
        const spBtns = api.createEl('div', 'flex items-center justify-end gap-2');
        const sendBtn = api.createEl('button', 'min-h-[36px] px-3 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-xs font-medium text-emerald-300', 'Copy & Send');
        sendBtn.type = 'button';
        sendBtn.addEventListener('click', () => {
          sendPromptForTask(task, spText, () => {
            task.queuedSubprompts.splice(idx, 1);
            api.saveState();
            renderDetailView(view, task);
          });
        });
        const rmBtn = api.createEl('button', 'min-h-[36px] px-3 rounded-lg border border-borderSubtle bg-surface text-xs text-slate-400 hover:text-red-300', 'Remove');
        rmBtn.type = 'button';
        rmBtn.addEventListener('click', () => {
          task.queuedSubprompts.splice(idx, 1);
          task.updatedAt = Date.now();
          api.saveState();
          renderDetailView(view, task);
        });
        spBtns.appendChild(sendBtn);
        spBtns.appendChild(rmBtn);
        spRow.appendChild(spBtns);
        spCard.appendChild(spRow);
      });
    }
    view.appendChild(spCard);

    // Quick Action Tools: Add Response, Switch AI (Handoff), Manual Checkpoint
    const toolRow = api.createEl('div', 'grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-4');
    const respBtn = api.createEl('button', 'min-h-[44px] px-4 rounded-xl bg-surface border border-borderSubtle hover:bg-surfaceHover text-xs font-semibold text-slate-100', '← Add AI Response');
    respBtn.type = 'button';
    respBtn.addEventListener('click', () => openAddResponseModal(task.id));

    const handoffBtn = api.createEl('button', 'min-h-[44px] px-4 rounded-xl bg-surface border border-amber-500/40 hover:bg-amber-500/10 text-xs font-semibold text-amber-200', '⇄ Switch AI / Handoff');
    handoffBtn.type = 'button';
    handoffBtn.addEventListener('click', () => {
      const next = roles
        ? roles.findNextAvailableForRole(task, task.currentRole || 'executor', task.currentPoolId, Date.now())
        : null;
      const other = next || state.pools.find((p) => p.id !== task.currentPoolId) || state.pools[0];
      if (!other) {
        api.showToast('Add an account first to hand off tasks', 'warning');
        return;
      }
      openHandoffModal(task, other.id, task.currentRole || 'executor');
    });

    const cpBtn = api.createEl('button', 'min-h-[44px] px-4 rounded-xl bg-surface border border-borderSubtle hover:bg-surfaceHover text-xs font-semibold text-slate-100', '◆ Save Checkpoint');
    cpBtn.type = 'button';
    cpBtn.addEventListener('click', () => openCheckpointModal(task.id));

    toolRow.appendChild(respBtn);
    toolRow.appendChild(handoffBtn);
    toolRow.appendChild(cpBtn);
    view.appendChild(toolRow);

    // Checkpoints list (with restore confirmation)
    const cps = Array.isArray(task.checkpoints) ? task.checkpoints : [];
    if (cps.length > 0) {
      const cpCard = api.createEl('section', 'rounded-xl bg-surface border border-borderSubtle p-4 mb-4 space-y-2');
      cpCard.appendChild(api.createEl('h3', 'text-sm font-semibold text-slate-200', `Checkpoints (${cps.length})`));
      const cpList = api.createEl('div', 'space-y-1.5 max-h-56 overflow-y-auto');
      cps.forEach((cp, idx) => {
        const row = api.createEl('div', 'px-3 py-2 rounded-lg bg-canvas border border-borderSubtle flex items-center justify-between gap-2');
        const info = api.createEl('div', 'min-w-0');
        info.appendChild(api.createEl('p', 'text-xs font-medium text-slate-200 truncate', cp.label || `Checkpoint ${cps.length - idx}`));
        info.appendChild(api.createEl('p', 'text-xs text-slate-500 tabular-nums', `${formatShortTime(cp.ts)} · ${formatRelativeTime(cp.ts)}`));
        const restoreBtn = api.createEl('button', 'min-h-[44px] px-3 rounded border border-borderSubtle bg-surface hover:bg-amber-500/15 text-xs font-medium text-slate-300 hover:text-amber-200 shrink-0', 'Restore');
        restoreBtn.type = 'button';
        restoreBtn.addEventListener('click', () => {
          api.openConfirm({
            title: 'Restore checkpoint?',
            message: `Restore "${cp.label}" from ${formatShortTime(cp.ts)}? This overwrites newer history and context changes.`,
            confirmLabel: 'Restore',
            onConfirm: () => {
              if (!cp.snapshot) return;
              const snap = JSON.parse(JSON.stringify(cp.snapshot));
              task.title = snap.title;
              task.type = snap.type;
              task.status = snap.status;
              task.goal = snap.goal;
              task.currentRole = snap.currentRole;
              task.currentPoolId = snap.currentPoolId;
              task.roleChains = snap.roleChains;
              task.context = snap.context;
              task.history = snap.history;
              task.queuedSubprompts = snap.queuedSubprompts;
              task.needsSwitch = Boolean(snap.needsSwitch);
              task.switchReason = snap.switchReason || '';
              task.updatedAt = Date.now();
              api.saveState();
              api.notifyDataChanged();
              api.showToast(`Restored "${cp.label}"`, 'success');
            },
          });
        });
        row.appendChild(info);
        row.appendChild(restoreBtn);
        cpList.appendChild(row);
      });
      cpCard.appendChild(cpList);
      view.appendChild(cpCard);
    }

    // History timeline (newest first, paginated at 100)
    const histCard = api.createEl('section', 'rounded-xl bg-surface border border-borderSubtle p-4 sm:p-5 mb-20 space-y-3');
    const history = Array.isArray(task.history) ? task.history : [];
    histCard.appendChild(api.createEl('h3', 'text-sm font-semibold text-slate-200 tabular-nums', `History Timeline (${history.length})`));

    if (history.length === 0) {
      histCard.appendChild(api.createEl('p', 'text-xs text-slate-500', 'No activity logged yet. Send a prompt or paste an AI response to begin.'));
    } else {
      const slice = history.slice(0, historyVisibleCount);
      const tl = api.createEl('div', 'divide-y divide-borderSubtle');
      slice.forEach((h) => {
        const row = api.createEl('div', 'py-2.5 space-y-1');
        const pName = getShortPoolName(h.poolId);
        const rLabel = roles && roles.ROLE_LABELS[h.role] ? roles.ROLE_LABELS[h.role] : h.role || 'executor';
        let heading;
        let color = 'text-slate-200';
        if (h.action === 'sent') {
          heading = `→ Sent to ${pName} [${rLabel}]${h.tokens ? ` · ${h.tokens} tok` : ''} · ${formatShortTime(h.ts)}`;
          color = 'text-emerald-300';
        } else if (h.action === 'response') {
          heading = `← Received response · pasted · ${formatShortTime(h.ts)}`;
          color = 'text-sky-300';
        } else if (h.action === 'switched') {
          heading = `⇄ Switched to ${pName} [${rLabel}] · handoff copied · ${formatShortTime(h.ts)}`;
          color = 'text-amber-300';
        } else {
          heading = `• ${h.text || 'Update'} · ${formatShortTime(h.ts)}`;
          color = 'text-slate-300';
        }
        row.appendChild(api.createEl('p', `text-xs font-medium tabular-nums ${color}`, heading));
        const body = h.response || (h.action !== 'status' ? h.text : '');
        if (body) {
          row.appendChild(api.createEl('p', 'text-xs text-slate-400 whitespace-pre-wrap break-words max-h-24 overflow-y-auto', body.slice(0, 600) + (body.length > 600 ? '…' : '')));
        }
        tl.appendChild(row);
      });
      histCard.appendChild(tl);

      if (history.length > historyVisibleCount) {
        const moreBtn = api.createEl(
          'button',
          'w-full min-h-[40px] rounded-lg border border-borderSubtle bg-canvas hover:bg-surfaceHover text-xs font-medium text-slate-200',
          `Load More (${history.length - historyVisibleCount} remaining)`
        );
        moreBtn.type = 'button';
        moreBtn.addEventListener('click', () => {
          historyVisibleCount += HISTORY_PAGE_SIZE;
          renderDetailView(view, task);
        });
        histCard.appendChild(moreBtn);
      }
    }
    view.appendChild(histCard);

    // Spacer so content scrolls cleanly above the sticky action bar
    const spacer = api.createEl('div', 'h-20');
    spacer.setAttribute('aria-hidden', 'true');
    view.appendChild(spacer);

    // Sticky Bottom Action Bar (context-aware next action)
    const sticky = api.createEl('div', 'ds-sticky-bar');
    const stickyInner = api.createEl('div', 'max-w-6xl mx-auto flex items-center justify-between gap-3');
    const pool = api.findPool(task.currentPoolId);
    const slot = pool ? api.findSlot(pool.slotId) : null;
    const poolReady = pool && roles ? roles.isPoolAvailable(pool, nowMs) : false;
    const nextFallback = roles
      ? roles.findNextAvailableForRole(task, task.currentRole || 'executor', task.currentPoolId, nowMs)
      : null;
    const earliest = roles
      ? roles.findEarliestForRole(task, task.currentRole || 'executor', null, nowMs)
      : null;

    let statusNote = '';
    let primaryLabel = 'Copy prompt + Open AI';
    let primaryCls = 'bg-accent hover:bg-accentHover text-slate-950';
    let primaryAction = () => {
      const nextPrompt =
        (task.queuedSubprompts && task.queuedSubprompts[0]) ||
        (task.context && task.context.originalPrompt) ||
        task.goal;
      sendPromptForTask(task, nextPrompt);
    };

    if (task.status === 'complete') {
      statusNote = 'Task marked complete.';
      primaryLabel = 'Reopen Task';
      primaryCls = 'bg-surface border border-borderSubtle text-slate-200';
      primaryAction = () => completeBtn.click();
    } else if (poolReady && !task.needsSwitch) {
      statusNote = `${pool.label} is ready`;
      primaryLabel = 'Copy prompt + Open AI';
    } else if (nextFallback) {
      statusNote = `${pool ? pool.label : 'AI'} unavailable — ${nextFallback.label} ready`;
      primaryLabel = `Switch to ${nextFallback.label}`;
      primaryCls = 'bg-amber-500 hover:bg-amber-400 text-slate-950';
      primaryAction = () => openHandoffModal(task, nextFallback.id, task.currentRole || 'executor');
    } else if (slot && slot.status !== 'ready' && slot.resetAt) {
      statusNote = `Waiting until ${roles ? roles.formatClockHHMM(slot.resetAt) : ''}`;
      primaryLabel = 'Pick Another AI';
      primaryCls = 'border border-amber-500/40 bg-amber-500/15 text-amber-200';
      primaryAction = () => handoffBtn.click();
    } else if (task.status === 'blocked' && earliest) {
      statusNote = `All blocked. Next: ${earliest.pool.label} ${roles.formatClockHHMM(earliest.readyAt)}`;
      primaryLabel = 'Pick Another AI';
      primaryCls = 'border border-red-500/40 bg-red-500/15 text-red-200';
      primaryAction = () => handoffBtn.click();
    } else {
      statusNote = state.pools.length === 0 ? 'Add an account to link this task' : 'Ready to switch AI';
      primaryLabel = state.pools.length === 0 ? 'Go to Accounts' : 'Switch AI';
      primaryAction = () => {
        if (state.pools.length === 0) api.switchTab('pools');
        else handoffBtn.click();
      };
    }

    stickyInner.appendChild(api.createEl('p', 'text-xs text-slate-300 truncate min-w-0', statusNote));
    const actionBtn = api.createEl(
      'button',
      `min-h-[44px] px-4 rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${primaryCls}`,
      primaryLabel
    );
    actionBtn.type = 'button';
    actionBtn.addEventListener('click', primaryAction);
    stickyInner.appendChild(actionBtn);
    sticky.appendChild(stickyInner);
    view.appendChild(sticky);
  }

  function scheduleAutoSave(task) {
    const badge = API().$('task-autosave-status');
    if (badge) badge.textContent = 'Saving…';
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      task.updatedAt = Date.now();
      API().saveState();
      const b = API().$('task-autosave-status');
      if (b) b.textContent = `Saved ${formatShortTime(Date.now())}`;
    }, 300);
  }

  function sendPromptForTask(task, promptText, afterFn = null) {
    const api = API();
    const pool = api.findPool(task.currentPoolId);
    const slot = pool ? api.findSlot(pool.slotId) : null;
    const text = String(promptText || '').trim();
    if (text) {
      api.copyText(text, `Prompt copied for ${pool ? pool.label : 'AI'}`);
    }
    const tokens = logTokensIfPossible(task.currentPoolId, task, text);
    task.status = 'active';
    task.needsSwitch = false;
    appendHistory(task, {
      role: task.currentRole || 'executor',
      poolId: task.currentPoolId,
      action: 'sent',
      text,
      tokens,
    });
    addCheckpoint(task, `Sent to ${getShortPoolName(task.currentPoolId)}`);
    api.saveState();
    if (slot) api.openToolUrl(slot);
    if (typeof afterFn === 'function') afterFn();
    api.notifyDataChanged();
  }

  /* ------------------------------------------------------------------------ */
  /* Add / Edit Task Modal                                                    */
  /* ------------------------------------------------------------------------ */

  function openTaskFormModal(taskId = null) {
    const api = API();
    const roles = Roles();
    const state = api.getState();
    const t = (key, fallback) => (window.I18nModule ? window.I18nModule.t(key, fallback) : fallback);
    editingTaskId = taskId;
    const task = taskId ? findTask(taskId) : null;

    api.$('task-form-title').textContent = task ? 'Edit Task' : t('newTask', 'New Task');
    api.$('btn-task-submit').textContent = task ? 'Save Changes' : 'Create Task';

    draftRoleOverrides = {
      prompt_writer: task && task.roleChains && Array.isArray(task.roleChains.prompt_writer)
        ? task.roleChains.prompt_writer.filter((pid) => Boolean(api.findPool(pid)))
        : [],
      executor: task && task.roleChains && Array.isArray(task.roleChains.executor)
        ? task.roleChains.executor.filter((pid) => Boolean(api.findPool(pid)))
        : [],
      reviewer: task && task.roleChains && Array.isArray(task.roleChains.reviewer)
        ? task.roleChains.reviewer.filter((pid) => Boolean(api.findPool(pid)))
        : [],
    };

    const fields = api.$('task-form-fields');
    fields.innerHTML = '';

    // 1. Title
    const tWrap = api.createEl('div');
    const tLbl = api.createEl('label', 'block text-xs font-medium text-slate-300 mb-1', t('taskTitleLabel', 'Task title'));
    tLbl.setAttribute('for', 'tf-title');
    const tIn = api.createEl('input', 'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100 placeholder:text-slate-500');
    tIn.id = 'tf-title';
    tIn.required = true;
    tIn.maxLength = 80;
    tIn.placeholder = 'e.g. Refactor auth module';
    tIn.value = task ? task.title : '';
    const tErr = api.createEl('p', 'ds-field-error is-hidden');
    tErr.id = 'err-tf-title';
    tErr.setAttribute('role', 'alert');
    tIn.addEventListener('input', () => {
      if (typeof api.setFieldError === 'function') api.setFieldError(tIn, tErr, '');
    });
    tWrap.appendChild(tLbl);
    tWrap.appendChild(tIn);
    tWrap.appendChild(tErr);
    fields.appendChild(tWrap);

    // 2. Goal
    const gWrap = api.createEl('div');
    const gLbl = api.createEl('label', 'block text-xs font-medium text-slate-300 mb-1', t('taskGoalLabel', 'Goal (in your own words)'));
    gLbl.setAttribute('for', 'tf-goal');
    const gTa = api.createEl('textarea', 'w-full rounded-lg bg-canvas border border-borderSubtle px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 resize-y');
    gTa.id = 'tf-goal';
    gTa.rows = 3;
    gTa.placeholder = 'What are you trying to finish?';
    gTa.value = task ? task.goal : '';
    gWrap.appendChild(gLbl);
    gWrap.appendChild(gTa);
    fields.appendChild(gWrap);

    // Collapsed "More options" section
    const moreDetails = api.createEl(
      'details',
      'help-faq-item rounded-xl border border-borderSubtle bg-canvas/60 overflow-hidden'
    );
    moreDetails.id = 'task-more-options';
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

    // Type + Starting Role
    const grid = api.createEl('div', 'grid grid-cols-2 gap-3');
    const tyWrap = api.createEl('div');
    const tyLbl = api.createEl('label', 'block text-xs font-medium text-slate-300 mb-1', 'Task Type');
    tyLbl.setAttribute('for', 'tf-type');
    const tySel = api.createEl('select', 'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100');
    tySel.id = 'tf-type';
    const defaultType = (state.settings && state.settings.defaultTaskType) || 'coding';
    const defaultRole = (state.settings && state.settings.defaultRole) || 'executor';
    WORKFLOW_TASK_TYPES.forEach((tt) => {
      const opt = api.createEl('option', '', WORKFLOW_TYPE_LABELS[tt]);
      opt.value = tt;
      if ((task ? task.type : defaultType) === tt) opt.selected = true;
      tySel.appendChild(opt);
    });
    tyWrap.appendChild(tyLbl);
    tyWrap.appendChild(tySel);

    const rlWrap = api.createEl('div');
    const rlLbl = api.createEl('label', 'block text-xs font-medium text-slate-300 mb-1', 'Starting Role');
    rlLbl.setAttribute('for', 'tf-role');
    const rlSel = api.createEl('select', 'w-full min-h-[44px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100');
    rlSel.id = 'tf-role';
    (roles ? roles.ROLE_KEYS : ['executor']).forEach((rk) => {
      const opt = api.createEl('option', '', roles ? roles.ROLE_LABELS[rk] : rk);
      opt.value = rk;
      if ((task ? task.currentRole : defaultRole) === rk) opt.selected = true;
      rlSel.appendChild(opt);
    });
    rlWrap.appendChild(rlLbl);
    rlWrap.appendChild(rlSel);
    grid.appendChild(tyWrap);
    grid.appendChild(rlWrap);
    moreBody.appendChild(grid);

    // Initial prompt (for new tasks)
    const pWrap = api.createEl('div');
    const pLbl = api.createEl('label', 'block text-xs font-medium text-slate-300 mb-1', 'Initial Prompt (optional)');
    pLbl.setAttribute('for', 'tf-prompt');
    const pTa = api.createEl('textarea', 'w-full rounded-lg bg-canvas border border-borderSubtle px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 resize-y');
    pTa.id = 'tf-prompt';
    pTa.rows = 2;
    pTa.placeholder = 'First prompt you plan to send...';
    pTa.value = task && task.context ? task.context.originalPrompt || '' : '';
    pWrap.appendChild(pLbl);
    pWrap.appendChild(pTa);
    moreBody.appendChild(pWrap);

    // Optional per-task role chain overrides
    if (state.pools.length > 0 && roles) {
      const ovBox = api.createEl('div', 'pt-2 border-t border-borderSubtle space-y-2');
      ovBox.appendChild(api.createEl('p', 'text-xs font-semibold text-slate-300', 'Role Chain Overrides (optional — leave empty to use defaults)'));
      roles.ROLE_KEYS.forEach((rk) => {
        const row = api.createEl('div', 'space-y-1');
        row.appendChild(api.createEl('span', 'text-xs text-slate-400', roles.ROLE_LABELS[rk]));
        const chipWrap = api.createEl('div', 'flex flex-wrap gap-1.5');
        state.pools.forEach((p) => {
          const active = draftRoleOverrides[rk].includes(p.id);
          const chip = api.createEl(
            'button',
            `min-h-[44px] px-3 rounded-lg border text-xs transition-colors ${
              active
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                : 'border-borderSubtle bg-canvas text-slate-400 hover:text-slate-200'
            }`,
            p.label
          );
          chip.type = 'button';
          chip.addEventListener('click', () => {
            const idx = draftRoleOverrides[rk].indexOf(p.id);
            if (idx >= 0) draftRoleOverrides[rk].splice(idx, 1);
            else draftRoleOverrides[rk].push(p.id);
            chip.classList.toggle('border-emerald-500/50', idx < 0);
            chip.classList.toggle('bg-emerald-500/15', idx < 0);
            chip.classList.toggle('text-emerald-200', idx < 0);
            chip.classList.toggle('border-borderSubtle', idx >= 0);
            chip.classList.toggle('bg-canvas', idx >= 0);
            chip.classList.toggle('text-slate-400', idx >= 0);
          });
          chipWrap.appendChild(chip);
        });
        row.appendChild(chipWrap);
        ovBox.appendChild(row);
      });
      moreBody.appendChild(ovBox);
    }

    moreDetails.appendChild(moreBody);
    fields.appendChild(moreDetails);

    api.openModal('modal-task-form');
  }

  function handleTaskFormSubmit(e) {
    e.preventDefault();
    const api = API();
    const roles = Roles();
    const state = api.getState();

    const titleEl = api.$('tf-title');
    const titleErr = api.$('err-tf-title');
    const title = titleEl.value.trim();
    if (!title) {
      if (typeof api.setFieldError === 'function') {
        api.setFieldError(titleEl, titleErr, t('errTaskTitleRequired', 'Enter a task title.'));
      } else {
        api.showToast('Please enter a task title', 'warning');
      }
      titleEl.focus();
      return;
    }

    const type = api.$('tf-type').value;
    const role = api.$('tf-role').value;
    const goal = api.$('tf-goal').value.trim();
    const originalPrompt = api.$('tf-prompt').value.trim();
    const nowMs = Date.now();

    if (editingTaskId) {
      const task = findTask(editingTaskId);
      if (task) {
        task.title = title;
        task.type = type;
        task.currentRole = role;
        task.goal = goal;
        task.context.originalPrompt = originalPrompt;
        task.roleChains = {
          prompt_writer: [...draftRoleOverrides.prompt_writer],
          executor: [...draftRoleOverrides.executor],
          reviewer: [...draftRoleOverrides.reviewer],
        };
        if (!task.currentPoolId || !api.findPool(task.currentPoolId)) {
          const pick = roles ? roles.findNextAvailableForRole(task, role, null, nowMs) : null;
          task.currentPoolId = pick ? pick.id : (state.pools[0] ? state.pools[0].id : '');
        }
        task.updatedAt = nowMs;
        api.showToast(`Updated "${title}"`, 'success');
      }
    } else {
      const newTask = {
        id: api.generateId('task'),
        title,
        type,
        status: 'active',
        goal,
        currentRole: role,
        currentPoolId: '',
        roleChains: {
          prompt_writer: [...draftRoleOverrides.prompt_writer],
          executor: [...draftRoleOverrides.executor],
          reviewer: [...draftRoleOverrides.reviewer],
        },
        context: {
          originalPrompt,
          runningSummary: '',
          openQuestions: [],
          files: [],
        },
        history: [],
        queuedSubprompts: [],
        checkpoints: [],
        needsSwitch: false,
        switchReason: '',
        createdAt: nowMs,
        updatedAt: nowMs,
        completedAt: null,
      };
      const best = roles ? roles.findNextAvailableForRole(newTask, role, null, nowMs) : null;
      newTask.currentPoolId = best ? best.id : (state.pools[0] ? state.pools[0].id : '');
      addCheckpoint(newTask, 'Task created');
      if (!Array.isArray(state.tasks)) state.tasks = [];
      state.tasks.unshift(newTask);
      state.activeTaskId = newTask.id;
      openTaskId = newTask.id;
      api.showToast(`Created "${title}"`, 'success');
    }

    editingTaskId = null;
    api.saveState();
    api.closeModal('modal-task-form');
    api.notifyDataChanged();
  }

  /* ------------------------------------------------------------------------ */
  /* Add Response & Checkpoint Modals                                         */
  /* ------------------------------------------------------------------------ */

  function openAddResponseModal(taskId) {
    responseTaskId = taskId;
    const api = API();
    const ta = api.$('input-ai-response');
    const sum = api.$('input-response-summary');
    if (ta) ta.value = '';
    if (sum) sum.value = '';
    api.openModal('modal-add-response');
  }

  function handleAddResponseSubmit(e) {
    e.preventDefault();
    const api = API();
    const task = findTask(responseTaskId);
    if (!task) {
      api.closeModal('modal-add-response');
      return;
    }
    const reply = api.$('input-ai-response').value.trim();
    if (!reply) {
      api.showToast('Paste the AI response first', 'warning');
      return;
    }
    const sumUpdate = api.$('input-response-summary').value.trim();
    appendHistory(task, {
      role: task.currentRole || 'executor',
      poolId: task.currentPoolId,
      action: 'response',
      response: reply,
    });
    if (sumUpdate) {
      task.context.runningSummary = task.context.runningSummary
        ? `${task.context.runningSummary}\n${sumUpdate}`
        : sumUpdate;
    }
    addCheckpoint(task, `Response pasted (${getShortPoolName(task.currentPoolId)})`);
    api.saveState();
    api.closeModal('modal-add-response');
    api.notifyDataChanged();
    api.showToast('Response logged & checkpoint saved', 'success');
  }

  function openCheckpointModal(taskId) {
    checkpointTaskId = taskId;
    const api = API();
    const input = api.$('input-checkpoint-label');
    if (input) input.value = '';
    api.openModal('modal-checkpoint');
  }

  function handleCheckpointSubmit(e) {
    e.preventDefault();
    const api = API();
    const task = findTask(checkpointTaskId);
    if (!task) {
      api.closeModal('modal-checkpoint');
      return;
    }
    const label = api.$('input-checkpoint-label').value.trim() || `Manual checkpoint`;
    addCheckpoint(task, label);
    task.updatedAt = Date.now();
    api.saveState();
    api.closeModal('modal-checkpoint');
    api.notifyDataChanged();
    api.showToast(`Checkpoint "${label}" saved`, 'success');
  }

  /* ------------------------------------------------------------------------ */
  /* Init                                                                     */
  /* ------------------------------------------------------------------------ */

  function init() {
    if (initialized) return;
    initialized = true;
    const api = API();

    const pill = api.$('active-task-pill');
    if (pill) pill.addEventListener('click', openQuickSwitchModal);

    const taskForm = api.$('form-task');
    if (taskForm) taskForm.addEventListener('submit', handleTaskFormSubmit);

    const respForm = api.$('form-add-response');
    if (respForm) respForm.addEventListener('submit', handleAddResponseSubmit);

    const cpForm = api.$('form-checkpoint');
    if (cpForm) cpForm.addEventListener('submit', handleCheckpointSubmit);

    const hCopy = api.$('btn-handoff-copy');
    if (hCopy) {
      hCopy.addEventListener('click', () => {
        const ta = api.$('handoff-textarea');
        if (ta) api.copyText(ta.value, 'Handoff prompt copied');
      });
    }

    const hOpen = api.$('btn-handoff-copy-open');
    if (hOpen) hOpen.addEventListener('click', () => executeHandoff(true));

    updateActiveTaskPill();
  }

  window.TasksModule = {
    WORKFLOW_TASK_TYPES,
    WORKFLOW_TYPE_LABELS,
    init,
    render,
    openTaskFormModal,
    openTaskDetail,
    openHandoffModal,
    openQuickSwitchModal,
    updateActiveTaskPill,
    onSlotHitLimit,
    buildHandoffPrompt,
    findTask,
  };
})();
