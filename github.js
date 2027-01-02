/**
 * AI Master Dashboard — GitHub Hub & AI Vault Bridge (github.js)
 * Real Third-Party GitHub OAuth 2.0 popup flow + repository finder + file browser/editor
 * + commit/push + Issues/PRs + 1-click Pull to Memory Vault & Push Note to GitHub.
 */

(() => {
  'use strict';

  const API = () => window.AIDashboard;
  const HDR_VAULT = { 'X-Requested-With': 'AI-Master-Dashboard' };

  const state = {
    initialized: false,
    loading: false,
    subTab: 'repos', // 'repos' | 'find' | 'control' | 'bridge'
    status: {
      connected: false,
      configured: false,
      user: null,
      scope: '',
      callbackUrl: '',
    },
    connecting: false,
    authError: '',
    authSubscribed: false,
    lastVaultUid: '',
    myRepos: [],
    myReposFilter: '',
    searchQuery: '',
    searchResults: [],
    selectedRepo: null, // { owner, name, full_name, default_branch, ... }
    repoViewTab: 'files', // 'files' | 'issues' | 'pulls' | 'push'
    treePath: '',
    treeEntries: [],
    selectedFile: null, // { path, sha, content, name }
    newFilePath: '',
    commitMessage: '',
    creatingFile: false,
    issues: [],
    pulls: [],
    vaultNotes: [],
    githubVaultNotes: [],
    pushNoteId: '',
    pushTargetPath: '',
    pushMessage: '',
    busyAction: false,
    popupRef: null,
    pollTimer: null,
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function truncateDesc(str, max = 220) {
    const clean = String(str ?? '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
  }

  function safeUrl(raw) {
    try {
      const u = new URL(String(raw || '').trim());
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
    } catch {
      return '';
    }
    return '';
  }

  function toast(msg, type = 'info') {
    const api = API();
    if (api && typeof api.showToast === 'function') api.showToast(msg, type);
  }

  function copyText(text, msg = 'Copied') {
    const api = API();
    if (api && typeof api.copyText === 'function') api.copyText(text, msg);
  }

  function formatAgo(iso) {
    if (!iso) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return `${Math.floor(diffSec / 86400)}d ago`;
  }

  function isVaultSignedIn() {
    return Boolean(window.AuthVault && typeof window.AuthVault.isSignedIn === 'function' && window.AuthVault.isSignedIn());
  }

  function ensureAuthSubscribed() {
    if (state.authSubscribed) return;
    if (!window.AuthVault || typeof window.AuthVault.onAuthChange !== 'function') return;
    state.authSubscribed = true;
    window.AuthVault.onAuthChange(({ user }) => {
      const nextUid = user?.uid || '';
      if (nextUid !== state.lastVaultUid) {
        const wasSignedIn = Boolean(state.lastVaultUid);
        state.lastVaultUid = nextUid;
        state.vaultNotes = [];
        state.githubVaultNotes = [];
        state.pushNoteId = '';
        if (!nextUid && wasSignedIn) {
          // Clear GitHub account state on Google sign-out to prevent cross-user leakage
          state.status.connected = false;
          state.status.user = null;
          state.myRepos = [];
          state.selectedRepo = null;
          state.selectedFile = null;
        }
        const api = API();
        if (api && api.getActiveTab() === 'github') {
          if (nextUid) {
            loadVaultNotesList().then(() => render());
          } else {
            render();
          }
        }
      }
    });
  }

  function needsVaultAuth(url) {
    const u = String(url || '');
    return (
      u.startsWith('/api/vault/') ||
      u.endsWith('/pull-to-vault') ||
      u.endsWith('/push-from-vault') ||
      /\/api\/github\/repo\/[^/]+\/[^/]+\/(?:file|issues)$/.test(u)
    );
  }

  async function apiJson(url, options = {}) {
    let headers = { ...(options.headers || {}) };
    if (options.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (needsVaultAuth(url) && window.AuthVault && typeof window.AuthVault.getAuthHeaders === 'function') {
      headers = await window.AuthVault.getAuthHeaders(headers);
    }
    const res = await fetch(url, {
      ...options,
      headers,
      credentials: 'include',
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.data = data;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function stopPolling() {
    if (state.pollTimer !== null) {
      window.clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  async function loadStatus() {
    try {
      const data = await apiJson('/api/auth/status');
      state.status = {
        connected: Boolean(data.connected),
        configured: Boolean(data.configured),
        user: data.user || null,
        scope: data.scope || '',
        callbackUrl: data.callbackUrl || `${window.location.origin}/auth/callback`,
      };
    } catch {
      state.status.callbackUrl = `${window.location.origin}/auth/callback`;
    }
  }

  async function loadMyRepos() {
    if (!state.status.connected) {
      state.myRepos = [];
      return;
    }
    state.loading = true;
    render();
    try {
      const data = await apiJson('/api/github/repos?sort=updated');
      state.myRepos = Array.isArray(data.repos) ? data.repos : [];
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      state.loading = false;
      render();
    }
  }

  async function searchGitHub(query) {
    const q = String(query || '').trim();
    if (!q) {
      toast('Type a repository name or topic first', 'warning');
      return;
    }
    state.searchQuery = q;
    state.loading = true;
    render();
    try {
      const data = await apiJson(`/api/github/search?q=${encodeURIComponent(q)}`);
      state.searchResults = Array.isArray(data.repos) ? data.repos : [];
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      state.loading = false;
      render();
    }
  }

  async function loadVaultNotesList() {
    if (!isVaultSignedIn()) {
      state.vaultNotes = [];
      state.githubVaultNotes = [];
      return;
    }
    try {
      const [allRes, ghRes] = await Promise.all([
        apiJson('/api/vault/notes'),
        apiJson('/api/vault/notes?folder=github'),
      ]);
      state.vaultNotes = allRes.notes || [];
      state.githubVaultNotes = ghRes.notes || [];
      if (!state.pushNoteId && state.vaultNotes.length) {
        state.pushNoteId = state.vaultNotes[0].id;
      }
    } catch {
      state.vaultNotes = [];
      state.githubVaultNotes = [];
    }
  }

  async function openRepo(owner, name) {
    state.loading = true;
    state.subTab = 'control';
    state.selectedFile = null;
    state.treePath = '';
    state.creatingFile = false;
    render();
    try {
      const [infoRes, treeRes] = await Promise.all([
        apiJson(`/api/github/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`),
        apiJson(`/api/github/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/tree`),
      ]);
      state.selectedRepo = infoRes.repo;
      state.treeEntries = treeRes.entries || [];
      state.treePath = treeRes.path || '';
      state.repoViewTab = 'files';
      await loadVaultNotesList();
    } catch (err) {
      toast(err.message, 'error');
      state.subTab = 'repos';
    } finally {
      state.loading = false;
      render();
    }
  }

  async function browseTree(dirPath) {
    if (!state.selectedRepo) return;
    const { owner, name } = state.selectedRepo;
    state.loading = true;
    render();
    try {
      const data = await apiJson(
        `/api/github/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/tree?path=${encodeURIComponent(dirPath)}`
      );
      state.treePath = data.path || '';
      state.treeEntries = data.entries || [];
      state.selectedFile = null;
      state.creatingFile = false;
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      state.loading = false;
      render();
    }
  }

  async function openFile(filePath) {
    if (!state.selectedRepo) return;
    const { owner, name } = state.selectedRepo;
    state.loading = true;
    render();
    try {
      const data = await apiJson(
        `/api/github/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/file?path=${encodeURIComponent(filePath)}`
      );
      state.selectedFile = data;
      state.creatingFile = false;
      state.commitMessage = `Update ${data.path}`;
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      state.loading = false;
      render();
    }
  }

  async function loadIssuesAndPulls() {
    if (!state.selectedRepo) return;
    const { owner, name } = state.selectedRepo;
    try {
      const [issRes, prRes] = await Promise.all([
        apiJson(`/api/github/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues?state=open`),
        apiJson(`/api/github/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/pulls`),
      ]);
      state.issues = issRes.issues || [];
      state.pulls = prRes.pulls || [];
    } catch (err) {
      toast(err.message, 'error');
    }
    render();
  }

  async function pullRepoToVault(owner, name, filePath = '') {
    if (!isVaultSignedIn()) {
      toast('Sign in with Google to save repos into your private Memory Vault.', 'warning');
      if (window.AuthVault && typeof window.AuthVault.signInWithGoogle === 'function') {
        const user = await window.AuthVault.signInWithGoogle();
        if (!user) return;
      } else {
        return;
      }
    }
    state.busyAction = true;
    render();
    try {
      const res = await apiJson(
        `/api/github/repo/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/pull-to-vault`,
        {
          method: 'POST',
          headers: HDR_VAULT,
          body: JSON.stringify({ filePath }),
        }
      );
      toast(`Pulled ${owner}/${name} into Memory Vault (${res.pulledPaths.length} note${res.pulledPaths.length === 1 ? '' : 's'})`, 'success');
      await loadVaultNotesList();
    } catch (err) {
      toast(
        err.status === 401 && err.data?.requiresAuth
          ? 'Sign in with Google to save into your private Memory Vault.'
          : err.message,
        'error'
      );
    } finally {
      state.busyAction = false;
      render();
    }
  }

  async function connectGitHub() {
    state.authError = '';
    state.connecting = true;
    render();
    try {
      const data = await apiJson('/api/auth/url');
      // Open the OAuth provider authorization URL directly (never a container route)
      const popup = window.open(data.url, 'oauth_popup', 'width=600,height=720');
      if (!popup) {
        state.connecting = false;
        state.authError = 'Popup blocked by browser. Please allow popups and try again.';
        render();
        return;
      }
      state.popupRef = popup;
      stopPolling();
      state.pollTimer = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        state.popupRef = null;
        state.connecting = false;
        await loadStatus();
        if (state.status.connected) {
          toast('GitHub connected!', 'success');
          await loadMyRepos();
        } else {
          render();
        }
      }, 500);
    } catch (err) {
      state.connecting = false;
      state.authError = err.message || 'Could not start GitHub login.';
      render();
    }
  }

  async function disconnectGitHub() {
    try {
      await apiJson('/api/auth/logout', { method: 'POST' });
      state.status.connected = false;
      state.status.user = null;
      state.myRepos = [];
      toast('GitHub disconnected', 'success');
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Render Helpers                                                           */
  /* ------------------------------------------------------------------------ */

  function renderHeader() {
    const s = state.status;
    const avatarUrl = s.user ? safeUrl(s.user.avatar_url) : '';
    const profileUrl = s.user ? safeUrl(s.user.html_url) : '';
    const userBadge = s.connected && s.user
      ? `
        <div class="flex flex-wrap items-center gap-2">
          ${avatarUrl ? `<img src="${esc(avatarUrl)}" alt="${esc(s.user.login)}" class="gh-avatar" />` : ''}
          ${profileUrl ? `<a href="${esc(profileUrl)}" target="_blank" rel="noopener noreferrer" class="text-sm font-semibold hover:underline" style="color:var(--color-text)">@${esc(s.user.login)}</a>` : `<span class="text-sm font-semibold">@${esc(s.user.login)}</span>`}
          <button id="gh-disconnect-btn" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">Disconnect</button>
        </div>`
      : `
        <button id="gh-connect-btn" type="button" class="ds-btn ds-btn-primary ds-btn-sm" ${state.connecting ? 'disabled' : ''}>
          ${state.connecting ? 'Waiting for GitHub…' : 'Connect GitHub'}
        </button>`;

    return `
      <div class="gh-card space-y-3">
        <div class="gh-header">
          <div class="gh-title-group">
            <h2 class="gh-title">
              <svg class="ds-icon ds-icon-md" aria-hidden="true"><use href="#i-github" /></svg>
              <span>GitHub Hub &amp; AI Bridge</span>
            </h2>
            <p class="gh-subtitle">Find repos, browse &amp; edit files, push commits, manage issues, and pull any repo straight into Memory Vault for your AI tools (MCP).</p>
          </div>
          ${userBadge}
        </div>
        ${state.authError ? `<div class="text-xs text-rose-400" role="alert">${esc(state.authError)}</div>` : ''}
        <div class="gh-subtabs" role="tablist" aria-label="GitHub Hub sections">
          <button type="button" role="tab" class="gh-subtab ${state.subTab === 'repos' ? 'is-active' : ''}" data-gh-tab="repos">My Repos${state.myRepos.length ? ` (${state.myRepos.length})` : ''}</button>
          <button type="button" role="tab" class="gh-subtab ${state.subTab === 'find' ? 'is-active' : ''}" data-gh-tab="find">Find Any Repo</button>
          <button type="button" role="tab" class="gh-subtab ${state.subTab === 'control' ? 'is-active' : ''}" data-gh-tab="control" title="${state.selectedRepo ? esc(state.selectedRepo.full_name) : 'Select a repo first'}" ${state.selectedRepo ? '' : 'disabled'}>${state.selectedRepo ? `Repo: ${esc(state.selectedRepo.name)}` : 'Repo Control'}</button>
          <button type="button" role="tab" class="gh-subtab ${state.subTab === 'bridge' ? 'is-active' : ''}" data-gh-tab="bridge">AI Bridge (${state.githubVaultNotes.length})</button>
        </div>
      </div>
    `;
  }

  function renderSetupNotice() {
    const callbackUrl = `${window.location.origin}/auth/callback`;
    return `
      <div class="gh-card space-y-2.5">
        <div class="text-sm font-semibold" style="color:var(--color-text)">${state.status.configured ? 'Connect your GitHub account' : 'One-time GitHub App Setup'}</div>
        ${state.status.configured
          ? `<p class="gh-muted">Sign in securely with GitHub to access private repositories, edit files, push commits, and create issues right from this app. You can still use <strong>Find Any Repo</strong> on public repos without signing in.</p>`
          : `<p class="gh-muted">To enable private repos, commits, and issues, create a GitHub OAuth App at <strong>github.com/settings/developers</strong> and add <code>GITHUB_CLIENT_ID</code> and <code>GITHUB_CLIENT_SECRET</code> in <strong>Settings → Secrets</strong>. Set the Authorization callback URL to:</p>
             <div class="flex flex-wrap items-center gap-2">
               <code class="gh-setup-code flex-1">${esc(callbackUrl)}</code>
               <button id="gh-copy-callback" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">Copy URL</button>
             </div>
             <p class="gh-muted">Meanwhile, you can immediately search public repositories and pull their README/issues into your Memory Vault via <strong>Find Any Repo</strong>.</p>`}
      </div>
    `;
  }

  function renderRepoCard(repo) {
    return `
      <div class="gh-repo-card">
        <div class="flex items-start justify-between gap-2">
          <button type="button" class="gh-repo-name" data-gh-open-repo="${esc(repo.owner)}/${esc(repo.name)}">${esc(repo.full_name)}</button>
          <span class="gh-badge ${repo.private ? 'gh-badge-private' : ''}">${repo.private ? 'Private' : 'Public'}</span>
        </div>
        <p class="gh-repo-desc">${esc(truncateDesc(repo.description, 200) || 'No description provided.')}</p>
        <div class="gh-meta">
          ${repo.language ? `<span>${esc(repo.language)}</span>` : ''}
          <span>★ ${repo.stargazers_count || 0}</span>
          <span>⑂ ${repo.forks_count || 0}</span>
          <span>● ${repo.open_issues_count || 0}</span>
          ${repo.updated_at ? `<span>${formatAgo(repo.updated_at)}</span>` : ''}
        </div>
        <div class="flex flex-wrap gap-2 mt-auto pt-1">
          <button type="button" class="ds-btn ds-btn-primary ds-btn-sm" data-gh-open-repo="${esc(repo.owner)}/${esc(repo.name)}">Open &amp; Control</button>
          <button type="button" class="ds-btn ds-btn-secondary ds-btn-sm" data-gh-pull-repo="${esc(repo.owner)}/${esc(repo.name)}" ${state.busyAction ? 'disabled' : ''}>Pull to Memory</button>
        </div>
      </div>
    `;
  }

  function renderMyReposView() {
    if (!state.status.connected) {
      return `
        ${renderSetupNotice()}
        <div class="gh-card flex flex-wrap items-center justify-between gap-3">
          <p class="gh-muted m-0">Want to explore public repositories right now without logging in?</p>
          <button type="button" class="ds-btn ds-btn-secondary ds-btn-sm" data-gh-tab="find">Open Repo Finder →</button>
        </div>
      `;
    }
    const q = state.myReposFilter.trim().toLowerCase();
    const filtered = state.myRepos.filter(
      (r) => !q || `${r.full_name} ${r.description} ${r.language}`.toLowerCase().includes(q)
    );
    return `
      <div class="gh-card space-y-3">
        <div class="flex flex-wrap gap-2">
          <input id="gh-my-filter" type="search" value="${esc(state.myReposFilter)}" placeholder="Filter your repositories…" class="gh-input flex-1" />
          <button id="gh-refresh-repos" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">Refresh</button>
        </div>
        ${state.loading
          ? '<p class="gh-muted">Loading your repositories…</p>'
          : filtered.length
            ? `<div class="gh-grid">${filtered.map(renderRepoCard).join('')}</div>`
            : '<p class="gh-muted">No matching repositories found.</p>'}
      </div>
    `;
  }

  function renderFindView() {
    return `
      <div class="gh-card space-y-3">
        <form id="gh-search-form" class="flex flex-wrap gap-2">
          <input id="gh-search-input" type="search" value="${esc(state.searchQuery)}" placeholder="Search any GitHub repo (e.g. mcp server, react pwa, owner/repo)…" class="gh-input flex-1" required />
          <button type="submit" class="ds-btn ds-btn-primary ds-btn-sm" ${state.loading ? 'disabled' : ''}>${state.loading ? 'Searching…' : 'Search GitHub'}</button>
        </form>
        <div class="flex flex-wrap gap-1.5">
          ${['mcp server', 'ai agents', 'markdown vault', 'pwa template'].map((chip) => `<button type="button" class="ds-btn ds-btn-ghost ds-btn-sm" data-gh-quick-search="${esc(chip)}">${esc(chip)}</button>`).join('')}
        </div>
        ${state.searchResults.length
          ? `<div class="gh-grid">${state.searchResults.map(renderRepoCard).join('')}</div>`
          : '<p class="gh-muted">Search any public GitHub repo (or private ones when connected) to browse files and pull it into your Memory Vault.</p>'}
      </div>
    `;
  }

  function renderControlView() {
    const repo = state.selectedRepo;
    if (!repo) {
      return `<div class="gh-card"><p class="gh-muted">Select a repository from My Repos or Find Any Repo to inspect files, issues, and push changes.</p></div>`;
    }
    const repoUrl = safeUrl(repo.html_url);
    const parentPath = state.treePath.includes('/') ? state.treePath.slice(0, state.treePath.lastIndexOf('/')) : '';

    let inner = '';
    if (state.repoViewTab === 'files') {
      const treeHtml = state.treeEntries
        .map((item) => {
          const isSelected = state.selectedFile && state.selectedFile.path === item.path;
          const icon = item.type === 'dir' ? '📁' : '📄';
          return `<button type="button" class="gh-tree-item ${isSelected ? 'is-selected' : ''}" data-gh-entry-type="${esc(item.type)}" data-gh-entry-path="${esc(item.path)}"><span>${icon}</span><span class="gh-tree-name">${esc(item.name)}</span></button>`;
        })
        .join('');

      let editorHtml = '';
      if (state.creatingFile) {
        editorHtml = `
          <div class="space-y-2.5">
            <div class="text-sm font-semibold" style="color:var(--color-text)">Create &amp; Push New File</div>
            <input id="gh-new-file-path" type="text" value="${esc(state.newFilePath)}" placeholder="e.g. docs/notes.md" class="gh-input w-full" />
            <textarea id="gh-file-content" class="gh-code-editor" placeholder="Write file content here…"></textarea>
            <input id="gh-commit-msg" type="text" value="${esc(state.commitMessage || 'Add new file via AI Master Dashboard')}" placeholder="Commit message" class="gh-input w-full" />
            <div class="flex flex-wrap gap-2">
              <button id="gh-push-file-btn" type="button" class="ds-btn ds-btn-primary ds-btn-sm" ${state.busyAction ? 'disabled' : ''}>Commit &amp; Push</button>
              <button id="gh-cancel-new-file" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">Cancel</button>
            </div>
          </div>`;
      } else if (state.selectedFile) {
        editorHtml = `
          <div class="space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <code class="text-xs" style="color:var(--color-text)">${esc(state.selectedFile.path)}</code>
              <button id="gh-pull-file-btn" type="button" class="ds-btn ds-btn-secondary ds-btn-sm" ${state.busyAction ? 'disabled' : ''}>Pull File to Memory</button>
            </div>
            <textarea id="gh-file-content" class="gh-code-editor">${esc(state.selectedFile.content)}</textarea>
            ${state.status.connected && repo.canPush
              ? `<div class="flex flex-wrap gap-2">
                   <input id="gh-commit-msg" type="text" value="${esc(state.commitMessage)}" placeholder="Commit message" class="gh-input flex-1" />
                   <button id="gh-push-file-btn" type="button" class="ds-btn ds-btn-primary ds-btn-sm" ${state.busyAction ? 'disabled' : ''}>Commit &amp; Push</button>
                 </div>`
              : `<p class="gh-muted">${state.status.connected ? 'Read-only view (you do not have push access to this repository).' : 'Connect GitHub to edit and push commits directly to repositories you own.'}</p>`}
          </div>`;
      } else {
        editorHtml = `<p class="gh-muted">Click any file on the left to read it, pull it into your Memory Vault for AI tools, or edit and push a commit directly to GitHub.</p>`;
      }

      inner = `
        <div class="gh-control-layout">
          <div class="space-y-2 min-w-0">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-semibold truncate" style="color:var(--color-text-muted)">/${esc(state.treePath)}</span>
              ${state.status.connected && repo.canPush ? `<button id="gh-new-file-btn" type="button" class="ds-btn ds-btn-secondary ds-btn-sm">+ File</button>` : ''}
            </div>
            <div class="gh-tree-list">
              ${state.treePath ? `<button type="button" class="gh-tree-item" data-gh-entry-type="dir" data-gh-entry-path="${esc(parentPath)}"><span>↩</span><span class="gh-tree-name">.. (up)</span></button>` : ''}
              ${treeHtml || '<p class="gh-muted px-2">Empty folder</p>'}
            </div>
          </div>
          <div class="min-w-0">${editorHtml}</div>
        </div>
      `;
    } else if (state.repoViewTab === 'issues') {
      inner = `
        <div class="space-y-3">
          ${state.status.connected
            ? `<form id="gh-issue-form" class="space-y-2">
                 <input id="gh-issue-title" type="text" placeholder="New issue title…" class="gh-input w-full" required />
                 <textarea id="gh-issue-body" class="gh-code-editor" style="min-height:90px" placeholder="Optional details…"></textarea>
                 <button type="submit" class="ds-btn ds-btn-primary ds-btn-sm" ${state.busyAction ? 'disabled' : ''}>Create Issue</button>
               </form>`
            : '<p class="gh-muted">Connect GitHub to create new issues.</p>'}
          <div class="space-y-2">
            ${state.issues.length
              ? state.issues.map((i) => {
                  const link = safeUrl(i.html_url);
                  return `
                    <div class="gh-issue-row">
                      <div class="min-w-0 flex-1">
                        <div class="text-sm font-semibold" style="color:var(--color-text)">#${i.number} ${esc(i.title)}</div>
                        <div class="gh-muted">@${esc(i.user)} · ${i.comments} comment(s) · ${formatAgo(i.updated_at)}</div>
                      </div>
                      ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer" class="ds-btn ds-btn-secondary ds-btn-sm">Open</a>` : ''}
                    </div>`;
                }).join('')
              : '<p class="gh-muted">No open issues.</p>'}
          </div>
        </div>
      `;
    } else if (state.repoViewTab === 'pulls') {
      inner = `
        <div class="space-y-2">
          ${state.pulls.length
            ? state.pulls.map((p) => {
                const link = safeUrl(p.html_url);
                return `
                  <div class="gh-issue-row">
                    <div class="min-w-0 flex-1">
                      <div class="text-sm font-semibold" style="color:var(--color-text)">#${p.number} ${esc(p.title)}${p.draft ? ' (Draft)' : ''}</div>
                      <div class="gh-muted">@${esc(p.user)} · ${formatAgo(p.updated_at)}</div>
                    </div>
                    ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer" class="ds-btn ds-btn-secondary ds-btn-sm">Review</a>` : ''}
                  </div>`;
              }).join('')
            : '<p class="gh-muted">No open pull requests.</p>'}
        </div>
      `;
    } else {
      const options = state.vaultNotes
        .map((n) => `<option value="${esc(n.id)}"${n.id === state.pushNoteId ? ' selected' : ''}>${esc(n.title)} (${esc(n.path)})</option>`)
        .join('');
      inner = `
        <div class="space-y-3">
          <div class="text-sm font-semibold" style="color:var(--color-text)">Push a Memory Vault Note → GitHub</div>
          ${!state.status.connected || !repo.canPush
            ? `<p class="gh-muted">${state.status.connected ? 'You need push access on this repository to push notes.' : 'Connect your GitHub account first to push notes straight into a repository.'}</p>`
            : `<form id="gh-push-note-form" class="space-y-2.5">
                 <select id="gh-push-note-select" class="gh-select w-full">${options || '<option value="">No Memory notes found</option>'}</select>
                 <input id="gh-push-target-path" type="text" value="${esc(state.pushTargetPath)}" placeholder="Target path in repo (e.g. docs/ai-handoff.md)" class="gh-input w-full" required />
                 <input id="gh-push-commit-msg" type="text" value="${esc(state.pushMessage)}" placeholder="Commit message (optional)" class="gh-input w-full" />
                 <button type="submit" class="ds-btn ds-btn-primary ds-btn-sm" ${state.busyAction || !state.vaultNotes.length ? 'disabled' : ''}>Push Note to ${esc(repo.name)}</button>
               </form>`}
        </div>
      `;
    }

    return `
      <div class="gh-card space-y-3">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <strong class="text-base" style="color:var(--color-text)">${esc(repo.full_name)}</strong>
              <span class="gh-badge ${repo.private ? 'gh-badge-private' : ''}">${repo.private ? 'Private' : 'Public'}</span>
              <span class="gh-badge">${esc(repo.default_branch)}</span>
            </div>
            <p class="gh-muted mt-0.5 mb-0">${esc(truncateDesc(repo.description, 240))}</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button id="gh-pull-overview-btn" type="button" class="ds-btn ds-btn-primary ds-btn-sm" ${state.busyAction ? 'disabled' : ''}>Pull to Memory</button>
            ${repoUrl ? `<a href="${esc(repoUrl)}" target="_blank" rel="noopener noreferrer" class="ds-btn ds-btn-secondary ds-btn-sm">GitHub ↗</a>` : ''}
          </div>
        </div>
        <div class="gh-subtabs">
          <button type="button" class="gh-subtab ${state.repoViewTab === 'files' ? 'is-active' : ''}" data-gh-repotab="files">Files</button>
          <button type="button" class="gh-subtab ${state.repoViewTab === 'issues' ? 'is-active' : ''}" data-gh-repotab="issues">Issues (${repo.open_issues_count || 0})</button>
          <button type="button" class="gh-subtab ${state.repoViewTab === 'pulls' ? 'is-active' : ''}" data-gh-repotab="pulls">Pull Requests</button>
          <button type="button" class="gh-subtab ${state.repoViewTab === 'push' ? 'is-active' : ''}" data-gh-repotab="push">Push Note</button>
        </div>
        ${inner}
      </div>
    `;
  }

  function renderBridgeView() {
    const signedIn = isVaultSignedIn();
    return `
      <div class="gh-card space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div class="text-sm font-semibold" style="color:var(--color-text)">GitHub ↔ Private Memory Vault ↔ MCP AI Tools</div>
            <p class="gh-muted m-0">Every repository you pull is saved inside your own isolated <code>github/&lt;owner&gt;/&lt;repo&gt;/</code> vault folder, so Claude Code, Cursor, Codex, and all 42 MCP tools can safely read your repo context without sharing it with anyone else.</p>
          </div>
          <button id="gh-open-mcp-btn" type="button" class="ds-btn ds-btn-primary ds-btn-sm">Open MCP Hub</button>
        </div>
        ${!signedIn ? `
          <div class="gh-issue-row">
            <div class="min-w-0 flex-1">
              <div class="text-sm font-semibold" style="color:var(--color-text)">Sign in to unlock your private AI Bridge</div>
              <div class="gh-muted">Use your Google account to save pulled repos and push notes privately.</div>
            </div>
            <button id="gh-vault-signin-btn" type="button" class="ds-btn ds-btn-primary ds-btn-sm">Sign in with Google</button>
          </div>` : `
        <div class="space-y-2 pt-2" style="border-top:1px solid var(--color-border)">
          <div class="text-xs font-semibold uppercase tracking-wide" style="color:var(--color-text-muted)">Synced GitHub Notes (${state.githubVaultNotes.length})</div>
          ${state.githubVaultNotes.length
            ? state.githubVaultNotes.map((n) => `
                <div class="gh-issue-row">
                  <div class="min-w-0 flex-1">
                    <div class="text-sm font-semibold" style="color:var(--color-text)">${esc(n.title)}</div>
                    <div class="gh-muted">${esc(n.path)}</div>
                  </div>
                  <button type="button" class="ds-btn ds-btn-secondary ds-btn-sm" data-gh-open-memory="1">Open in Memory</button>
                </div>`).join('')
            : '<p class="gh-muted">No GitHub repositories pulled yet. Open any repository and click <strong>Pull to Memory</strong>.</p>'}
        </div>`}
      </div>
    `;
  }

  function render() {
    const container = document.getElementById('view-github');
    if (!container) return;

    let body = '';
    if (state.subTab === 'repos') body = renderMyReposView();
    else if (state.subTab === 'find') body = renderFindView();
    else if (state.subTab === 'control') body = renderControlView();
    else body = renderBridgeView();

    container.innerHTML = `<div class="gh-shell">${renderHeader()}${body}</div>`;
    bindEvents(container);
  }

  function bindEvents(root) {
    const connectBtn = root.querySelector('#gh-connect-btn');
    if (connectBtn) connectBtn.addEventListener('click', connectGitHub);

    const disconnectBtn = root.querySelector('#gh-disconnect-btn');
    if (disconnectBtn) disconnectBtn.addEventListener('click', disconnectGitHub);

    const copyCb = root.querySelector('#gh-copy-callback');
    if (copyCb) {
      copyCb.addEventListener('click', () =>
        copyText(state.status.callbackUrl || `${window.location.origin}/auth/callback`, 'Callback URL copied')
      );
    }

    root.querySelectorAll('[data-gh-tab]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const next = btn.dataset.ghTab;
        if (next === 'control' && !state.selectedRepo) return;
        state.subTab = next;
        if (next === 'bridge') await loadVaultNotesList();
        render();
      });
    });

    const myFilter = root.querySelector('#gh-my-filter');
    if (myFilter) {
      myFilter.addEventListener('input', () => {
        state.myReposFilter = myFilter.value;
        const caret = myFilter.selectionStart;
        render();
        const refreshed = document.getElementById('gh-my-filter');
        if (refreshed) {
          refreshed.focus();
          if (typeof caret === 'number') refreshed.setSelectionRange(caret, caret);
        }
      });
    }

    const refreshRepos = root.querySelector('#gh-refresh-repos');
    if (refreshRepos) refreshRepos.addEventListener('click', loadMyRepos);

    const searchForm = root.querySelector('#gh-search-form');
    if (searchForm) {
      searchForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = root.querySelector('#gh-search-input');
        searchGitHub(inp ? inp.value : '');
      });
    }

    root.querySelectorAll('[data-gh-quick-search]').forEach((btn) => {
      btn.addEventListener('click', () => searchGitHub(btn.dataset.ghQuickSearch));
    });

    root.querySelectorAll('[data-gh-open-repo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [owner, name] = String(btn.dataset.ghOpenRepo || '').split('/');
        if (owner && name) openRepo(owner, name);
      });
    });

    root.querySelectorAll('[data-gh-pull-repo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [owner, name] = String(btn.dataset.ghPullRepo || '').split('/');
        if (owner && name) pullRepoToVault(owner, name);
      });
    });

    const pullOverview = root.querySelector('#gh-pull-overview-btn');
    if (pullOverview && state.selectedRepo) {
      pullOverview.addEventListener('click', () => pullRepoToVault(state.selectedRepo.owner, state.selectedRepo.name));
    }

    const pullFile = root.querySelector('#gh-pull-file-btn');
    if (pullFile && state.selectedRepo && state.selectedFile) {
      pullFile.addEventListener('click', () => pullRepoToVault(state.selectedRepo.owner, state.selectedRepo.name, state.selectedFile.path));
    }

    root.querySelectorAll('[data-gh-repotab]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        state.repoViewTab = btn.dataset.ghRepotab;
        if (state.repoViewTab === 'issues' || state.repoViewTab === 'pulls') {
          await loadIssuesAndPulls();
          return;
        }
        if (state.repoViewTab === 'push') {
          await loadVaultNotesList();
        }
        render();
      });
    });

    root.querySelectorAll('[data-gh-entry-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.ghEntryType;
        const p = btn.dataset.ghEntryPath;
        if (type === 'dir') browseTree(p);
        else openFile(p);
      });
    });

    const newFileBtn = root.querySelector('#gh-new-file-btn');
    if (newFileBtn) {
      newFileBtn.addEventListener('click', () => {
        state.creatingFile = true;
        state.selectedFile = null;
        state.newFilePath = state.treePath ? `${state.treePath}/new-note.md` : 'new-note.md';
        state.commitMessage = 'Add new file via AI Master Dashboard';
        render();
      });
    }
    const cancelNewFile = root.querySelector('#gh-cancel-new-file');
    if (cancelNewFile) {
      cancelNewFile.addEventListener('click', () => {
        state.creatingFile = false;
        render();
      });
    }

    const pushFileBtn = root.querySelector('#gh-push-file-btn');
    if (pushFileBtn && state.selectedRepo) {
      pushFileBtn.addEventListener('click', async () => {
        const pathEl = root.querySelector('#gh-new-file-path');
        const contentEl = root.querySelector('#gh-file-content');
        const msgEl = root.querySelector('#gh-commit-msg');
        const targetPath = state.creatingFile
          ? (pathEl ? pathEl.value.trim() : '')
          : (state.selectedFile ? state.selectedFile.path : '');
        if (!targetPath) {
          toast('Enter a file path first', 'warning');
          return;
        }
        state.busyAction = true;
        render();
        try {
          const out = await apiJson(
            `/api/github/repo/${encodeURIComponent(state.selectedRepo.owner)}/${encodeURIComponent(state.selectedRepo.name)}/file`,
            {
              method: 'POST',
              body: JSON.stringify({
                path: targetPath,
                content: contentEl ? contentEl.value : '',
                message: msgEl ? msgEl.value.trim() : '',
                sha: state.creatingFile ? undefined : state.selectedFile?.sha,
                branch: state.selectedRepo.default_branch,
              }),
            }
          );
          toast(`Committed & pushed ${out.path}!`, 'success');
          state.creatingFile = false;
          await browseTree(state.treePath);
          await openFile(out.path);
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          state.busyAction = false;
          render();
        }
      });
    }

    const issueForm = root.querySelector('#gh-issue-form');
    if (issueForm && state.selectedRepo) {
      issueForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const titleEl = root.querySelector('#gh-issue-title');
        const bodyEl = root.querySelector('#gh-issue-body');
        state.busyAction = true;
        render();
        try {
          const res = await apiJson(
            `/api/github/repo/${encodeURIComponent(state.selectedRepo.owner)}/${encodeURIComponent(state.selectedRepo.name)}/issues`,
            {
              method: 'POST',
              body: JSON.stringify({
                title: titleEl ? titleEl.value : '',
                body: bodyEl ? bodyEl.value : '',
              }),
            }
          );
          toast(`Created issue #${res.issue.number}!`, 'success');
          await loadIssuesAndPulls();
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          state.busyAction = false;
          render();
        }
      });
    }

    const pushNoteForm = root.querySelector('#gh-push-note-form');
    if (pushNoteForm && state.selectedRepo) {
      pushNoteForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!isVaultSignedIn()) {
          toast('Sign in with Google to push notes from your private Memory Vault.', 'warning');
          return;
        }
        const sel = root.querySelector('#gh-push-note-select');
        const target = root.querySelector('#gh-push-target-path');
        const msg = root.querySelector('#gh-push-commit-msg');
        state.pushNoteId = sel ? sel.value : '';
        state.pushTargetPath = target ? target.value.trim() : '';
        state.pushMessage = msg ? msg.value.trim() : '';
        state.busyAction = true;
        render();
        try {
          const out = await apiJson(
            `/api/github/repo/${encodeURIComponent(state.selectedRepo.owner)}/${encodeURIComponent(state.selectedRepo.name)}/push-from-vault`,
            {
              method: 'POST',
              headers: HDR_VAULT,
              body: JSON.stringify({
                noteId: state.pushNoteId,
                targetPath: state.pushTargetPath,
                message: state.pushMessage,
                branch: state.selectedRepo.default_branch,
              }),
            }
          );
          toast(`Pushed note to ${out.path}!`, 'success');
          state.pushTargetPath = '';
          state.pushMessage = '';
        } catch (err) {
          toast(
            err.status === 401 && err.data?.requiresAuth
              ? 'Sign in with Google to push notes from your private Memory Vault.'
              : err.message,
            'error'
          );
        } finally {
          state.busyAction = false;
          render();
        }
      });
    }

    const openMcp = root.querySelector('#gh-open-mcp-btn');
    if (openMcp) {
      openMcp.addEventListener('click', () => {
        if (window.MemoryModule && typeof window.MemoryModule.openMcpHub === 'function') {
          window.MemoryModule.openMcpHub();
        } else if (API()) {
          API().switchTab('memory');
        }
      });
    }

    const vaultSignInBtn = root.querySelector('#gh-vault-signin-btn');
    if (vaultSignInBtn) {
      vaultSignInBtn.addEventListener('click', () => {
        if (window.AuthVault && typeof window.AuthVault.signInWithGoogle === 'function') {
          window.AuthVault.signInWithGoogle();
        }
      });
    }

    root.querySelectorAll('[data-gh-open-memory]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (API()) API().switchTab('memory');
      });
    });
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    ensureAuthSubscribed();
    window.addEventListener('authvault:ready', () => {
      ensureAuthSubscribed();
      if (window.AuthVault && window.AuthVault.isSignedIn()) {
        const api = API();
        if (api && api.getActiveTab() === 'github') {
          loadVaultNotesList().then(() => render());
        }
      }
    });

    window.addEventListener('message', async (event) => {
      if (event.origin !== window.location.origin) return;
      if (!state.popupRef || event.source !== state.popupRef) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        state.popupRef = null;
        state.connecting = false;
        state.authError = '';
        toast('GitHub connected!', 'success');
        await loadStatus();
        await loadMyRepos();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        state.popupRef = null;
        state.connecting = false;
        state.authError = event.data.error || 'GitHub login failed';
        render();
      }
    });

    loadStatus().catch(() => {});
  }

  async function onViewShown() {
    ensureAuthSubscribed();
    await Promise.all([loadStatus(), loadVaultNotesList()]);
    if (state.status.connected && state.myRepos.length === 0 && state.subTab === 'repos') {
      await loadMyRepos();
    } else {
      render();
    }
  }

  window.GitHubModule = {
    init,
    render: onViewShown,
    openFindRepos: () => {
      state.subTab = 'find';
      if (API()) API().switchTab('github');
    },
  };
})();
