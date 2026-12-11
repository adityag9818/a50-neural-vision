import fs from 'node:fs';
import path from 'node:path';

const required = [
  'index.html', 'app.js', 'advanced.js', 'live-recognition.js', 'recognition-core.js', 'camera.js', 'config.js', 'models.js', 'perf.js',
  'tracker.js', 'sw.js', 'styles.css', 'manifest.webmanifest', 'icon-192.png'
];
for (const file of required) {
  if (!fs.existsSync(file)) throw new Error(`Missing required file: ${file}`);
}
const html = fs.readFileSync('index.html', 'utf8');
const manifest = JSON.parse(fs.readFileSync('manifest.webmanifest', 'utf8'));
const sw = fs.readFileSync('sw.js', 'utf8');
if (!html.includes('type="module"') || !html.includes('app.js')) throw new Error('App module entry point missing');
if (manifest.display !== 'standalone') throw new Error('PWA display must be standalone');
if (!manifest.icons?.some(icon => icon.sizes === '192x192')) throw new Error('PWA 192px icon is missing');
const appFiles = [...sw.matchAll(/'((?:\.\/)?(?:index\.html|styles\.css|app\.js|advanced\.js|config\.js|models\.js|camera\.js|tracker\.js|perf\.js|manifest\.webmanifest|icon-192\.png|icon-512\.png))'/g)].map(m => m[1].replace(/^\.\//, ''));
if (!sw.includes("'recognition-core.js'") || !sw.includes("'live-recognition.js'")) throw new Error('Service worker is missing live recognition modules');
for (const file of new Set(appFiles)) if (!fs.existsSync(file)) throw new Error(`Service worker references missing file: ${file}`);
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
if (duplicates.length) throw new Error(`Duplicate HTML IDs: ${[...new Set(duplicates)].join(', ')}`);
console.log(`Static validation passed (${required.length} required files, ${new Set(appFiles).size} cached app assets, ${ids.length} unique IDs).`);
