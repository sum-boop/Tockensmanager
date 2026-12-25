/**
 * AI Master Dashboard — Tailwind CDN Configuration (Gemini Notebook OLED Theme)
 * Loaded after https://cdn.tailwindcss.com so utility colors match tokens.css cleanly.
 */
window.tailwind = window.tailwind || {};
window.tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        canvas: '#000000',
        surface: '#1b1c1f',
        surfaceHover: '#26272c',
        borderSubtle: '#2a2b30',
        accent: '#2c52d4',
        accentHover: '#3860e8',
        gold: '#fde293',
        mint: '#7da2ff',
        blush: '#c58af9',
      },
      fontFamily: {
        sans: ['system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
      },
    },
  },
};
