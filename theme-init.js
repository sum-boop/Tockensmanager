/**
 * AI Master Dashboard — Early Theme Initializer (theme-init.js)
 * Loaded synchronously (non-deferred) in <head> to prevent theme flash.
 * Stores preference in separate localStorage key 'ai_dashboard_theme'.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'ai_dashboard_theme';
  var VALID = { system: true, light: true, dark: true };

  function getPreference() {
    try {
      var saved = window.localStorage.getItem(STORAGE_KEY);
      return saved && VALID[saved] ? saved : 'dark';
    } catch (_) {
      return 'dark';
    }
  }

  function resolveTheme(pref) {
    if (pref === 'light') return 'light';
    if (pref === 'dark') return 'dark';
    try {
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark';
    } catch (_) {
      return 'dark';
    }
  }

  function applyTheme(pref) {
    var safePref = pref && VALID[pref] ? pref : getPreference();
    var resolved = resolveTheme(safePref);
    var root = document.documentElement;
    root.setAttribute('data-theme', resolved);
    root.setAttribute('data-theme-pref', safePref);
    if (resolved === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', resolved === 'light' ? '#f8f9fa' : '#000000');
    }
    return resolved;
  }

  function setPreference(pref) {
    var safePref = pref && VALID[pref] ? pref : 'dark';
    try {
      window.localStorage.setItem(STORAGE_KEY, safePref);
    } catch (_) {
      // Ignore storage errors (private mode / quota)
    }
    return applyTheme(safePref);
  }

  window.ThemePref = {
    KEY: STORAGE_KEY,
    getPreference: getPreference,
    resolveTheme: resolveTheme,
    applyTheme: applyTheme,
    setPreference: setPreference,
  };

  applyTheme(getPreference());
})();
