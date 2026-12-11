import fs from 'node:fs';
import path from 'node:path';

const required = [
  'index.html', 'app.js', 'advanced.js', 'live-recognition.js', 'recognition-core.js', 'camera.js', 'config.js', 'models.js', 'perf.js',
  'tracker.js', 'sw.js', 'styles.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'
];
const deployment = ['.nojekyll', 'pages.yml'];
for (const file of required) {
  if (!fs.existsSync(file)) throw new Error(`Missing required file: ${file}`);
}
for (const file of deployment) {
  if (!fs.existsSync(file)) throw new Error(`Missing deployment file: ${file}`);
}
const html = fs.readFileSync('index.html', 'utf8');
const manifest = JSON.parse(fs.readFileSync('manifest.webmanifest', 'utf8'));
const sw = fs.readFileSync('sw.js', 'utf8');
if (!html.includes('type="module"') || !html.includes('app.js')) throw new Error('App module entry point missing');
if (manifest.display !== 'standalone') throw new Error('PWA display must be standalone');
if (!manifest.icons?.some(icon => icon.sizes === '192x192')) throw new Error('PWA 192px icon is missing');
if (!manifest.icons?.some(icon => icon.sizes === '512x512')) throw new Error('PWA 512px icon is missing');
for (const icon of manifest.icons ?? []) {
  if (!fs.existsSync(icon.src)) throw new Error(`Manifest references missing icon: ${icon.src}`);
}
const appFilesSource = sw.match(/const\s+APP_FILES\s*=\s*\[([^\]]*)\]/);
if (!appFilesSource) throw new Error('Service worker APP_FILES array is missing');
const appFiles = [...appFilesSource[1].matchAll(/'([^']*)'/g)]
  .map(match => match[1].replace(/^\.\//, ''))
  .filter(file => file && file !== '.' && !/^https?:\/\//.test(file));
for (const module of ['recognition-core.js', 'live-recognition.js']) {
  if (!appFiles.includes(module)) throw new Error(`Service worker is missing ${module}`);
}
for (const file of new Set(appFiles)) if (!fs.existsSync(file)) throw new Error(`Service worker references missing file: ${file}`);
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i);
if (duplicates.length) throw new Error(`Duplicate HTML IDs: ${[...new Set(duplicates)].join(', ')}`);
console.log(`Static validation passed (${required.length} required files, ${deployment.length} deployment files, ${new Set(appFiles).size} cached app assets, ${ids.length} unique IDs).`);
