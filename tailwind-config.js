/**
 * AI Master Dashboard — Tailwind CDN Config (tailwind-config.js)
 * Externalized from inline <script> so Content-Security-Policy can disallow unsafe-inline scripts.
 */
if (window.tailwind) {
  window.tailwind.config = {
    darkMode: 'class',
    theme: {
      extend: {
        colors: {
          canvas: '#0e1117',
          surface: '#141820',
          surfaceHover: '#1f2633',
          borderSubtle: '#252c3a',
          accent: '#10b981',
          accentHover: '#0ea271',
        },
        fontFamily: {
          sans: ['system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
          mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'Consolas', 'monospace'],
        },
      },
    },
  };
}
