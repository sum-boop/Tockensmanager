/**
 * AI Master Dashboard — Memora Memory Vault & MCP Hub Module (memory.js)
 * Replicates & integrates Memora (memora.codrihub.tech) core + MCP features:
 *  - Markdown Notes with YAML frontmatter export, folders, tags, pins, locks & Outside Changes
 *  - Accent-insensitive & fuzzy typo-tolerant instant search
 *  - Safe Markdown preview with clickable [[wikilinks]] & backlinks panel
 *  - Revision history, unified line diff & one-click rollback
 *  - Interactive 2D Force-Directed Knowledge Graph (Canvas, drag/pan/zoom)
 *  - Kanban Board (drag-drop + mobile arrow moves, linked to vault notes)
 *  - MCP Hub: Streamable HTTP endpoint, client config snippets, per-agent governance,
 *    Bearer token minting, folder scopes, secret masking, approval queue, 42-tool explorer & activity log
 *  - Deterministic zero-API-key Vault Console (runs real MCP tools offline on local server)
 *  - Bridge to AI Master Dashboard Tasks & Dashboard Snapshot
 */

(() => {
  'use strict';

  const API = () => window.AIDashboard;
  const HDR_REQUEST = { 'X-Requested-With': 'AI-Master-Dashboard' };
  const MODE_STORAGE_KEY = 'ai_dashboard_mem_pro';
  const WELCOME_KEY = 'ai_dashboard_mem_welcome_hidden';

  function loadBoolPref(key, fallback = false) {
    try {
      const val = window.localStorage.getItem(key);
      return val === null ? fallback : val === '1';
    } catch {
      return fallback;
    }
  }

  function saveBoolPref(key, value) {
    try {
      window.localStorage.setItem(key, value ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }

  const state = {
    initialized: false,
    loading: false,
    offline: false,
    requiresAuth: false,
    lastError: '',
    inlineError: '',
    fetchSeq: 0,
    lastUid: '',
    authSubscribed: false,
    authWaitTimedOut: false,
    authWaitTimer: null,
    advancedMode: loadBoolPref(MODE_STORAGE_KEY, false),
    welcomeHidden: loadBoolPref(WELCOME_KEY, false),
    subTab: 'notes', // 'notes' | 'graph' | 'board' | 'mcp' | 'console'
    overview: null,
    notes: [],
    folders: [],
    tags: [],
    filterFolder: '',
    filterTag: '',
    filterPinned: false,
    filterOutside: false,
    searchQuery: '',
    selectedNote: null,
    selectedHistory: [],
    editorMode: 'split', // 'edit' | 'split' | 'preview'
    editorDirty: false,
    addingFolder: false,
    historyModalOpen: false,
    diffResult: null,
    diffFrom: '',
    diffTo: '',
    graph: null,
    board: null,
    agents: [],
    approvals: [],
    activity: [],
    tools: [],
    protocolVersion: '2025-03-26',
    selectedToolName: 'search_memories',
    toolArgsText: '{\n  "query": "mcp"\n}',
    toolOutputText: '',
    snippetClient: 'claude',
    lastCreatedToken: null, // { name, token } shown once
    consoleEntries: [
      {
        kind: 'system',
        text: 'Vault Console ready (zero API keys needed). Type "help" or tap a quick command chip below.',
      },
    ],
    pollTimer: null,
  };

  // Interactive graph simulation state
  const graphSim = {
    nodes: [],
    edges: [],
    panX: 0,
    panY: 0,
    zoom: 1,
    draggingNode: null,
    panning: false,
    lastX: 0,
    lastY: 0,
    hoverId: null,
    rafId: null,
    tickCount: 0,
  };

  const FOLDER_COLORS = ['#7da2ff', '#34d399', '#fbbf24', '#c084fc', '#fb7185', '#38bdf8', '#f97316'];

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeExternalUrl(raw) {
    try {
      const u = new URL(String(raw || '').trim());
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
    } catch {
      return '';
    }
    return '';
  }

  function timeAgo(ts) {
    if (!ts) return 'never';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return `${Math.floor(diffSec / 86400)}d ago`;
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  function getMcpEndpoint() {
    if (window.location.protocol === 'file:') return 'http://localhost:3000/api/mcp';
    return `${window.location.origin}/api/mcp`;
  }

  function resetVaultState() {
    stopGraphSim();
    state.overview = null;
    state.notes = [];
    state.folders = [];
    state.tags = [];
    state.filterFolder = '';
    state.filterTag = '';
    state.filterPinned = false;
    state.filterOutside = false;
    state.searchQuery = '';
    state.selectedNote = null;
    state.selectedHistory = [];
    state.editorDirty = false;
    state.addingFolder = false;
    state.historyModalOpen = false;
    state.diffResult = null;
    state.diffFrom = '';
    state.diffTo = '';
    state.graph = null;
    state.board = null;
    state.agents = [];
    state.approvals = [];
    state.activity = [];
    state.lastCreatedToken = null;
    state.toolOutputText = '';
    state.inlineError = '';
  }

  function ensureAuthSubscribed() {
    if (state.authSubscribed) return;
    if (!window.AuthVault || typeof window.AuthVault.onAuthChange !== 'function') return;
    state.authSubscribed = true;
    window.AuthVault.onAuthChange(({ ready, configured, user }) => {
      const nextUid = user?.uid || '';
      const uidChanged = nextUid !== state.lastUid;
      state.lastUid = nextUid;

      if (uidChanged) {
        resetVaultState();
      }

      if (ready && configured && !user) {
        state.requiresAuth = true;
        state.offline = false;
      } else if (user) {
        state.requiresAuth = false;
      }

      const api = API();
      if (api && api.getActiveTab() === 'memory') {
        if (user) {
          refreshAll();
        } else {
          render();
        }
      }
    });
  }

  async function apiFetch(url, options = {}, _retried = false) {
    const method = (options.method || 'GET').toUpperCase();
    let headers = { ...(options.headers || {}) };
    if (method !== 'GET' && method !== 'HEAD') {
      headers['X-Requested-With'] = HDR_REQUEST['X-Requested-With'];
      if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    }
    if (window.AuthVault && typeof window.AuthVault.getAuthHeaders === 'function') {
      if (_retried && typeof window.AuthVault.getIdToken === 'function') {
        const fresh = await window.AuthVault.getIdToken(true);
        if (fresh) headers.Authorization = `Bearer ${fresh}`;
      } else {
        headers = await window.AuthVault.getAuthHeaders(headers);
      }
    }
    const fetchOpts = { ...options, headers, credentials: 'same-origin', cache: 'no-store' };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' && !fetchOpts.signal) {
      fetchOpts.signal = AbortSignal.timeout(12000);
    }
    const res = await fetch(url, fetchOpts);
    const ct = (res.headers.get('Content-Type') || '').toLowerCase();
    const isJson = ct.includes('application/json');
    const data = isJson ? await res.json() : await res.text();
    if (!res.ok) {
      if (res.status === 401 && isJson && data && data.requiresAuth && !_retried && window.AuthVault?.isSignedIn?.()) {
        return apiFetch(url, options, true);
      }
      const detail = isJson && data && data.detail ? ` (${data.detail})` : '';
      const rawMsg = (isJson && data && data.error) || `Request failed (${res.status})`;
      const err = new Error(rawMsg + detail);
      err.status = res.status;
      if (res.status === 401 && isJson && data && data.requiresAuth) {
        err.requiresAuth = true;
        state.requiresAuth = true;
        resetVaultState();
      }
      throw err;
    }
    return data;
  }

  function toast(msg, type = 'info') {
    const api = API();
    if (api && typeof api.showToast === 'function') api.showToast(msg, type);
  }

  function copyText(text, msg = 'Copied') {
    const api = API();
    if (api && typeof api.copyText === 'function') api.copyText(text, msg);
  }

  /* ------------------------------------------------------------------------ */
  /* Safe Markdown Renderer with [[wikilinks]]                                */
  /* ------------------------------------------------------------------------ */

  function renderInlineMd(escapedText) {
    // Protect inline code spans so [[wikilinks]] / #tags / *emphasis* inside backticks stay literal code
    const codeSpans = [];
    let out = escapedText.replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = codeSpans.length;
      codeSpans.push(`<code>${code}</code>`);
      return `\u0000ICODE_${idx}\u0000`;
    });
    // [[wikilinks|alias]]
    out = out.replace(/\[\[([^\]\n|]+)(?:\|([^\]\n]*))?\]\]/g, (_, targetRaw, aliasRaw) => {
      const target = targetRaw.trim();
      const label = (aliasRaw || targetRaw).trim();
      const exists = state.notes.some(
        (n) =>
          n.path.toLowerCase() === target.toLowerCase() ||
          n.path.toLowerCase() === `${target.toLowerCase()}.md` ||
          n.title.toLowerCase() === target.toLowerCase()
      );
      return `<button type="button" class="mem-wikilink${exists ? '' : ' is-broken'}" data-mem-wikilink="${esc(target)}" title="${exists ? 'Open note' : 'Create missing note'}">[[${esc(label)}]]</button>`;
    });
    // Safe markdown links [label](url)
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, (_, label, url) => {
      const safe = safeExternalUrl(url.replace(/&amp;/g, '&'));
      if (!safe) return label;
      return `<a href="${esc(safe)}" target="_blank" rel="noopener noreferrer" class="mem-wikilink">${label}</a>`;
    });
    // Bold & italic
    out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,;:!?])/g, '$1<em>$2</em>');
    // Inline #tags
    out = out.replace(/(^|\s)#([a-zA-Z][a-zA-Z0-9/_-]{1,35})\b/g, (_, prefix, tagName) => {
      const clean = tagName.replace(/&amp;/g, '&').trim();
      return `${prefix}<button type="button" class="mem-badge cursor-pointer" data-mem-tag-jump="${esc(clean)}">#${esc(clean)}</button>`;
    });
    // Restore inline code spans
    out = out.replace(/\u0000ICODE_(\d+)\u0000/g, (_, idx) => codeSpans[Number(idx)] || '');
    return out;
  }

  function renderMarkdownSafe(raw) {
    const src = String(raw || '');
    const codeBlocks = [];
    let working = src.replace(/```([a-zA-Z0-9_-]*)\r?\n([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push(`<pre><code${lang ? ` data-lang="${esc(lang)}"` : ''}>${esc(code)}</code></pre>`);
      return `\u0000CODEBLOCK_${idx}\u0000`;
    });

    const lines = working.split(/\r?\n/);
    const html = [];
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
      if (inUl) { html.push('</ul>'); inUl = false; }
      if (inOl) { html.push('</ol>'); inOl = false; }
    };

    for (const line of lines) {
      const cbMatch = line.match(/^\u0000CODEBLOCK_(\d+)\u0000$/);
      if (cbMatch) {
        closeLists();
        html.push(codeBlocks[Number(cbMatch[1])]);
        continue;
      }
      if (/^#{1,3}\s+/.test(line)) {
        closeLists();
        const level = line.match(/^(#{1,3})/)[1].length;
        const text = line.replace(/^#{1,3}\s+/, '');
        html.push(`<h${level}>${renderInlineMd(esc(text))}</h${level}>`);
      } else if (/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.test(line)) {
        if (!inUl) { closeLists(); html.push('<ul>'); inUl = true; }
        const m = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
        const checked = m[1].toLowerCase() === 'x';
        html.push(`<li style="list-style:none;margin-left:-1rem;">${checked ? '☑' : '☐'} ${renderInlineMd(esc(m[2]))}</li>`);
      } else if (/^\s*[-*]\s+(.*)$/.test(line)) {
        if (!inUl) { closeLists(); html.push('<ul>'); inUl = true; }
        html.push(`<li>${renderInlineMd(esc(line.replace(/^\s*[-*]\s+/, '')))}</li>`);
      } else if (/^\s*\d+\.\s+(.*)$/.test(line)) {
        if (!inOl) { closeLists(); html.push('<ol>'); inOl = true; }
        html.push(`<li>${renderInlineMd(esc(line.replace(/^\s*\d+\.\s+/, '')))}</li>`);
      } else if (/^>\s?(.*)$/.test(line)) {
        closeLists();
        html.push(`<blockquote>${renderInlineMd(esc(line.replace(/^>\s?/, '')))}</blockquote>`);
      } else if (!line.trim()) {
        closeLists();
      } else {
        closeLists();
        html.push(`<p>${renderInlineMd(esc(line))}</p>`);
      }
    }
    closeLists();
    return html.join('\n');
  }

  function renderMarkdown(raw) {
    return renderMarkdownSafe(raw);
  }

  /* ------------------------------------------------------------------------ */
  /* Data Loaders                                                             */
  /* ------------------------------------------------------------------------ */

  async function refreshAll({ silent = false } = {}) {
    ensureAuthSubscribed();
    const av = window.AuthVault;
    if (!av && window.location.protocol !== 'file:' && !state.authWaitTimedOut) {
      state.loading = true;
      if (!state.authWaitTimer) {
        state.authWaitTimer = window.setTimeout(() => {
          state.authWaitTimer = null;
          if (!window.AuthVault) {
            state.authWaitTimedOut = true;
            const api = API();
            if (api && api.getActiveTab() === 'memory') refreshAll();
          }
        }, 4000);
      }
      render();
      return;
    }
    if (av && av.isReady() && av.isConfigured() && !av.isSignedIn()) {
      state.requiresAuth = true;
      state.offline = false;
      state.loading = false;
      state.lastError = '';
      resetVaultState();
      render();
      return;
    }
    if (av && !av.isReady()) {
      state.loading = true;
      render();
      return;
    }
    const seq = ++state.fetchSeq;
    const requestedSubTab = state.subTab;
    if (!silent) {
      state.loading = true;
      render();
    }
    try {
      const qs = new URLSearchParams();
      if (state.filterFolder) qs.set('folder', state.filterFolder);
      if (state.filterTag) qs.set('tag', state.filterTag);
      if (state.filterPinned) qs.set('pinned', '1');
      if (state.filterOutside) qs.set('outside', '1');
      if (state.searchQuery.trim()) qs.set('q', state.searchQuery.trim());

      const [overview, notesRes] = await Promise.all([
        apiFetch('/api/vault/overview'),
        apiFetch(`/api/vault/notes?${qs.toString()}`),
      ]);
      if (seq !== state.fetchSeq) return;

      state.overview = overview;
      state.folders = overview.folders || [];
      state.tags = overview.tags || [];
      state.protocolVersion = overview.protocolVersion || '2025-03-26';
      state.offline = false;
      state.requiresAuth = false;
      state.lastError = '';
      state.inlineError = '';
      state.notes = notesRes.notes || [];

      if (requestedSubTab === 'graph') {
        try {
          const graphData = await apiFetch('/api/vault/graph');
          if (seq !== state.fetchSeq) return;
          state.graph = graphData;
        } catch (subErr) {
          if (subErr?.requiresAuth) throw subErr;
          state.inlineError = subErr?.message || 'Could not load knowledge graph';
        }
      } else if (requestedSubTab === 'board') {
        try {
          const boardData = await apiFetch('/api/vault/board');
          if (seq !== state.fetchSeq) return;
          state.board = boardData;
        } catch (subErr) {
          if (subErr?.requiresAuth) throw subErr;
          state.inlineError = subErr?.message || 'Could not load Kanban board';
        }
      } else if (requestedSubTab === 'mcp') {
        const [agR, apR, acR, tlR] = await Promise.allSettled([
          apiFetch('/api/vault/agents'),
          apiFetch('/api/vault/approvals'),
          apiFetch('/api/vault/activity?limit=60'),
          state.tools.length ? Promise.resolve({ tools: state.tools }) : apiFetch('/api/vault/tools'),
        ]);
        if (seq !== state.fetchSeq) return;
        const authFail = [agR, apR, acR, tlR].find((r) => r.status === 'rejected' && r.reason?.requiresAuth);
        if (authFail) throw authFail.reason;
        if (agR.status === 'fulfilled') state.agents = agR.value.agents || [];
        if (apR.status === 'fulfilled') state.approvals = apR.value.approvals || [];
        if (acR.status === 'fulfilled') state.activity = acR.value.activity || [];
        if (tlR.status === 'fulfilled') state.tools = tlR.value.tools || [];
        const firstFail = [agR, apR, acR, tlR].find((r) => r.status === 'rejected');
        if (firstFail) state.inlineError = firstFail.reason?.message || 'Some MCP Hub data failed to load';
      }

      if (state.selectedNote && !state.editorDirty) {
        const stillExists = state.notes.find((n) => n.id === state.selectedNote.id);
        if (stillExists && !silent) {
          const detail = await apiFetch(`/api/vault/note?id=${encodeURIComponent(stillExists.id)}`);
          if (seq !== state.fetchSeq) return;
          state.selectedNote = detail.note;
          state.selectedHistory = detail.history || [];
        }
      } else if (!state.selectedNote && state.notes.length > 0 && state.subTab === 'notes') {
        const detail = await apiFetch(`/api/vault/note?id=${encodeURIComponent(state.notes[0].id)}`);
        if (seq !== state.fetchSeq) return;
        state.selectedNote = detail.note;
        state.selectedHistory = detail.history || [];
      }
    } catch (err) {
      if (seq !== state.fetchSeq) return;
      if (err && err.requiresAuth) {
        state.requiresAuth = true;
        state.offline = false;
        state.inlineError = '';
        state.lastError = err.message || '';
      } else if (state.overview) {
        // Keep existing tabs & buttons usable instead of locking out the whole Memory view
        state.offline = false;
        state.inlineError = (err && err.message) || 'Vault request failed';
        console.warn('[Memory Vault] Partial request failure:', state.inlineError);
      } else {
        state.offline = true;
        state.lastError = (err && err.message) || 'Vault request failed';
        console.warn('[Memory Vault] Request failed:', state.lastError);
      }
    } finally {
      if (seq === state.fetchSeq) {
        state.loading = false;
        render();
        if (state.subTab === 'graph' && state.graph && !state.offline) {
          window.requestAnimationFrame(() => initGraphCanvas());
        }
      }
    }
  }

  async function selectNoteByRef(ref) {
    try {
      const detail = await apiFetch(`/api/vault/note?path=${encodeURIComponent(ref)}`);
      state.selectedNote = detail.note;
      state.selectedHistory = detail.history || [];
      state.diffResult = null;
      state.diffFrom = '';
      state.diffTo = '';
      state.editorDirty = false;
      state.subTab = 'notes';
      render();
    } catch {
      try {
        // Offer to create missing wikilink note
        const cleanName = String(ref || '').trim();
        const targetPath = cleanName.toLowerCase().endsWith('.md') ? cleanName : `${cleanName.toLowerCase().replace(/[^a-z0-9/]+/g, '-')}.md`;
        const created = await apiFetch('/api/vault/notes', {
          method: 'POST',
          body: JSON.stringify({
            path: targetPath,
            title: cleanName.split('/').pop().replace(/\.md$/i, ''),
            content: `# ${cleanName.split('/').pop().replace(/\.md$/i, '')}\n\nCreated from a wikilink.\n`,
            tags: [],
          }),
        });
        state.selectedNote = created.note;
        state.selectedHistory = created.history || [];
        state.diffResult = null;
        state.diffFrom = '';
        state.diffTo = '';
        state.subTab = 'notes';
        toast(`Created "${created.note.title}"`, 'success');
        await refreshAll({ silent: true });
      } catch (err) {
        toast(err.message || 'Could not open or create note', 'error');
      }
    }
  }

  async function syncDashboardSnapshot() {
    const api = API();
    if (!api) return;
    const appState = api.getState();
    try {
      await apiFetch('/api/vault/dashboard-snapshot', {
        method: 'POST',
        body: JSON.stringify({
          slots: (appState.slots || []).map((s) => ({
            id: s.id,
            name: s.name,
            status: s.status,
            resetAt: s.resetAt,
            queuedCount: (s.queuedTasks || []).length,
          })),
          pools: (appState.pools || []).map((p) => ({
            id: p.id,
            slotId: p.slotId,
            label: p.label,
            quotaTotal: p.quotaTotal,
            quotaUsed: p.quotaUsed,
            quotaUnit: p.quotaUnit,
            limitedUntil: p.limitedUntil,
            resetAt: p.resetAt,
          })),
          tasks: (appState.tasks || []).map((t) => ({
            id: t.id,
            title: t.title,
            type: t.type,
            status: t.status,
            currentRole: t.currentRole,
            currentPoolId: t.currentPoolId,
            needsSwitch: Boolean(t.needsSwitch),
          })),
        }),
      });
      toast('Dashboard snapshot synced for MCP agents', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Interactive Knowledge Graph (2D Force-Directed Canvas)                   */
  /* ------------------------------------------------------------------------ */

  function folderColor(folder) {
    const f = folder || 'root';
    let hash = 0;
    for (let i = 0; i < f.length; i += 1) hash = (hash * 31 + f.charCodeAt(i)) >>> 0;
    return FOLDER_COLORS[hash % FOLDER_COLORS.length];
  }

  function stopGraphSim() {
    if (graphSim.rafId) {
      window.cancelAnimationFrame(graphSim.rafId);
      graphSim.rafId = null;
    }
  }

  function initGraphCanvas() {
    const canvas = document.getElementById('mem-graph-canvas');
    if (!canvas || !state.graph) return;

    stopGraphSim();
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(300, Math.floor(rect.width));
    const height = Math.max(320, Math.floor(rect.height));
    canvas.width = width * dpr;
    canvas.height = height * dpr;

    const existingPos = new Map(graphSim.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
    const count = state.graph.nodes.length || 1;
    graphSim.nodes = state.graph.nodes.map((n, idx) => {
      const prev = existingPos.get(n.id);
      const angle = (idx / count) * Math.PI * 2;
      const radius = Math.min(width, height) * 0.28;
      return {
        ...n,
        x: prev ? prev.x : width / 2 + Math.cos(angle) * radius,
        y: prev ? prev.y : height / 2 + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
        r: Math.max(10, Math.min(24, 11 + n.degree * 2.8)),
        color: folderColor(n.folder),
      };
    });
    graphSim.edges = state.graph.edges.slice();
    graphSim.tickCount = 0;

    const isLight = () => document.documentElement.getAttribute('data-theme') === 'light';
    const ctx = canvas.getContext('2d');
    const byId = () => new Map(graphSim.nodes.map((n) => [n.id, n]));

    const toWorld = (cx, cy) => ({
      x: (cx - width / 2 - graphSim.panX) / graphSim.zoom + width / 2,
      y: (cy - height / 2 - graphSim.panY) / graphSim.zoom + height / 2,
    });

    const hitNode = (wx, wy) => {
      for (let i = graphSim.nodes.length - 1; i >= 0; i -= 1) {
        const n = graphSim.nodes[i];
        if (Math.hypot(n.x - wx, n.y - wy) <= n.r + 6) return n;
      }
      return null;
    };

    const draw = () => {
      const reduceMotion = document.body.classList.contains('reduce-motion');
      const nodeMap = byId();

      // Gentle force simulation for first ~160 ticks
      if (!reduceMotion && graphSim.tickCount < 180) {
        const nodes = graphSim.nodes;
        for (let i = 0; i < nodes.length; i += 1) {
          const a = nodes[i];
          if (graphSim.draggingNode === a) continue;
          // Center pull
          a.vx += (width / 2 - a.x) * 0.004;
          a.vy += (height / 2 - a.y) * 0.004;
          // Repulsion
          for (let j = i + 1; j < nodes.length; j += 1) {
            const b = nodes[j];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const distSq = dx * dx + dy * dy + 1;
            const force = Math.min(35, 3200 / distSq);
            const dist = Math.sqrt(distSq);
            const fx = (dx / dist) * force;
            const fy = (dy / dist) * force;
            a.vx -= fx;
            a.vy -= fy;
            if (graphSim.draggingNode !== b) {
              b.vx += fx;
              b.vy += fy;
            }
          }
        }
        for (const e of graphSim.edges) {
          const s = nodeMap.get(e.source);
          const t = nodeMap.get(e.target);
          if (!s || !t) continue;
          const dx = t.x - s.x;
          const dy = t.y - s.y;
          const dist = Math.sqrt(dx * dx + dy * dy) || 1;
          const pull = (dist - 125) * 0.015;
          const fx = (dx / dist) * pull;
          const fy = (dy / dist) * pull;
          if (graphSim.draggingNode !== s) { s.vx += fx; s.vy += fy; }
          if (graphSim.draggingNode !== t) { t.vx -= fx; t.vy -= fy; }
        }
        for (const n of nodes) {
          if (graphSim.draggingNode === n) continue;
          n.vx *= 0.82;
          n.vy *= 0.82;
          n.x += n.vx;
          n.y += n.vy;
        }
        graphSim.tickCount += 1;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = isLight() ? '#f8fafc' : '#050608';
      ctx.fillRect(0, 0, width, height);

      ctx.translate(width / 2 + graphSim.panX, height / 2 + graphSim.panY);
      ctx.scale(graphSim.zoom, graphSim.zoom);
      ctx.translate(-width / 2, -height / 2);

      // Connected set for hover highlight
      const connected = new Set();
      if (graphSim.hoverId) {
        connected.add(graphSim.hoverId);
        for (const e of graphSim.edges) {
          if (e.source === graphSim.hoverId) connected.add(e.target);
          if (e.target === graphSim.hoverId) connected.add(e.source);
        }
      }

      // Edges
      for (const e of graphSim.edges) {
        const s = nodeMap.get(e.source);
        const t = nodeMap.get(e.target);
        if (!s || !t) continue;
        const active = !graphSim.hoverId || (connected.has(s.id) && connected.has(t.id) && (s.id === graphSim.hoverId || t.id === graphSim.hoverId));
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(t.x, t.y);
        ctx.strokeStyle = active
          ? isLight() ? 'rgba(37, 99, 235, 0.55)' : 'rgba(125, 162, 255, 0.52)'
          : isLight() ? 'rgba(148, 163, 184, 0.25)' : 'rgba(148, 163, 184, 0.14)';
        ctx.lineWidth = active && graphSim.hoverId ? 2 : 1.3;
        ctx.stroke();
      }

      // Nodes
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const n of graphSim.nodes) {
        const dimmed = graphSim.hoverId && !connected.has(n.id);
        ctx.globalAlpha = dimmed ? 0.28 : 1;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        ctx.fillStyle = n.color;
        ctx.fill();
        ctx.lineWidth = n.id === graphSim.hoverId ? 3 : n.outside ? 2.5 : 1.5;
        ctx.strokeStyle = n.outside ? '#fbbf24' : isLight() ? '#0f172a' : '#000000';
        ctx.stroke();

        ctx.font = `${n.id === graphSim.hoverId ? '600' : '500'} 11.5px system-ui, -apple-system, sans-serif`;
        ctx.fillStyle = isLight() ? '#0f172a' : '#e2e8f0';
        const label = n.title.length > 26 ? `${n.title.slice(0, 24)}…` : n.title;
        ctx.fillText(label, n.x, n.y + n.r + 5);
        ctx.globalAlpha = 1;
      }

      ctx.restore();
      if (state.subTab === 'graph' && document.getElementById('mem-graph-canvas') === canvas) {
        graphSim.rafId = window.requestAnimationFrame(draw);
      }
    };

    let downX = 0;
    let downY = 0;
    let moved = false;

    canvas.onpointerdown = (ev) => {
      const r = canvas.getBoundingClientRect();
      const cx = ev.clientX - r.left;
      const cy = ev.clientY - r.top;
      downX = cx;
      downY = cy;
      moved = false;
      const w = toWorld(cx, cy);
      const hit = hitNode(w.x, w.y);
      if (hit) {
        graphSim.draggingNode = hit;
        graphSim.tickCount = 120;
      } else {
        graphSim.panning = true;
      }
      graphSim.lastX = cx;
      graphSim.lastY = cy;
      canvas.setPointerCapture(ev.pointerId);
    };

    canvas.onpointermove = (ev) => {
      const r = canvas.getBoundingClientRect();
      const cx = ev.clientX - r.left;
      const cy = ev.clientY - r.top;
      if (Math.hypot(cx - downX, cy - downY) > 4) moved = true;
      const w = toWorld(cx, cy);
      if (graphSim.draggingNode) {
        graphSim.draggingNode.x = w.x;
        graphSim.draggingNode.y = w.y;
        graphSim.draggingNode.vx = 0;
        graphSim.draggingNode.vy = 0;
      } else if (graphSim.panning) {
        graphSim.panX += cx - graphSim.lastX;
        graphSim.panY += cy - graphSim.lastY;
      } else {
        const hit = hitNode(w.x, w.y);
        graphSim.hoverId = hit ? hit.id : null;
        canvas.style.cursor = hit ? 'pointer' : 'grab';
      }
      graphSim.lastX = cx;
      graphSim.lastY = cy;
    };

    canvas.onpointerup = (ev) => {
      const r = canvas.getBoundingClientRect();
      const w = toWorld(ev.clientX - r.left, ev.clientY - r.top);
      if (!moved && graphSim.draggingNode) {
        selectNoteByRef(graphSim.draggingNode.path);
      } else if (!moved) {
        const hit = hitNode(w.x, w.y);
        if (hit) selectNoteByRef(hit.path);
      }
      graphSim.draggingNode = null;
      graphSim.panning = false;
    };

    canvas.onpointercancel = () => {
      graphSim.draggingNode = null;
      graphSim.panning = false;
    };

    canvas.onwheel = (ev) => {
      ev.preventDefault();
      const delta = ev.deltaY < 0 ? 1.1 : 0.9;
      graphSim.zoom = Math.max(0.4, Math.min(2.6, graphSim.zoom * delta));
    };

    draw();
  }

  /* ------------------------------------------------------------------------ */
  /* Console Command Runner (Zero-API-Key Deterministic MCP Helper)           */
  /* ------------------------------------------------------------------------ */

  async function runConsoleCommand(rawCmd) {
    const cmd = String(rawCmd || '').trim();
    if (!cmd) return;
    state.consoleEntries.push({ kind: 'user', text: `> ${cmd}` });

    const lower = cmd.toLowerCase();
    let tool = null;
    let args = {};

    if (lower === 'help') {
      state.consoleEntries.push({
        kind: 'system',
        text: [
          'Available commands (run real MCP tools with zero API keys):',
          '  stats               - Vault counts & health summary',
          '  search <query>      - Fuzzy accent-insensitive search',
          '  read <title/path>   - Read note contents & links',
          '  create <title>      - Create a new Markdown note',
          '  tag <tag>           - List notes with #tag',
          '  tags                - List all tags',
          '  recent              - Show recently updated notes',
          '  pinned              - Show pinned notes',
          '  outside             - List outside changes awaiting review',
          '  mark seen           - Mark all outside changes reviewed',
          '  orphans             - Find unlinked notes',
          '  broken links        - Find missing [[wikilinks]]',
          '  locks               - Show active concurrency locks',
          '  board               - Show Kanban board summary',
          '  history <path>      - Show revisions for a note',
          '  diff <path>         - Show latest line diff for a note',
          '  clear               - Clear console',
        ].join('\n'),
      });
      render();
      return;
    }

    if (lower === 'clear') {
      state.consoleEntries = [{ kind: 'system', text: 'Console cleared.' }];
      render();
      return;
    }

    if (lower === 'stats') { tool = 'get_vault_stats'; }
    else if (lower === 'tags') { tool = 'list_tags'; }
    else if (lower === 'recent') { tool = 'get_recent_memories'; args = { limit: 10 }; }
    else if (lower === 'pinned') { tool = 'list_pinned'; }
    else if (lower === 'outside') { tool = 'list_outside'; }
    else if (lower === 'mark seen') { tool = 'mark_seen'; args = { path: '*' }; }
    else if (lower === 'orphans') { tool = 'list_orphans'; }
    else if (lower === 'broken links' || lower === 'broken') { tool = 'list_broken_links'; }
    else if (lower === 'locks') { tool = 'list_locks'; }
    else if (lower === 'board') { tool = 'get_board'; }
    else if (lower.startsWith('search ')) { tool = 'search_memories'; args = { query: cmd.slice(7).trim() }; }
    else if (lower.startsWith('read ')) { tool = 'read_memory'; args = { path: cmd.slice(5).trim() }; }
    else if (lower.startsWith('tag ')) { tool = 'find_by_tag'; args = { tag: cmd.slice(4).trim().replace(/^#/, '') }; }
    else if (lower.startsWith('history ')) { tool = 'get_history'; args = { path: cmd.slice(8).trim() }; }
    else if (lower.startsWith('diff ')) { tool = 'diff_memory'; args = { path: cmd.slice(5).trim() }; }
    else if (lower.startsWith('create ')) {
      const title = cmd.slice(7).trim();
      tool = 'write_memory';
      args = {
        path: `notes/${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'note'}.md`,
        title,
        content: `# ${title}\n\nCreated from Vault Console.\n`,
        tags: ['note'],
      };
    } else {
      // Fallback: fuzzy search the vault
      tool = 'search_memories';
      args = { query: cmd };
    }

    try {
      const res = await apiFetch('/api/vault/tools/call', {
        method: 'POST',
        body: JSON.stringify({ name: tool, arguments: args }),
      });
      const text = (res.result && res.result.content && res.result.content[0] && res.result.content[0].text) || JSON.stringify(res, null, 2);
      state.consoleEntries.push({ kind: res.ok ? 'result' : 'error', tool, text });
      if (tool === 'write_memory' || tool === 'mark_seen') {
        await refreshAll({ silent: true });
      }
    } catch (err) {
      state.consoleEntries.push({ kind: 'error', text: err.message });
    }
    render();
    const log = document.getElementById('mem-console-log');
    if (log) log.scrollTop = log.scrollHeight;
  }

  /* ------------------------------------------------------------------------ */
  /* Render Helpers                                                           */
  /* ------------------------------------------------------------------------ */

  function renderHeader() {
    const s = state.overview ? state.overview.stats : {};
    const pendingCount = s.pendingApprovals || 0;
    const outsideCount = s.outside || 0;
    const pro = state.advancedMode;

    const welcomeCard =
      !pro && !state.welcomeHidden
        ? `
      <div class="mem-welcome">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 class="text-sm font-semibold text-slate-100">New here? Start in 3 simple steps</h3>
            <p class="mem-hint mt-0.5">Think of this tab as your personal AI notebook. No coding needed.</p>
          </div>
          <button id="mem-hide-welcome" type="button" class="ds-btn ds-btn-ghost ds-btn-sm">Got it, hide</button>
        </div>
        <div class="mem-welcome-steps">
          <button type="button" class="mem-step-card" data-mem-goto="notes">
            <div class="flex items-center font-semibold text-sm text-slate-100">
              <span class="mem-step-num">1</span>Save Notes &amp; Prompts
            </div>
            <p class="mem-hint mt-1">Keep ideas, instructions, and snippets safe in one searchable place.</p>
          </button>
          <button type="button" class="mem-step-card" data-mem-goto="board">
            <div class="flex items-center font-semibold text-sm text-slate-100">
              <span class="mem-step-num">2</span>Track Work on Board
            </div>
            <p class="mem-hint mt-1">Move simple cards from To Do → Working → Done.</p>
          </button>
          <button type="button" class="mem-step-card" data-mem-goto="mcp">
            <div class="flex items-center font-semibold text-sm text-slate-100">
              <span class="mem-step-num">3</span>Connect AI Apps (Optional)
            </div>
            <p class="mem-hint mt-1">Let Claude or Cursor safely read your notes — you stay in control.</p>
          </button>
        </div>
      </div>`
        : '';

    const statsHtml = pro
      ? `
        <div class="mem-stats-grid">
          <div class="mem-stat"><div class="mem-stat-val">${esc(s.notes ?? 0)}</div><div class="mem-stat-label">Notes</div></div>
          <div class="mem-stat"><div class="mem-stat-val">${esc(s.links ?? 0)}</div><div class="mem-stat-label">Wikilinks</div></div>
          <div class="mem-stat"><div class="mem-stat-val">${esc(s.boardCards ?? 0)}</div><div class="mem-stat-label">Board Cards</div></div>
          <div class="mem-stat"><div class="mem-stat-val">${esc(outsideCount)}</div><div class="mem-stat-label">New Imports</div></div>
          <div class="mem-stat"><div class="mem-stat-val">${esc(s.activeAgents ?? 0)}</div><div class="mem-stat-label">Connected Apps</div></div>
          <div class="mem-stat"><div class="mem-stat-val ${pendingCount ? 'text-amber-300' : ''}">${esc(pendingCount)}</div><div class="mem-stat-label">Waiting Approval</div></div>
        </div>`
      : `
        <div class="grid grid-cols-3 gap-2">
          <div class="mem-stat"><div class="mem-stat-val">${esc(s.notes ?? 0)}</div><div class="mem-stat-label">Saved Notes</div></div>
          <div class="mem-stat"><div class="mem-stat-val">${esc(s.boardCards ?? 0)}</div><div class="mem-stat-label">To-Do Cards</div></div>
          <div class="mem-stat"><div class="mem-stat-val ${pendingCount ? 'text-amber-300' : ''}">${esc(pendingCount || s.activeAgents || 0)}</div><div class="mem-stat-label">${pendingCount ? 'Need Review' : 'Connected Apps'}</div></div>
        </div>`;

    return `
      <div class="mb-4 flex flex-col gap-3">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 class="text-xl font-semibold text-slate-100">${pro ? 'Memory &amp; MCP Vault' : 'My Notes &amp; Memory'}</h2>
            <p class="text-sm text-slate-400 mt-0.5">
              ${pro
                ? 'Markdown second brain, wikilink graph, Kanban, revision diffs &amp; live 42-tool MCP server.'
                : 'Save your notes, ideas &amp; prompts — and optionally share them safely with your AI apps.'}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            ${(() => {
              const user = window.AuthVault?.getUser?.();
              if (!user) return '';
              const label = user.displayName || user.email || 'Account';
              const initial = String(label).charAt(0).toUpperCase();
              const safePhoto = safeExternalUrl(user.photoURL || '');
              return `
                <div class="mem-user-chip" title="Private vault for ${esc(user.email || label)}">
                  ${safePhoto
                    ? `<img src="${esc(safePhoto)}" alt="" class="auth-avatar" referrerpolicy="no-referrer" />`
                    : `<span class="auth-avatar auth-avatar-fallback" aria-hidden="true">${esc(initial)}</span>`}
                  <span class="mem-user-chip-label">${esc(label)}</span>
                </div>
                <button id="mem-signout-btn" type="button" class="ds-btn ds-btn-ghost ds-btn-sm">Sign out</button>`;
            })()}
            <div class="mem-mode-switch" role="group" aria-label="View mode">
              <button type="button" class="mem-mode-btn ${!pro ? 'is-active' : ''}" data-mem-mode="simple">Simple</button>
              <button type="button" class="mem-mode-btn ${pro ? 'is-active' : ''}" data-mem-mode="pro">Pro Tools</button>
            </div>
            ${pro ? `
            <label class="ds-btn ds-btn-secondary ds-btn-sm cursor-pointer">
              Import .md
              <input id="mem-import-input" type="file" accept=".md,.markdown,.txt" multiple class="sr-only" />
            </label>
            <button id="mem-export-all" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">Export Backup</button>` : ''}
            <button id="mem-new-note-btn" type="button" class="ds-btn ds-btn-primary ds-btn-sm">+ New Note</button>
          </div>
        </div>

        ${welcomeCard}
        ${statsHtml}

        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="mem-subnav" role="tablist" aria-label="Memory vault sections">
            <button type="button" class="mem-subtab" role="tab" data-mem-subtab="notes" aria-selected="${state.subTab === 'notes'}">
              Notes ${outsideCount ? `<span class="mem-badge mem-badge-amber">${outsideCount}</span>` : ''}
            </button>
            <button type="button" class="mem-subtab" role="tab" data-mem-subtab="board" aria-selected="${state.subTab === 'board'}">Board</button>
            <button type="button" class="mem-subtab" role="tab" data-mem-subtab="graph" aria-selected="${state.subTab === 'graph'}">${pro ? 'Graph' : 'Note Map'}</button>
            <button type="button" class="mem-subtab" role="tab" data-mem-subtab="mcp" aria-selected="${state.subTab === 'mcp'}">
              ${pro ? 'MCP Hub' : 'Connect AI'} ${pendingCount ? `<span class="mem-badge mem-badge-amber">${pendingCount}</span>` : pro ? `<span class="mem-badge">42</span>` : ''}
            </button>
            <button type="button" class="mem-subtab" role="tab" data-mem-subtab="console" aria-selected="${state.subTab === 'console'}">${pro ? 'Console' : 'Quick Check'}</button>
          </div>
          <div class="flex items-center gap-2">
            ${!pro && state.welcomeHidden ? '<button id="mem-show-welcome" type="button" class="ds-btn ds-btn-ghost ds-btn-sm">Show Guide</button>' : ''}
            <button id="mem-open-github" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">GitHub Hub</button>
            <button id="mem-refresh-btn" type="button" class="ds-btn ds-btn-ghost ds-btn-sm">Refresh</button>
          </div>
        </div>
      </div>
    `;
  }

  function renderNotesView() {
    const note = state.selectedNote;
    const folderChips = state.folders
      .map(
        (f) => `<button type="button" class="mem-folder-chip ${state.filterFolder === f.name ? 'is-active' : ''}" data-mem-folder="${esc(f.name)}">${esc(f.name)} <span class="opacity-70">${f.count}</span></button>`
      )
      .join('');

    const tagChips = state.tags
      .slice(0, 12)
      .map(
        (t) => `<button type="button" class="mem-folder-chip ${state.filterTag === t.tag ? 'is-active' : ''}" data-mem-tag="${esc(t.tag)}">#${esc(t.tag)} <span class="opacity-70">${t.count}</span></button>`
      )
      .join('');

    const noteItems = state.notes.length
      ? state.notes
          .map(
            (n) => `
          <button type="button" class="mem-note-item ${note && note.id === n.id ? 'is-active' : ''}" data-mem-select-note="${esc(n.id)}">
            <div class="flex items-center justify-between gap-2">
              <span class="text-sm font-medium text-slate-100 truncate">${n.pinned ? '★ ' : ''}${esc(n.title)}</span>
              <span class="flex items-center gap-1 shrink-0">
                ${n.outside ? '<span class="mem-badge mem-badge-amber" title="New outside change">new</span>' : ''}
                ${n.lockedBy ? '<span class="mem-badge mem-badge-red" title="Locked">🔒</span>' : ''}
              </span>
            </div>
            <div class="text-xs text-slate-400 truncate mt-0.5 font-mono">${esc(n.path)}</div>
            ${n.snippet ? `<div class="text-xs text-slate-300 mt-1 line-clamp-2">${esc(n.snippet)}</div>` : ''}
          </button>`
          )
          .join('')
      : '<p class="text-xs text-slate-400 p-4 text-center">No notes match the current filter.</p>';

    const pro = state.advancedMode;
    const linkableOptions = state.notes
      .filter((n) => !note || n.id !== note.id)
      .slice(0, 40)
      .map((n) => `<option value="${esc(n.path)}">${esc(n.title)}</option>`)
      .join('');

    const editorHtml = note
      ? `
      <div class="mem-card p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex-1 min-w-[200px] space-y-1.5">
            <input id="mem-edit-title" type="text" value="${esc(note.title)}" aria-label="Note title" placeholder="Give your note a title…"
              class="w-full min-h-[42px] rounded-lg bg-canvas border border-borderSubtle px-3 text-base font-semibold text-slate-100" />
            <div class="flex flex-wrap items-center gap-2">
              ${pro ? `<input id="mem-edit-path" type="text" value="${esc(note.path)}" aria-label="Note path" title="Folder and file name (moving automatically updates links)"
                class="flex-1 min-w-[160px] min-h-[34px] rounded-lg bg-canvas border border-borderSubtle px-2.5 text-xs font-mono text-slate-300" />` : `<input id="mem-edit-path" type="hidden" value="${esc(note.path)}" />`}
              <input id="mem-edit-tags" type="text" value="${esc((note.tags || []).join(', '))}" placeholder="Add labels (e.g. idea, prompt, work)" aria-label="Note tags"
                class="flex-1 min-w-[140px] min-h-[36px] rounded-lg bg-canvas border border-borderSubtle px-2.5 text-xs text-slate-300" />
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-borderSubtle">
          <div class="inline-flex items-center gap-1 p-0.5 rounded-lg bg-canvas border border-borderSubtle">
            <button type="button" class="px-2.5 py-1.5 rounded text-xs font-medium ${state.editorMode === 'edit' ? 'bg-surface text-slate-100' : 'text-slate-400'}" data-mem-edmode="edit">Write</button>
            <button type="button" class="px-2.5 py-1.5 rounded text-xs font-medium ${state.editorMode === 'split' ? 'bg-surface text-slate-100' : 'text-slate-400'}" data-mem-edmode="split">Side by Side</button>
            <button type="button" class="px-2.5 py-1.5 rounded text-xs font-medium ${state.editorMode === 'preview' ? 'bg-surface text-slate-100' : 'text-slate-400'}" data-mem-edmode="preview">Read</button>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <button id="mem-save-note" type="button" class="ds-btn ds-btn-primary ds-btn-sm">Save Note</button>
            <button id="mem-pin-note" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">${note.pinned ? 'Unpin' : 'Pin Top'}</button>
            <button id="mem-send-task" type="button" class="ds-btn ds-btn-secondary ds-btn-sm" title="Attach this note to your current Task">Use in Task</button>
            ${pro ? `<button id="mem-lock-note" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">${note.lockedBy ? 'Unlock' : 'Lock'}</button>` : ''}
            <button id="mem-history-btn" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">${pro ? `History (${esc((state.selectedHistory || []).length)})` : 'Past Versions'}</button>
            ${pro ? `<button id="mem-download-md" type="button" class="ds-btn ds-btn-ghost ds-btn-sm">.md</button>` : ''}
            <button id="mem-delete-note" type="button" class="ds-btn ds-btn-ghost ds-btn-sm text-rose-400">Delete</button>
          </div>
        </div>

        ${linkableOptions && state.editorMode !== 'preview' ? `
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <span class="text-slate-400">Connect to another note:</span>
            <select id="mem-insert-link-select" class="min-h-[32px] rounded-lg bg-canvas border border-borderSubtle px-2 text-xs text-slate-200 max-w-[220px]">
              <option value="">Choose a note…</option>
              ${linkableOptions}
            </select>
            <button id="mem-insert-link-btn" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">+ Insert Link</button>
          </div>` : ''}

        ${note.outside ? `
          <div class="px-3 py-2 rounded-lg border border-amber-500/35 bg-amber-500/10 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
            <span>This note was added from outside. Take a quick look, then click Done.</span>
            <button id="mem-mark-note-seen" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">Done Reviewing</button>
          </div>` : ''}

        <div class="${state.editorMode === 'split' ? 'mem-split-grid' : ''}">
          ${state.editorMode !== 'preview' ? `<textarea id="mem-edit-content" class="mem-editor-area" aria-label="Note text" placeholder="Start typing your note here… You can write normal text, checklists, or prompts.">${esc(note.content)}</textarea>` : ''}
          ${state.editorMode !== 'edit' ? `<div id="mem-preview-pane" class="mem-preview">${renderMarkdown(note.content)}</div>` : ''}
        </div>

        <div class="pt-3 border-t border-borderSubtle grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div>
            <div class="font-semibold text-slate-300 mb-1.5">${pro ? 'Outgoing [[Wikilinks]]' : 'Links to other notes'} (${(note.outgoing || []).length})</div>
            <div class="flex flex-wrap gap-1.5">
              ${(note.outgoing || []).length
                ? note.outgoing.map((l) => `<button type="button" class="mem-folder-chip" data-mem-wikilink="${esc(l.target)}">${l.exists ? '→' : '+'} ${esc(l.alias)}${l.exists ? '' : ' (create)'}</button>`).join('')
                : '<span class="text-slate-500">None yet — use "+ Insert Link" above to connect notes.</span>'}
            </div>
          </div>
          <div>
            <div class="font-semibold text-slate-300 mb-1.5">${pro ? 'Backlinks' : 'Notes mentioning this'} (${(note.backlinks || []).length})</div>
            <div class="flex flex-wrap gap-1.5">
              ${(note.backlinks || []).length
                ? note.backlinks.map((b) => `<button type="button" class="mem-folder-chip" data-mem-wikilink="${esc(b.path)}">← ${esc(b.title)}</button>`).join('')
                : '<span class="text-slate-500">No other notes link here yet.</span>'}
            </div>
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>Saved ${timeAgo(note.updatedAt)}${pro ? ` by ${esc(note.updatedBy || 'user')} · ${formatBytes(note.sizeBytes)}` : ''}</span>
          ${state.editorDirty ? '<span class="text-amber-300">Not saved yet — click Save Note</span>' : '<span class="text-emerald-400">All changes saved</span>'}
        </div>
      </div>`
      : `
      <div class="mem-card p-10 text-center space-y-3">
        <p class="text-slate-200 font-medium">No note open yet</p>
        <p class="mem-hint">Pick a note from the list, or tap below to start writing.</p>
        <button id="mem-empty-new" type="button" class="ds-btn ds-btn-primary ds-btn-sm">+ Write First Note</button>
      </div>`;

    const historyModal = state.historyModalOpen && note ? renderHistoryPanel(note) : '';

    return `
      <div class="mem-notes-layout">
        <aside class="mem-card p-3 space-y-3">
          <div class="flex gap-2">
            <input id="mem-search-input" type="search" value="${esc(state.searchQuery)}" placeholder="Search your notes…" aria-label="Search notes"
              class="flex-1 min-w-0 min-h-[40px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100 placeholder:text-slate-500" />
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button type="button" class="mem-folder-chip ${!state.filterFolder && !state.filterTag && !state.filterPinned && !state.filterOutside ? 'is-active' : ''}" data-mem-filter="all">All</button>
            <button type="button" class="mem-folder-chip ${state.filterPinned ? 'is-active' : ''}" data-mem-filter="pinned">Pinned</button>
            <button type="button" class="mem-folder-chip ${state.filterOutside ? 'is-active' : ''}" data-mem-filter="outside">New Imports</button>
            ${state.filterOutside ? '<button id="mem-mark-all-seen" type="button" class="mem-folder-chip">Mark all done</button>' : ''}
          </div>
          <div>
            <div class="flex items-center justify-between mb-1.5">
              <span class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Folders</span>
              <button id="mem-add-folder-btn" type="button" class="text-xs text-sky-400 hover:underline">${state.addingFolder ? 'Cancel' : '+ Folder'}</button>
            </div>
            ${state.addingFolder ? `
              <form id="mem-add-folder-form" class="flex gap-1.5 mb-2">
                <input id="mem-new-folder-name" type="text" placeholder="e.g. work or ideas" required
                  class="flex-1 min-w-0 min-h-[32px] rounded-lg bg-canvas border border-borderSubtle px-2 text-xs text-slate-100" />
                <button type="submit" class="ds-btn ds-btn-primary ds-btn-sm">Add</button>
              </form>` : ''}
            <div class="flex flex-wrap gap-1.5">${folderChips || '<span class="text-xs text-slate-500">All in main folder</span>'}</div>
          </div>
          ${tagChips ? `<div><div class="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-1.5">Labels</div><div class="flex flex-wrap gap-1.5">${tagChips}</div></div>` : ''}
          <div class="pt-2 border-t border-borderSubtle space-y-1 max-h-[420px] overflow-y-auto">${noteItems}</div>
        </aside>
        <div class="space-y-4 min-w-0">
          ${editorHtml}
          ${historyModal}
        </div>
      </div>
    `;
  }

  function renderHistoryPanel(note) {
    const pro = state.advancedMode;
    const revs = state.selectedHistory || [];
    const defaultFrom = state.diffFrom && revs.some((r) => r.id === state.diffFrom)
      ? state.diffFrom
      : (revs[1] ? revs[1].id : (revs[0] ? revs[0].id : ''));
    const defaultTo = state.diffTo && revs.some((r) => r.id === state.diffTo)
      ? state.diffTo
      : (revs[0] ? revs[0].id : '');
    const buildOptions = (selectedId) =>
      revs
        .map((r) => `<option value="${esc(r.id)}"${r.id === selectedId ? ' selected' : ''}>${new Date(r.timestamp).toLocaleString()} — ${esc(r.author)} (${esc(r.summary)})</option>`)
        .join('');
    const diffHtml = state.diffResult
      ? `
        <div class="flex items-center gap-3 text-xs">
          <span class="text-emerald-400">+${state.diffResult.added} added</span>
          <span class="text-rose-400">-${state.diffResult.removed} removed</span>
        </div>
        <div class="mem-diff-box">
          ${(state.diffResult.lines || []).map((l) => `<div class="mem-diff-line mem-diff-${l.type}">${l.type === 'add' ? '+ ' : l.type === 'del' ? '- ' : '  '}${esc(l.line)}</div>`).join('')}
        </div>`
      : '';

    return `
      <div class="mem-card p-4 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-semibold text-slate-100">${pro ? 'Revision History &amp; Diff' : 'Past Versions'} — ${esc(note.title)}</h3>
          <button id="mem-close-history" type="button" class="ds-btn ds-btn-ghost ds-btn-sm">Close</button>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
          <label class="text-xs text-slate-400 space-y-1">${pro ? 'From revision' : 'Older version'}
            <select id="mem-diff-from" class="w-full min-h-[38px] rounded-lg bg-canvas border border-borderSubtle px-2 text-xs text-slate-100">${buildOptions(defaultFrom)}</select>
          </label>
          <label class="text-xs text-slate-400 space-y-1">${pro ? 'To revision' : 'Newer version'}
            <select id="mem-diff-to" class="w-full min-h-[38px] rounded-lg bg-canvas border border-borderSubtle px-2 text-xs text-slate-100">${buildOptions(defaultTo)}</select>
          </label>
        </div>
        <div class="flex flex-wrap gap-2">
          <button id="mem-run-diff" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">${pro ? 'Compare Diff' : 'See What Changed'}</button>
        </div>
        ${diffHtml}
        <div class="space-y-1.5 max-h-[240px] overflow-y-auto pt-2 border-t border-borderSubtle">
          ${revs
            .map(
              (r, idx) => `
            <div class="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-canvas border border-borderSubtle text-xs">
              <div class="min-w-0">
                <div class="font-medium text-slate-200">${esc(r.summary)}</div>
                <div class="text-slate-400">${new Date(r.timestamp).toLocaleString()} · ${esc(r.author)} · ${formatBytes(r.sizeBytes)}</div>
              </div>
              ${idx > 0 ? `<button type="button" class="ds-btn ds-btn-secondary ds-btn-sm" data-mem-restore-rev="${esc(r.id)}">Restore</button>` : '<span class="mem-badge mem-badge-emerald">latest</span>'}
            </div>`
            )
            .join('')}
        </div>
      </div>
    `;
  }

  function renderGraphView() {
    const g = state.graph || { nodes: [], edges: [], orphans: [], brokenLinks: [], folders: [] };
    return `
      <div class="space-y-4">
        <div class="mem-card p-3 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>Drag nodes, drag canvas to pan, scroll to zoom, click any node to open it.</span>
            <div class="flex flex-wrap gap-1.5">
              ${g.folders.map((f) => `<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-canvas border border-borderSubtle"><span style="width:8px;height:8px;border-radius:99px;background:${folderColor(f)};display:inline-block;"></span>${esc(f)}</span>`).join('')}
            </div>
          </div>
          <div class="mem-graph-wrap">
            <canvas id="mem-graph-canvas" class="mem-graph-canvas" aria-label="Knowledge graph visualization"></canvas>
            <div class="mem-graph-hud">
              <button id="mem-zoom-in" type="button" class="ds-btn ds-btn-secondary ds-btn-sm" aria-label="Zoom in">+</button>
              <button id="mem-zoom-out" type="button" class="ds-btn ds-btn-secondary ds-btn-sm" aria-label="Zoom out">−</button>
              <button id="mem-zoom-reset" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">Reset</button>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="mem-card p-4 space-y-2">
            <h3 class="text-sm font-semibold text-slate-100">${state.advancedMode ? 'Orphan Notes' : 'Notes not linked yet'} (${g.orphans.length})</h3>
            <p class="text-xs text-slate-400">Open any note below and click "+ Insert Link" to connect it to others.</p>
            <div class="flex flex-wrap gap-1.5 pt-1">
              ${g.orphans.length
                ? g.orphans.map((o) => `<button type="button" class="mem-folder-chip" data-mem-wikilink="${esc(o.path)}">${esc(o.title)}</button>`).join('')
                : '<span class="text-xs text-emerald-400">Great! Every note is connected.</span>'}
            </div>
          </div>
          <div class="mem-card p-4 space-y-2">
            <h3 class="text-sm font-semibold text-slate-100">${state.advancedMode ? 'Broken Wikilinks' : 'Missing Linked Notes'} (${g.brokenLinks.length})</h3>
            <p class="text-xs text-slate-400">Links mentioning a note you haven't written yet. Click Create to make it.</p>
            <div class="space-y-1.5 pt-1">
              ${g.brokenLinks.length
                ? g.brokenLinks.map((b) => `<div class="flex items-center justify-between gap-2 text-xs bg-canvas border border-borderSubtle rounded-lg px-2.5 py-1.5"><span class="text-slate-300 truncate">${esc(b.sourceTitle)} → <strong class="text-amber-300">${esc(b.missingTarget)}</strong></span><button type="button" class="ds-btn ds-btn-secondary ds-btn-sm" data-mem-wikilink="${esc(b.missingTarget)}">Create</button></div>`).join('')
                : '<span class="text-xs text-emerald-400">All links work cleanly.</span>'}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderBoardView() {
    const cols = (state.board && state.board.columns) || [];
    const colOrder = cols.map((c) => c.id);
    const friendlyColTitle = (col) => {
      if (state.advancedMode) return col.title;
      if (col.id === 'inbox') return 'To Do';
      if (col.id === 'active') return 'Working';
      if (col.id === 'review') return 'Check';
      if (col.id === 'done') return 'Done';
      return col.title;
    };
    return `
      <div class="space-y-4">
        <div class="mem-card p-3 space-y-2.5">
          <p class="mem-hint">Add anything you want to finish. Drag cards between columns (or use the ← / → arrows on your phone).</p>
          <form id="mem-board-add-form" class="flex flex-wrap gap-2 items-center">
            <input id="mem-card-title" type="text" placeholder="What do you need to do?" required
              class="flex-1 min-w-[200px] min-h-[40px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100" />
            <select id="mem-card-col" class="min-h-[40px] rounded-lg bg-canvas border border-borderSubtle px-2.5 text-xs text-slate-100">
              ${cols.map((c) => `<option value="${esc(c.id)}">${esc(friendlyColTitle(c))}</option>`).join('')}
            </select>
            <select id="mem-card-priority" class="min-h-[40px] rounded-lg bg-canvas border border-borderSubtle px-2.5 text-xs text-slate-100">
              <option value="medium">Normal</option>
              <option value="high">Urgent</option>
              <option value="low">Later</option>
            </select>
            ${state.advancedMode ? `<input id="mem-card-note" type="text" placeholder="Optional note path…"
              class="min-w-[160px] min-h-[40px] rounded-lg bg-canvas border border-borderSubtle px-2.5 text-xs font-mono text-slate-300" />` : `<input id="mem-card-note" type="hidden" value="" />`}
            <button type="submit" class="ds-btn ds-btn-primary ds-btn-sm">+ Add Card</button>
          </form>
        </div>

        <div class="mem-kanban">
          ${cols
            .map((col, colIdx) => {
              const prevCol = colIdx > 0 ? colOrder[colIdx - 1] : null;
              const nextCol = colIdx < colOrder.length - 1 ? colOrder[colIdx + 1] : null;
              return `
                <section class="mem-kanban-col" data-mem-col="${esc(col.id)}">
                  <div class="flex items-center justify-between">
                    <h3 class="text-sm font-semibold text-slate-100">${esc(friendlyColTitle(col))}</h3>
                    <span class="mem-badge">${col.cards.length}</span>
                  </div>
                  ${col.cards.length
                    ? col.cards
                        .map(
                          (card) => `
                        <article class="mem-kanban-card space-y-2" draggable="true" data-mem-card-id="${esc(card.id)}">
                          <div class="flex items-start justify-between gap-2">
                            <p class="text-sm font-medium text-slate-100 leading-snug">${esc(card.title)}</p>
                            <span class="mem-badge ${card.priority === 'high' ? 'mem-badge-red' : card.priority === 'low' ? 'mem-badge-emerald' : 'mem-badge-amber'}">${esc(state.advancedMode ? card.priority : card.priority === 'high' ? 'Urgent' : card.priority === 'low' ? 'Later' : 'Normal')}</span>
                          </div>
                          ${card.body ? `<p class="text-xs text-slate-400 leading-relaxed">${esc(card.body)}</p>` : ''}
                          ${card.notePath ? `<button type="button" class="mem-wikilink text-xs font-mono" data-mem-wikilink="${esc(card.notePath)}">[[${esc(card.notePath)}]]</button>` : ''}
                          <div class="flex items-center justify-between gap-1 pt-1 border-t border-borderSubtle">
                            <div class="flex gap-1">
                              ${prevCol ? `<button type="button" class="ds-btn ds-btn-ghost ds-btn-sm px-2" data-mem-move-card="${esc(card.id)}" data-mem-move-to="${esc(prevCol)}" aria-label="Move left">←</button>` : ''}
                              ${nextCol ? `<button type="button" class="ds-btn ds-btn-ghost ds-btn-sm px-2" data-mem-move-card="${esc(card.id)}" data-mem-move-to="${esc(nextCol)}" aria-label="Move right">→</button>` : ''}
                            </div>
                            <button type="button" class="text-xs text-rose-400 hover:underline px-1" data-mem-del-card="${esc(card.id)}">Delete</button>
                          </div>
                        </article>`
                        )
                        .join('')
                    : '<p class="text-xs text-slate-500 py-6 text-center">Drop cards here</p>'}
                </section>`;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  function getClientSnippet(client) {
    const endpoint = getMcpEndpoint();
    const tokenPlaceholder = state.lastCreatedToken ? state.lastCreatedToken.token : 'YOUR_AGENT_TOKEN';
    if (client === 'claude') {
      return `claude mcp add --transport http memora-dashboard "${endpoint}" \\\n  --header "Authorization: Bearer ${tokenPlaceholder}"`;
    }
    if (client === 'cursor') {
      return JSON.stringify(
        {
          mcpServers: {
            'memora-dashboard': {
              url: endpoint,
              headers: { Authorization: `Bearer ${tokenPlaceholder}` },
            },
          },
        },
        null,
        2
      );
    }
    if (client === 'curl') {
      return `curl -X POST "${endpoint}" \\\n  -H "Authorization: Bearer ${tokenPlaceholder}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;
    }
    return JSON.stringify(
      {
        url: endpoint,
        transport: 'streamable-http',
        protocolVersion: state.protocolVersion,
        headers: { Authorization: `Bearer ${tokenPlaceholder}` },
      },
      null,
      2
    );
  }

  function roleLabel(role) {
    if (state.advancedMode) return role;
    if (role === 'read-only') return 'View only';
    if (role === 'approval-required') return 'Safe (Ask first)';
    if (role === 'full-control') return 'Full access';
    return role;
  }

  function renderMcpHubView() {
    const endpoint = getMcpEndpoint();
    const pending = state.approvals.filter((a) => a.status === 'pending');
    const pro = state.advancedMode;

    return `
      <div class="space-y-4">
        ${!pro ? `
          <div class="mem-welcome">
            <h3 class="text-sm font-semibold text-slate-100">How to connect an AI app (Optional)</h3>
            <p class="mem-hint mt-1">
              You don't need this if you only use the app yourself. If you use <strong>Claude Code</strong> or <strong>Cursor</strong> and want it to read your saved notes safely, just follow these 3 steps:
            </p>
            <div class="mem-welcome-steps">
              <div class="mem-step-card">
                <div class="font-semibold text-xs text-slate-100"><span class="mem-step-num">1</span>Add your app below</div>
                <p class="mem-hint mt-1">Type a name and keep <strong>Safe mode</strong> selected so it asks you before editing anything.</p>
              </div>
              <div class="mem-step-card">
                <div class="font-semibold text-xs text-slate-100"><span class="mem-step-num">2</span>Copy your private key</div>
                <p class="mem-hint mt-1">It works like a password. You can pause or remove it anytime.</p>
              </div>
              <div class="mem-step-card">
                <div class="font-semibold text-xs text-slate-100"><span class="mem-step-num">3</span>Paste the setup command</div>
                <p class="mem-hint mt-1">Click <strong>Copy Setup</strong> and paste it into Claude Code or Cursor.</p>
              </div>
            </div>
          </div>` : ''}

        <!-- Step 1: Agent Governance (shown first for beginners!) -->
        <div class="mem-card p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm font-semibold text-slate-100">${pro ? 'Connected Agents &amp; Permissions' : 'Step 1 — Add an AI App'}</h3>
              <p class="mem-hint mt-0.5">${pro ? 'Issue SHA-256 hashed Bearer tokens with role &amp; folder controls.' : 'Give your AI app a friendly name and choose what it is allowed to do.'}</p>
            </div>
            <button id="mem-sync-dashboard-btn" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">${pro ? 'Sync Dashboard Snapshot' : 'Share My AI Limits'}</button>
          </div>
          <form id="mem-agent-form" class="grid grid-cols-1 sm:grid-cols-2 ${pro ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-2 items-end">
            <label class="text-xs text-slate-400 space-y-1">${pro ? 'Agent Name' : 'App Name'}
              <input id="mem-agent-name" type="text" required placeholder="e.g. Claude Code"
                class="w-full min-h-[38px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100" />
            </label>
            <label class="text-xs text-slate-400 space-y-1">${pro ? 'Permission Mode' : 'What can it do?'}
              <select id="mem-agent-role" class="w-full min-h-[38px] rounded-lg bg-canvas border border-borderSubtle px-2.5 text-xs text-slate-100">
                <option value="approval-required">${pro ? 'Approval required' : 'Safe — Ask me first (Recommended)'}</option>
                <option value="read-only">${pro ? 'Read-only' : 'View only — Cannot edit notes'}</option>
                <option value="full-control">${pro ? 'Full control' : 'Full access — Can edit directly'}</option>
              </select>
            </label>
            ${pro ? `
            <label class="text-xs text-slate-400 space-y-1">Folder Scope (optional)
              <input id="mem-agent-folders" type="text" placeholder="guides, projects"
                class="w-full min-h-[38px] rounded-lg bg-canvas border border-borderSubtle px-3 text-xs font-mono text-slate-200" />
            </label>` : `<input id="mem-agent-folders" type="hidden" value="" />`}
            <label class="inline-flex items-center gap-2 min-h-[38px] text-xs text-slate-300 cursor-pointer">
              <input id="mem-agent-mask" type="checkbox" checked /> ${pro ? 'Mask secrets' : 'Hide passwords &amp; keys'}
            </label>
            <button type="submit" class="ds-btn ds-btn-primary ds-btn-sm min-h-[38px]">${pro ? 'Create Agent' : 'Get Key'}</button>
          </form>

          ${state.lastCreatedToken ? `
            <div class="p-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 space-y-2">
              <div class="flex items-center justify-between gap-2">
                <p class="text-sm font-semibold text-emerald-300">Private key ready for "${esc(state.lastCreatedToken.name)}" — save it now (only shown once)</p>
                <button id="mem-dismiss-token" type="button" class="ds-btn ds-btn-ghost ds-btn-sm">Done</button>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <code class="flex-1 min-w-0 px-3 py-2 rounded-lg bg-canvas border border-emerald-500/30 font-mono text-xs text-emerald-200 break-all">${esc(state.lastCreatedToken.token)}</code>
                <button id="mem-copy-new-token" type="button" class="ds-btn ds-btn-primary ds-btn-sm">Copy Key</button>
              </div>
            </div>` : ''}

          <div class="space-y-2 pt-2 border-t border-borderSubtle">
            ${state.agents.length
              ? state.agents
                  .map(
                    (a) => `
                  <div class="p-3 rounded-lg bg-canvas border border-borderSubtle flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div class="min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="font-semibold text-slate-100">${esc(a.name)}</span>
                        <span class="mem-badge ${a.active ? 'mem-badge-emerald' : 'mem-badge-red'}">${a.active ? 'connected' : 'paused'}</span>
                        <span class="mem-badge">${esc(roleLabel(a.role))}</span>
                        ${a.maskSecrets ? `<span class="mem-badge mem-badge-amber">${pro ? 'masked' : 'keys hidden'}</span>` : ''}
                      </div>
                      <div class="text-slate-400 mt-0.5 ${pro ? 'font-mono' : ''}">
                        ${pro ? `${esc(a.tokenPrefix)}… · Folders: ${a.allowedFolders.length ? esc(a.allowedFolders.join(', ')) : 'all'} · ` : ''}Last used: ${timeAgo(a.lastSeenAt)}
                      </div>
                    </div>
                    <div class="flex flex-wrap items-center gap-1.5">
                      <select class="min-h-[32px] rounded bg-surface border border-borderSubtle px-2 text-xs text-slate-200" data-mem-agent-role-set="${esc(a.id)}" aria-label="Change permission for ${esc(a.name)}">
                        <option value="read-only" ${a.role === 'read-only' ? 'selected' : ''}>${pro ? 'Read-only' : 'View only'}</option>
                        <option value="approval-required" ${a.role === 'approval-required' ? 'selected' : ''}>${pro ? 'Approval' : 'Ask first'}</option>
                        <option value="full-control" ${a.role === 'full-control' ? 'selected' : ''}>${pro ? 'Full' : 'Full access'}</option>
                      </select>
                      <button type="button" class="ds-btn ds-btn-secondary ds-btn-sm" data-mem-agent-toggle="${esc(a.id)}" data-mem-next-active="${!a.active}">${a.active ? 'Pause' : 'Turn On'}</button>
                      <button type="button" class="ds-btn ds-btn-ghost ds-btn-sm text-rose-400" data-mem-agent-del="${esc(a.id)}">Remove</button>
                    </div>
                  </div>`
                  )
                  .join('')
              : '<p class="text-xs text-slate-400">No AI apps connected yet. Add one above whenever you are ready.</p>'}
          </div>
        </div>

        <!-- Step 2: Approval Queue (always visible if items pending, or in Pro mode) -->
        ${(pending.length > 0 || pro) ? `
        <div class="mem-card p-4 space-y-3">
          <h3 class="text-sm font-semibold text-slate-100">${pro ? 'Approval Queue' : 'Waiting for Your OK'} (${pending.length})</h3>
          ${pending.length
            ? pending
                .map(
                  (item) => `
                <div class="p-3 rounded-lg bg-canvas border border-amber-500/35 space-y-2 text-xs">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span class="font-semibold text-amber-200">${esc(item.agentName)}</span>
                      <span class="text-slate-400"> wants to make a change: </span>
                      <span class="text-slate-200">${esc(item.summary)}</span>
                      <span class="text-slate-500"> · ${timeAgo(item.createdAt)}</span>
                    </div>
                    <div class="flex gap-1.5">
                      <button type="button" class="ds-btn ds-btn-primary ds-btn-sm" data-mem-approve="${esc(item.id)}">Allow</button>
                      <button type="button" class="ds-btn ds-btn-destructive ds-btn-sm" data-mem-reject="${esc(item.id)}">Reject</button>
                    </div>
                  </div>
                  ${pro && item.diffPreview ? `<pre class="mem-code-block">${esc(item.diffPreview)}</pre>` : ''}
                </div>`
                )
                .join('')
            : '<p class="text-xs text-slate-400">Nothing waiting for review right now.</p>'}
        </div>` : ''}

        <!-- Step 3: Endpoint & Client Setup -->
        <div class="mem-card p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm font-semibold text-slate-100">${pro ? 'Streamable HTTP MCP Endpoint' : 'Step 2 &amp; 3 — Paste into Your AI App'}</h3>
              <p class="text-xs text-slate-400">${pro ? `Protocol ${esc(state.protocolVersion)} · ${state.tools.length || 42} tools · Bearer token required` : 'Pick your app below, click Copy Setup, and paste it in.'}</p>
            </div>
            <button id="mem-copy-endpoint" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">Copy Link</button>
          </div>
          ${pro ? `<div class="px-3 py-2 rounded-lg bg-canvas border border-borderSubtle font-mono text-xs text-sky-300 break-all">${esc(endpoint)}</div>` : ''}

          <div class="flex flex-wrap gap-1.5 pt-1">
            ${(pro ? ['claude', 'cursor', 'json', 'curl'] : ['claude', 'cursor'])
              .map(
                (c) => `<button type="button" class="mem-folder-chip ${state.snippetClient === c ? 'is-active' : ''}" data-mem-snippet="${c}">${c === 'claude' ? 'Claude Code' : c === 'cursor' ? 'Cursor' : c === 'curl' ? 'cURL' : 'Generic JSON'}</button>`
              )
              .join('')}
            <button id="mem-copy-snippet" type="button" class="ds-btn ds-btn-primary ds-btn-sm ml-auto">Copy Setup</button>
          </div>
          <pre class="mem-code-block">${esc(getClientSnippet(state.snippetClient))}</pre>
          ${!pro ? `<p class="mem-hint">Want all 42 raw MCP developer tools, custom folder rules, or activity logs? Switch to <strong>Pro Tools</strong> at the top right.</p>` : ''}
        </div>

        ${pro ? `
        <!-- Interactive 42-Tool Tester (Pro mode only) -->
        <div class="mem-card p-4 space-y-3">
          <h3 class="text-sm font-semibold text-slate-100">Interactive MCP Tool Runner (${state.tools.length} tools)</h3>
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div class="space-y-2">
              <select id="mem-tool-select" class="w-full min-h-[38px] rounded-lg bg-canvas border border-borderSubtle px-2.5 text-xs font-mono text-slate-100">
                ${state.tools.map((t) => `<option value="${esc(t.name)}" ${t.name === state.selectedToolName ? 'selected' : ''}>${esc(t.name)} — ${esc(t.description.slice(0, 60))}</option>`).join('')}
              </select>
              <textarea id="mem-tool-args" rows="6" class="w-full rounded-lg bg-canvas border border-borderSubtle p-2.5 font-mono text-xs text-slate-100" aria-label="Tool JSON arguments">${esc(state.toolArgsText)}</textarea>
              <button id="mem-run-tool-btn" type="button" class="ds-btn ds-btn-primary ds-btn-sm">Execute Tool</button>
            </div>
            <pre class="mem-code-block max-h-[260px] overflow-y-auto">${esc(state.toolOutputText || '// Tool response appears here...')}</pre>
          </div>
        </div>

        <!-- Activity Audit Log (Pro mode only) -->
        <div class="mem-card p-4 space-y-2">
          <h3 class="text-sm font-semibold text-slate-100">Recent Vault &amp; MCP Activity</h3>
          <div class="space-y-1.5 max-h-[280px] overflow-y-auto">
            ${state.activity
              .map(
                (act) => `
              <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-canvas border border-borderSubtle text-xs">
                <div class="min-w-0">
                  <span class="font-semibold text-slate-200">${esc(act.actor)}</span>
                  <code class="ml-1.5 text-sky-300">${esc(act.tool)}</code>
                  <span class="ml-1.5 text-slate-400">${esc(act.summary)}</span>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <span class="mem-badge ${act.status === 'ok' ? 'mem-badge-emerald' : act.status === 'pending' ? 'mem-badge-amber' : 'mem-badge-red'}">${esc(act.status)}</span>
                  <span class="text-slate-500 tabular-nums">${timeAgo(act.timestamp)}</span>
                </div>
              </div>`
              )
              .join('')}
          </div>
        </div>` : ''}
      </div>
    `;
  }

  function renderConsoleView() {
    const pro = state.advancedMode;
    const quickCards = [
      { cmd: 'stats', title: 'Summary', desc: 'Count all notes, links & apps' },
      { cmd: 'recent', title: 'Recent Notes', desc: 'See what you edited last' },
      { cmd: 'pinned', title: 'Pinned Notes', desc: 'Show your favorite notes' },
      { cmd: 'outside', title: 'New Imports', desc: 'Review files added outside' },
      { cmd: 'orphans', title: 'Unlinked Notes', desc: 'Find notes with no links yet' },
      { cmd: 'broken links', title: 'Missing Links', desc: 'Links to notes not made yet' },
      { cmd: 'tags', title: 'All Labels', desc: 'See every label you use' },
      { cmd: 'board', title: 'Board Check', desc: 'Quick list of your board cards' },
    ];
    return `
      <div class="mem-card p-4 space-y-3">
        <div>
          <h3 class="text-sm font-semibold text-slate-100">${pro ? 'Vault Command Console (Local MCP Runner)' : 'One-Tap Quick Check'}</h3>
          <p class="mem-hint mt-0.5">${pro ? 'Run instant deterministic vault &amp; MCP commands offline — zero API keys needed.' : 'Tap any button below to check your notes — no typing needed.'}</p>
        </div>
        <div class="mem-quick-grid">
          ${quickCards
            .map(
              (c) => `
            <button type="button" class="mem-quick-btn" data-mem-cmd="${esc(c.cmd)}">
              <div class="text-xs font-semibold text-slate-100">${esc(c.title)}</div>
              <div class="mem-hint mt-0.5">${esc(c.desc)}</div>
            </button>`
            )
            .join('')}
        </div>
        <div id="mem-console-log" class="mem-console-log space-y-2.5">
          ${state.consoleEntries
            .map(
              (entry) => `
            <div class="${entry.kind === 'user' ? 'text-sky-300 font-semibold' : entry.kind === 'error' ? 'text-rose-400' : 'text-slate-200'}">
              ${pro && entry.tool ? `<div class="text-[11px] text-emerald-400 mb-0.5">tool: ${esc(entry.tool)}</div>` : ''}
              <pre style="white-space:pre-wrap;margin:0;font-family:inherit;">${esc(entry.text)}</pre>
            </div>`
            )
            .join('')}
        </div>
        <form id="mem-console-form" class="flex gap-2">
          <input id="mem-console-input" type="text" placeholder="${pro ? 'Type command e.g. search mcp, create Daily Log, orphans…' : 'Search or type e.g. create Shopping List'}" autocomplete="off"
            class="flex-1 min-w-0 min-h-[42px] rounded-lg bg-canvas border border-borderSubtle px-3 text-sm text-slate-100" />
          <button type="submit" class="ds-btn ds-btn-primary ds-btn-sm">Go</button>
        </form>
      </div>
    `;
  }

  function renderAuthLockScreen() {
    const av = window.AuthVault;
    const configured = av ? av.isConfigured() : false;
    const ready = av ? av.isReady() : false;
    const errText = av?.getError?.() || '';
    const errDomain = av?.getErrorDomain?.() || '';
    return `
      <div class="mem-auth-lock" id="mem-auth-lock">
        <div class="mem-auth-lock-icon" aria-hidden="true">🔒</div>
        <div>
          <h2 class="text-xl font-semibold" style="color:var(--color-text)">Your Private Memory &amp; MCP Vault</h2>
          <p class="text-sm mt-1" style="color:var(--color-text-muted)">
            Sign in with Google to unlock your own 100% isolated private vault. Other users can never see your notes, Kanban cards, MCP tokens, or synced GitHub files.
          </p>
        </div>
        <div class="mem-auth-features">
          <div class="mem-auth-feature">
            <strong>100% Separate Storage</strong>
            Every user gets their own private server vault folder &amp; cloud backup.
          </div>
          <div class="mem-auth-feature">
            <strong>Private MCP Tokens</strong>
            AI agents connected with your token can only read your vault.
          </div>
          <div class="mem-auth-feature">
            <strong>Safe GitHub Sync</strong>
            Pull repos &amp; push notes privately without leaking across accounts.
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button id="mem-google-signin-btn" type="button" class="ds-btn ds-btn-primary" ${ready && !configured ? 'disabled' : ''}>
            ${!ready ? 'Loading login…' : configured ? 'Sign in with Google to Unlock' : 'Login Unavailable'}
          </button>
        </div>
        ${errDomain ? `
          <div class="w-full p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-left space-y-2 text-xs">
            <div class="font-semibold text-rose-300">Firebase rejected this exact domain:</div>
            <div class="flex flex-wrap items-center gap-2">
              <code class="gh-setup-code flex-1" id="mem-err-domain-code">${esc(errDomain)}</code>
              <button id="mem-copy-domain-btn" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">Copy domain</button>
            </div>
            <div style="color:var(--color-text-muted)">
              Add this exact domain (without <code>https://</code>) in <strong>Firebase Console → Authentication → Settings → Authorized domains</strong>, then refresh and sign in again.
            </div>
          </div>` : errText ? `<p class="text-xs text-rose-400 break-words" role="alert">${esc(errText)}</p>` : ''}
        ${ready && !configured ? '<p class="text-xs text-rose-400">Account sign-in is not configured on this host yet.</p>' : ''}
      </div>
    `;
  }

  function render() {
    const container = document.getElementById('view-memory');
    if (!container) return;

    const av = window.AuthVault;
    if (state.requiresAuth || (av && av.isReady() && av.isConfigured() && !av.isSignedIn())) {
      container.innerHTML = renderAuthLockScreen();
      const signInBtn = container.querySelector('#mem-google-signin-btn');
      if (signInBtn) {
        signInBtn.addEventListener('click', () => {
          if (window.AuthVault && typeof window.AuthVault.signInWithGoogle === 'function') {
            window.AuthVault.signInWithGoogle();
          } else {
            toast('Account login is still loading, please wait a second.', 'warning');
          }
        });
      }
      const copyDomBtn = container.querySelector('#mem-copy-domain-btn');
      if (copyDomBtn) {
        copyDomBtn.addEventListener('click', () => {
          const dom = window.AuthVault?.getErrorDomain?.() || window.location.hostname;
          copyText(dom, 'Domain copied');
        });
      }
      return;
    }

    if (((av && !av.isReady()) || (!av && !state.authWaitTimedOut && window.location.protocol !== 'file:')) && !state.overview) {
      container.innerHTML = `
        <div class="mem-card p-6 text-center">
          <p class="text-sm" style="color:var(--color-text-muted)">Checking your private vault session…</p>
        </div>
      `;
      return;
    }

    if (state.offline) {
      const detail = state.lastError
        ? `<p class="text-xs text-rose-400 break-words" role="alert">${esc(state.lastError)}</p>`
        : `<p class="text-sm text-slate-400">The live MCP server and Markdown vault API are not reachable from this host (<code>${esc(window.location.protocol)}</code>).</p>`;
      container.innerHTML = `
        <div class="mem-card p-6 space-y-2.5">
          <h2 class="text-lg font-semibold" style="color:var(--color-text)">Memory &amp; MCP Vault</h2>
          ${detail}
          <div class="flex flex-wrap gap-2 pt-1">
            <button id="mem-retry-conn" type="button" class="ds-btn ds-btn-primary ds-btn-sm">Retry Connection</button>
            ${window.AuthVault?.isSignedIn?.() ? '<button id="mem-offline-signout" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">Sign out</button>' : ''}
          </div>
        </div>
      `;
      document.getElementById('mem-retry-conn')?.addEventListener('click', () => {
        state.offline = false;
        state.lastError = '';
        refreshAll();
      });
      document.getElementById('mem-offline-signout')?.addEventListener('click', () => {
        window.AuthVault?.signOutUser?.();
      });
      return;
    }

    const inlineErrBanner = state.inlineError
      ? `<div class="mb-3 p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 flex flex-wrap items-center justify-between gap-2 text-xs">
           <span class="text-rose-300 break-words">${esc(state.inlineError)}</span>
           <div class="flex items-center gap-2 shrink-0">
             <button id="mem-inline-retry" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">Retry</button>
             <button id="mem-inline-dismiss" type="button" class="ds-btn ds-btn-ghost ds-btn-sm">Dismiss</button>
           </div>
         </div>`
      : '';

    let body = '';
    if (state.subTab === 'notes') body = renderNotesView();
    else if (state.subTab === 'graph') body = renderGraphView();
    else if (state.subTab === 'board') body = renderBoardView();
    else if (state.subTab === 'mcp') body = renderMcpHubView();
    else body = renderConsoleView();

    container.innerHTML = renderHeader() + inlineErrBanner + body;
    container.querySelector('#mem-inline-retry')?.addEventListener('click', () => {
      state.inlineError = '';
      refreshAll();
    });
    container.querySelector('#mem-inline-dismiss')?.addEventListener('click', () => {
      state.inlineError = '';
      render();
    });
    bindViewEvents(container);
  }

  /* ------------------------------------------------------------------------ */
  /* Event Binding                                                            */
  /* ------------------------------------------------------------------------ */

  function bindViewEvents(root) {
    // Simple / Pro mode toggle (instant UI switch, no network blocking!)
    root.querySelectorAll('[data-mem-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.advancedMode = btn.dataset.memMode === 'pro';
        saveBoolPref(MODE_STORAGE_KEY, state.advancedMode);
        render();
        if (state.subTab === 'graph' && state.graph && !state.offline) {
          window.requestAnimationFrame(() => initGraphCanvas());
        }
      });
    });

    // Welcome guide dismiss/restore & quick step links
    const hideWelcome = root.querySelector('#mem-hide-welcome');
    if (hideWelcome) {
      hideWelcome.addEventListener('click', () => {
        state.welcomeHidden = true;
        saveBoolPref(WELCOME_KEY, true);
        render();
      });
    }
    const showWelcome = root.querySelector('#mem-show-welcome');
    if (showWelcome) {
      showWelcome.addEventListener('click', () => {
        state.welcomeHidden = false;
        saveBoolPref(WELCOME_KEY, false);
        render();
      });
    }
    root.querySelectorAll('[data-mem-goto]').forEach((btn) => {
      btn.addEventListener('click', () => {
        stopGraphSim();
        state.subTab = btn.dataset.memGoto;
        render();
        refreshAll({ silent: true });
      });
    });

    // Sub-tab switch (instant UI switch + background sync)
    root.querySelectorAll('[data-mem-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        stopGraphSim();
        state.subTab = btn.dataset.memSubtab;
        render();
        if (state.subTab === 'graph' && state.graph && !state.offline) {
          window.requestAnimationFrame(() => initGraphCanvas());
        }
        refreshAll({ silent: true });
      });
    });

    const openGitHubBtn = root.querySelector('#mem-open-github');
    if (openGitHubBtn) {
      openGitHubBtn.addEventListener('click', () => {
        const api = API();
        if (api) api.switchTab('github');
      });
    }

    const signOutBtn = root.querySelector('#mem-signout-btn');
    if (signOutBtn) {
      signOutBtn.addEventListener('click', () => {
        if (window.AuthVault && typeof window.AuthVault.signOutUser === 'function') {
          window.AuthVault.signOutUser();
        }
      });
    }

    const refreshBtn = root.querySelector('#mem-refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', () => refreshAll());

    const newNoteAction = async (ev) => {
      const btn = ev?.currentTarget;
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Creating…';
      }
      const title = `Note ${new Date().toISOString().slice(11, 16).replace(':', '')}`;
      try {
        const res = await apiFetch('/api/vault/notes', {
          method: 'POST',
          body: JSON.stringify({
            path: `notes/${Date.now().toString(36)}.md`,
            title,
            content: `# ${title}\n\nWrite your thoughts here. Link notes with [[guides/memora-vault-overview]].\n`,
            tags: ['note'],
          }),
        });
        state.selectedNote = res.note;
        state.selectedHistory = res.history || [];
        state.subTab = 'notes';
        state.editorDirty = false;
        toast('New note created', 'success');
        render();
        await refreshAll({ silent: true });
      } catch (err) {
        toast(err.message, 'error');
        if (btn) {
          btn.disabled = false;
          btn.textContent = '+ New Note';
        }
      }
    };

    const newBtn = root.querySelector('#mem-new-note-btn');
    if (newBtn) newBtn.addEventListener('click', newNoteAction);
    const emptyNewBtn = root.querySelector('#mem-empty-new');
    if (emptyNewBtn) emptyNewBtn.addEventListener('click', newNoteAction);

    // Import Markdown files (flagged as Outside Changes!)
    const importInput = root.querySelector('#mem-import-input');
    if (importInput) {
      importInput.addEventListener('change', async () => {
        const files = [...(importInput.files || [])];
        if (!files.length) return;
        try {
          const payload = [];
          for (const f of files.slice(0, 25)) {
            payload.push({ filename: f.name, content: await f.text() });
          }
          const res = await apiFetch('/api/vault/import-md', {
            method: 'POST',
            body: JSON.stringify({ files: payload }),
          });
          toast(`Imported ${res.imported.length} note(s) into Outside Changes`, 'success');
          state.filterOutside = true;
          state.subTab = 'notes';
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    const exportBtn = root.querySelector('#mem-export-all');
    if (exportBtn) {
      exportBtn.addEventListener('click', async () => {
        try {
          const bundle = await apiFetch('/api/vault/export');
          const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `memora-vault-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          toast('Vault exported', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    // Wikilink jumps everywhere
    root.querySelectorAll('[data-mem-wikilink]').forEach((el) => {
      el.addEventListener('click', () => selectNoteByRef(el.dataset.memWikilink));
    });

    root.querySelectorAll('[data-mem-tag-jump]').forEach((el) => {
      el.addEventListener('click', () => {
        state.filterTag = el.dataset.memTagJump;
        state.filterFolder = '';
        state.subTab = 'notes';
        refreshAll({ silent: true });
      });
    });

    // Notes list & filters
    const searchInput = root.querySelector('#mem-search-input');
    if (searchInput) {
      let timer = null;
      searchInput.addEventListener('input', () => {
        state.searchQuery = searchInput.value;
        if (timer) clearTimeout(timer);
        timer = window.setTimeout(() => refreshAll({ silent: true }), 220);
      });
    }

    root.querySelectorAll('[data-mem-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const f = btn.dataset.memFilter;
        state.filterFolder = '';
        state.filterTag = '';
        state.filterPinned = f === 'pinned';
        state.filterOutside = f === 'outside';
        refreshAll({ silent: true });
      });
    });

    root.querySelectorAll('[data-mem-folder]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filterFolder = state.filterFolder === btn.dataset.memFolder ? '' : btn.dataset.memFolder;
        state.filterPinned = false;
        state.filterOutside = false;
        refreshAll({ silent: true });
      });
    });

    root.querySelectorAll('[data-mem-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filterTag = state.filterTag === btn.dataset.memTag ? '' : btn.dataset.memTag;
        refreshAll({ silent: true });
      });
    });

    root.querySelectorAll('[data-mem-select-note]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const detail = await apiFetch(`/api/vault/note?id=${encodeURIComponent(btn.dataset.memSelectNote)}`);
          state.selectedNote = detail.note;
          state.selectedHistory = detail.history || [];
          state.editorDirty = false;
          state.diffResult = null;
          state.diffFrom = '';
          state.diffTo = '';
          render();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    const addFolderBtn = root.querySelector('#mem-add-folder-btn');
    if (addFolderBtn) {
      addFolderBtn.addEventListener('click', () => {
        state.addingFolder = !state.addingFolder;
        render();
        if (state.addingFolder) {
          const inp = document.getElementById('mem-new-folder-name');
          if (inp) inp.focus();
        }
      });
    }
    const addFolderForm = root.querySelector('#mem-add-folder-form');
    if (addFolderForm) {
      addFolderForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const inp = root.querySelector('#mem-new-folder-name');
        const name = inp ? inp.value.trim() : '';
        if (!name) return;
        try {
          await apiFetch('/api/vault/folders', { method: 'POST', body: JSON.stringify({ folder: name }) });
          state.addingFolder = false;
          toast('Folder created', 'success');
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    const markAllSeen = root.querySelector('#mem-mark-all-seen');
    if (markAllSeen) {
      markAllSeen.addEventListener('click', async () => {
        try {
          await apiFetch('/api/vault/outside/mark-seen', { method: 'POST', body: JSON.stringify({ path: '*' }) });
          toast('All outside changes marked seen', 'success');
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    // Editor events
    root.querySelectorAll('[data-mem-edmode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editorMode = btn.dataset.memEdmode;
        render();
      });
    });

    const contentEl = root.querySelector('#mem-edit-content');
    const titleEl = root.querySelector('#mem-edit-title');
    const pathEl = root.querySelector('#mem-edit-path');
    const tagsEl = root.querySelector('#mem-edit-tags');
    const previewEl = root.querySelector('#mem-preview-pane');

    const markDirty = () => {
      state.editorDirty = true;
      if (state.selectedNote) {
        if (titleEl) state.selectedNote.title = titleEl.value;
        if (pathEl) state.selectedNote.path = pathEl.value;
        if (contentEl) {
          state.selectedNote.content = contentEl.value;
          if (previewEl) {
            previewEl.innerHTML = renderMarkdown(contentEl.value);
            previewEl.querySelectorAll('[data-mem-wikilink]').forEach((el) => {
              el.addEventListener('click', () => selectNoteByRef(el.dataset.memWikilink));
            });
            previewEl.querySelectorAll('[data-mem-tag-jump]').forEach((el) => {
              el.addEventListener('click', () => {
                state.filterTag = el.dataset.memTagJump;
                state.filterFolder = '';
                state.subTab = 'notes';
                refreshAll({ silent: true });
              });
            });
          }
        }
      }
    };
    if (contentEl) contentEl.addEventListener('input', markDirty);
    if (titleEl) titleEl.addEventListener('input', markDirty);
    if (pathEl && pathEl.type !== 'hidden') pathEl.addEventListener('input', markDirty);
    if (tagsEl) tagsEl.addEventListener('input', () => { state.editorDirty = true; });

    // Friendly "+ Insert Link" helper so beginners never have to memorize [[wikilink]] syntax
    const insertLinkBtn = root.querySelector('#mem-insert-link-btn');
    if (insertLinkBtn && contentEl) {
      insertLinkBtn.addEventListener('click', () => {
        const sel = root.querySelector('#mem-insert-link-select');
        const target = sel ? sel.value : '';
        if (!target) {
          toast('Choose a note to link first', 'warning');
          return;
        }
        const label = sel.options[sel.selectedIndex]?.text || target;
        const snippet = `[[${target.replace(/\.md$/i, '')}|${label}]]`;
        const start = contentEl.selectionStart ?? contentEl.value.length;
        const end = contentEl.selectionEnd ?? contentEl.value.length;
        contentEl.value = `${contentEl.value.slice(0, start)}${snippet}${contentEl.value.slice(end)}`;
        markDirty();
        contentEl.focus();
        toast('Link added — click Save Note to keep it', 'success');
      });
    }

    const saveBtn = root.querySelector('#mem-save-note');
    if (saveBtn && state.selectedNote) {
      saveBtn.addEventListener('click', async () => {
        try {
          const payload = {
            id: state.selectedNote.id,
            title: titleEl ? titleEl.value : state.selectedNote.title,
            path: pathEl ? pathEl.value : state.selectedNote.path,
            content: contentEl ? contentEl.value : state.selectedNote.content,
            tags: tagsEl ? tagsEl.value.split(',').map((s) => s.trim()).filter(Boolean) : state.selectedNote.tags,
          };
          const res = await apiFetch('/api/vault/notes', { method: 'POST', body: JSON.stringify(payload) });
          state.selectedNote = res.note;
          state.selectedHistory = res.history || [];
          state.editorDirty = false;
          toast(res.updatedLinks ? `Saved (${res.updatedLinks} wikilink(s) auto-updated)` : 'Note saved', 'success');
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    const pinBtn = root.querySelector('#mem-pin-note');
    if (pinBtn && state.selectedNote) {
      pinBtn.addEventListener('click', async () => {
        try {
          const res = await apiFetch('/api/vault/notes/pin', {
            method: 'POST',
            body: JSON.stringify({ path: state.selectedNote.id, pinned: !state.selectedNote.pinned }),
          });
          state.selectedNote = res.note;
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    const lockBtn = root.querySelector('#mem-lock-note');
    if (lockBtn && state.selectedNote) {
      lockBtn.addEventListener('click', async () => {
        try {
          const res = await apiFetch('/api/vault/notes/lock', {
            method: 'POST',
            body: JSON.stringify({ path: state.selectedNote.id, locked: !state.selectedNote.lockedBy }),
          });
          state.selectedNote = res.note;
          toast(res.note.lockedBy ? 'Note locked against agent edits' : 'Note unlocked', 'success');
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    const markSeenBtn = root.querySelector('#mem-mark-note-seen');
    if (markSeenBtn && state.selectedNote) {
      markSeenBtn.addEventListener('click', async () => {
        try {
          await apiFetch('/api/vault/outside/mark-seen', { method: 'POST', body: JSON.stringify({ path: state.selectedNote.id }) });
          state.selectedNote.outside = false;
          toast('Marked as seen', 'success');
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    const historyBtn = root.querySelector('#mem-history-btn');
    if (historyBtn) {
      historyBtn.addEventListener('click', () => {
        state.historyModalOpen = !state.historyModalOpen;
        render();
      });
    }
    const closeHistory = root.querySelector('#mem-close-history');
    if (closeHistory) {
      closeHistory.addEventListener('click', () => {
        state.historyModalOpen = false;
        render();
      });
    }
    const runDiffBtn = root.querySelector('#mem-run-diff');
    if (runDiffBtn && state.selectedNote) {
      runDiffBtn.addEventListener('click', async () => {
        const from = root.querySelector('#mem-diff-from')?.value || '';
        const to = root.querySelector('#mem-diff-to')?.value || '';
        state.diffFrom = from;
        state.diffTo = to;
        try {
          state.diffResult = await apiFetch(
            `/api/vault/diff?path=${encodeURIComponent(state.selectedNote.id)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
          );
          render();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }
    root.querySelectorAll('[data-mem-restore-rev]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await apiFetch('/api/vault/restore', {
            method: 'POST',
            body: JSON.stringify({ path: state.selectedNote.id, revisionId: btn.dataset.memRestoreRev }),
          });
          state.selectedNote = res.note;
          state.selectedHistory = res.history || [];
          state.diffResult = null;
          toast('Note restored to selected revision', 'success');
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    // Bridge note into active AI Master Dashboard task!
    const sendTaskBtn = root.querySelector('#mem-send-task');
    if (sendTaskBtn && state.selectedNote) {
      sendTaskBtn.addEventListener('click', () => {
        const api = API();
        if (!api) return;
        const appState = api.getState();
        const activeTask = (appState.tasks || []).find((t) => t.id === appState.activeTaskId) || (appState.tasks || [])[0];
        if (!activeTask) {
          toast('Create a Task first in the Tasks tab', 'warning');
          api.switchTab('tasks');
          return;
        }
        activeTask.context = activeTask.context || { originalPrompt: '', runningSummary: '', openQuestions: [], files: [] };
        activeTask.context.files = Array.isArray(activeTask.context.files) ? activeTask.context.files : [];
        activeTask.context.files.unshift({
          id: api.generateId('file'),
          name: state.selectedNote.path,
          content: state.selectedNote.content,
        });
        activeTask.updatedAt = Date.now();
        api.saveState();
        toast(`Linked "${state.selectedNote.title}" to task "${activeTask.title}"`, 'success');
      });
    }

    const downloadMdBtn = root.querySelector('#mem-download-md');
    if (downloadMdBtn && state.selectedNote) {
      downloadMdBtn.addEventListener('click', async () => {
        try {
          const text = await apiFetch(`/api/vault/export?path=${encodeURIComponent(state.selectedNote.id)}`);
          const blob = new Blob([String(text)], { type: 'text/markdown' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = state.selectedNote.path.split('/').pop();
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    const delNoteBtn = root.querySelector('#mem-delete-note');
    if (delNoteBtn && state.selectedNote) {
      delNoteBtn.addEventListener('click', () => {
        const api = API();
        const doDelete = async () => {
          try {
            await apiFetch(`/api/vault/note?id=${encodeURIComponent(state.selectedNote.id)}`, { method: 'DELETE' });
            state.selectedNote = null;
            state.selectedHistory = [];
            state.diffResult = null;
            state.diffFrom = '';
            state.diffTo = '';
            toast('Note deleted', 'success');
            await refreshAll({ silent: true });
          } catch (err) {
            toast(err.message, 'error');
          }
        };
        if (api && typeof api.openConfirm === 'function') {
          api.openConfirm({
            title: 'Delete note?',
            message: `Delete "${state.selectedNote.title}" permanently from the vault?`,
            confirmLabel: 'Delete',
            onConfirm: doDelete,
          });
        } else {
          doDelete();
        }
      });
    }

    // Graph controls
    const zIn = root.querySelector('#mem-zoom-in');
    const zOut = root.querySelector('#mem-zoom-out');
    const zReset = root.querySelector('#mem-zoom-reset');
    if (zIn) zIn.addEventListener('click', () => { graphSim.zoom = Math.min(2.6, graphSim.zoom * 1.2); });
    if (zOut) zOut.addEventListener('click', () => { graphSim.zoom = Math.max(0.4, graphSim.zoom * 0.8); });
    if (zReset) zReset.addEventListener('click', () => { graphSim.zoom = 1; graphSim.panX = 0; graphSim.panY = 0; });

    // Kanban board events
    const boardForm = root.querySelector('#mem-board-add-form');
    if (boardForm) {
      boardForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const res = await apiFetch('/api/vault/board/cards', {
            method: 'POST',
            body: JSON.stringify({
              title: root.querySelector('#mem-card-title').value,
              columnId: root.querySelector('#mem-card-col').value,
              priority: root.querySelector('#mem-card-priority').value,
              notePath: root.querySelector('#mem-card-note').value,
            }),
          });
          state.board = res.board;
          toast('Card added', 'success');
          render();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    root.querySelectorAll('[data-mem-move-card]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await apiFetch(`/api/vault/board/cards/${encodeURIComponent(btn.dataset.memMoveCard)}`, {
            method: 'PATCH',
            body: JSON.stringify({ columnId: btn.dataset.memMoveTo }),
          });
          state.board = res.board;
          render();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    root.querySelectorAll('[data-mem-del-card]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await apiFetch(`/api/vault/board/cards/${encodeURIComponent(btn.dataset.memDelCard)}`, {
            method: 'DELETE',
          });
          state.board = res.board;
          toast('Card removed', 'success');
          render();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    // Drag-and-drop Kanban
    let draggedCardId = null;
    root.querySelectorAll('[data-mem-card-id]').forEach((card) => {
      card.addEventListener('dragstart', () => { draggedCardId = card.dataset.memCardId; });
    });
    root.querySelectorAll('[data-mem-col]').forEach((col) => {
      col.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        col.classList.add('is-drag-over');
      });
      col.addEventListener('dragleave', () => col.classList.remove('is-drag-over'));
      col.addEventListener('drop', async (ev) => {
        ev.preventDefault();
        col.classList.remove('is-drag-over');
        if (!draggedCardId) return;
        const movingId = draggedCardId;
        draggedCardId = null;
        try {
          const res = await apiFetch(`/api/vault/board/cards/${encodeURIComponent(movingId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ columnId: col.dataset.memCol }),
          });
          state.board = res.board;
          render();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    // MCP Hub events
    const copyEndpoint = root.querySelector('#mem-copy-endpoint');
    if (copyEndpoint) copyEndpoint.addEventListener('click', () => copyText(getMcpEndpoint(), 'MCP URL copied'));
    const copySnippet = root.querySelector('#mem-copy-snippet');
    if (copySnippet) copySnippet.addEventListener('click', () => copyText(getClientSnippet(state.snippetClient), 'Snippet copied'));
    const syncDashBtn = root.querySelector('#mem-sync-dashboard-btn');
    if (syncDashBtn) syncDashBtn.addEventListener('click', syncDashboardSnapshot);

    root.querySelectorAll('[data-mem-snippet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.snippetClient = btn.dataset.memSnippet;
        render();
      });
    });

    const copyNewToken = root.querySelector('#mem-copy-new-token');
    if (copyNewToken && state.lastCreatedToken) {
      copyNewToken.addEventListener('click', () => copyText(state.lastCreatedToken.token, 'Agent token copied'));
    }
    const dismissToken = root.querySelector('#mem-dismiss-token');
    if (dismissToken) {
      dismissToken.addEventListener('click', () => {
        state.lastCreatedToken = null;
        render();
      });
    }

    const agentForm = root.querySelector('#mem-agent-form');
    if (agentForm) {
      agentForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try {
          const out = await apiFetch('/api/vault/agents', {
            method: 'POST',
            body: JSON.stringify({
              name: root.querySelector('#mem-agent-name').value,
              role: root.querySelector('#mem-agent-role').value,
              allowedFolders: root.querySelector('#mem-agent-folders').value,
              maskSecrets: root.querySelector('#mem-agent-mask').checked,
            }),
          });
          state.lastCreatedToken = { name: out.agent.name, token: out.token };
          toast('MCP agent created — copy the token now', 'success');
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    }

    root.querySelectorAll('[data-mem-agent-role-set]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        try {
          await apiFetch(`/api/vault/agents/${encodeURIComponent(sel.dataset.memAgentRoleSet)}`, {
            method: 'PATCH',
            body: JSON.stringify({ role: sel.value }),
          });
          toast('Permission mode updated', 'success');
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    root.querySelectorAll('[data-mem-agent-toggle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/vault/agents/${encodeURIComponent(btn.dataset.memAgentToggle)}`, {
            method: 'PATCH',
            body: JSON.stringify({ active: btn.dataset.memNextActive === 'true' }),
          });
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    root.querySelectorAll('[data-mem-agent-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/vault/agents/${encodeURIComponent(btn.dataset.memAgentDel)}`, { method: 'DELETE' });
          toast('Agent revoked', 'success');
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    root.querySelectorAll('[data-mem-approve]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/vault/approvals/${encodeURIComponent(btn.dataset.memApprove)}/decide`, {
            method: 'POST',
            body: JSON.stringify({ decision: 'approve' }),
          });
          toast('Agent change approved & applied', 'success');
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    root.querySelectorAll('[data-mem-reject]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/vault/approvals/${encodeURIComponent(btn.dataset.memReject)}/decide`, {
            method: 'POST',
            body: JSON.stringify({ decision: 'reject' }),
          });
          toast('Agent change rejected', 'warning');
          await refreshAll({ silent: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });

    const toolSelect = root.querySelector('#mem-tool-select');
    if (toolSelect) {
      toolSelect.addEventListener('change', () => {
        state.selectedToolName = toolSelect.value;
        const def = state.tools.find((t) => t.name === state.selectedToolName);
        const sample = {};
        if (def && def.inputSchema && def.inputSchema.properties) {
          for (const [k, v] of Object.entries(def.inputSchema.properties)) {
            if ((def.inputSchema.required || []).includes(k)) {
              sample[k] = v.type === 'array' ? [] : v.type === 'number' ? 10 : v.type === 'boolean' ? false : '';
            }
          }
        }
        state.toolArgsText = JSON.stringify(sample, null, 2);
        render();
      });
    }
    const toolArgsEl = root.querySelector('#mem-tool-args');
    if (toolArgsEl) {
      toolArgsEl.addEventListener('input', () => { state.toolArgsText = toolArgsEl.value; });
    }
    const runToolBtn = root.querySelector('#mem-run-tool-btn');
    if (runToolBtn) {
      runToolBtn.addEventListener('click', async () => {
        let parsed = {};
        try {
          parsed = state.toolArgsText.trim() ? JSON.parse(state.toolArgsText) : {};
        } catch {
          toast('Invalid JSON arguments', 'error');
          return;
        }
        try {
          const res = await apiFetch('/api/vault/tools/call', {
            method: 'POST',
            body: JSON.stringify({ name: state.selectedToolName, arguments: parsed }),
          });
          state.toolOutputText = JSON.stringify(res.result, null, 2);
          await refreshAll({ silent: true });
        } catch (err) {
          state.toolOutputText = JSON.stringify({ error: err.message }, null, 2);
          render();
        }
      });
    }

    // Console events
    root.querySelectorAll('[data-mem-cmd]').forEach((btn) => {
      btn.addEventListener('click', () => runConsoleCommand(btn.dataset.memCmd));
    });
    const consoleForm = root.querySelector('#mem-console-form');
    if (consoleForm) {
      consoleForm.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const inp = root.querySelector('#mem-console-input');
        const val = inp ? inp.value : '';
        if (inp) inp.value = '';
        runConsoleCommand(val);
      });
    }
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    ensureAuthSubscribed();
    window.addEventListener('authvault:ready', () => {
      if (state.authWaitTimer) {
        window.clearTimeout(state.authWaitTimer);
        state.authWaitTimer = null;
      }
      ensureAuthSubscribed();
      const api = API();
      if (api && api.getActiveTab() === 'memory') {
        refreshAll();
      }
    });
    // Wait for AuthVault sign-in before hitting private /api/vault/* endpoints
    if (window.AuthVault && window.AuthVault.isSignedIn()) {
      refreshAll({ silent: true });
    }
  }

  function onViewShown() {
    ensureAuthSubscribed();
    refreshAll();
    if (!state.pollTimer) {
      state.pollTimer = window.setInterval(() => {
        const api = API();
        const signedIn = window.AuthVault ? window.AuthVault.isSignedIn() : false;
        if (
          signedIn &&
          api &&
          api.getActiveTab() === 'memory' &&
          document.visibilityState === 'visible' &&
          !state.editorDirty
        ) {
          refreshAll({ silent: true });
        }
      }, 15000);
    }
  }

  window.MemoryModule = {
    init,
    render: onViewShown,
    refresh: refreshAll,
    openMcpHub: () => {
      state.subTab = 'mcp';
      const api = API();
      if (api) api.switchTab('memory');
    },
  };
})();
