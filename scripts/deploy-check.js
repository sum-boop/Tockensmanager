#!/usr/bin/env node
/**
 * Local static deploy sanity check for AI Master Dashboard.
 * Verifies relative paths, required PWA files, manifest icons, and sw.js cache list.
 * Usage: node scripts/deploy-check.js
 */

import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const root = process.cwd();
let failures = 0;

function pass(msg) {
  console.log(`✓ ${msg}`);
}

function fail(msg) {
  console.error(`✗ ${msg}`);
  failures += 1;
}

// 1. Required files present
const requiredFiles = [
  'index.html',
  'manifest.json',
  'sw.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  '_headers',
  '_redirects',
  'wrangler.toml',
];

for (const rel of requiredFiles) {
  if (fs.existsSync(path.join(root, rel))) {
    pass(`Found ${rel}`);
  } else {
    fail(`Missing required file: ${rel}`);
  }
}

// 2. Verify index.html uses relative asset paths (./ not /)
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const badRootPaths = [...html.matchAll(/(?:src|href)="(\/[^"\/][^"]*)"/g)].map((m) => m[1]);
if (badRootPaths.length === 0) {
  pass('index.html uses relative paths (no root-relative /asset refs)');
} else {
  fail(`Found root-relative paths in index.html: ${badRootPaths.join(', ')}`);
}

const localRefs = [...html.matchAll(/(?:src|href)="\.\/([^"?#]+)/g)].map((m) => m[1]);
const missingLocalRefs = localRefs.filter((f) => f && !fs.existsSync(path.join(root, f)));
if (missingLocalRefs.length === 0) {
  pass(`All ${localRefs.length} relative asset references in index.html exist`);
} else {
  fail(`Missing files referenced in index.html: ${missingLocalRefs.join(', ')}`);
}

// 3. Check for accidental localhost / .pages.dev hardcoded asset URLs
const clientFiles = ['index.html', 'manifest.json', 'a11y.css', 'styles-ux.css', 'i18n.js', 'app.js', 'pools.js', 'log.js', 'router.js', 'roles.js', 'radar.js', 'tasks.js', 'help.js', 'ux.js', 'sw.js'];
const badDomainHits = [];
for (const f of clientFiles) {
  const fp = path.join(root, f);
  if (!fs.existsSync(fp)) continue;
  const content = fs.readFileSync(fp, 'utf8');
  const matches = content.match(/https?:\/\/(?:localhost|127\.0\.0\.1|[\w-]+\.pages\.dev)/gi);
  if (matches) badDomainHits.push(`${f}: ${matches.join(', ')}`);
}
if (badDomainHits.length === 0) {
  pass('No hardcoded localhost or .pages.dev URLs found in client files');
} else {
  fail(`Hardcoded dev/prod URLs found: ${badDomainHits.join('; ')}`);
}

// 4. Verify manifest.json validity, relative start_url, and 192/512 icons
try {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  if (manifest.start_url && manifest.start_url.startsWith('./')) {
    pass(`manifest.json start_url is relative (${manifest.start_url})`);
  } else {
    fail(`manifest.json start_url should start with "./" (got ${manifest.start_url})`);
  }
  const sizes = (manifest.icons || []).map((i) => i.sizes);
  if (sizes.includes('192x192') && sizes.includes('512x512')) {
    pass('manifest.json declares 192x192 and 512x512 icons');
  } else {
    fail('manifest.json must include both 192x192 and 512x512 icons');
  }
} catch (err) {
  fail(`manifest.json invalid JSON: ${err.message}`);
}

// 5. Verify sw.js caches every runtime JS and CSS file in repo root
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const runtimeAssets = fs
  .readdirSync(root)
  .filter((f) => /\.(js|css)$/i.test(f) && !['server.js', 'vault-store.js', 'mcp-server.js', 'github-oauth.js', 'firebase-token.js', 'eslint.config.js', 'sw.js'].includes(f));
const uncached = runtimeAssets.filter((f) => !sw.includes(`'./${f}'`));
if (uncached.length === 0) {
  pass(`sw.js APP_SHELL includes all ${runtimeAssets.length} runtime JS/CSS files`);
} else {
  fail(`sw.js APP_SHELL missing runtime files: ${uncached.join(', ')}`);
}

const versionMatch = sw.match(/CACHE_VERSION\s*=\s*['"]([^'"]+)['"]/);
if (versionMatch) {
  pass(`sw.js defines CACHE_VERSION = "${versionMatch[1]}"`);
} else {
  fail('sw.js is missing CACHE_VERSION constant');
}

// 6. Syntax-check every .js file in repo root and scripts/
const jsTargets = [];
for (const f of fs.readdirSync(root)) {
  const fp = path.join(root, f);
  if (/\.js$/i.test(f) && fs.statSync(fp).isFile()) {
    jsTargets.push(fp);
  }
}
const scriptsDir = path.join(root, 'scripts');
if (fs.existsSync(scriptsDir)) {
  for (const f of fs.readdirSync(scriptsDir)) {
    const fp = path.join(scriptsDir, f);
    if (/\.js$/i.test(f) && fs.statSync(fp).isFile()) {
      jsTargets.push(fp);
    }
  }
}
for (const fp of jsTargets) {
  const rel = path.relative(root, fp);
  const res = spawnSync(process.execPath, ['--check', fp], { encoding: 'utf8' });
  if (res.status === 0) {
    pass(`Syntax OK: ${rel}`);
  } else {
    const detail = (res.stderr || res.stdout || '').trim().split('\n')[0];
    fail(`Syntax error in ${rel}${detail ? `: ${detail}` : ''}`);
  }
}

// Summary
if (failures === 0) {
  console.log('\n✓ Deploy check passed — ready for Cloudflare Pages & GitHub Pages.');
  process.exit(0);
} else {
  console.error(`\n✗ Deploy check found ${failures} issue(s).`);
  process.exit(1);
}
