/**
 * Memora-compatible Memory Vault Store (vault-store.js)
 * Pure Node.js storage engine with:
 * - Markdown notes + folders + YAML frontmatter serialization
 * - Automatic [[wikilink]] graph, backlinks, orphans, broken links, rename updates
 * - Accent-insensitive & fuzzy typo-tolerant full-text search (no LLM needed)
 * - Git-like revision history, unified line diff & rollback
 * - Concurrency locks, pins, tags, and "outside changes" tracking (list_outside / mark_seen)
 * - Kanban board (columns & cards linked to notes)
 * - Per-agent MCP governance (hashed Bearer tokens, scopes, folder allowlists, secret masking)
 * - Approval queue for write operations from approval-required agents
 * - Activity audit log & atomic file persistence inside a confined directory
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VAULT_DIR = path.resolve(__dirname, '.memora-vault');
const USERS_VAULT_DIR = path.resolve(VAULT_DIR, 'users');
const AGENT_INDEX_FILE = path.resolve(VAULT_DIR, 'agent-index.json');
const VAULT_FILE = path.resolve(VAULT_DIR, 'vault.json');
const MAX_CACHED_USER_VAULTS = 200;
const MAX_REVISIONS_PER_NOTE = 40;
const MAX_ACTIVITY_ENTRIES = 300;
const MAX_NOTE_BYTES = 256 * 1024;
const MAX_NOTES = 2000;
const LOCK_TTL_MS = 30 * 60 * 1000;

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

export function generateId(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function generateAgentToken() {
  return `memora_${crypto.randomBytes(24).toString('base64url')}`;
}

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || a.length === 0) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function normalizeFolder(raw) {
  const cleaned = String(raw || '')
    .replace(/\\/g, '/')
    .replace(/\.\.+/g, '')
    .split('/')
    .map((seg) => seg.trim().replace(/[<>:"|?*\x00-\x1f]/g, ''))
    .filter((seg) => seg && seg !== '.');
  return cleaned.join('/');
}

export function slugifyTitle(title) {
  return String(title || 'untitled')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'untitled';
}

export function normalizeNotePath(rawPath, fallbackFolder = '', fallbackTitle = '') {
  let clean = String(rawPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!clean && fallbackTitle) {
    const folder = normalizeFolder(fallbackFolder);
    const slug = slugifyTitle(fallbackTitle);
    clean = folder ? `${folder}/${slug}.md` : `${slug}.md`;
  }
  const parts = clean
    .split('/')
    .map((seg) => seg.replace(/\.\.+/g, '').replace(/[<>:"|?*\x00-\x1f]/g, '').trim())
    .filter((seg) => seg && seg !== '.');
  if (parts.length === 0) {
    return `${slugifyTitle(fallbackTitle || 'note')}.md`;
  }
  let file = parts.pop();
  if (!/\.md$/i.test(file)) file = `${file}.md`;
  const folder = parts.join('/');
  return folder ? `${folder}/${file}` : file;
}

export function folderOfPath(notePath) {
  const idx = notePath.lastIndexOf('/');
  return idx === -1 ? '' : notePath.slice(0, idx);
}

export function titleFromContentOrPath(content, notePath) {
  const headingMatch = String(content || '').match(/^#\s+(.+)$/m);
  if (headingMatch && headingMatch[1].trim()) {
    return headingMatch[1].trim().slice(0, 120);
  }
  const base = notePath.split('/').pop() || 'Note';
  return base.replace(/\.md$/i, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function normalizeTags(tags) {
  if (!Array.isArray(tags)) {
    if (typeof tags === 'string') {
      tags = tags.split(/[,;\s]+/);
    } else {
      return [];
    }
  }
  const set = new Set();
  for (const t of tags) {
    const clean = String(t || '')
      .trim()
      .toLowerCase()
      .replace(/^#+/, '')
      .replace(/[^a-z0-9/_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (clean) set.add(clean.slice(0, 40));
  }
  return [...set].slice(0, 25);
}

export function extractInlineTags(content) {
  const set = new Set();
  const text = String(content || '').replace(/```[\s\S]*?```/g, ' ');
  const re = /(?:^|\s)#([a-zA-Z][a-zA-Z0-9/_-]{1,35})\b/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    set.add(m[1].toLowerCase());
  }
  return [...set];
}

export function extractWikilinks(content) {
  const links = [];
  const seen = new Set();
  const text = String(content || '').replace(/```[\s\S]*?```/g, ' ');
  const re = /\[\[([^\]\n|]+)(?:\|([^\]\n]*))?\]\]/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const target = m[1].trim();
    const alias = (m[2] || '').trim();
    if (!target) continue;
    const key = target.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      links.push({ target, alias: alias || target });
    }
  }
  return links;
}

export function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function editDistanceLimited(a, b, maxDist = 2) {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j += 1) {
    let prev = dp[0];
    dp[0] = j;
    let rowMin = dp[0];
    for (let i = 1; i <= a.length; i += 1) {
      const temp = dp[i];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i] = Math.min(dp[i] + 1, dp[i - 1] + 1, prev + cost);
      prev = temp;
      if (dp[i] < rowMin) rowMin = dp[i];
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[a.length];
}

export function redactSecrets(text) {
  if (typeof text !== 'string' || !text) return text;
  return text
    .replace(/\b(sk-[a-zA-Z0-9_-]{12,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[REDACTED_TOKEN]')
    .replace(/\b(xox[baprs]-[A-Za-z0-9-]{16,})\b/g, '[REDACTED_TOKEN]')
    .replace(/\b(\d{8,12}:AA[A-Za-z0-9_-]{25,})\b/g, '[REDACTED_BOT_TOKEN]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]{16,}/gi, '$1[REDACTED_BEARER]')
    .replace(/((?:api[_-]?key|secret|token|password)\s*[:=]\s*["']?)[^\s"',;]{10,}/gi, '$1[REDACTED]');
}

export function computeLineDiff(beforeText, afterText) {
  const a = String(beforeText ?? '').split(/\r?\n/);
  const b = String(afterText ?? '').split(/\r?\n/);
  const n = a.length;
  const m = b.length;

  // Guard LCS memory for huge notes
  if (n * m > 120000) {
    const out = [];
    const maxLen = Math.max(n, m);
    for (let i = 0; i < maxLen; i += 1) {
      if (a[i] === b[i]) out.push({ type: 'ctx', line: a[i], oldLine: i + 1, newLine: i + 1 });
      else {
        if (i < n) out.push({ type: 'del', line: a[i], oldLine: i + 1, newLine: null });
        if (i < m) out.push({ type: 'add', line: b[i], oldLine: null, newLine: i + 1 });
      }
    }
    return {
      added: out.filter((x) => x.type === 'add').length,
      removed: out.filter((x) => x.type === 'del').length,
      lines: out.slice(0, 400),
      unified: out
        .slice(0, 400)
        .map((x) => `${x.type === 'add' ? '+' : x.type === 'del' ? '-' : ' '} ${x.line}`)
        .join('\n'),
    };
  }

  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
    }
  }

  const lines = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({ type: 'ctx', line: a[i], oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'del', line: a[i], oldLine: i + 1, newLine: null });
      removed += 1;
      i += 1;
    } else {
      lines.push({ type: 'add', line: b[j], oldLine: null, newLine: j + 1 });
      added += 1;
      j += 1;
    }
  }
  while (i < n) {
    lines.push({ type: 'del', line: a[i], oldLine: i + 1, newLine: null });
    removed += 1;
    i += 1;
  }
  while (j < m) {
    lines.push({ type: 'add', line: b[j], oldLine: null, newLine: j + 1 });
    added += 1;
    j += 1;
  }

  return {
    added,
    removed,
    lines: lines.slice(0, 500),
    unified: lines
      .slice(0, 500)
      .map((x) => `${x.type === 'add' ? '+' : x.type === 'del' ? '-' : ' '} ${x.line}`)
      .join('\n'),
  };
}

export function serializeMarkdownWithFrontmatter(note) {
  const fm = [
    '---',
    `title: "${String(note.title || '').replace(/"/g, '\\"')}"`,
    `path: "${String(note.path || '').replace(/"/g, '\\"')}"`,
    `tags: [${(note.tags || []).map((t) => `"${t}"`).join(', ')}]`,
    `pinned: ${Boolean(note.pinned)}`,
    `updated_at: "${new Date(note.updatedAt || Date.now()).toISOString()}"`,
    `updated_by: "${String(note.updatedBy || 'user').replace(/"/g, '\\"')}"`,
    '---',
    '',
  ].join('\n');
  return fm + String(note.content || '');
}

export function parseMarkdownImport(rawText, filename = 'note.md') {
  let content = String(rawText || '');
  let tags = [];
  let title = '';
  let pinned = false;

  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (fmMatch) {
    const fm = fmMatch[1];
    content = content.slice(fmMatch[0].length);
    const titleM = fm.match(/^title:\s*["']?(.+?)["']?\s*$/m);
    if (titleM) title = titleM[1].trim();
    const pinnedM = fm.match(/^pinned:\s*(true|false)\s*$/mi);
    if (pinnedM) pinned = pinnedM[1].toLowerCase() === 'true';
    const tagsInline = fm.match(/^tags:\s*\[(.*?)\]\s*$/m);
    if (tagsInline) {
      tags = normalizeTags(tagsInline[1].split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')));
    }
  }
  const basePath = normalizeNotePath(filename);
  const finalTitle = title || titleFromContentOrPath(content, basePath);
  const mergedTags = normalizeTags([...tags, ...extractInlineTags(content)]);
  return { path: basePath, title: finalTitle, content, tags: mergedTags, pinned };
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isInsideDir(targetPath, baseDir) {
  const resolved = path.resolve(targetPath);
  return resolved === baseDir || resolved.startsWith(baseDir + path.sep);
}

function createInitialState() {
  const now = Date.now();
  const makeNote = (pathStr, title, content, tags, pinned = false, outside = false, offsetMin = 0) => {
    const ts = now - offsetMin * 60 * 1000;
    const id = generateId('note');
    return {
      id,
      path: pathStr,
      folder: folderOfPath(pathStr),
      title,
      content,
      tags: normalizeTags(tags),
      pinned,
      outside,
      lockedBy: null,
      lockedAt: null,
      createdAt: ts,
      updatedAt: ts,
      updatedBy: 'user',
      revisions: [
        {
          id: generateId('rev'),
          timestamp: ts,
          author: 'user',
          summary: 'Initial note created',
          title,
          path: pathStr,
          content,
          tags: normalizeTags(tags),
        },
      ],
    };
  };

  const welcomeNote = makeNote(
    'guides/memora-vault-overview.md',
    'Memora Vault Overview',
    `# Memora Vault Overview

Welcome to your integrated **Second Brain & MCP Memory Vault** inside AI Master Dashboard.

## What You Can Do
- Store plain Markdown notes with YAML frontmatter and \`[[wikilinks]]\`.
- Explore relationships visually in the **Graph** view.
- Organize multi-agent work on the **Kanban Board**.
- Connect **Claude Code**, **Cursor**, **Codex**, or any MCP client via [[guides/mcp-setup-guide]].
- Review edits in **History & Diff** and restore any previous version with one click.

## Related Notes
- [[guides/mcp-setup-guide|MCP Setup Guide]]
- [[workflows/agent-handoff-template|Agent Handoff Template]]
- [[projects/ai-dashboard-roadmap|AI Dashboard Roadmap]]`,
    ['guide', 'memora', 'mcp'],
    true,
    false,
    45
  );

  const mcpNote = makeNote(
    'guides/mcp-setup-guide.md',
    'MCP Setup Guide',
    `# MCP Setup Guide

This server exposes a real **Model Context Protocol (MCP)** Streamable HTTP endpoint with **42 tools**.

## Quick Connect
1. Open **Memory → MCP Hub**.
2. Click **Create Agent** and pick permissions:
   - \`read-only\` — safe browsing & search
   - \`approval-required\` — queues writes for your review
   - \`full-control\` — trusted autonomous agents
3. Copy the generated Bearer token (shown once) and paste the snippet into your MCP client.

## Core Tool Groups
- **Notes & Folders**: \`list_memories\`, \`read_memory\`, \`write_memory\`, \`patch_memory\`, \`move_memory\`
- **Discovery**: \`search_memories\` (fuzzy + accent-insensitive), \`list_tags\`, \`list_pinned\`
- **Graph & Links**: \`get_links\`, \`get_graph\`, \`list_orphans\`, \`list_broken_links\`
- **History & Safety**: \`get_history\`, \`diff_memory\`, \`restore_memory\`, \`lock_memory\`, \`list_outside\`, \`mark_seen\`
- **Kanban & Bridge**: \`get_board\`, \`add_board_card\`, \`move_board_card\`, \`get_dashboard_snapshot\`, \`push_context_note\`

See also: [[guides/memora-vault-overview]] and [[security/privacy-masking-rules]].`,
    ['mcp', 'setup', 'tools'],
    true,
    false,
    30
  );

  const handoffNote = makeNote(
    'workflows/agent-handoff-template.md',
    'Agent Handoff Template',
    `# Agent Handoff Template

Use this structure when switching tasks between AI tools (see [[guides/memora-vault-overview]]).

## Context
- **Goal**: Summarize the objective in 2 lines.
- **Completed**: List concrete commits or answers.
- **Open Questions**: Things the next AI must verify.
- **Key Files / Notes**: Link via \`[[wikilinks]]\`.

## Next Step
Call \`push_context_note\` from MCP or click **Send to Task** in the Notes editor to keep your AI Master Dashboard task synchronized.`,
    ['workflow', 'handoff', 'prompts'],
    false,
    false,
    20
  );

  const roadmapNote = makeNote(
    'projects/ai-dashboard-roadmap.md',
    'AI Dashboard Roadmap',
    `# AI Dashboard Roadmap

Tracking active upgrades combining cooldown routing with persistent MCP memory.

- [x] Real MCP Streamable HTTP endpoint (\`/api/mcp\`)
- [x] Per-agent Bearer tokens, folder scopes & privacy masking
- [x] Interactive Knowledge Graph & automatic wikilink updates
- [x] Revision history, line diffs & one-click rollback
- [ ] Connect primary coding agent using [[guides/mcp-setup-guide]]
- [ ] Review external notes imported under **Outside Changes**

Related: [[workflows/agent-handoff-template]]`,
    ['project', 'roadmap'],
    false,
    false,
    12
  );

  const privacyNote = makeNote(
    'security/privacy-masking-rules.md',
    'Privacy Masking Rules',
    `# Privacy Masking Rules

When **Mask Secrets** is enabled for an MCP agent, the server automatically redacts common credential patterns before returning note content or search snippets:

- API keys (\`sk-...\`, \`AIza...\`)
- Personal access tokens (\`ghp_...\`, \`github_pat_...\`, \`xoxb-...\`)
- Telegram bot tokens
- \`Bearer ...\` headers and \`token=...\` assignments

Pair secret masking with \`approval-required\` mode for extra control. Linked from [[guides/mcp-setup-guide]].`,
    ['security', 'privacy', 'mcp'],
    false,
    true,
    5
  );

  const notes = [welcomeNote, mcpNote, handoffNote, roadmapNote, privacyNote];

  return {
    version: 1,
    folders: ['guides', 'workflows', 'projects', 'security'],
    notes,
    board: {
      columns: [
        { id: 'inbox', title: 'Inbox' },
        { id: 'active', title: 'Active' },
        { id: 'review', title: 'Review' },
        { id: 'done', title: 'Done' },
      ],
      cards: [
        {
          id: generateId('card'),
          columnId: 'inbox',
          title: 'Connect Claude Code or Cursor to /api/mcp',
          body: 'Create an agent token in MCP Hub and copy the client config snippet.',
          priority: 'high',
          notePath: 'guides/mcp-setup-guide.md',
          tags: ['mcp'],
          order: 0,
          createdAt: now - 35 * 60 * 1000,
          updatedAt: now - 35 * 60 * 1000,
        },
        {
          id: generateId('card'),
          columnId: 'active',
          title: 'Keep AI handoff context linked across tools',
          body: 'Use push_context_note or Send to Task before switching accounts.',
          priority: 'medium',
          notePath: 'workflows/agent-handoff-template.md',
          tags: ['workflow'],
          order: 0,
          createdAt: now - 25 * 60 * 1000,
          updatedAt: now - 25 * 60 * 1000,
        },
        {
          id: generateId('card'),
          columnId: 'review',
          title: 'Review outside change: Privacy Masking Rules',
          body: 'Verify masking note and call mark_seen once reviewed.',
          priority: 'low',
          notePath: 'security/privacy-masking-rules.md',
          tags: ['security'],
          order: 0,
          createdAt: now - 10 * 60 * 1000,
          updatedAt: now - 10 * 60 * 1000,
        },
        {
          id: generateId('card'),
          columnId: 'done',
          title: 'Enable Memora Vault & 42 MCP tools',
          body: 'Markdown vault, wikilink graph, history diffs, Kanban & governance live.',
          priority: 'medium',
          notePath: 'guides/memora-vault-overview.md',
          tags: ['memora'],
          order: 0,
          createdAt: now - 45 * 60 * 1000,
          updatedAt: now - 45 * 60 * 1000,
        },
      ],
    },
    agents: [],
    approvals: [],
    activity: [
      {
        id: generateId('act'),
        timestamp: now - 45 * 60 * 1000,
        actor: 'System',
        actorType: 'system',
        tool: 'init_vault',
        target: 'guides/memora-vault-overview.md',
        status: 'ok',
        summary: 'Initialized starter vault with 5 linked Markdown notes',
      },
    ],
    dashboardSnapshot: {
      updatedAt: 0,
      slots: [],
      pools: [],
      tasks: [],
    },
    updatedAt: now,
  };
}

class VaultStore {
  constructor(options = {}) {
    this.userKey = typeof options.userKey === 'string' && options.userKey ? options.userKey : 'admin';
    this.vaultDir = options.vaultDir ? path.resolve(options.vaultDir) : VAULT_DIR;
    this.vaultFile = path.resolve(this.vaultDir, 'vault.json');
    this.onAgentTokenRegistered = typeof options.onAgentTokenRegistered === 'function' ? options.onAgentTokenRegistered : null;
    this.onAgentTokenRemoved = typeof options.onAgentTokenRemoved === 'function' ? options.onAgentTokenRemoved : null;
    this.state = null;
    this.load();
  }

  load() {
    try {
      if (isInsideDir(this.vaultFile, this.vaultDir) && fs.existsSync(this.vaultFile)) {
        const raw = fs.readFileSync(this.vaultFile, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.notes) && parsed.board) {
          this.state = parsed;
          this.state.folders = Array.isArray(this.state.folders) ? this.state.folders : [];
          this.state.agents = Array.isArray(this.state.agents) ? this.state.agents : [];
          this.state.approvals = Array.isArray(this.state.approvals) ? this.state.approvals : [];
          this.state.activity = Array.isArray(this.state.activity) ? this.state.activity : [];
          this.state.dashboardSnapshot = this.state.dashboardSnapshot || {
            updatedAt: 0,
            slots: [],
            pools: [],
            tasks: [],
          };
          return;
        }
      }
    } catch (err) {
      console.warn('[Memora Vault] Could not load vault snapshot, starting fresh:', err.message);
    }
    this.state = createInitialState();
    this.persist();
  }

  persist() {
    try {
      if (!isInsideDir(this.vaultFile, this.vaultDir)) return;
      if (!fs.existsSync(this.vaultDir)) {
        fs.mkdirSync(this.vaultDir, { recursive: true });
      }
      this.state.updatedAt = Date.now();
      const tmp = path.resolve(this.vaultDir, `.vault.${process.pid}.${Date.now()}.tmp`);
      if (!isInsideDir(tmp, this.vaultDir)) return;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmp, this.vaultFile);
    } catch (err) {
      console.warn('[Memora Vault] Snapshot persist skipped:', err.message);
    }
  }

  logActivity({ actor = 'User', actorType = 'user', tool = 'action', target = '', status = 'ok', summary = '' }) {
    this.state.activity.unshift({
      id: generateId('act'),
      timestamp: Date.now(),
      actor: String(actor).slice(0, 60),
      actorType,
      tool: String(tool).slice(0, 50),
      target: String(target).slice(0, 120),
      status,
      summary: String(summary).slice(0, 240),
    });
    if (this.state.activity.length > MAX_ACTIVITY_ENTRIES) {
      this.state.activity.length = MAX_ACTIVITY_ENTRIES;
    }
  }

  ensureFolderPath(folderPath) {
    const clean = normalizeFolder(folderPath);
    if (!clean) return;
    const parts = clean.split('/');
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      if (!this.state.folders.includes(acc)) {
        this.state.folders.push(acc);
      }
    }
    this.state.folders.sort();
  }

  syncFoldersFromNotes() {
    const set = new Set(this.state.folders.map(normalizeFolder).filter(Boolean));
    for (const note of this.state.notes) {
      const f = folderOfPath(note.path);
      if (f) {
        const parts = f.split('/');
        let acc = '';
        for (const p of parts) {
          acc = acc ? `${acc}/${p}` : p;
          set.add(acc);
        }
      }
    }
    this.state.folders = [...set].sort();
  }

  findNote(ref) {
    if (!ref) return null;
    const raw = String(ref).trim();
    const lower = raw.toLowerCase();
    const lowerMd = lower.endsWith('.md') ? lower : `${lower}.md`;
    const slug = slugifyTitle(raw);

    return (
      this.state.notes.find((n) => n.id === raw) ||
      this.state.notes.find((n) => n.path.toLowerCase() === lower) ||
      this.state.notes.find((n) => n.path.toLowerCase() === lowerMd) ||
      this.state.notes.find((n) => n.title.toLowerCase() === lower) ||
      this.state.notes.find((n) => n.path.split('/').pop().replace(/\.md$/i, '').toLowerCase() === lower) ||
      this.state.notes.find((n) => slugifyTitle(n.title) === slug) ||
      null
    );
  }

  isLockActive(note) {
    if (!note || !note.lockedBy || !note.lockedAt) return false;
    if (Date.now() - note.lockedAt > LOCK_TTL_MS) {
      note.lockedBy = null;
      note.lockedAt = null;
      return false;
    }
    return true;
  }

  canAgentAccessFolder(agent, folder) {
    if (!agent || !Array.isArray(agent.allowedFolders) || agent.allowedFolders.length === 0) {
      return true;
    }
    const target = normalizeFolder(folder);
    return agent.allowedFolders.some((allowedRaw) => {
      const allowed = normalizeFolder(allowedRaw);
      if (!allowed || allowed === '*') return true;
      return target === allowed || target.startsWith(`${allowed}/`);
    });
  }

  canAgentAccessNote(agent, note) {
    if (!note) return false;
    return this.canAgentAccessFolder(agent, note.folder || folderOfPath(note.path));
  }

  maskIfNeeded(text, agent) {
    if (agent && agent.maskSecrets) return redactSecrets(text);
    return text;
  }

  sanitizeNoteSummary(note, agent = null) {
    const lockActive = this.isLockActive(note);
    return {
      id: note.id,
      path: note.path,
      folder: note.folder || folderOfPath(note.path),
      title: this.maskIfNeeded(note.title, agent),
      tags: note.tags || [],
      pinned: Boolean(note.pinned),
      outside: Boolean(note.outside),
      lockedBy: lockActive ? note.lockedBy : null,
      lockedAt: lockActive ? note.lockedAt : null,
      sizeBytes: Buffer.byteLength(note.content || '', 'utf8'),
      revisionCount: Array.isArray(note.revisions) ? note.revisions.length : 0,
      linksOut: extractWikilinks(note.content).map((l) => l.target),
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      updatedBy: note.updatedBy || 'user',
    };
  }

  sanitizeNoteFull(note, agent = null) {
    const links = this.getLinks(note.path, agent);
    return {
      ...this.sanitizeNoteSummary(note, agent),
      content: this.maskIfNeeded(note.content || '', agent),
      outgoing: links.outgoing,
      backlinks: links.backlinks,
    };
  }

  pushRevision(note, author, summary) {
    note.revisions = Array.isArray(note.revisions) ? note.revisions : [];
    note.revisions.push({
      id: generateId('rev'),
      timestamp: Date.now(),
      author: String(author || 'user').slice(0, 60),
      summary: String(summary || 'Updated').slice(0, 160),
      title: note.title,
      path: note.path,
      content: note.content,
      tags: [...(note.tags || [])],
    });
    if (note.revisions.length > MAX_REVISIONS_PER_NOTE) {
      note.revisions = note.revisions.slice(-MAX_REVISIONS_PER_NOTE);
    }
  }

  updateWikilinksOnRename(oldPath, oldTitle, newPath, newTitle) {
    const oldStem = oldPath.replace(/\.md$/i, '');
    const oldBase = oldStem.split('/').pop();
    const newStem = newPath.replace(/\.md$/i, '');

    const candidates = [oldPath, oldStem, oldTitle, oldBase].filter(Boolean);
    const seenRe = new Set();
    let updatedCount = 0;

    for (const note of this.state.notes) {
      let nextContent = note.content;
      let changed = false;

      for (const oldRef of candidates) {
        const key = oldRef.toLowerCase();
        if (seenRe.has(`${note.id}:${key}`)) continue;
        seenRe.add(`${note.id}:${key}`);
        const re = new RegExp(`\\[\\[${escapeRegExp(oldRef)}(\\|[^\\]\\n]*)?\\]\\]`, 'gi');
        if (re.test(nextContent)) {
          nextContent = nextContent.replace(re, (_, aliasPart) => {
            changed = true;
            if (aliasPart) return `[[${newStem}${aliasPart}]]`;
            return newTitle && newTitle !== oldTitle ? `[[${newStem}|${newTitle}]]` : `[[${newStem}]]`;
          });
        }
      }

      if (changed) {
        note.content = nextContent;
        note.updatedAt = Date.now();
        this.pushRevision(note, 'system', `Auto-updated wikilink to ${newPath}`);
        updatedCount += 1;
      }
    }

    // Keep Kanban card note references aligned
    for (const card of this.state.board.cards) {
      if (card.notePath && card.notePath.toLowerCase() === oldPath.toLowerCase()) {
        card.notePath = newPath;
      }
    }

    return updatedCount;
  }

  /* ------------------------------ Notes CRUD ------------------------------ */

  listNotes({ folder = null, tag = null, pinned = null, outside = null } = {}, agent = null) {
    const folderFilter = folder !== null && folder !== '' ? normalizeFolder(folder) : null;
    const tagFilter = tag ? String(tag).trim().toLowerCase().replace(/^#+/, '') : null;

    return this.state.notes
      .filter((n) => this.canAgentAccessNote(agent, n))
      .filter((n) => {
        if (folderFilter !== null) {
          const nf = n.folder || folderOfPath(n.path);
          if (nf !== folderFilter && !nf.startsWith(`${folderFilter}/`)) return false;
        }
        if (tagFilter && !(n.tags || []).includes(tagFilter)) return false;
        if (pinned === true && !n.pinned) return false;
        if (outside === true && !n.outside) return false;
        return true;
      })
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt)
      .map((n) => this.sanitizeNoteSummary(n, agent));
  }

  writeNote(input, { actor = 'user', actorType = 'user', outside = false, summary = '' } = {}) {
    const content = String(input.content ?? '');
    if (Buffer.byteLength(content, 'utf8') > MAX_NOTE_BYTES) {
      throw new Error('Note exceeds 256 KB limit');
    }

    const rawTargetPath = input.path
      ? normalizeNotePath(input.path, input.folder || '', input.title || '')
      : '';
    const existing = input.id
      ? this.findNote(input.id)
      : rawTargetPath
        ? this.state.notes.find((n) => n.path.toLowerCase() === rawTargetPath.toLowerCase()) || null
        : null;
    const notePath = normalizeNotePath(input.path || (existing ? existing.path : ''), input.folder || '', input.title || '');
    const title = String(input.title || titleFromContentOrPath(content, notePath)).trim().slice(0, 120) || 'Untitled';
    const tags = input.tags !== undefined
      ? normalizeTags([...normalizeTags(input.tags), ...extractInlineTags(content)])
      : normalizeTags([...(existing ? existing.tags : []), ...extractInlineTags(content)]);

    if (existing) {
      if (this.isLockActive(existing) && existing.lockedBy !== actor && actorType !== 'user') {
        throw new Error(`Note is locked by ${existing.lockedBy}`);
      }
      const oldPath = existing.path;
      const oldTitle = existing.title;
      existing.path = notePath;
      existing.folder = folderOfPath(notePath);
      existing.title = title;
      existing.content = content;
      existing.tags = tags;
      if (typeof input.pinned === 'boolean') existing.pinned = input.pinned;
      if (outside) existing.outside = true;
      existing.updatedAt = Date.now();
      existing.updatedBy = actor;
      this.ensureFolderPath(existing.folder);
      this.pushRevision(existing, actor, summary || 'Updated note');

      let updatedLinks = 0;
      if (oldPath !== notePath || oldTitle !== title) {
        updatedLinks = this.updateWikilinksOnRename(oldPath, oldTitle, notePath, title);
      }
      this.persist();
      return { note: existing, created: false, updatedLinks };
    }

    if (this.state.notes.length >= MAX_NOTES) {
      throw new Error(`Vault limit reached (${MAX_NOTES} notes)`);
    }

    const folder = folderOfPath(notePath);
    this.ensureFolderPath(folder);
    const now = Date.now();
    const note = {
      id: generateId('note'),
      path: notePath,
      folder,
      title,
      content,
      tags,
      pinned: Boolean(input.pinned),
      outside: Boolean(outside),
      lockedBy: null,
      lockedAt: null,
      createdAt: now,
      updatedAt: now,
      updatedBy: actor,
      revisions: [],
    };
    this.pushRevision(note, actor, summary || (outside ? 'Imported from outside' : 'Created note'));
    this.state.notes.push(note);
    this.persist();
    return { note, created: true, updatedLinks: 0 };
  }

  deleteNote(ref, { actor = 'user', actorType = 'user' } = {}) {
    const target = this.findNote(ref);
    const idx = target ? this.state.notes.indexOf(target) : -1;
    if (idx === -1) throw new Error('Note not found');
    const note = this.state.notes[idx];
    if (this.isLockActive(note) && note.lockedBy !== actor && actorType !== 'user') {
      throw new Error(`Note is locked by ${note.lockedBy}`);
    }
    this.state.notes.splice(idx, 1);
    this.persist();
    return note;
  }

  moveNote(ref, newPathRaw, { actor = 'user', actorType = 'user' } = {}) {
    const note = this.findNote(ref);
    if (!note) throw new Error('Note not found');
    if (this.isLockActive(note) && note.lockedBy !== actor && actorType !== 'user') {
      throw new Error(`Note is locked by ${note.lockedBy}`);
    }
    const targetPath = normalizeNotePath(newPathRaw);
    const conflict = this.state.notes.find((n) => n.id !== note.id && n.path.toLowerCase() === targetPath.toLowerCase());
    if (conflict) throw new Error(`A note already exists at ${targetPath}`);

    const oldPath = note.path;
    const oldTitle = note.title;
    note.path = targetPath;
    note.folder = folderOfPath(targetPath);
    note.updatedAt = Date.now();
    note.updatedBy = actor;
    this.ensureFolderPath(note.folder);
    this.pushRevision(note, actor, `Moved from ${oldPath} to ${targetPath}`);
    const updatedLinks = this.updateWikilinksOnRename(oldPath, oldTitle, targetPath, note.title);
    this.persist();
    return { note, oldPath, newPath: targetPath, updatedLinks };
  }

  /* -------------------------------- Folders ------------------------------- */

  listFolders(agent = null) {
    this.syncFoldersFromNotes();
    const counts = new Map();
    for (const f of this.state.folders) {
      if (this.canAgentAccessFolder(agent, f)) counts.set(f, 0);
    }
    for (const n of this.state.notes) {
      if (!this.canAgentAccessNote(agent, n)) continue;
      const f = n.folder || folderOfPath(n.path);
      if (!f) continue;
      counts.set(f, (counts.get(f) || 0) + 1);
    }
    return [...counts.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, count]) => ({ name, count }));
  }

  createFolder(folderRaw) {
    const folder = normalizeFolder(folderRaw);
    if (!folder) throw new Error('Folder name is required');
    this.ensureFolderPath(folder);
    this.persist();
    return folder;
  }

  moveFolder(oldFolderRaw, newFolderRaw, actor = 'user') {
    const oldFolder = normalizeFolder(oldFolderRaw);
    const newFolder = normalizeFolder(newFolderRaw);
    if (!oldFolder || !newFolder) throw new Error('Both source and target folder names are required');
    if (oldFolder === newFolder) return { movedNotes: 0, updatedLinks: 0 };
    if (newFolder.startsWith(`${oldFolder}/`)) {
      throw new Error('Cannot move a folder inside itself');
    }

    let movedNotes = 0;
    let updatedLinks = 0;
    for (const note of this.state.notes) {
      const f = note.folder || folderOfPath(note.path);
      if (f === oldFolder || f.startsWith(`${oldFolder}/`)) {
        const suffix = note.path.slice(oldFolder.length + 1);
        const oldPath = note.path;
        note.path = normalizeNotePath(`${newFolder}/${suffix}`);
        note.folder = folderOfPath(note.path);
        note.updatedAt = Date.now();
        note.updatedBy = actor;
        this.pushRevision(note, actor, `Moved folder ${oldFolder} → ${newFolder}`);
        updatedLinks += this.updateWikilinksOnRename(oldPath, note.title, note.path, note.title);
        movedNotes += 1;
      }
    }
    this.state.folders = this.state.folders
      .map((f) => {
        if (f === oldFolder) return newFolder;
        if (f.startsWith(`${oldFolder}/`)) return `${newFolder}${f.slice(oldFolder.length)}`;
        return f;
      });
    this.syncFoldersFromNotes();
    this.persist();
    return { movedNotes, updatedLinks, oldFolder, newFolder };
  }

  deleteFolder(folderRaw, deleteNotes = false) {
    const folder = normalizeFolder(folderRaw);
    if (!folder) throw new Error('Folder name is required');
    const inFolder = this.state.notes.filter((n) => {
      const f = n.folder || folderOfPath(n.path);
      return f === folder || f.startsWith(`${folder}/`);
    });
    if (inFolder.length > 0 && !deleteNotes) {
      throw new Error(`Folder "${folder}" contains ${inFolder.length} note(s). Pass deleteNotes=true or move them first.`);
    }
    if (deleteNotes) {
      const ids = new Set(inFolder.map((n) => n.id));
      this.state.notes = this.state.notes.filter((n) => !ids.has(n.id));
    }
    this.state.folders = this.state.folders.filter((f) => f !== folder && !f.startsWith(`${folder}/`));
    this.persist();
    return { deletedFolder: folder, deletedNotes: inFolder.length };
  }

  /* ------------------------ Search (Fuzzy + Accent) ----------------------- */

  searchNotes(queryRaw, { folder = null, tag = null, limit = 25 } = {}, agent = null) {
    const query = stripAccents(queryRaw).trim();
    const tokens = query.split(/\s+/).filter(Boolean);
    const pool = this.state.notes.filter((n) => this.canAgentAccessNote(agent, n));
    const folderFilter = folder ? normalizeFolder(folder) : null;
    const tagFilter = tag ? String(tag).trim().toLowerCase().replace(/^#+/, '') : null;

    const results = [];
    for (const note of pool) {
      if (folderFilter) {
        const nf = note.folder || folderOfPath(note.path);
        if (nf !== folderFilter && !nf.startsWith(`${folderFilter}/`)) continue;
      }
      if (tagFilter && !(note.tags || []).includes(tagFilter)) continue;

      if (tokens.length === 0) {
        results.push({ note, score: 1, snippet: note.content.slice(0, 160).replace(/\n+/g, ' ') });
        continue;
      }

      const titleNorm = stripAccents(note.title);
      const pathNorm = stripAccents(note.path);
      const tagsNorm = (note.tags || []).map(stripAccents);
      const contentSafe = this.maskIfNeeded(note.content || '', agent);
      const bodyNorm = stripAccents(contentSafe);
      const bodyWords = [...new Set(bodyNorm.split(/[^a-z0-9]+/).filter((w) => w.length >= 3))].slice(0, 400);
      const titleWords = titleNorm.split(/[^a-z0-9]+/).filter(Boolean);

      let score = 0;
      let matchedTokens = 0;

      for (const tok of tokens) {
        let tokScore = 0;
        if (titleNorm === tok) tokScore += 25;
        else if (titleNorm.startsWith(tok)) tokScore += 14;
        else if (titleNorm.includes(tok)) tokScore += 10;

        if (tagsNorm.some((t) => t === tok)) tokScore += 12;
        else if (tagsNorm.some((t) => t.includes(tok))) tokScore += 6;

        if (pathNorm.includes(tok)) tokScore += 6;
        if (bodyNorm.includes(tok)) tokScore += 4;

        // Fuzzy typo tolerance for words >= 4 chars
        if (tokScore === 0 && tok.length >= 4) {
          const maxDist = tok.length >= 7 ? 2 : 1;
          if (titleWords.some((w) => editDistanceLimited(tok, w, maxDist) <= maxDist)) {
            tokScore += 6;
          } else if (bodyWords.some((w) => editDistanceLimited(tok, w, maxDist) <= maxDist)) {
            tokScore += 2.5;
          }
        }

        if (tokScore > 0) matchedTokens += 1;
        score += tokScore;
      }

      if (matchedTokens === 0) continue;
      if (matchedTokens === tokens.length) score += 8;
      if (note.pinned) score += 1.5;

      // Build focused snippet around first hit
      let snippetIdx = -1;
      for (const tok of tokens) {
        const i = bodyNorm.indexOf(tok);
        if (i !== -1 && (snippetIdx === -1 || i < snippetIdx)) snippetIdx = i;
      }
      const start = Math.max(0, snippetIdx - 40);
      const rawSnippet = contentSafe.slice(start, start + 180).replace(/\s+/g, ' ').trim();
      const snippet = (start > 0 ? '…' : '') + rawSnippet + (start + 180 < contentSafe.length ? '…' : '');

      results.push({ note, score, snippet });
    }

    results.sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt);
    const max = Math.max(1, Math.min(100, Number(limit) || 25));
    return results.slice(0, max).map((r) => ({
      ...this.sanitizeNoteSummary(r.note, agent),
      score: Math.round(r.score * 10) / 10,
      snippet: r.snippet,
    }));
  }

  /* ----------------------- Tags, Links & Knowledge Graph ------------------ */

  listTags(agent = null) {
    const map = new Map();
    for (const note of this.state.notes) {
      if (!this.canAgentAccessNote(agent, note)) continue;
      for (const tag of note.tags || []) {
        map.set(tag, (map.get(tag) || 0) + 1);
      }
    }
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag, count]) => ({ tag, count }));
  }

  getLinks(ref, agent = null) {
    const note = this.findNote(ref);
    if (!note || !this.canAgentAccessNote(agent, note)) {
      return { outgoing: [], backlinks: [] };
    }
    const outgoing = extractWikilinks(note.content).map((link) => {
      const resolved = this.findNote(link.target);
      const visible = Boolean(resolved && this.canAgentAccessNote(agent, resolved));
      return {
        target: link.target,
        alias: link.alias,
        exists: visible,
        resolvedPath: visible ? resolved.path : null,
        resolvedTitle: visible ? this.maskIfNeeded(resolved.title, agent) : null,
      };
    });

    const backlinks = [];
    for (const other of this.state.notes) {
      if (other.id === note.id || !this.canAgentAccessNote(agent, other)) continue;
      const links = extractWikilinks(other.content);
      const matches = links.some((l) => {
        const resolved = this.findNote(l.target);
        return resolved && resolved.id === note.id;
      });
      if (matches) {
        backlinks.push({
          id: other.id,
          path: other.path,
          title: this.maskIfNeeded(other.title, agent),
          folder: other.folder || folderOfPath(other.path),
        });
      }
    }
    return { outgoing, backlinks };
  }

  getGraph(agent = null) {
    const accessible = this.state.notes.filter((n) => this.canAgentAccessNote(agent, n));
    const idMap = new Map(accessible.map((n) => [n.id, n]));
    const nodes = accessible.map((n) => ({
      id: n.id,
      path: n.path,
      title: this.maskIfNeeded(n.title, agent),
      folder: n.folder || 'root',
      tags: n.tags || [],
      pinned: Boolean(n.pinned),
      outside: Boolean(n.outside),
      degree: 0,
    }));
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const edges = [];
    const broken = [];
    const edgeSet = new Set();

    for (const note of accessible) {
      const links = extractWikilinks(note.content);
      for (const link of links) {
        const target = this.findNote(link.target);
        if (target && idMap.has(target.id) && target.id !== note.id) {
          const key = `${note.id}->${target.id}`;
          if (!edgeSet.has(key)) {
            edgeSet.add(key);
            edges.push({ source: note.id, target: target.id, label: link.alias });
            nodeById.get(note.id).degree += 1;
            nodeById.get(target.id).degree += 1;
          }
        } else if (!target) {
          broken.push({
            sourcePath: note.path,
            sourceTitle: this.maskIfNeeded(note.title, agent),
            missingTarget: link.target,
          });
        }
      }
    }

    const orphans = nodes.filter((n) => n.degree === 0).map((n) => ({ id: n.id, path: n.path, title: n.title, folder: n.folder }));
    const folders = [...new Set(nodes.map((n) => n.folder))].sort();
    return { nodes, edges, orphans, brokenLinks: broken, folders };
  }

  /* ------------------------------- History -------------------------------- */

  getHistory(ref, agent = null) {
    const note = this.findNote(ref);
    if (!note || !this.canAgentAccessNote(agent, note)) throw new Error('Note not found');
    return (note.revisions || [])
      .slice()
      .reverse()
      .map((r) => ({
        id: r.id,
        timestamp: r.timestamp,
        author: r.author,
        summary: r.summary,
        title: this.maskIfNeeded(r.title, agent),
        path: r.path,
        sizeBytes: Buffer.byteLength(r.content || '', 'utf8'),
      }));
  }

  diffNote(ref, fromRevId = null, toRevId = null, agent = null) {
    const note = this.findNote(ref);
    if (!note || !this.canAgentAccessNote(agent, note)) throw new Error('Note not found');
    const revs = note.revisions || [];
    const afterRev = toRevId ? revs.find((r) => r.id === toRevId) : revs[revs.length - 1];
    let beforeRev = fromRevId ? revs.find((r) => r.id === fromRevId) : revs.length >= 2 ? revs[revs.length - 2] : null;
    const beforeText = this.maskIfNeeded(beforeRev ? beforeRev.content : '', agent);
    const afterText = this.maskIfNeeded(afterRev ? afterRev.content : note.content, agent);
    return {
      path: note.path,
      title: this.maskIfNeeded(note.title, agent),
      fromRevision: beforeRev ? { id: beforeRev.id, timestamp: beforeRev.timestamp, author: beforeRev.author } : null,
      toRevision: afterRev ? { id: afterRev.id, timestamp: afterRev.timestamp, author: afterRev.author } : null,
      ...computeLineDiff(beforeText, afterText),
    };
  }

  restoreRevision(ref, revId, { actor = 'user', actorType = 'user' } = {}) {
    const note = this.findNote(ref);
    if (!note) throw new Error('Note not found');
    if (this.isLockActive(note) && note.lockedBy !== actor && actorType !== 'user') {
      throw new Error(`Note is locked by ${note.lockedBy}`);
    }
    const rev = (note.revisions || []).find((r) => r.id === revId);
    if (!rev) throw new Error('Revision not found');
    note.title = rev.title || note.title;
    note.content = rev.content;
    note.tags = Array.isArray(rev.tags) ? [...rev.tags] : note.tags;
    note.updatedAt = Date.now();
    note.updatedBy = actor;
    this.pushRevision(note, actor, `Restored revision from ${new Date(rev.timestamp).toLocaleString()}`);
    this.persist();
    return note;
  }

  /* --------------------------------- Kanban ------------------------------- */

  getBoard() {
    const cols = this.state.board.columns || [];
    const cards = (this.state.board.cards || []).slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return {
      columns: cols.map((col) => ({
        ...col,
        cards: cards.filter((c) => c.columnId === col.id),
      })),
    };
  }

  addBoardCard({ title, columnId = 'inbox', body = '', priority = 'medium', notePath = '', tags = [] }) {
    const cleanTitle = String(title || '').trim().slice(0, 140);
    if (!cleanTitle) throw new Error('Card title is required');
    const colExists = this.state.board.columns.some((c) => c.id === columnId);
    const targetCol = colExists ? columnId : this.state.board.columns[0].id;
    const maxOrder = this.state.board.cards
      .filter((c) => c.columnId === targetCol)
      .reduce((m, c) => Math.max(m, c.order ?? 0), -1);
    const now = Date.now();
    const card = {
      id: generateId('card'),
      columnId: targetCol,
      title: cleanTitle,
      body: String(body || '').slice(0, 1200),
      priority: ['low', 'medium', 'high'].includes(priority) ? priority : 'medium',
      notePath: notePath ? normalizeNotePath(notePath) : '',
      tags: normalizeTags(tags),
      order: maxOrder + 1,
      createdAt: now,
      updatedAt: now,
    };
    this.state.board.cards.push(card);
    this.persist();
    return card;
  }

  updateBoardCard(cardId, patch) {
    const card = this.state.board.cards.find((c) => c.id === cardId);
    if (!card) throw new Error('Card not found');
    if (patch.title !== undefined) {
      const t = String(patch.title).trim().slice(0, 140);
      if (!t) throw new Error('Card title cannot be empty');
      card.title = t;
    }
    if (patch.body !== undefined) card.body = String(patch.body).slice(0, 1200);
    if (patch.priority && ['low', 'medium', 'high'].includes(patch.priority)) card.priority = patch.priority;
    if (patch.notePath !== undefined) card.notePath = patch.notePath ? normalizeNotePath(patch.notePath) : '';
    if (patch.tags !== undefined) card.tags = normalizeTags(patch.tags);
    if (patch.columnId && this.state.board.columns.some((c) => c.id === patch.columnId)) {
      card.columnId = patch.columnId;
    }
    if (typeof patch.order === 'number' && Number.isFinite(patch.order)) {
      card.order = patch.order;
    }
    card.updatedAt = Date.now();
    this.persist();
    return card;
  }

  deleteBoardCard(cardId) {
    const idx = this.state.board.cards.findIndex((c) => c.id === cardId);
    if (idx === -1) throw new Error('Card not found');
    const [removed] = this.state.board.cards.splice(idx, 1);
    this.persist();
    return removed;
  }

  /* ----------------------------- MCP Agents ------------------------------- */

  createAgent({ name, role = 'approval-required', allowedFolders = [], maskSecrets = true }) {
    const cleanName = String(name || '').trim().slice(0, 60);
    if (!cleanName) throw new Error('Agent name is required');
    const safeRole = ['read-only', 'approval-required', 'full-control'].includes(role)
      ? role
      : 'approval-required';
    const rawToken = generateAgentToken();
    const folders = Array.isArray(allowedFolders)
      ? allowedFolders.map(normalizeFolder).filter(Boolean)
      : typeof allowedFolders === 'string'
        ? allowedFolders.split(',').map(normalizeFolder).filter(Boolean)
        : [];
    const agent = {
      id: generateId('agent'),
      name: cleanName,
      role: safeRole,
      allowedFolders: folders,
      maskSecrets: Boolean(maskSecrets),
      tokenHash: hashToken(rawToken),
      tokenPrefix: rawToken.slice(0, 12),
      active: true,
      createdAt: Date.now(),
      lastSeenAt: null,
    };
    this.state.agents.push(agent);
    if (this.onAgentTokenRegistered) this.onAgentTokenRegistered(agent.tokenHash, this.userKey);
    this.logActivity({
      actor: 'User',
      actorType: 'user',
      tool: 'create_agent',
      target: cleanName,
      status: 'ok',
      summary: `Created agent (${safeRole}${folders.length ? `, folders: ${folders.join(', ')}` : ', all folders'})`,
    });
    this.persist();
    return {
      agent: this.sanitizeAgent(agent),
      token: rawToken, // returned ONCE on creation
    };
  }

  sanitizeAgent(agent) {
    return {
      id: agent.id,
      name: agent.name,
      role: agent.role,
      allowedFolders: agent.allowedFolders || [],
      maskSecrets: Boolean(agent.maskSecrets),
      tokenPrefix: agent.tokenPrefix,
      active: Boolean(agent.active),
      createdAt: agent.createdAt,
      lastSeenAt: agent.lastSeenAt,
    };
  }

  authenticateAgentToken(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') return null;
    const candidateHash = hashToken(rawToken.trim());
    const agent = this.state.agents.find((a) => a.active && safeEqualHex(a.tokenHash, candidateHash));
    if (agent) {
      agent.lastSeenAt = Date.now();
    }
    return agent || null;
  }

  updateAgent(agentId, patch) {
    const agent = this.state.agents.find((a) => a.id === agentId);
    if (!agent) throw new Error('Agent not found');
    if (patch.role && ['read-only', 'approval-required', 'full-control'].includes(patch.role)) {
      agent.role = patch.role;
    }
    if (typeof patch.maskSecrets === 'boolean') agent.maskSecrets = patch.maskSecrets;
    if (typeof patch.active === 'boolean') agent.active = patch.active;
    if (patch.allowedFolders !== undefined) {
      agent.allowedFolders = Array.isArray(patch.allowedFolders)
        ? patch.allowedFolders.map(normalizeFolder).filter(Boolean)
        : String(patch.allowedFolders || '').split(',').map(normalizeFolder).filter(Boolean);
    }
    this.persist();
    return this.sanitizeAgent(agent);
  }

  deleteAgent(agentId) {
    const idx = this.state.agents.findIndex((a) => a.id === agentId);
    if (idx === -1) throw new Error('Agent not found');
    const [removed] = this.state.agents.splice(idx, 1);
    if (this.onAgentTokenRemoved && removed.tokenHash) {
      this.onAgentTokenRemoved(removed.tokenHash);
    }
    this.logActivity({
      actor: 'User',
      actorType: 'user',
      tool: 'revoke_agent',
      target: removed.name,
      status: 'ok',
      summary: `Revoked & deleted MCP agent "${removed.name}"`,
    });
    this.persist();
    return this.sanitizeAgent(removed);
  }

  /* ------------------------------ Approvals ------------------------------- */

  queueApproval({ agent, tool, args, summary, diffPreview = '' }) {
    const item = {
      id: generateId('apr'),
      agentId: agent.id,
      agentName: agent.name,
      tool,
      args,
      summary: String(summary || tool).slice(0, 200),
      diffPreview: String(diffPreview || '').slice(0, 4000),
      createdAt: Date.now(),
      status: 'pending',
    };
    this.state.approvals.unshift(item);
    if (this.state.approvals.length > 100) this.state.approvals.length = 100;
    this.logActivity({
      actor: agent.name,
      actorType: 'agent',
      tool,
      target: args?.path || args?.title || args?.cardId || '',
      status: 'pending',
      summary: `Queued for approval: ${item.summary}`,
    });
    this.persist();
    return item;
  }

  /* ------------------------------- Stats ---------------------------------- */

  getStats(agent = null) {
    const graph = this.getGraph(agent);
    const notes = this.state.notes.filter((n) => this.canAgentAccessNote(agent, n));
    const totalBytes = notes.reduce((acc, n) => acc + Buffer.byteLength(n.content || '', 'utf8'), 0);
    return {
      notes: notes.length,
      folders: this.listFolders(agent).length,
      tags: this.listTags(agent).length,
      pinned: notes.filter((n) => n.pinned).length,
      outside: notes.filter((n) => n.outside).length,
      locked: notes.filter((n) => this.isLockActive(n)).length,
      links: graph.edges.length,
      orphans: graph.orphans.length,
      brokenLinks: graph.brokenLinks.length,
      boardCards: (this.state.board.cards || []).length,
      agents: this.state.agents.length,
      activeAgents: this.state.agents.filter((a) => a.active).length,
      pendingApprovals: this.state.approvals.filter((a) => a.status === 'pending').length,
      totalBytes,
      updatedAt: this.state.updatedAt,
    };
  }
}

function loadAgentIndex() {
  try {
    if (isInsideDir(AGENT_INDEX_FILE, VAULT_DIR) && fs.existsSync(AGENT_INDEX_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AGENT_INDEX_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupt index
  }
  return {};
}

function saveAgentIndex(index) {
  try {
    if (!isInsideDir(AGENT_INDEX_FILE, VAULT_DIR)) return;
    if (!fs.existsSync(VAULT_DIR)) fs.mkdirSync(VAULT_DIR, { recursive: true });
    const tmp = path.resolve(VAULT_DIR, `.agent-index.${process.pid}.${Date.now()}.tmp`);
    if (!isInsideDir(tmp, VAULT_DIR)) return;
    fs.writeFileSync(tmp, JSON.stringify(index, null, 2), 'utf8');
    fs.renameSync(tmp, AGENT_INDEX_FILE);
  } catch (err) {
    console.warn('[Memora Vault] Could not persist agent index:', err.message);
  }
}

const agentTokenIndex = loadAgentIndex();

function registerAgentToken(tokenHash, userKey) {
  if (!tokenHash || !userKey) return;
  agentTokenIndex[tokenHash] = userKey;
  saveAgentIndex(agentTokenIndex);
}

function unregisterAgentToken(tokenHash) {
  if (!tokenHash || !(tokenHash in agentTokenIndex)) return;
  delete agentTokenIndex[tokenHash];
  saveAgentIndex(agentTokenIndex);
}

export const vaultStore = new VaultStore({
  userKey: 'admin',
  vaultDir: VAULT_DIR,
  onAgentTokenRegistered: registerAgentToken,
  onAgentTokenRemoved: unregisterAgentToken,
});

// Register any existing admin vault agent hashes
for (const ag of vaultStore.state.agents || []) {
  if (ag.tokenHash && !agentTokenIndex[ag.tokenHash]) {
    agentTokenIndex[ag.tokenHash] = 'admin';
  }
}

const userVaultCache = new Map();

export function userKeyFromUid(uid) {
  if (!uid || typeof uid !== 'string' || !uid.trim()) {
    throw new Error('Valid user UID is required for private vault access');
  }
  return crypto.createHash('sha256').update(`firebase:${uid.trim()}`, 'utf8').digest('hex').slice(0, 32);
}

export function getVaultByKey(userKey) {
  if (userKey === 'admin') return vaultStore;
  if (!/^[a-f0-9]{32}$/.test(String(userKey || ''))) {
    throw new Error('Invalid vault key');
  }
  if (userVaultCache.has(userKey)) {
    const existing = userVaultCache.get(userKey);
    userVaultCache.delete(userKey);
    userVaultCache.set(userKey, existing);
    return existing;
  }
  const userDir = path.resolve(USERS_VAULT_DIR, userKey);
  if (!isInsideDir(userDir, USERS_VAULT_DIR)) {
    throw new Error('Unsafe vault path');
  }
  if (userVaultCache.size >= MAX_CACHED_USER_VAULTS) {
    const oldestKey = userVaultCache.keys().next().value;
    if (oldestKey) userVaultCache.delete(oldestKey);
  }
  const store = new VaultStore({
    userKey,
    vaultDir: userDir,
    onAgentTokenRegistered: registerAgentToken,
    onAgentTokenRemoved: unregisterAgentToken,
  });
  userVaultCache.set(userKey, store);
  return store;
}

export function getVaultForUser(uid) {
  return getVaultByKey(userKeyFromUid(uid));
}

export function authenticateAgentTokenAcrossVaults(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const trimmed = rawToken.trim();
  const candidateHash = hashToken(trimmed);
  const ownerKey = agentTokenIndex[candidateHash];
  if (ownerKey) {
    try {
      const store = getVaultByKey(ownerKey);
      const agent = store.authenticateAgentToken(trimmed);
      if (agent) return { agent, store, userKey: ownerKey };
    } catch {
      return null;
    }
    return null;
  }
  // Fallback for legacy tokens inside admin vault only
  const legacyAgent = vaultStore.authenticateAgentToken(trimmed);
  if (legacyAgent) {
    registerAgentToken(candidateHash, 'admin');
    return { agent: legacyAgent, store: vaultStore, userKey: 'admin' };
  }
  return null;
}
