(() => {
  'use strict';

  const listEl = document.getElementById('site-list');
  const metaEl = document.getElementById('sync-meta');
  const optionsBtn = document.getElementById('btn-options');

  optionsBtn.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  function isLimited(acc, nowMs) {
    if (!acc) return false;
    if (typeof acc.limitedUntil === 'number' && acc.limitedUntil > nowMs) return true;
    if (acc.quotaTotal > 0 && acc.quotaUsed >= acc.quotaTotal) {
      if (!acc.resetAt || acc.resetAt > nowMs) return true;
    }
    return false;
  }

  function remainingOf(acc) {
    if (!acc || !acc.quotaTotal || acc.quotaTotal <= 0) return Infinity;
    return Math.max(0, acc.quotaTotal - acc.quotaUsed);
  }

  function pickNextReady(accounts, excludeId, nowMs) {
    const ready = accounts.filter((a) => a.id !== excludeId && !isLimited(a, nowMs));
    if (ready.length === 0) return null;
    ready.sort((a, b) => {
      const ra = remainingOf(a);
      const rb = remainingOf(b);
      if (ra !== rb) {
        if (ra === Infinity) return -1;
        if (rb === Infinity) return 1;
        return rb - ra;
      }
      if (Boolean(a.starred) !== Boolean(b.starred)) return a.starred ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
    return ready[0];
  }

  function getAccountsForSite(snapshot, siteHost) {
    const ids = new Set();
    (snapshot.tools || []).forEach((t) => {
      const s = getSiteByUrl(t.launchUrl);
      if (s && s.host === siteHost) ids.add(t.id);
    });
    return (snapshot.accounts || []).filter((a) => ids.has(a.toolId));
  }

  function render(state) {
    listEl.textContent = '';

    if (!state.appOrigin) {
      metaEl.textContent = 'App URL not set';
      const empty = document.createElement('div');
      empty.className = 'empty';
      const p = document.createElement('p');
      p.textContent = 'Connect your AI Master Dashboard URL first so your account nicknames sync here.';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Open Setup';
      btn.addEventListener('click', () => chrome.runtime.openOptionsPage());
      empty.appendChild(p);
      empty.appendChild(btn);
      listEl.appendChild(empty);
      return;
    }

    if (state.snapshot && state.snapshot.updatedAt > 0) {
      const d = new Date(state.snapshot.updatedAt);
      metaEl.textContent = `Synced ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    } else {
      metaEl.textContent = 'Open your dashboard tab to sync';
    }

    const nowMs = Date.now();
    let anyRendered = false;

    SUPPORTED_AI_SITES.forEach((site) => {
      const accounts = getAccountsForSite(state.snapshot || {}, site.host);
      if (accounts.length === 0) return;
      anyRendered = true;

      const selectedId = state.currentBySite[site.host] || accounts[0].id;
      const current = accounts.find((a) => a.id === selectedId) || accounts[0];
      const limited = isLimited(current, nowMs);

      const card = document.createElement('section');
      card.className = `site-card${limited ? ' is-limited' : ''}`;

      const top = document.createElement('div');
      top.className = 'site-top';
      const nameEl = document.createElement('span');
      nameEl.className = 'site-name';
      nameEl.textContent = site.name;
      const badge = document.createElement('span');
      badge.className = `badge ${limited ? 'badge-limit' : 'badge-ready'}`;
      badge.textContent = limited ? 'Limit hit' : 'Ready';
      top.appendChild(nameEl);
      top.appendChild(badge);
      card.appendChild(top);

      const select = document.createElement('select');
      select.setAttribute('aria-label', `Current account for ${site.name}`);
      accounts.forEach((acc) => {
        const opt = document.createElement('option');
        opt.value = acc.id;
        opt.textContent = `${acc.label}${isLimited(acc, nowMs) ? ' (Limit hit)' : ''}`;
        if (acc.id === current.id) opt.selected = true;
        select.appendChild(opt);
      });
      select.addEventListener('change', () => {
        chrome.runtime.sendMessage(
          { type: 'SET_CURRENT_ACCOUNT', siteHost: site.host, accountId: select.value },
          () => loadAndRender()
        );
      });
      card.appendChild(select);

      if (limited) {
        const next = pickNextReady(accounts, current.id, nowMs);
        const hint = document.createElement('p');
        hint.className = 'hint';
        hint.textContent = next
          ? `${current.label} limit is over. Use ${next.label}.`
          : 'No other ready account for this site.';
        card.appendChild(hint);
      }

      if (site.autoCount) {
        const autoLine = document.createElement('p');
        autoLine.className = 'auto-meta';
        if (state.autoCountEnabled === false) {
          autoLine.textContent = 'Auto-count off';
        } else {
          const d = new Date(nowMs);
          const todayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          const s = state.todayAutoStats && state.todayAutoStats[site.host];
          const reqCount = s && s.date === todayKey ? Number(s.requests) || 0 : 0;
          const tokCount = s && s.date === todayKey ? Number(s.estTokens) || 0 : 0;
          const pendingCount = Array.isArray(state.pendingUsageEvents)
            ? state.pendingUsageEvents.filter((ev) => ev && ev.siteHost === site.host).length
            : 0;
          autoLine.textContent = `Estimated today: ${reqCount} req · ~${tokCount.toLocaleString()} tok${pendingCount > 0 ? ` (${pendingCount} queued)` : ''}`;
        }
        card.appendChild(autoLine);
      }

      listEl.appendChild(card);
    });

    if (!anyRendered) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      const p = document.createElement('p');
      p.textContent = 'No linked accounts found yet. Add accounts in your dashboard and keep the dashboard tab open once.';
      empty.appendChild(p);
      listEl.appendChild(empty);
    }
  }

  function loadAndRender() {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (res) => {
      if (res && res.ok && res.state) {
        render(res.state);
      }
    });
  }

  loadAndRender();
})();
