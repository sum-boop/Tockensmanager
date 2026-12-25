/**
 * AI Master Dashboard — Tailwind CDN Configuration (NotebookLM Studio Slate Theme)
 * Loaded after https://cdn.tailwindcss.com so utility colors match tokens.css cleanly.
 */
window.tailwind = window.tailwind || {};
window.tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        canvas: '#202124',
        surface: '#282a2e',
        surfaceHover: '#34373e',
        borderSubtle: '#3c4043',
        accent: '#8ab4f8',
        accentHover: '#aecbfa',
        gold: '#fde293',
        mint: '#9dd6ad',
        blush: '#d7aefb',
      },
      fontFamily: {
        sans: ['system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
    },
  },
};
