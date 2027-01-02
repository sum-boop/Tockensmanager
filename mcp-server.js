/**
 * Model Context Protocol (MCP) Server Engine (mcp-server.js)
 * Exposes 42 Memora-style memory vault + AI Master Dashboard bridge tools
 * over Streamable HTTP JSON-RPC 2.0 (/api/mcp).
 */

import {
  vaultStore,
  computeLineDiff,
  normalizeFolder,
  normalizeNotePath,
  normalizeTags,
  redactSecrets,
  serializeMarkdownWithFrontmatter,
} from './vault-store.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

const WRITE_TOOLS = new Set([
  'write_memory',
  'append_memory',
  'patch_memory',
  'delete_memory',
  'move_memory',
  'duplicate_memory',
  'create_folder',
  'move_folder',
  'delete_folder',
  'pin_memory',
  'unpin_memory',
  'add_tags',
  'remove_tags',
  'restore_memory',
  'mark_seen',
  'add_board_card',
  'move_board_card',
  'update_board_card',
  'delete_board_card',
  'push_context_note',
]);

export const MCP_TOOLS = [
  // Notes / Memories
  {
    name: 'list_memories',
    description: 'List Markdown notes in the vault with optional folder, tag, pinned, or outside filters.',
    inputSchema: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'Optional folder path filter' },
        tag: { type: 'string', description: 'Optional tag filter (without #)' },
        pinned: { type: 'boolean', description: 'Return only pinned notes' },
        outside: { type: 'boolean', description: 'Return only unreviewed outside changes' },
      },
    },
  },
  {
    name: 'read_memory',
    description: 'Read a note by path, id, or title including content, tags, outgoing links, and backlinks.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Note path, title, or id' },
      },
      required: ['path'],
    },
  },
  {
    name: 'write_memory',
    description: 'Create or overwrite a Markdown note. Automatically records a git-style revision and updates wikilinks on rename.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Target path e.g. projects/auth-notes.md' },
        title: { type: 'string', description: 'Note title' },
        content: { type: 'string', description: 'Markdown body content' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Tags to attach' },
        pinned: { type: 'boolean', description: 'Pin note to top' },
        summary: { type: 'string', description: 'Revision commit message' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'append_memory',
    description: 'Append Markdown text to an existing note (or create it if missing).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Target note path or title' },
        content: { type: 'string', description: 'Text to append' },
        summary: { type: 'string', description: 'Revision summary' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'patch_memory',
    description: 'Perform a targeted search-and-replace edit inside an existing note.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Note path or title' },
        find: { type: 'string', description: 'Exact text to replace' },
        replace: { type: 'string', description: 'Replacement text' },
        summary: { type: 'string', description: 'Revision summary' },
      },
      required: ['path', 'find', 'replace'],
    },
  },
  {
    name: 'delete_memory',
    description: 'Delete a note from the vault.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Note path, id, or title' } },
      required: ['path'],
    },
  },
  {
    name: 'move_memory',
    description: 'Move or rename a note and automatically update all [[wikilinks]] referencing it across the vault.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Current note path or title' },
        newPath: { type: 'string', description: 'Destination path e.g. archive/note.md' },
      },
      required: ['path', 'newPath'],
    },
  },
  {
    name: 'duplicate_memory',
    description: 'Clone an existing note to a new path.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Source note path' },
        newPath: { type: 'string', description: 'Destination note path' },
      },
      required: ['path', 'newPath'],
    },
  },

  // Folders
  {
    name: 'list_folders',
    description: 'List all folders in the vault with note counts.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'create_folder',
    description: 'Create a folder (supports nested paths like projects/2027).',
    inputSchema: {
      type: 'object',
      properties: { folder: { type: 'string', description: 'Folder path' } },
      required: ['folder'],
    },
  },
  {
    name: 'move_folder',
    description: 'Rename or move a folder and auto-update all nested note paths and wikilinks.',
    inputSchema: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'Existing folder path' },
        newFolder: { type: 'string', description: 'New folder path' },
      },
      required: ['folder', 'newFolder'],
    },
  },
  {
    name: 'delete_folder',
    description: 'Delete a folder (fails if non-empty unless deleteNotes is true).',
    inputSchema: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'Folder path' },
        deleteNotes: { type: 'boolean', description: 'Also delete contained notes' },
      },
      required: ['folder'],
    },
  },

  // Search & Discovery
  {
    name: 'search_memories',
    description: 'Accent-insensitive, typo-tolerant fuzzy search across titles, paths, tags, and note contents.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query' },
        folder: { type: 'string', description: 'Optional folder filter' },
        tag: { type: 'string', description: 'Optional tag filter' },
        limit: { type: 'number', description: 'Max results (default 25)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_recent_memories',
    description: 'Return the most recently updated notes.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', description: 'Number of notes (default 10)' } },
    },
  },
  {
    name: 'list_pinned',
    description: 'List all pinned notes in the vault.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'pin_memory',
    description: 'Pin a note for quick access.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Note path or title' } },
      required: ['path'],
    },
  },
  {
    name: 'unpin_memory',
    description: 'Unpin a note.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Note path or title' } },
      required: ['path'],
    },
  },

  // Tags
  {
    name: 'list_tags',
    description: 'List all tags across the vault sorted by usage count.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'add_tags',
    description: 'Add one or more tags to a note.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Note path or title' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Tags to add' },
      },
      required: ['path', 'tags'],
    },
  },
  {
    name: 'remove_tags',
    description: 'Remove one or more tags from a note.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Note path or title' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Tags to remove' },
      },
      required: ['path', 'tags'],
    },
  },
  {
    name: 'find_by_tag',
    description: 'Find all notes carrying a specific tag.',
    inputSchema: {
      type: 'object',
      properties: { tag: { type: 'string', description: 'Tag name (without #)' } },
      required: ['tag'],
    },
  },

  // Wikilinks & Knowledge Graph
  {
    name: 'get_links',
    description: 'Get outgoing [[wikilinks]] and incoming backlinks for a note.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Note path or title' } },
      required: ['path'],
    },
  },
  {
    name: 'get_graph',
    description: 'Return the vault knowledge graph (nodes, edges, folder clusters, orphans, broken links).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_orphans',
    description: 'Find notes that have zero incoming or outgoing wikilinks.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_broken_links',
    description: 'Find [[wikilinks]] pointing to notes that do not exist yet.',
    inputSchema: { type: 'object', properties: {} },
  },

  // Version History & Diff
  {
    name: 'get_history',
    description: 'List revision history for a note (id, timestamp, author, summary).',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Note path or title' } },
      required: ['path'],
    },
  },
  {
    name: 'diff_memory',
    description: 'Return unified line-by-line diff between two revisions (defaults to latest vs previous).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Note path or title' },
        fromRevisionId: { type: 'string', description: 'Optional older revision ID' },
        toRevisionId: { type: 'string', description: 'Optional newer revision ID' },
      },
      required: ['path'],
    },
  },
  {
    name: 'restore_memory',
    description: 'Restore a note to a previous revision (non-destructive; records a new rollback revision).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Note path or title' },
        revisionId: { type: 'string', description: 'Revision ID to restore' },
      },
      required: ['path', 'revisionId'],
    },
  },

  // Concurrency Locks
  {
    name: 'lock_memory',
    description: 'Acquire an advisory lock (30 min TTL) so other agents do not overwrite a note while editing.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Note path or title' } },
      required: ['path'],
    },
  },
  {
    name: 'unlock_memory',
    description: 'Release a lock on a note.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Note path or title' } },
      required: ['path'],
    },
  },
  {
    name: 'list_locks',
    description: 'List all currently locked notes.',
    inputSchema: { type: 'object', properties: {} },
  },

  // Outside Changes
  {
    name: 'list_outside',
    description: 'List notes added or edited outside Memora MCP agents (e.g. manual imports) waiting for triage.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'mark_seen',
    description: 'Clear the outside-change flag after filing, tagging, or reviewing a note.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Note path, title, or "*" for all' } },
      required: ['path'],
    },
  },

  // Kanban Board
  {
    name: 'get_board',
    description: 'Fetch the Kanban board columns and cards.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'add_board_card',
    description: 'Create a new card on the Kanban board.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Card title' },
        columnId: { type: 'string', description: 'inbox | active | review | done' },
        body: { type: 'string', description: 'Card details' },
        priority: { type: 'string', enum: ['low', 'medium', 'high'] },
        notePath: { type: 'string', description: 'Optional linked note path' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['title'],
    },
  },
  {
    name: 'move_board_card',
    description: 'Move a Kanban card to another column.',
    inputSchema: {
      type: 'object',
      properties: {
        cardId: { type: 'string', description: 'Card ID' },
        columnId: { type: 'string', description: 'Destination column (inbox | active | review | done)' },
      },
      required: ['cardId', 'columnId'],
    },
  },
  {
    name: 'update_board_card',
    description: 'Update a Kanban card title, details, priority, tags, or linked note.',
    inputSchema: {
      type: 'object',
      properties: {
        cardId: { type: 'string', description: 'Card ID' },
        title: { type: 'string' },
        body: { type: 'string' },
        priority: { type: 'string', enum: ['low', 'medium', 'high'] },
        notePath: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['cardId'],
    },
  },
  {
    name: 'delete_board_card',
    description: 'Delete a card from the Kanban board.',
    inputSchema: {
      type: 'object',
      properties: { cardId: { type: 'string', description: 'Card ID' } },
      required: ['cardId'],
    },
  },

  // Vault Activity & Stats
  {
    name: 'get_activity',
    description: 'Read recent MCP and vault activity entries.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number', description: 'Max entries (default 30)' } },
    },
  },
  {
    name: 'get_vault_stats',
    description: 'Return counts for notes, folders, tags, wikilinks, orphans, locks, Kanban cards, and agents.',
    inputSchema: { type: 'object', properties: {} },
  },

  // AI Master Dashboard Bridge
  {
    name: 'get_dashboard_snapshot',
    description: 'Inspect the latest AI Master Dashboard snapshot (AI tool cooldowns, quota accounts, active tasks).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'push_context_note',
    description: 'Save a structured AI handoff / context note into handoffs/ and tag it #handoff for task switching.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Task or handoff title' },
        goal: { type: 'string', description: 'Goal summary' },
        done: { type: 'string', description: 'What has been completed' },
        openQuestions: { type: 'string', description: 'Remaining open questions' },
        nextStep: { type: 'string', description: 'Exact next action needed' },
      },
      required: ['title', 'nextStep'],
    },
  },
];

function summarizeAction(tool, args = {}) {
  switch (tool) {
    case 'write_memory':
      return `Write note ${args.path || args.title || ''}`;
    case 'append_memory':
      return `Append to ${args.path || ''}`;
    case 'patch_memory':
      return `Patch ${args.path || ''}`;
    case 'delete_memory':
      return `Delete note ${args.path || ''}`;
    case 'move_memory':
      return `Move ${args.path || ''} → ${args.newPath || ''}`;
    case 'duplicate_memory':
      return `Duplicate ${args.path || ''} → ${args.newPath || ''}`;
    case 'create_folder':
      return `Create folder ${args.folder || ''}`;
    case 'move_folder':
      return `Move folder ${args.folder || ''} → ${args.newFolder || ''}`;
    case 'delete_folder':
      return `Delete folder ${args.folder || ''}`;
    case 'restore_memory':
      return `Restore ${args.path || ''} to ${args.revisionId || ''}`;
    case 'add_board_card':
      return `Add card "${args.title || ''}"`;
    case 'move_board_card':
      return `Move card ${args.cardId || ''} → ${args.columnId || ''}`;
    case 'delete_board_card':
      return `Delete card ${args.cardId || ''}`;
    case 'push_context_note':
      return `Save handoff note "${args.title || ''}"`;
    default:
      return `${tool} ${args.path || args.folder || args.cardId || ''}`.trim();
  }
}

function buildDiffPreview(tool, args = {}, store = vaultStore) {
  try {
    if (tool === 'write_memory') {
      const existing = store.findNote(args.path);
      return computeLineDiff(existing ? existing.content : '', args.content || '').unified;
    }
    if (tool === 'append_memory') {
      const existing = store.findNote(args.path);
      const before = existing ? existing.content : '';
      return computeLineDiff(before, `${before}\n\n${args.content || ''}`).unified;
    }
    if (tool === 'patch_memory') {
      const existing = store.findNote(args.path);
      if (!existing) return '';
      return computeLineDiff(existing.content, existing.content.replace(args.find || '', args.replace || '')).unified;
    }
    if (tool === 'restore_memory') {
      const existing = store.findNote(args.path);
      const rev = existing && existing.revisions.find((r) => r.id === args.revisionId);
      if (existing && rev) return computeLineDiff(existing.content, rev.content).unified;
    }
  } catch {
    return '';
  }
  return '';
}

export function executeToolDirect(toolName, rawArgs = {}, { actor = 'User', actorType = 'user', agent = null, store = vaultStore } = {}) {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  switch (toolName) {
    case 'list_memories':
      return store.listNotes(
        { folder: args.folder ?? null, tag: args.tag ?? null, pinned: args.pinned, outside: args.outside },
        agent
      );

    case 'read_memory': {
      const note = store.findNote(args.path);
      if (!note || !store.canAgentAccessNote(agent, note)) {
        throw new Error(`Note not found or access denied: ${args.path}`);
      }
      return store.sanitizeNoteFull(note, agent);
    }

    case 'write_memory': {
      const targetPath = normalizeNotePath(args.path, '', args.title || '');
      if (agent && !store.canAgentAccessFolder(agent, targetPath.includes('/') ? targetPath.slice(0, targetPath.lastIndexOf('/')) : '')) {
        throw new Error('Folder outside agent scope');
      }
      const res = store.writeNote(
        { path: targetPath, title: args.title, content: args.content ?? '', tags: args.tags, pinned: args.pinned },
        { actor, actorType, summary: args.summary || `Saved via ${toolName}` }
      );
      return { ok: true, created: res.created, updatedLinks: res.updatedLinks, note: store.sanitizeNoteSummary(res.note, agent) };
    }

    case 'append_memory': {
      const existing = store.findNote(args.path);
      if (existing && agent && !store.canAgentAccessNote(agent, existing)) {
        throw new Error('Folder outside agent scope');
      }
      const targetPath = existing ? existing.path : normalizeNotePath(args.path);
      if (!existing && agent && !store.canAgentAccessFolder(agent, targetPath.includes('/') ? targetPath.slice(0, targetPath.lastIndexOf('/')) : '')) {
        throw new Error('Folder outside agent scope');
      }
      const nextContent = existing
        ? `${existing.content.replace(/\s+$/, '')}\n\n${String(args.content ?? '')}`
        : String(args.content ?? '');
      const res = store.writeNote(
        { path: targetPath, content: nextContent },
        { actor, actorType, summary: args.summary || 'Appended content' }
      );
      return { ok: true, created: res.created, note: store.sanitizeNoteSummary(res.note, agent) };
    }

    case 'patch_memory': {
      const existing = store.findNote(args.path);
      if (!existing || !store.canAgentAccessNote(agent, existing)) {
        throw new Error(`Note not found or access denied: ${args.path}`);
      }
      const findStr = String(args.find ?? '');
      if (!findStr) throw new Error('find string is required');
      if (!existing.content.includes(findStr)) {
        throw new Error('Target text not found inside note');
      }
      const nextContent = existing.content.replace(findStr, String(args.replace ?? ''));
      const res = store.writeNote(
        { id: existing.id, path: existing.path, title: existing.title, content: nextContent },
        { actor, actorType, summary: args.summary || 'Patched note' }
      );
      return { ok: true, note: store.sanitizeNoteSummary(res.note, agent) };
    }

    case 'delete_memory': {
      const target = store.findNote(args.path);
      if (!target || !store.canAgentAccessNote(agent, target)) throw new Error('Note not found or access denied');
      const deleted = store.deleteNote(target.id, { actor, actorType });
      return { ok: true, deletedPath: deleted.path };
    }

    case 'move_memory': {
      const target = store.findNote(args.path);
      if (!target || !store.canAgentAccessNote(agent, target)) throw new Error('Note not found or access denied');
      if (!args.newPath || !String(args.newPath).trim()) throw new Error('newPath is required');
      const destPath = normalizeNotePath(args.newPath);
      if (agent && !store.canAgentAccessFolder(agent, destPath.includes('/') ? destPath.slice(0, destPath.lastIndexOf('/')) : '')) {
        throw new Error('Destination folder outside agent scope');
      }
      const res = store.moveNote(target.id, destPath, { actor, actorType });
      return { ok: true, oldPath: res.oldPath, newPath: res.newPath, updatedLinks: res.updatedLinks };
    }

    case 'duplicate_memory': {
      const src = store.findNote(args.path);
      if (!src || !store.canAgentAccessNote(agent, src)) throw new Error('Source note not found or access denied');
      if (!args.newPath || !String(args.newPath).trim()) throw new Error('newPath is required');
      const destPath = normalizeNotePath(args.newPath);
      if (agent && !store.canAgentAccessFolder(agent, destPath.includes('/') ? destPath.slice(0, destPath.lastIndexOf('/')) : '')) {
        throw new Error('Destination folder outside agent scope');
      }
      const res = store.writeNote(
        { path: destPath, title: `${src.title} Copy`, content: src.content, tags: [...(src.tags || [])] },
        { actor, actorType, summary: `Duplicated from ${src.path}` }
      );
      return { ok: true, note: store.sanitizeNoteSummary(res.note, agent) };
    }

    case 'list_folders':
      return store.listFolders(agent);

    case 'create_folder': {
      if (!args.folder || !String(args.folder).trim()) throw new Error('folder is required');
      const f = normalizeFolder(args.folder);
      if (agent && !store.canAgentAccessFolder(agent, f)) throw new Error('Folder outside agent scope');
      return { ok: true, folder: store.createFolder(f) };
    }

    case 'move_folder': {
      if (!args.folder || !String(args.folder).trim()) throw new Error('folder is required');
      if (!args.newFolder || !String(args.newFolder).trim()) throw new Error('newFolder is required');
      const src = normalizeFolder(args.folder);
      const dst = normalizeFolder(args.newFolder);
      if (agent && (!store.canAgentAccessFolder(agent, src) || !store.canAgentAccessFolder(agent, dst))) {
        throw new Error('Folder outside agent scope');
      }
      return { ok: true, ...store.moveFolder(src, dst, actor) };
    }

    case 'delete_folder': {
      if (!args.folder || !String(args.folder).trim()) throw new Error('folder is required');
      const f = normalizeFolder(args.folder);
      if (agent && !store.canAgentAccessFolder(agent, f)) throw new Error('Folder outside agent scope');
      return { ok: true, ...store.deleteFolder(f, Boolean(args.deleteNotes)) };
    }

    case 'search_memories':
      return store.searchNotes(args.query || '', { folder: args.folder, tag: args.tag, limit: args.limit }, agent);

    case 'get_recent_memories': {
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 10));
      return store.listNotes({}, agent).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
    }

    case 'list_pinned':
      return store.listNotes({ pinned: true }, agent);

    case 'pin_memory':
    case 'unpin_memory': {
      const note = store.findNote(args.path);
      if (!note || !store.canAgentAccessNote(agent, note)) throw new Error('Note not found or access denied');
      note.pinned = toolName === 'pin_memory';
      note.updatedAt = Date.now();
      store.persist();
      return { ok: true, path: note.path, pinned: note.pinned };
    }

    case 'list_tags':
      return store.listTags(agent);

    case 'add_tags': {
      const note = store.findNote(args.path);
      if (!note || !store.canAgentAccessNote(agent, note)) throw new Error('Note not found or access denied');
      note.tags = normalizeTags([...(note.tags || []), ...(args.tags || [])]);
      note.updatedAt = Date.now();
      note.updatedBy = actor;
      store.pushRevision(note, actor, `Added tags: ${(args.tags || []).join(', ')}`);
      store.persist();
      return { ok: true, path: note.path, tags: note.tags };
    }

    case 'remove_tags': {
      const note = store.findNote(args.path);
      if (!note || !store.canAgentAccessNote(agent, note)) throw new Error('Note not found or access denied');
      const removeSet = new Set(normalizeTags(args.tags || []));
      note.tags = (note.tags || []).filter((t) => !removeSet.has(t));
      note.updatedAt = Date.now();
      note.updatedBy = actor;
      store.pushRevision(note, actor, `Removed tags: ${[...removeSet].join(', ')}`);
      store.persist();
      return { ok: true, path: note.path, tags: note.tags };
    }

    case 'find_by_tag':
      return store.listNotes({ tag: args.tag }, agent);

    case 'get_links':
      return store.getLinks(args.path, agent);

    case 'get_graph':
      return store.getGraph(agent);

    case 'list_orphans':
      return store.getGraph(agent).orphans;

    case 'list_broken_links':
      return store.getGraph(agent).brokenLinks;

    case 'get_history':
      return store.getHistory(args.path, agent);

    case 'diff_memory':
      return store.diffNote(args.path, args.fromRevisionId || null, args.toRevisionId || null, agent);

    case 'restore_memory': {
      const note = store.findNote(args.path);
      if (!note || !store.canAgentAccessNote(agent, note)) throw new Error('Note not found or access denied');
      const restored = store.restoreRevision(note.id, args.revisionId, { actor, actorType });
      return { ok: true, note: store.sanitizeNoteSummary(restored, agent) };
    }

    case 'lock_memory': {
      const note = store.findNote(args.path);
      if (!note || !store.canAgentAccessNote(agent, note)) throw new Error('Note not found or access denied');
      if (store.isLockActive(note) && note.lockedBy !== actor && actorType !== 'user') {
        throw new Error(`Already locked by ${note.lockedBy}`);
      }
      note.lockedBy = actor;
      note.lockedAt = Date.now();
      store.persist();
      return { ok: true, path: note.path, lockedBy: note.lockedBy, lockedAt: note.lockedAt };
    }

    case 'unlock_memory': {
      const note = store.findNote(args.path);
      if (!note || !store.canAgentAccessNote(agent, note)) throw new Error('Note not found or access denied');
      if (store.isLockActive(note) && note.lockedBy !== actor && actorType !== 'user') {
        throw new Error(`Locked by ${note.lockedBy}; only owner or user can unlock`);
      }
      note.lockedBy = null;
      note.lockedAt = null;
      store.persist();
      return { ok: true, path: note.path, unlocked: true };
    }

    case 'list_locks':
      return store.state.notes
        .filter((n) => store.canAgentAccessNote(agent, n) && store.isLockActive(n))
        .map((n) => ({
          path: n.path,
          title: store.maskIfNeeded(n.title, agent),
          lockedBy: n.lockedBy,
          lockedAt: n.lockedAt,
        }));

    case 'list_outside':
      return store.listNotes({ outside: true }, agent);

    case 'mark_seen': {
      if (args.path === '*') {
        let count = 0;
        for (const n of store.state.notes) {
          if (n.outside && store.canAgentAccessNote(agent, n)) {
            n.outside = false;
            count += 1;
          }
        }
        store.persist();
        return { ok: true, cleared: count };
      }
      const note = store.findNote(args.path);
      if (!note || !store.canAgentAccessNote(agent, note)) throw new Error('Note not found or access denied');
      note.outside = false;
      store.persist();
      return { ok: true, path: note.path, outside: false };
    }

    case 'get_board':
      return store.getBoard();

    case 'add_board_card':
      return { ok: true, card: store.addBoardCard(args) };

    case 'move_board_card':
      return { ok: true, card: store.updateBoardCard(args.cardId, { columnId: args.columnId }) };

    case 'update_board_card':
      return { ok: true, card: store.updateBoardCard(args.cardId, args) };

    case 'delete_board_card':
      return { ok: true, deleted: store.deleteBoardCard(args.cardId) };

    case 'get_activity': {
      const limit = Math.max(1, Math.min(100, Number(args.limit) || 30));
      const rows = store.state.activity.slice(0, limit);
      if (!agent || !agent.maskSecrets) return rows;
      return rows.map((r) => ({
        ...r,
        target: redactSecrets(r.target),
        summary: redactSecrets(r.summary),
      }));
    }

    case 'get_vault_stats':
      return store.getStats(agent);

    case 'get_dashboard_snapshot':
      return store.state.dashboardSnapshot || { updatedAt: 0, slots: [], pools: [], tasks: [] };

    case 'push_context_note': {
      if (agent && !store.canAgentAccessFolder(agent, 'handoffs')) {
        throw new Error('Folder "handoffs" is outside agent scope');
      }
      const title = String(args.title || 'AI Handoff').trim().slice(0, 120);
      const body = [
        `# ${title}`,
        '',
        args.goal ? `## Goal\n${args.goal}` : '',
        args.done ? `## What's Been Done\n${args.done}` : '',
        args.openQuestions ? `## Open Questions\n${args.openQuestions}` : '',
        `## Next Step Needed\n${args.nextStep || ''}`,
        '',
        'Linked: [[workflows/agent-handoff-template]]',
      ]
        .filter(Boolean)
        .join('\n\n');
      const res = store.writeNote(
        { path: normalizeNotePath('', 'handoffs', title), title, content: body, tags: ['handoff', 'context'] },
        { actor, actorType, summary: `Saved handoff context for "${title}"` }
      );
      return { ok: true, note: store.sanitizeNoteSummary(res.note, agent) };
    }

    default:
      throw new Error(`Unknown MCP tool: ${toolName}`);
  }
}

export function callToolWithGovernance(toolName, args, { agent = null, actor = 'User', actorType = 'user', store = vaultStore } = {}) {
  const toolDef = MCP_TOOLS.find((t) => t.name === toolName);
  if (!toolDef) {
    store.logActivity({ actor, actorType, tool: toolName, status: 'error', summary: `Unknown tool: ${toolName}` });
    store.persist();
    throw new Error(`Unknown MCP tool: ${toolName}`);
  }

  const isWrite = WRITE_TOOLS.has(toolName);

  // Enforce per-agent permission role
  if (agent && isWrite) {
    if (agent.role === 'read-only') {
      store.logActivity({
        actor: agent.name,
        actorType: 'agent',
        tool: toolName,
        target: args?.path || args?.folder || args?.cardId || '',
        status: 'denied',
        summary: `Blocked: agent "${agent.name}" is read-only`,
      });
      store.persist();
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error: `Permission denied: agent "${agent.name}" is read-only.` }) }],
      };
    }

    if (agent.role === 'approval-required') {
      const folderOfRef = (ref) => {
        const p = normalizeNotePath(ref || '');
        return p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
      };
      if (
        (toolName === 'write_memory' && args?.path && !store.canAgentAccessFolder(agent, folderOfRef(args.path))) ||
        (toolName === 'move_memory' && args?.newPath && !store.canAgentAccessFolder(agent, folderOfRef(args.newPath))) ||
        (toolName === 'duplicate_memory' && args?.newPath && !store.canAgentAccessFolder(agent, folderOfRef(args.newPath))) ||
        (toolName === 'push_context_note' && !store.canAgentAccessFolder(agent, 'handoffs')) ||
        (['create_folder', 'delete_folder'].includes(toolName) && args?.folder && !store.canAgentAccessFolder(agent, normalizeFolder(args.folder))) ||
        (toolName === 'move_folder' && ((args?.folder && !store.canAgentAccessFolder(agent, normalizeFolder(args.folder))) || (args?.newFolder && !store.canAgentAccessFolder(agent, normalizeFolder(args.newFolder)))))
      ) {
        store.logActivity({
          actor: agent.name,
          actorType: 'agent',
          tool: toolName,
          target: args?.path || args?.folder || args?.newPath || '',
          status: 'denied',
          summary: `Blocked: folder outside agent scope`,
        });
        store.persist();
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({ error: 'Folder outside agent scope' }) }],
        };
      }
      const rawDiff = buildDiffPreview(toolName, args, store);
      const approval = store.queueApproval({
        agent,
        tool: toolName,
        args,
        summary: summarizeAction(toolName, args),
        diffPreview: agent.maskSecrets ? redactSecrets(rawDiff) : rawDiff,
      });
      return {
        isError: false,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              status: 'pending_approval',
              approvalId: approval.id,
              message: `Change queued for user approval in AI Master Dashboard (Memory → MCP Hub).`,
            }),
          },
        ],
      };
    }
  }

  try {
    const result = executeToolDirect(toolName, args, { actor: agent ? agent.name : actor, actorType: agent ? 'agent' : actorType, agent, store });
    store.logActivity({
      actor: agent ? agent.name : actor,
      actorType: agent ? 'agent' : actorType,
      tool: toolName,
      target: args?.path || args?.folder || args?.query || args?.cardId || args?.title || '',
      status: 'ok',
      summary: summarizeAction(toolName, args),
    });
    store.persist();
    return {
      isError: false,
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  } catch (err) {
    store.logActivity({
      actor: agent ? agent.name : actor,
      actorType: agent ? 'agent' : actorType,
      tool: toolName,
      target: args?.path || args?.folder || '',
      status: 'error',
      summary: err.message,
    });
    store.persist();
    return {
      isError: true,
      content: [{ type: 'text', text: JSON.stringify({ error: err.message }) }],
    };
  }
}

export function handleJsonRpcMessage(message, agent, store = vaultStore) {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
    return { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC 2.0 request' } };
  }

  const { id, method, params = {} } = message;
  const isNotification = id === undefined;

  try {
    switch (method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
            },
            serverInfo: {
              name: 'ai-master-dashboard-memora-mcp',
              version: '1.0.0',
            },
            instructions: `Connected as "${agent.name}" (role: ${agent.role}). Use search_memories, read_memory, write_memory, get_graph, and push_context_note to manage long-term Markdown memory.`,
          },
        };

      case 'notifications/initialized':
      case 'notifications/cancelled':
        return isNotification ? null : { jsonrpc: '2.0', id, result: {} };

      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };

      case 'tools/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            tools: MCP_TOOLS,
          },
        };

      case 'tools/call': {
        const toolName = String(params.name || '');
        const toolArgs = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        const toolResult = callToolWithGovernance(toolName, toolArgs, { agent, actor: agent.name, actorType: 'agent', store });
        return { jsonrpc: '2.0', id, result: toolResult };
      }

      case 'resources/list': {
        const notes = store.listNotes({}, agent);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            resources: notes.map((n) => ({
              uri: `memora://note/${encodeURIComponent(n.path)}`,
              name: n.title,
              description: `${n.path}${n.tags.length ? ` [${n.tags.join(', ')}]` : ''}`,
              mimeType: 'text/markdown',
            })),
          },
        };
      }

      case 'resources/read': {
        const uri = String(params.uri || '');
        const prefix = 'memora://note/';
        if (!uri.startsWith(prefix)) {
          return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unsupported resource URI' } };
        }
        let notePath = '';
        try {
          notePath = decodeURIComponent(uri.slice(prefix.length));
        } catch {
          return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Malformed resource URI encoding' } };
        }
        const note = store.findNote(notePath);
        if (!note || !store.canAgentAccessNote(agent, note)) {
          return { jsonrpc: '2.0', id, error: { code: -32002, message: 'Resource not found or forbidden' } };
        }
        const serialized = serializeMarkdownWithFrontmatter({
          ...note,
          title: store.maskIfNeeded(note.title, agent),
          content: store.maskIfNeeded(note.content, agent),
        });
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri, mimeType: 'text/markdown', text: serialized }],
          },
        };
      }

      default:
        if (isNotification) return null;
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
    }
  } catch (err) {
    if (isNotification) return null;
    return { jsonrpc: '2.0', id, error: { code: -32603, message: err.message || 'Internal error' } };
  }
}
