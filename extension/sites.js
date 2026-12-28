/**
 * Supported AI sites metadata shared by background, popup, and options scripts.
 */
const SUPPORTED_AI_SITES = [
  { host: 'chat.qwen.ai', name: 'Qwen', matchHosts: ['chat.qwen.ai'], autoCount: true },
  { host: 'chatgpt.com', name: 'ChatGPT', matchHosts: ['chatgpt.com', 'chat.openai.com'], autoCount: true },
  { host: 'claude.ai', name: 'Claude', matchHosts: ['claude.ai'], autoCount: true },
  { host: 'gemini.google.com', name: 'Gemini', matchHosts: ['gemini.google.com'], autoCount: true },
  { host: 'chat.deepseek.com', name: 'DeepSeek', matchHosts: ['chat.deepseek.com'], autoCount: true },
  { host: 'grok.com', name: 'Grok', matchHosts: ['grok.com'] },
  { host: 'aistudio.google.com', name: 'AI Studio', matchHosts: ['aistudio.google.com'] },
];

function getSiteByUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const hostname = parsed.hostname.toLowerCase();
    return (
      SUPPORTED_AI_SITES.find((site) => site.matchHosts.includes(hostname)) || null
    );
  } catch {
    return null;
  }
}

if (typeof globalThis !== 'undefined') {
  globalThis.SUPPORTED_AI_SITES = SUPPORTED_AI_SITES;
  globalThis.getSiteByUrl = getSiteByUrl;
}
