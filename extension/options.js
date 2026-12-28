(() => {
  'use strict';

  const inputEl = document.getElementById('app-url');
  const saveBtn = document.getElementById('btn-save');
  const removeBtn = document.getElementById('btn-remove');
  const statusEl = document.getElementById('status');
  const connectedEl = document.getElementById('connected');
  const autoCountChk = document.getElementById('chk-auto-count');

  function setStatus(msg, isError = false) {
    statusEl.textContent = msg;
    statusEl.className = isError ? 'status is-error' : 'status';
  }

  function parseAllowedOrigin(raw) {
    try {
      const u = new URL(String(raw || '').trim());
      const isHttps = u.protocol === 'https:';
      const isLocalHttp =
        u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
      if (!isHttps && !isLocalHttp) return null;
      return u.origin;
    } catch {
      return null;
    }
  }

  function loadCurrent() {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (res) => {
      if (res && res.ok && res.state) {
        const origin = res.state.appOrigin || '';
        inputEl.value = origin;
        connectedEl.textContent = origin
          ? `Connected origin: ${origin}`
          : 'No app origin granted yet.';
        if (autoCountChk) {
          autoCountChk.checked = res.state.autoCountEnabled !== false;
        }
      }
    });
  }

  if (autoCountChk) {
    autoCountChk.addEventListener('change', () => {
      chrome.runtime.sendMessage(
        { type: 'SET_AUTO_COUNT', enabled: Boolean(autoCountChk.checked) },
        () => {
          setStatus(
            autoCountChk.checked
              ? 'Auto-count enabled (Qwen, ChatGPT, Claude, Gemini, DeepSeek — Estimated).'
              : 'Auto-count paused.'
          );
        }
      );
    });
  }

  saveBtn.addEventListener('click', () => {
    const origin = parseAllowedOrigin(inputEl.value);
    if (!origin) {
      setStatus('Enter a valid https:// URL (or http://localhost for testing).', true);
      return;
    }
    const pattern = `${origin}/*`;
    chrome.permissions.request({ origins: [pattern] }, (granted) => {
      if (!granted) {
        setStatus('Permission denied. Access was not saved.', true);
        return;
      }
      chrome.runtime.sendMessage({ type: 'SET_APP_ORIGIN', appOrigin: origin }, () => {
        setStatus('Saved and access granted! Reload your dashboard tab once.');
        connectedEl.textContent = `Connected origin: ${origin}`;
      });
    });
  });

  removeBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (res) => {
      const oldOrigin = res && res.ok && res.state ? res.state.appOrigin : '';
      chrome.runtime.sendMessage({ type: 'SET_APP_ORIGIN', appOrigin: '' }, () => {
        if (oldOrigin) {
          chrome.permissions.remove({ origins: [`${oldOrigin}/*`] }, () => {
            void chrome.runtime.lastError;
          });
        }
        inputEl.value = '';
        connectedEl.textContent = 'No app origin granted yet.';
        setStatus('Access removed.');
      });
    });
  });

  loadCurrent();
})();
