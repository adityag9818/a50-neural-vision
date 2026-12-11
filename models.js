// Model manager: download, cache, load, fallback, release.
import { MODELS, MP_BASE } from './config.js';

const CACHE = 'a50-models-v1';
let vision = null;     // MediaPipe module + wasm fileset
let queue = Promise.resolve();

export const state = { detector: null, model: null, delegate: null };

async function library() {
  if (!vision) {
    const lib = await import(`${MP_BASE}/vision_bundle.mjs`);
    const files = await lib.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
    vision = { lib, files };
  }
  return vision;
}

export async function isCached(model) {
  if (!('caches' in window)) return false;
  return !!(await (await caches.open(CACHE)).match(model.url));
}

export async function download(model, onProgress = () => {}) {
  let cache = null;
  try { if ('caches' in window) cache = await caches.open(CACHE); } catch (e) { console.warn('Model cache unavailable; using session download', e); }
  let hit = null;
  try { hit = cache && await cache.match(model.url); } catch (e) { console.warn('Model cache read failed', e); }
  if (hit) return new Uint8Array(await hit.arrayBuffer());

  const res = await fetch(model.url);
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  const total = Number(res.headers.get('content-length')) || model.mb * 1048576;
  let bytes;
  if (!res.body?.getReader) {
    bytes = new Uint8Array(await res.arrayBuffer());
    onProgress(1);
  } else {
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.length;
        onProgress(Math.min(size / total, 1));
      }
    } catch (error) {
      try { await reader.cancel(); } catch {}
      throw error;
    }
    bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
  }
  if (!bytes.byteLength) throw new Error('The model download was empty. Check your connection and retry.');
  // Storage can be full or blocked; the model still works for this session.
  try { await cache?.put(model.url, new Response(bytes)); } catch (e) { console.warn(e); }
  return bytes;
}

export async function remove(model) {
  if ('caches' in window) { try { await (await caches.open(CACHE)).delete(model.url); } catch (e) { console.warn('Could not delete cached model', e); } }
}
export async function removeAll() {
  if ('caches' in window) { try { await caches.delete(CACHE); } catch (e) { console.warn('Could not clear model cache', e); } }
}

export function release() {
  try { state.detector?.close(); } catch (e) { console.warn(e); }
  state.detector = state.model = state.delegate = null;
}

// Loads `id`; if it fails, tries the other processor, then the other models.
// Calls are queued so two loads never run at once.
export function load(id, opts) {
  const job = queue.then(() => doLoad(id, opts));
  queue = job.catch(() => {});
  return job;
}

async function doLoad(id, { delegate = 'auto', threshold = 0.5, onStatus = () => {} }) {
  onStatus('Loading vision library…');
  const { lib, files } = await library();
  const first = MODELS.find(m => m.id === id) || MODELS[0];
  const order = [first, ...MODELS.filter(m => m !== first)];
  let lastError;
  release();
  for (const model of order) {
    let bytes;
    try {
      onStatus(`Getting ${model.name}…`);
      bytes = await download(model, p => onStatus(`Downloading ${model.name} ${Math.round(p * 100)}%`));
    } catch (e) { lastError = e; continue; }

    const preferred = delegate === 'auto' ? model.delegate : delegate;
    for (const d of [preferred, preferred === 'GPU' ? 'CPU' : 'GPU']) {
      try {
        onStatus(`Starting ${model.name} on ${d}…`);
        release(); // free the old model before allocating the new one
        state.detector = await lib.ObjectDetector.createFromOptions(files, {
          baseOptions: { modelAssetBuffer: bytes.slice(), delegate: d },
          runningMode: 'VIDEO',
          scoreThreshold: threshold,
          maxResults: 20,
        });
        state.model = model;
        state.delegate = d;
        return { fellBack: model !== first || d !== preferred };
      } catch (e) { lastError = e; console.warn(model.id, d, e); }
    }
  }
  throw lastError || new Error('No model could be loaded');
}
