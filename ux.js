/**
 * AI Master Dashboard — Interactive UX Module (ux.js)
 * Handles:
 *  - 4-step Onboarding Wizard (first launch only, skippable)
 *  - Global Quick Actions Bar (sticky above bottom nav, dismissible per session)
 *  - Smart Suggestions rotating widget (Dashboard top, dismissible per session)
 *  - Confetti burst canvas + weekly 10-task milestone celebration
 *  - Pull-to-refresh on mobile Dashboard + "Last updated" timestamp
 *  - Haptics (navigator.vibrate(10)) & optional subtle Web Audio notification sound
 *  - Undoable Toast helper
 *  - Lightweight HTML5 Drag-and-Drop + mobile touch reorder helper
 *  - Error shake micro-interaction
 */

(() => {
  'use strict';

  const API = () => window.AIDashboard;
  const I18N = () => window.I18nModule;

  const PRESET_TOOLS = [
    { id: 'gemini', name: 'Gemini', emoji: '✨', launchUrl: 'https://gemini.google.com', resetRule: 'rolling_5h' },
    { id: 'claude', name: 'Claude', emoji: '🧠', launchUrl: 'https://claude.ai', resetRule: 'rolling_5h' },
    { id: 'grok', name: 'Grok', emoji: '⚡', launchUrl: 'https://grok.com', resetRule: 'rolling_5h' },
    { id: 'ai-studio', name: 'AI Studio', emoji: '🎨', launchUrl: 'https://aistudio.google.com', resetRule: 'daily_utc' },
    { id: 'chatgpt', name: 'ChatGPT', emoji: '💬', launchUrl: 'https://chatgpt.com', resetRule: 'rolling_5h' },
    { id: 'perplexity', name: 'Perplexity', emoji: '🔎', launchUrl: 'https://www.perplexity.ai', resetRule: 'daily_utc' },
    { id: 'deepseek', name: 'DeepSeek', emoji: '🐳', launchUrl: 'https://chat.deepseek.com', resetRule: 'rolling_5h' },
    { id: 'groq', name: 'Groq', emoji: '🚀', launchUrl: 'https://console.groq.com', resetRule: 'daily_utc' },
    { id: 'mistral', name: 'Mistral', emoji: '🌬️', launchUrl: 'https://chat.mistral.ai', resetRule: 'daily_utc' },
    { id: 'openrouter', name: 'OpenRouter', emoji: '🧭', launchUrl: 'https://openrouter.ai', resetRule: 'daily_utc' },
  ];

  let wizardStep = 1;
  let wizardSelected = ['gemini', 'claude', 'grok', 'ai-studio'];
  let wizardCodingId = 'claude';
  let wizardPromptId = 'gemini';
  let wizardTelegramExpanded = false;
  let dismissedSuggestionIds = new Set();
  let suggestionRotateIdx = 0;
  let suggestionTimerId = null;
  let quickBarDismissed = false;
  let lastUpdatedMs = Date.now();
  let audioCtx = null;
  let initialized = false;

  /* ------------------------------------------------------------------------ */
  /* Haptics, Sound, Reduce Motion & Error Shake                              */
  /* ------------------------------------------------------------------------ */

  function isReducedMotion() {
    if (document.body.classList.contains('reduce-motion')) return true;
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function haptic(ms = 10) {
    try {
      if (navigator.vibrate) navigator.vibrate(ms);
    } catch {
      // Unsupported or blocked
    }
  }

  function playChime() {
    const state = API().getState();
    if (!state.settings || !state.settings.notifSound) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, audioCtx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.06, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.28);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.28);
    } catch {
      // Silent fallback
    }
  }

  function shakeEl(el) {
    if (!el || isReducedMotion()) return;
    el.classList.remove('ux-shake');
    void el.offsetWidth;
    el.classList.add('ux-shake');
    window.setTimeout(() => el.classList.remove('ux-shake'), 320);
  }

  /* ------------------------------------------------------------------------ */
  /* Enhanced Toast (supports Undo callback + countdown)                      */
  /* ------------------------------------------------------------------------ */

  function showUndoToast(message, onUndo, durationMs = 5000) {
    const api = API();
    const container = api.$('toast-container');
    if (!container) return;

    haptic(12);
    const toast = api.createEl(
      'div',
      'toast-item pointer-events-auto w-full px-4 py-2.5 rounded-xl border border-amber-500/40 bg-surface/95 text-slate-100 text-sm font-medium flex items-center justify-between gap-3'
    );
    toast.setAttribute('role', 'status');

    let secsLeft = Math.ceil(durationMs / 1000);
    const textSpan = api.createEl('span', 'truncate', message);
    const undoBtn = api.createEl(
      'button',
      'min-h-[44px] px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0 tabular-nums',
      `Undo (${secsLeft}s)`
    );
    undoBtn.type = 'button';

    let undone = false;
    const countInterval = window.setInterval(() => {
      secsLeft -= 1;
      if (secsLeft > 0) undoBtn.textContent = `Undo (${secsLeft}s)`;
    }, 1000);

    const timer = window.setTimeout(() => {
      window.clearInterval(countInterval);
      toast.style.transition = 'opacity 180ms ease';
      toast.style.opacity = '0';
      window.setTimeout(() => toast.remove(), 200);
    }, durationMs);

    undoBtn.addEventListener('click', () => {
      if (undone) return;
      undone = true;
      window.clearTimeout(timer);
      window.clearInterval(countInterval);
      toast.remove();
      haptic(10);
      if (typeof onUndo === 'function') onUndo();
    });

    toast.appendChild(textSpan);
    toast.appendChild(undoBtn);
    container.appendChild(toast);
  }

  /* ------------------------------------------------------------------------ */
  /* Confetti Burst & Weekly Milestone                                        */
  /* ------------------------------------------------------------------------ */

  function launchConfetti() {
    if (isReducedMotion()) return;
    const canvas = API().$('confetti-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    API().showEl(canvas);

    const colors = ['#22c55e', '#38bdf8', '#f59e0b', '#e879f9', '#f8fafc'];
    const particles = Array.from({ length: 70 }, () => ({
      x: w * 0.5 + (Math.random() - 0.5) * 180,
      y: h * 0.35 + (Math.random() - 0.5) * 60,
      vx: (Math.random() - 0.5) * 11,
      vy: -Math.random() * 10 - 3,
      size: Math.random() * 6 + 4,
      color: colors[Math.floor(Math.random() * colors.length)],
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.25,
    }));

    const start = performance.now();
    const DURATION = 1500;

    function frame(now) {
      const elapsed = now - start;
      ctx.clearRect(0, 0, w, h);
      const alpha = Math.max(0, 1 - elapsed / DURATION);
      particles.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.36;
        p.rot += p.vr;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
        ctx.restore();
      });
      if (elapsed < DURATION) {
        window.requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, w, h);
        API().hideEl(canvas);
      }
    }
    window.requestAnimationFrame(frame);
  }

  function celebrateTaskComplete() {
    haptic(15);
    playChime();
    launchConfetti();

    const state = API().getState();
    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    const doneThisWeek = (state.tasks || []).filter(
      (t) => t.status === 'complete' && (t.completedAt || t.updatedAt || 0) >= weekAgo
    ).length;

    if (doneThisWeek > 0 && doneThisWeek % 10 === 0) {
      window.setTimeout(() => {
        API().showToast(`🎉 ${doneThisWeek} tasks done this week!`, 'success');
      }, 450);
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Onboarding Wizard (4 steps, first launch only, skippable)                */
  /* ------------------------------------------------------------------------ */

  function isWizardOpen() {
    const el = API().$('modal-onboarding');
    return Boolean(el && !el.classList.contains('is-hidden'));
  }

  function openWizard(force = false) {
    const api = API();
    const state = api.getState();
    if (!force && state.settings && state.settings.onboarded) return;
    wizardStep = 1;
    wizardTelegramExpanded = false;
    const existingIds = state.slots.map((s) => s.id).filter((id) => PRESET_TOOLS.some((p) => p.id === id));
    wizardSelected = existingIds.length >= 2 ? existingIds : ['gemini', 'claude', 'grok', 'ai-studio'];
    if (!wizardSelected.includes(wizardCodingId)) wizardCodingId = wizardSelected[0] || 'gemini';
    if (!wizardSelected.includes(wizardPromptId)) wizardPromptId = wizardSelected[1] || wizardSelected[0] || 'claude';
    renderWizardStep();
    api.openModal('modal-onboarding');
  }

  function finishWizard(action = 'dashboard') {
    const api = API();
    const state = api.getState();
    state.settings.onboarded = true;
    // Also mark Help tour as shown so users aren't double-modal'd right after finishing wizard
    state.settings.tourShown = true;
    api.saveState();
    api.closeModal('modal-onboarding');
    api.notifyDataChanged();

    if (action === 'task') {
      api.switchTab('tasks');
      if (window.TasksModule && typeof window.TasksModule.openTaskFormModal === 'function') {
        window.TasksModule.openTaskFormModal(null);
      }
    } else if (action === 'help') {
      if (window.HelpModule && typeof window.HelpModule.openHelp === 'function') {
        window.HelpModule.openHelp();
      }
    } else {
      api.switchTab('dashboard');
    }
  }

  function applyChosenToolsAndRoles() {
    const api = API();
    const state = api.getState();

    // Create slots for chosen tools if they don't already exist
    const chosenTools = PRESET_TOOLS.filter((p) => wizardSelected.includes(p.id));
    chosenTools.forEach((tool) => {
      if (!api.findSlot(tool.id)) {
        state.slots.push({
          id: tool.id,
          name: tool.name,
          emoji: tool.emoji,
          launchUrl: tool.launchUrl,
          resetRule: tool.resetRule,
          status: 'ready',
          resetAt: null,
          startedAt: null,
          queuedTasks: [],
          verifiedCount: 0,
          pendingVerify: false,
        });
      }
    });

    // Ensure linked pools exist for chosen primary tools so role chains can pre-fill immediately
    const ensurePoolForSlot = (slotId) => {
      let pool = state.pools.find((p) => p.slotId === slotId);
      if (!pool) {
        const slot = api.findSlot(slotId);
        if (!slot) return null;
        pool = {
          id: api.generateId(`pool-${slotId}`),
          slotId,
          label: `${slot.name} #1`,
          keyHint: '',
          taskTypes: ['coding', 'writing', 'reasoning', 'fast_chat'],
          quotaTotal: 0,
          quotaUsed: 0,
          quotaUnit: 'tokens',
          resetRule: slot.resetRule || 'rolling_5h',
          resetAt: null,
          rpmLimit: 0,
          rpdLimit: 0,
          notes: 'Created by onboarding wizard',
          starred: false,
        };
        state.pools.push(pool);
      }
      return pool;
    };

    const execPool = ensurePoolForSlot(wizardCodingId);
    const pwPool = ensurePoolForSlot(wizardPromptId);

    if (pwPool) {
      state.roles.prompt_writer = [pwPool.id, ...(execPool && execPool.id !== pwPool.id ? [execPool.id] : [])];
    }
    if (execPool) {
      state.roles.executor = [execPool.id, ...(pwPool && pwPool.id !== execPool.id ? [pwPool.id] : [])];
    }
    api.saveState();
  }

  function renderWizardStep() {
    const api = API();
    const body = api.$('onboarding-body');
    const stepLabel = api.$('onboarding-step-label');
    const progress = api.$('onboarding-progress');
    if (!body || !stepLabel || !progress) return;

    stepLabel.textContent = `Step ${wizardStep} of 4`;
    progress.style.width = `${(wizardStep / 4) * 100}%`;
    body.innerHTML = '';

    if (wizardStep === 1) {
      body.appendChild(api.createEl('h2', 'text-xl font-semibold text-slate-100', I18N() ? I18N().t('onboardingTitle') : 'Welcome to AI Master Dashboard'));
      body.appendChild(api.createEl('p', 'text-sm text-slate-400 leading-relaxed', 'How many AI tools do you use? Pick 2 or more and we will set up your AI tools automatically.'));

      const chips = api.createEl('div', 'flex flex-wrap gap-2 pt-2');
      PRESET_TOOLS.forEach((tool) => {
        const selected = wizardSelected.includes(tool.id);
        const btn = api.createEl('button', `wizard-chip ${selected ? 'is-selected' : ''}`);
        btn.type = 'button';
        btn.setAttribute('aria-pressed', String(selected));
        btn.appendChild(api.createEl('span', 'ux-emoji', tool.emoji));
        btn.appendChild(api.createEl('span', '', tool.name));
        btn.addEventListener('click', () => {
          haptic(8);
          if (wizardSelected.includes(tool.id)) {
            wizardSelected = wizardSelected.filter((id) => id !== tool.id);
          } else {
            wizardSelected.push(tool.id);
          }
          renderWizardStep();
        });
        chips.appendChild(btn);
      });
      body.appendChild(chips);

      const foot = api.createEl('div', 'flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-4 border-t border-borderSubtle');
      const skipBtn = api.createEl('button', 'min-h-[44px] px-3 text-xs font-medium text-slate-400 hover:text-slate-100 underline', I18N() ? I18N().t('skipManual') : "Skip — I'll add manually");
      skipBtn.type = 'button';
      skipBtn.addEventListener('click', () => finishWizard('dashboard'));

      const nextBtn = api.createEl(
        'button',
        'min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold whitespace-nowrap',
        `Continue (${wizardSelected.length} selected)`
      );
      nextBtn.type = 'button';
      nextBtn.addEventListener('click', () => {
        if (wizardSelected.length < 2) {
          api.showToast('Pick at least 2 AI tools (or tap Skip)', 'warning');
          shakeEl(chips);
          return;
        }
        if (!wizardSelected.includes(wizardCodingId)) wizardCodingId = wizardSelected[0];
        if (!wizardSelected.includes(wizardPromptId)) wizardPromptId = wizardSelected[1] || wizardSelected[0];
        haptic(10);
        wizardStep = 2;
        renderWizardStep();
      });

      foot.appendChild(skipBtn);
      foot.appendChild(nextBtn);
      body.appendChild(foot);
      return;
    }

    if (wizardStep === 2) {
      body.appendChild(api.createEl('h2', 'text-xl font-semibold text-slate-100', 'Pick your primary AIs'));
      body.appendChild(api.createEl('p', 'text-sm text-slate-400 leading-relaxed', 'Which is your primary coding AI? And which one writes prompts best? We will pre-fill your role chains.'));

      const chosen = PRESET_TOOLS.filter((p) => wizardSelected.includes(p.id));
      const makePicker = (id, label, value, onChange) => {
        const wrap = api.createEl('div', 'space-y-1');
        const lbl = api.createEl('label', 'block text-xs font-semibold text-slate-200', label);
        lbl.setAttribute('for', id);
        const sel = api.createEl('select', 'w-full min-h-[44px] rounded-xl bg-canvas border border-borderSubtle px-3 text-sm text-slate-100');
        sel.id = id;
        chosen.forEach((t) => {
          const opt = api.createEl('option', '', `${t.emoji} ${t.name}`);
          opt.value = t.id;
          if (t.id === value) opt.selected = true;
          sel.appendChild(opt);
        });
        sel.addEventListener('change', () => onChange(sel.value));
        wrap.appendChild(lbl);
        wrap.appendChild(sel);
        return wrap;
      };

      body.appendChild(makePicker('wiz-coding-ai', 'Primary Coding AI (Executor)', wizardCodingId, (v) => { wizardCodingId = v; }));
      body.appendChild(makePicker('wiz-prompt-ai', 'Primary Prompt-Writing AI', wizardPromptId, (v) => { wizardPromptId = v; }));

      const foot = api.createEl('div', 'flex items-center justify-between gap-2 pt-4 border-t border-borderSubtle');
      const skipBtn = api.createEl('button', 'min-h-[44px] px-3 text-xs font-medium text-slate-400 hover:text-slate-100 underline', 'Skip step');
      skipBtn.type = 'button';
      skipBtn.addEventListener('click', () => {
        wizardStep = 3;
        renderWizardStep();
      });
      const nextBtn = api.createEl('button', 'min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold', 'Save & Next');
      nextBtn.type = 'button';
      nextBtn.addEventListener('click', () => {
        applyChosenToolsAndRoles();
        haptic(10);
        wizardStep = 3;
        renderWizardStep();
      });
      foot.appendChild(skipBtn);
      foot.appendChild(nextBtn);
      body.appendChild(foot);
      return;
    }

    if (wizardStep === 3) {
      const state = api.getState();
      body.appendChild(api.createEl('h2', 'text-xl font-semibold text-slate-100', 'Want reminders when AI is ready?'));
      body.appendChild(api.createEl('p', 'text-sm text-slate-400 leading-relaxed', 'Get an alert when a cooldown timer reaches 00:00:00. Everything stays local in this browser.'));

      const notifRow = api.createEl('div', 'rounded-xl bg-canvas border border-borderSubtle p-4 flex items-center justify-between gap-3');
      const nText = api.createEl('div');
      nText.appendChild(api.createEl('p', 'text-sm font-semibold text-slate-100', 'Browser notifications'));
      const permEl = api.createEl('p', 'text-xs text-slate-400', typeof Notification === 'undefined' ? 'Unavailable here — toasts will be used.' : `Status: ${Notification.permission}`);
      nText.appendChild(permEl);

      const allowBtn = api.createEl('button', 'min-h-[44px] px-4 rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 text-xs font-semibold whitespace-nowrap', 'Enable');
      allowBtn.type = 'button';
      allowBtn.addEventListener('click', async () => {
        if (typeof Notification === 'undefined') {
          api.showToast('In-app toasts are enabled instead', 'neutral');
          return;
        }
        try {
          const res = await Notification.requestPermission();
          state.settings.notificationsEnabled = res === 'granted';
          api.saveState();
          permEl.textContent = `Status: ${res}`;
          api.showToast(res === 'granted' ? '✓ Notifications enabled' : 'No problem — using in-app toasts');
        } catch {
          permEl.textContent = 'Blocked — using in-app toasts';
        }
      });
      notifRow.appendChild(nText);
      notifRow.appendChild(allowBtn);
      body.appendChild(notifRow);

      // Optional Telegram setup
      const tgToggle = api.createEl('button', 'min-h-[44px] px-1 text-xs font-medium text-emerald-400 hover:text-emerald-300 underline', wizardTelegramExpanded ? 'Hide Telegram setup' : 'Optional: set up Telegram bot reminder');
      tgToggle.type = 'button';
      tgToggle.addEventListener('click', () => {
        wizardTelegramExpanded = !wizardTelegramExpanded;
        renderWizardStep();
      });
      body.appendChild(tgToggle);

      if (wizardTelegramExpanded) {
        const tgBox = api.createEl('div', 'rounded-xl bg-canvas border border-borderSubtle p-3.5 space-y-2.5');
        const tokIn = api.createEl('input', 'w-full min-h-[44px] rounded-lg bg-surface border border-borderSubtle px-3 text-xs font-mono text-slate-100 placeholder:text-slate-500');
        tokIn.type = 'password';
        tokIn.placeholder = 'Telegram Bot Token';
        tokIn.value = state.settings.telegramBotToken || '';
        tokIn.addEventListener('input', () => { state.settings.telegramBotToken = tokIn.value.trim(); api.saveState(); });
        const chatIn = api.createEl('input', 'w-full min-h-[44px] rounded-lg bg-surface border border-borderSubtle px-3 text-xs font-mono text-slate-100 placeholder:text-slate-500');
        chatIn.type = 'text';
        chatIn.placeholder = 'Telegram Chat ID';
        chatIn.value = state.settings.telegramChatId || '';
        chatIn.addEventListener('input', () => { state.settings.telegramChatId = chatIn.value.trim(); api.saveState(); });
        tgBox.appendChild(tokIn);
        tgBox.appendChild(chatIn);
        body.appendChild(tgBox);
      }

      const foot = api.createEl('div', 'flex items-center justify-between gap-2 pt-4 border-t border-borderSubtle');
      const skipBtn = api.createEl('button', 'min-h-[44px] px-3 text-xs font-medium text-slate-400 hover:text-slate-100 underline', 'Skip reminders');
      skipBtn.type = 'button';
      skipBtn.addEventListener('click', () => { wizardStep = 4; renderWizardStep(); });
      const nextBtn = api.createEl('button', 'min-h-[44px] px-5 rounded-xl bg-accent hover:bg-accentHover text-slate-950 text-sm font-semibold', 'Next');
      nextBtn.type = 'button';
      nextBtn.addEventListener('click', () => { haptic(10); wizardStep = 4; renderWizardStep(); });
      foot.appendChild(skipBtn);
      foot.appendChild(nextBtn);
      body.appendChild(foot);
      return;
    }

    // Step 4: You're all set!
    body.appendChild(api.createEl('p', 'text-3xl', '🎉'));
    body.appendChild(api.createEl('h2', 'text-2xl font-semibold text-slate-100', "You're all set!"));
    body.appendChild(api.createEl('p', 'text-sm text-slate-400 leading-relaxed', 'Your AI tools and default role chains are ready. Pick where you want to start.'));

    const btns = api.createEl('div', 'grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3');
    const mkBtn = (label, cls, action) => {
      const b = api.createEl('button', `min-h-[48px] px-4 rounded-xl text-sm font-semibold transition-colors ${cls}`, label);
      b.type = 'button';
      b.addEventListener('click', () => { haptic(12); launchConfetti(); finishWizard(action); });
      return b;
    };
    btns.appendChild(mkBtn('+ First Task', 'bg-accent hover:bg-accentHover text-slate-950', 'task'));
    btns.appendChild(mkBtn('Open Dashboard', 'border border-borderSubtle bg-canvas hover:bg-surfaceHover text-slate-100', 'dashboard'));
    btns.appendChild(mkBtn('Read Help', 'border border-borderSubtle bg-canvas hover:bg-surfaceHover text-emerald-300', 'help'));
    body.appendChild(btns);
  }

  /* ------------------------------------------------------------------------ */
  /* Smart Suggestions Widget (Dashboard Top)                                 */
  /* ------------------------------------------------------------------------ */

  function computeSuggestions() {
    const api = API();
    const state = api.getState();
    const nowMs = Date.now();
    const list = [];

    // 1. Pools closing within 60m with queued tasks
    state.pools.forEach((p) => {
      const slot = api.findSlot(p.slotId);
      if (!slot || slot.status !== 'ready') return;
      if (p.resetAt && p.resetAt > nowMs && p.resetAt - nowMs <= 60 * 60 * 1000) {
        const mins = Math.max(1, Math.round((p.resetAt - nowMs) / 60000));
        const qCount = window.RolesModule && window.RolesModule.getTasksQueuedForPool
          ? window.RolesModule.getTasksQueuedForPool(p.id).length
          : 0;
        if (qCount > 0) {
          list.push({
            id: `closing_${p.id}`,
            text: `${p.label} closes in ${mins}m — ${qCount} ${qCount === 1 ? 'task' : 'tasks'} queued. Switch now?`,
            cta: 'Go',
            tone: 'amber',
            action: () => api.switchTab('radar'),
          });
        }
      }
    });

    // 2. Pool quota >= 85%
    state.pools.forEach((p) => {
      if (p.quotaTotal > 0) {
        const pct = Math.round((p.quotaUsed / p.quotaTotal) * 100);
        if (pct >= 85 && pct < 100) {
          list.push({
            id: `quota_${p.id}`,
            text: `${p.label} quota is ${pct}% used. Consider logging usage.`,
            cta: 'Log',
            tone: 'amber',
            action: () => api.switchTab('log'),
          });
        }
      }
    });

    // 3. Active tasks with no AI assigned
    const unassigned = (state.tasks || []).filter((t) => t.status !== 'complete' && !t.currentPoolId);
    if (unassigned.length > 0) {
      list.push({
        id: 'unassigned_tasks',
        text: `You have ${unassigned.length} ${unassigned.length === 1 ? 'task' : 'tasks'} with no AI assigned.`,
        cta: 'Assign',
        tone: 'emerald',
        action: () => api.switchTab('tasks'),
      });
    }

    // 4. Ready slot not currently used by any active task
    const usedSlots = new Set(
      (state.tasks || [])
        .filter((t) => t.status !== 'complete' && t.currentPoolId)
        .map((t) => {
          const p = api.findPool(t.currentPoolId);
          return p ? p.slotId : null;
        })
        .filter(Boolean)
    );
    const idleReady = state.slots.find((s) => s.status === 'ready' && !usedSlots.has(s.id));
    if (idleReady) {
      list.push({
        id: `idle_${idleReady.id}`,
        text: `${idleReady.name} is ready and no task is using it. Start something?`,
        cta: 'New Task',
        tone: 'emerald',
        action: () => {
          api.switchTab('tasks');
          if (window.TasksModule) window.TasksModule.openTaskFormModal(null);
        },
      });
    }

    return list.filter((s) => !dismissedSuggestionIds.has(s.id));
  }

  function renderSuggestions() {
    const api = API();
    const host = api.$('smart-suggestions-widget');
    if (!host) return;
    host.innerHTML = '';

    const state = api.getState();
    const seen = Array.isArray(state && state.settings && state.settings.seenTooltips)
      ? state.settings.seenTooltips
      : [];
    if (!seen.includes('home_how_it_works_dismissed')) {
      api.hideEl(host);
      return;
    }

    const items = computeSuggestions();
    if (items.length === 0) {
      api.hideEl(host);
      return;
    }

    api.showEl(host);
    const item = items[suggestionRotateIdx % items.length];
    const borderCls = item.tone === 'amber' ? 'border-amber-500/40 bg-amber-500/10' : 'border-emerald-500/35 bg-surface';
    const card = api.createEl('div', `ux-enter rounded-xl border ${borderCls} px-3.5 py-2.5 flex items-center justify-between gap-2.5`);

    const textEl = api.createEl('p', 'text-xs sm:text-sm text-slate-200 leading-snug min-w-0 flex-1', item.text);
    const actions = api.createEl('div', 'flex items-center gap-1.5 shrink-0');

    const goBtn = api.createEl(
      'button',
      'min-h-[44px] px-3 rounded-lg bg-accent hover:bg-accentHover text-slate-950 text-xs font-semibold whitespace-nowrap',
      item.cta
    );
    goBtn.type = 'button';
    goBtn.addEventListener('click', () => {
      haptic(10);
      item.action();
    });

    const dismissBtn = api.createEl(
      'button',
      'min-h-[44px] min-w-[44px] rounded-lg text-slate-400 hover:text-slate-100 hover:bg-canvas text-sm inline-flex items-center justify-center',
      '×'
    );
    dismissBtn.type = 'button';
    dismissBtn.setAttribute('aria-label', 'Dismiss suggestion');
    dismissBtn.addEventListener('click', () => {
      dismissedSuggestionIds.add(item.id);
      renderSuggestions();
    });

    actions.appendChild(goBtn);
    actions.appendChild(dismissBtn);
    card.appendChild(textEl);
    card.appendChild(actions);
    host.appendChild(card);
  }

  /* ------------------------------------------------------------------------ */
  /* Global Quick Actions Bar                                                 */
  /* ------------------------------------------------------------------------ */

  function setupQuickActionsBar() {
    const api = API();
    const bar = api.$('quick-actions-bar');
    if (!bar) return;

    const btnTask = api.$('qa-btn-task');
    const btnLog = api.$('qa-btn-log');
    const btnLaunch = api.$('qa-btn-launch');
    const btnDismiss = api.$('qa-btn-dismiss');

    if (btnTask) {
      btnTask.addEventListener('click', () => {
        haptic(10);
        api.switchTab('tasks');
        if (window.TasksModule) window.TasksModule.openTaskFormModal(null);
      });
    }
    if (btnLog) {
      btnLog.addEventListener('click', () => {
        haptic(10);
        api.switchTab('log');
        window.requestAnimationFrame(() => {
          const inp = api.$('log-prompt-input');
          if (inp) inp.focus();
        });
      });
    }
    if (btnLaunch) {
      btnLaunch.addEventListener('click', () => {
        haptic(12);
        const state = api.getState();
        const readySlot = state.slots.find((s) => s.status === 'ready');
        if (!readySlot) {
          api.showToast('All tools are cooling down right now', 'warning');
          api.switchTab('radar');
          return;
        }
        api.openToolUrl(readySlot);
        api.showToast(`Launched ${readySlot.name}`, 'success');
      });
    }
    if (btnDismiss) {
      btnDismiss.addEventListener('click', () => {
        quickBarDismissed = true;
        updateQuickActionsVisibility(api.getActiveTab());
      });
    }

    updateQuickActionsVisibility(api.getActiveTab());
  }

  function updateQuickActionsVisibility(tab) {
    const api = API();
    const bar = api.$('quick-actions-bar');
    if (!bar) return;
    const currentTab = tab || api.getActiveTab();
    const shouldShow = currentTab === 'dashboard' && !quickBarDismissed;
    if (shouldShow) api.showEl(bar);
    else api.hideEl(bar);
    document.body.classList.toggle('has-quick-bar', shouldShow);
  }

  /* ------------------------------------------------------------------------ */
  /* Pull-to-Refresh (Mobile Dashboard) + Last Updated Timestamp              */
  /* ------------------------------------------------------------------------ */

  function updateLastUpdatedLabel() {
    const api = API();
    const el = api.$('last-updated-label');
    if (!el) return;
    const prefix = I18N() ? I18N().t('lastUpdated') : 'Last updated';
    const secs = Math.floor((Date.now() - lastUpdatedMs) / 1000);
    if (secs < 10) el.textContent = `${prefix}: ${I18N() ? I18N().t('justNow') : 'just now'}`;
    else if (secs < 60) el.textContent = `${prefix}: ${secs}s ago`;
    else el.textContent = `${prefix}: ${Math.floor(secs / 60)}m ago`;
  }

  function triggerRefresh() {
    const api = API();
    const ptr = api.$('ptr-indicator');
    const txt = api.$('ptr-text');
    if (ptr) ptr.classList.add('is-visible');
    if (txt) txt.textContent = I18N() ? I18N().t('refreshing') : 'Refreshing…';
    haptic(10);

    window.setTimeout(() => {
      if (window.PoolsModule && window.PoolsModule.checkResets) window.PoolsModule.checkResets(Date.now());
      lastUpdatedMs = Date.now();
      api.notifyDataChanged();
      renderSuggestions();
      updateLastUpdatedLabel();
      if (ptr) ptr.classList.remove('is-visible');
      api.showToast('✓ Refreshed countdowns & radar', 'success');
    }, isReducedMotion() ? 50 : 380);
  }

  function setupPullToRefresh() {
    const api = API();
    const view = api.$('view-dashboard');
    if (!view) return;

    let startY = 0;
    let pulling = false;
    view.addEventListener('touchstart', (e) => {
      if (window.scrollY > 4 || e.touches.length !== 1) return;
      startY = e.touches[0].clientY;
      pulling = true;
    }, { passive: true });

    view.addEventListener('touchmove', (e) => {
      if (!pulling || e.touches.length !== 1) return;
      const dy = e.touches[0].clientY - startY;
      if (dy > 55) {
        const ptr = api.$('ptr-indicator');
        const txt = api.$('ptr-text');
        if (ptr) ptr.classList.add('is-visible');
        if (txt) txt.textContent = I18N() ? I18N().t('pullToRefresh') : 'Pull to refresh';
      }
    }, { passive: true });

    view.addEventListener('touchend', (e) => {
      if (!pulling) return;
      pulling = false;
      const endY = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0].clientY : startY;
      if (endY - startY > 75) {
        triggerRefresh();
      } else {
        const ptr = api.$('ptr-indicator');
        if (ptr) ptr.classList.remove('is-visible');
      }
    }, { passive: true });
  }

  /* ------------------------------------------------------------------------ */
  /* Drag-and-Drop / Reorder Helper                                           */
  /* ------------------------------------------------------------------------ */

  function bindReorderable(el, index, listKey, onMove) {
    el.classList.add('dnd-item');
    el.draggable = true;
    el.dataset.dndKey = listKey;
    el.dataset.dndIndex = String(index);

    el.addEventListener('dragstart', (e) => {
      el.classList.add('is-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', `${listKey}:${index}`);
      }
    });
    el.addEventListener('dragend', () => {
      el.classList.remove('is-dragging');
      document.querySelectorAll('.is-drag-over').forEach((n) => n.classList.remove('is-drag-over'));
    });
    el.addEventListener('dragover', (e) => {
      e.preventDefault();
      el.classList.add('is-drag-over');
    });
    el.addEventListener('dragleave', () => {
      el.classList.remove('is-drag-over');
    });
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('is-drag-over');
      const payload = e.dataTransfer ? e.dataTransfer.getData('text/plain') : '';
      const [key, rawIdx] = payload.split(':');
      const fromIdx = Number(rawIdx);
      if (key === listKey && Number.isInteger(fromIdx) && fromIdx !== index) {
        haptic(8);
        onMove(fromIdx, index);
      }
    });
  }

  /* ------------------------------------------------------------------------ */
  /* Sliding Bottom Nav Tab Underline                                         */
  /* ------------------------------------------------------------------------ */

  function updateNavIndicator() {
    const nav = API().$('bottom-nav');
    const indicator = API().$('nav-tab-indicator');
    if (!nav || !indicator) return;
    if (nav.offsetParent === null) {
      indicator.style.width = '0px';
      return;
    }
    const active = nav.querySelector('.nav-tab[aria-current="page"]') || nav.querySelector('.nav-tab[aria-selected="true"]');
    if (!active) {
      indicator.style.width = '0px';
      return;
    }
    const navRect = nav.getBoundingClientRect();
    const tabRect = active.getBoundingClientRect();
    indicator.style.width = `${tabRect.width}px`;
    indicator.style.transform = `translateX(${tabRect.left - navRect.left}px)`;
  }

  /* ------------------------------------------------------------------------ */
  /* Init                                                                     */
  /* ------------------------------------------------------------------------ */

  function init() {
    if (initialized) return;
    initialized = true;
    setupQuickActionsBar();
    setupPullToRefresh();
    renderSuggestions();
    updateLastUpdatedLabel();
    updateNavIndicator();

    window.addEventListener('resize', updateNavIndicator);
    if (suggestionTimerId) window.clearInterval(suggestionTimerId);
    suggestionTimerId = window.setInterval(() => {
      updateLastUpdatedLabel();
    }, 12000);
  }

  window.UXModule = {
    PRESET_TOOLS,
    init,
    haptic,
    playChime,
    shakeEl,
    showUndoToast,
    launchConfetti,
    celebrateTaskComplete,
    openWizard,
    finishWizard,
    isWizardOpen,
    renderSuggestions,
    triggerRefresh,
    updateLastUpdatedLabel,
    bindReorderable,
    updateNavIndicator,
    updateQuickActionsVisibility,
  };
})();
