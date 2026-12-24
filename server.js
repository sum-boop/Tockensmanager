import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Serve only public static assets (avoid exposing package.json / server.js)
const PUBLIC_FILES = new Map([
  ['/index.html', 'index.html'],
  ['/a11y.css', 'a11y.css'],
  ['/styles-ux.css', 'styles-ux.css'],
  ['/i18n.js', 'i18n.js'],
  ['/app.js', 'app.js'],
  ['/pools.js', 'pools.js'],
  ['/log.js', 'log.js'],
  ['/router.js', 'router.js'],
  ['/roles.js', 'roles.js'],
  ['/radar.js', 'radar.js'],
  ['/tasks.js', 'tasks.js'],
  ['/help.js', 'help.js'],
  ['/ux.js', 'ux.js'],
  ['/manifest.json', 'manifest.json'],
  ['/sw.js', 'sw.js'],
]);

app.use('/icons', express.static(path.join(__dirname, 'icons')));

app.get('/{*splat}', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  const fileName = PUBLIC_FILES.get(req.path);
  if (fileName) {
    return res.sendFile(path.join(__dirname, fileName));
  }
  return res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`AI Master Dashboard preview running on http://0.0.0.0:${PORT}`);
});
