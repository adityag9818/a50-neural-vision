import { MODELS, MODES, GROUPS, MP_VERSION } from './config.js';
import * as models from './models.js';
import * as camera from './camera.js';
import { Tracker } from './tracker.js';
import { Perf } from './perf.js';
import * as advanced from './advanced.js';
import * as liveVision from './live-recognition.js';

const $ = id => document.getElementById(id);
const video = $('video'), overlay = $('overlay'), ctx = overlay.getContext('2d');
const el = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? '', className: cls || '' });

const defaults = { model: 'lite0-int8', delegate: 'auto', mode: 'balanced', res: 'low', conf: 50, filter: 'all', facing: 'environment', adapt: true };
const valid = (v, allowed, fallback) => allowed.includes(v) ? v : fallback;
let settings = { ...defaults };
try {
  const stored = JSON.parse(localStorage.getItem('a50') || '{}');
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) settings = {
    model: valid(stored.model, MODELS.map(m => m.id), defaults.model),
    delegate: valid(stored.delegate, ['auto', 'CPU', 'GPU'], defaults.delegate),
    mode: valid(stored.mode, Object.keys(MODES), defaults.mode),
    res: valid(stored.res, ['low', 'mid', 'high'], defaults.res),
    conf: Number.isFinite(Number(stored.conf)) ? Math.max(20, Math.min(90, Number(stored.conf))) : defaults.conf,
    filter: valid(stored.filter, ['all', 'people', 'vehicles', 'animals', 'furniture'], defaults.filter),
    facing: valid(stored.facing, ['user', 'environment'], defaults.facing),
    adapt: typeof stored.adapt === 'boolean' ? stored.adapt : defaults.adapt,
  };
} catch { settings = { ...defaults }; }
const save = () => { try { localStorage.setItem('a50', JSON.stringify(settings)); } catch (e) { console.warn('Settings could not be saved', e); } };

const tracker = new Tracker();
const perf = new Perf();
const log = [];
const lastFrame = document.createElement('canvas');
let wanted = false;       // user pressed Start
let view = 'home';
let loopId = 0, lastRun = 0, lastVideoTime = -1, lastUi = 0, lastLog = 0, errors = 0, lastDrop = 0;
let camFrames = 0, camFps = 0, camSince = performance.now();
let photoMode = false, switching = false;
let liveOutput = null, lastLiveUi = 0;

let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 7000);
}
const status = msg => ($('modelStatus').textContent = msg);

/* ---------- navigation ---------- */
function go(name) {
  view = name;
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.go === name));
  scrollTo(0, 0);
  sync();
  if (name === 'home') renderHome();
  if (name === 'models') renderModels();
  if (name === 'perf') renderPerf();
}
document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go)));

/* ---------- model ---------- */
let pending = null;
function ensureModel(id = settings.model, force = false) {
  if (!force) {
    if (models.state.detector) return Promise.resolve(true);
    if (pending) return pending;
  }
  const job = loadModel(id).finally(() => { if (pending === job) pending = null; });
  return (pending = job);
}
async function loadModel(id) {
  switching = true;
  try {
    const { fellBack } = await models.load(id, { delegate: settings.delegate, threshold: settings.conf / 100, onStatus: status });
    perf.reset(); tracker.reset(); errors = 0;
    const { model, delegate } = models.state;
    status(`${model.name} · ${delegate}`);
    if (fellBack) toast(`Preferred setup unavailable. Using ${model.name} on ${delegate}.`);
    navigator.storage?.persist?.().catch?.(() => {});
    return true;
  } catch (e) {
    console.error(e);
    status('Model failed to load');
    toast(`Could not load a model: ${e.message}. The first load needs internet.`);
    return false;
  } finally { switching = false; }
}

/* ---------- camera lifecycle ---------- */
// Single source of truth: the camera runs only if the user wants it,
// the Live screen is open and the app is in the foreground.
let syncing = Promise.resolve();
const sync = () => (syncing = syncing.then(doSync, doSync));
async function doSync() {
  const should = wanted && view === 'live' && !document.hidden;
  if (should && !camera.active()) {
    try {
      photoMode = false;
      if (!await camera.start(video, settings.facing, settings.res, onCameraLost)) return;
      video.hidden = false;
      video.classList.toggle('mirror', settings.facing === 'user');
      $('placeholder').hidden = true;
      $('shotBtn').disabled = false;
      tracker.reset();
      lastVideoTime = -1;
      startLoop();
      keepAwake(true);
    } catch (e) {
      wanted = false;
      toast(camera.explain(e));
    }
  } else if (!should && camera.active()) {
    grabFrame();
    stopCamera();
  }
  $('startBtn').textContent = wanted ? 'Stop' : 'Start';
}
function stopCamera() {
  cancelAnimationFrame(loopId);
  camera.stop(video);
  keepAwake(false);
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  $('placeholder').hidden = false;
  $('shotBtn').disabled = true;
  $('hFps').textContent = '0 FPS';
}
function onCameraLost() {
  wanted = false;
  stopCamera();
  $('startBtn').textContent = 'Start';
  toast('The camera stopped. Press Start to reconnect.');
}
let lock = null, wakeRequest = 0;
async function keepAwake(on) {
  const request = ++wakeRequest;
  try {
    if (on) {
      const next = await navigator.wakeLock?.request('screen');
      if (request !== wakeRequest || !wanted || document.hidden) { await next?.release(); return; }
      await lock?.release();
      lock = next || null;
    } else {
      const old = lock; lock = null;
      await old?.release();
    }
  } catch {}
}
document.addEventListener('visibilitychange', sync);

$('startBtn').onclick = async () => {
  wanted = !wanted;
  if (wanted) { settings.res = 'low'; $('resSelect').value = 'low'; save(); }
  $('startBtn').textContent = wanted ? 'Stop' : 'Start';
  await sync();
  if (wanted && camera.active()) {
    // Body and hand analysis is the primary live workload; skip the unrelated object detector.
    try {
      $('liveVisionStatus').textContent = 'Loading body, hand, gesture and face landmark models…';
      const readyMessage = await liveVision.startAuto(message => { $('liveVisionStatus').textContent = message; });
      $('liveVisionStatus').textContent = readyMessage;
    } catch (error) {
      console.error(error);
      $('liveVisionStatus').textContent = `Recognition could not start: ${error.message}`;
      toast('Body recognition could not initialize. Check internet and reload once.');
    }
  } else if (!wanted) {
    liveVision.release();
    $('liveVisionStatus').textContent = 'Recognition stopped.';
    $('liveVisionDetails').textContent = 'Press Start to begin automatic tracking.';
  }
};
$('flipBtn').onclick = async () => {
  settings.facing = settings.facing === 'user' ? 'environment' : 'user';
  save();
  if (camera.active()) { stopCamera(); await sync(); }
  else toast(`${settings.facing === 'user' ? 'Front' : 'Rear'} camera selected.`);
};
async function changeRes(res) {
  settings.res = res; $('resSelect').value = res; save();
  perf.reset();
  if (camera.active()) { stopCamera(); await sync(); }
}
$('resSelect').onchange = e => changeRes(e.target.value);

/* ---------- inference loop ---------- */
function startLoop() {
  cancelAnimationFrame(loopId);
  const tick = now => {
    loopId = requestAnimationFrame(tick);
    if (video.currentTime === lastVideoTime || video.readyState < 2) return;
    lastVideoTime = video.currentTime;
    camFrames++;
    if (now - camSince >= 1000) { camFps = camFrames * 1000 / (now - camSince); camFrames = 0; camSince = now; }
    resize(video.videoWidth, video.videoHeight);
    const t0 = performance.now();
    // Dedicated real-time body pipeline: do not serialize an object detector ahead of pose/hand inference.
    if (liveVision.currentMode() === 'auto') {
      try {
        liveOutput = liveVision.process(video, t0);
        ctx.clearRect(0, 0, overlay.width, overlay.height);
        liveVision.draw(ctx, liveOutput, overlay.width, overlay.height, settings.facing === 'user');
        if (t0 - lastLiveUi > 350) {
          $('liveVisionDetails').textContent = liveVision.describe(liveOutput);
          $('hFps').textContent = `${camFps.toFixed(1)} camera FPS`;
          $('hCount').textContent = `${liveOutput.people.length} people · ${liveOutput.hands.length} hands · ${(liveOutput.faces || []).length} faces`;
          $('hRes').textContent = `${overlay.width}×${overlay.height}`;
          lastLiveUi = t0;
        }
      } catch (visionError) {
        console.warn('Automatic body vision failed', visionError);
        $('liveVisionStatus').textContent = `Recognition error: ${visionError.message}`;
      }
      return;
    }
    // Keep legacy object detection available outside the automatic body-tracking session.
    const { detector } = models.state;
    if (!detector || switching || now - lastRun < perf.interval(MODES[settings.mode])) return;
    lastRun = now;
    try {
      const result = detector.detectForVideo(video, t0);
      const ms = performance.now() - t0;
      errors = 0; perf.add(ms, t0);
      const dets = tracker.update(toDets(result, overlay.width, settings.facing === 'user'), t0);
      draw(dets); report(dets, ms, t0, 'camera'); adapt(t0);
    } catch (e) {
      console.error(e);
      if (++errors >= 3) recover();
    }
  };
  loopId = requestAnimationFrame(tick);
}

// Some GPUs load a model but fail while running it: fall back to CPU.
async function recover() {
  errors = 0;
  if (models.state.delegate === 'GPU') {
    toast('GPU inference failed. Switching to CPU.');
    settings.delegate = 'CPU'; $('delegateSelect').value = 'CPU'; save();
    await ensureModel(models.state.model.id, true);
  } else {
    wanted = false; sync();
    toast('Detection keeps failing. Reload the app or choose another model.');
  }
}

function adapt(now) {
  if (!settings.adapt || !perf.throttled() || now - lastDrop < 30000) return;
  const next = { high: 'mid', mid: 'low' }[settings.res];
  if (!next) return;
  lastDrop = now;
  toast('Phone is slowing down. Lowering camera resolution.');
  changeRes(next);
}

/* ---------- results ---------- */
function toDets(result, width, mirror) {
  const allow = GROUPS[settings.filter];
  return result.detections.map(d => {
    const c = d.categories[0], b = d.boundingBox;
    return { label: c.categoryName, score: c.score, x: mirror ? width - b.originX - b.width : b.originX, y: b.originY, w: b.width, h: b.height };
  }).filter(d => !allow || allow.includes(d.label));
}
function resize(w, h) {
  if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
}
function draw(dets, clear = true) {
  if (clear) ctx.clearRect(0, 0, overlay.width, overlay.height);
  const unit = Math.max(overlay.width, overlay.height) / 640;
  ctx.lineWidth = 2.5 * unit;
  ctx.font = `600 ${15 * unit}px system-ui`;
  ctx.textBaseline = 'top';
  for (const d of dets) {
    const color = d.label === 'person' ? '#22d3ee' : '#60a5fa';
    const text = `${d.label}${d.id ? ' #' + d.id : ''} ${Math.round(d.score * 100)}%`;
    ctx.strokeStyle = color;
    ctx.strokeRect(d.x, d.y, d.w, d.h);
    const h = 20 * unit, w = ctx.measureText(text).width + 8 * unit;
    const x = Math.max(0, Math.min(d.x, overlay.width - w)), y = Math.max(0, d.y - h);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#021022';
    ctx.fillText(text, x + 4 * unit, y + 2 * unit);
  }
}
function report(dets, ms, now, source) {
  if (source === 'photo' || now - lastLog >= 1000) {
    lastLog = now;
    if (dets.length) {
      log.push({ time: new Date().toISOString(), source, model: models.state.model.id, inferenceMs: Math.round(ms), width: overlay.width, height: overlay.height, detections: dets.map(d => ({ ...d })) });
      if (log.length > 600) log.shift();
    }
  }
  if (source !== 'photo' && now - lastUi < 300) return; // DOM updates are throttled
  lastUi = now;
  $('hFps').textContent = source === 'photo' ? 'Photo' : `${perf.fps().toFixed(1)} FPS`;
  $('hMs').textContent = `${Math.round(ms)} ms`;
  $('hCount').textContent = `${dets.length} object${dets.length === 1 ? '' : 's'}`;
  $('hRes').textContent = `${overlay.width}×${overlay.height}`;
  const counts = {};
  dets.forEach(d => (counts[d.label] = (counts[d.label] || 0) + 1));
  $('counts').replaceChildren(...Object.entries(counts).map(([k, v]) => el('span', `${k}: ${v}`)));
  const rows = [...dets].sort((a, b) => b.score - a.score).map(d => {
    const li = el('li');
    li.append(el('span', `${d.label}${d.id ? ' #' + d.id : ''}`), el('b', `${Math.round(d.score * 100)}%`));
    return li;
  });
  $('results').replaceChildren(...(rows.length ? rows : [el('li', 'No detections in this frame.', 'dim')]));
  $('logInfo').textContent = `${log.length} samples logged (at most one per second).`;
}

/* ---------- photo, screenshot, export ---------- */
$('photoInput').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  wanted = false;
  await sync();
  if (!await ensureModel()) return;
  switching = true;
  try {
    const bmp = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height)); // cap decode memory
      resize(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)));
      ctx.drawImage(bmp, 0, 0, overlay.width, overlay.height);
    } finally { bmp.close?.(); }
    const { detector } = models.state;
    if (!detector) throw new Error('No model is loaded. Choose a model and retry.');
    await detector.setOptions({ runningMode: 'IMAGE' });
    let result, ms;
    try {
      const t0 = performance.now();
      result = detector.detect(overlay);
      ms = performance.now() - t0;
    } finally {
      try { await detector.setOptions({ runningMode: 'VIDEO' }); }
      catch (modeError) { console.warn('Could not restore VIDEO mode', modeError); models.release(); }
    }
    photoMode = true;
    video.hidden = true;
    $('placeholder').hidden = true;
    $('shotBtn').disabled = false;
    const dets = toDets(result, overlay.width, false);
    draw(dets, false);
    report(dets, ms, performance.now(), 'photo');
  } catch (err) {
    console.error(err);
    toast(`Could not analyse that photo: ${err.message}`);
  } finally { switching = false; }
};

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}
function csvCell(value) {
  const text = String(value ?? '');
  return /[\",\r\n]/.test(text) ? `\"${text.replace(/\"/g, '\"\"')}\"` : text;
}
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

function composite() {
  const c = document.createElement('canvas');
  c.width = overlay.width || video.videoWidth;
  c.height = overlay.height || video.videoHeight;
  const g = c.getContext('2d');
  if (!photoMode) {
    g.save();
    if (settings.facing === 'user') { g.translate(c.width, 0); g.scale(-1, 1); }
    g.drawImage(video, 0, 0, c.width, c.height);
    g.restore();
  }
  if (overlay.width) g.drawImage(overlay, 0, 0);
  return c;
}
$('shotBtn').onclick = () => composite().toBlob(b => b ? download(`a50-${stamp()}.png`, b) : toast('Could not create screenshot. Try a lower resolution.'));

$('jsonBtn').onclick = () => {
  if (!log.length) return toast('Nothing logged yet.');
  download(`a50-detections-${stamp()}.json`, new Blob([JSON.stringify(log, null, 2)], { type: 'application/json' }));
};
$('csvBtn').onclick = () => {
  if (!log.length) return toast('Nothing logged yet.');
  const rows = [['time', 'source', 'model', 'inference_ms', 'frame_width', 'frame_height', 'track_id', 'label', 'confidence', 'x', 'y', 'w', 'h']];
  log.forEach(s => s.detections.forEach(d => rows.push([s.time, s.source, s.model, s.inferenceMs, s.width, s.height, d.id ?? '', d.label, d.score.toFixed(3), ...[d.x, d.y, d.w, d.h].map(Math.round)])));
  download(`a50-detections-${stamp()}.csv`, new Blob(['\ufeff', rows.map(r => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
};
$('clearBtn').onclick = () => { log.length = 0; $('logInfo').textContent = 'Log cleared.'; };

/* ---------- model laboratory ---------- */
async function renderModels() {
  const cards = await Promise.all(MODELS.map(async m => {
    const cached = await models.isCached(m);
    const loaded = models.state.model?.id === m.id;
    const card = el('div', '', `model${loaded ? ' loaded' : ''}`);
    const state = loaded ? `Loaded on ${models.state.delegate}` : cached ? 'Cached' : 'Not downloaded';
    card.append(el('h3', m.name), el('p', m.note, 'dim'), el('p', `${m.mb} MB · ${m.input}×${m.input} input · ${state}`));
    const use = el('button', loaded ? 'Reload' : 'Use', 'primary');
    use.onclick = async () => {
      settings.model = m.id; save();
      use.disabled = true;
      await ensureModel(m.id, true);
      renderModels();
    };
    const del = el('button', 'Delete');
    del.disabled = !cached && !loaded;
    del.onclick = async () => {
      if (loaded) { models.release(); status('No model loaded'); }
      await models.remove(m);
      renderModels();
    };
    const row = el('div', '', 'controls');
    row.append(use, del);
    card.append(row);
    return card;
  }));
  $('modelList').replaceChildren(...cards);
}
$('wipeBtn').onclick = async () => {
  if (!confirm('Delete all downloaded models?')) return;
  models.release();
  await models.removeAll();
  status('No model loaded');
  renderModels();
};
$('benchBtn').onclick = async () => {
  if (!lastFrame.width) return toast('Open Live, start the camera for a few seconds, then come back.');
  if (!await ensureModel()) return;
  $('benchBtn').disabled = true;
  switching = true;
  try {
    const { detector, model, delegate } = models.state;
    const times = [];
    for (let i = 0; i < 23; i++) {
      await new Promise(r => setTimeout(r, 30));
      const t0 = performance.now();
      detector.detectForVideo(lastFrame, t0);
      if (i >= 3) times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const li = el('li');
    li.append(el('span', `${model.name} · ${delegate}`), el('b', `${Math.round(times[10])} ms median`));
    $('benchOut').prepend(li);
  } catch (e) {
    toast(`Benchmark failed: ${e.message}`);
  } finally {
    switching = false;
    $('benchBtn').disabled = false;
    renderModels();
  }
};
function grabFrame() {
  if (!video.videoWidth) return;
  lastFrame.width = video.videoWidth;
  lastFrame.height = video.videoHeight;
  lastFrame.getContext('2d').drawImage(video, 0, 0);
}

/* ---------- dashboard and monitor ---------- */
async function renderHome() {
  $('dNet').textContent = navigator.onLine ? 'Online' : 'Offline';
  const cached = (await Promise.all(MODELS.map(models.isCached))).filter(Boolean).length;
  $('dCached').textContent = `${cached} of ${MODELS.length}`;
  $('dCam').textContent = navigator.mediaDevices ? 'Available' : 'Needs HTTPS';
  const lib = 'caches' in window && (await (await caches.open(`a50-lib-${MP_VERSION}`)).keys()).length >= 3;
  $('dLib').textContent = lib ? 'Saved' : 'Not saved yet';
}
addEventListener('online', renderHome);
addEventListener('offline', renderHome);

let battery = null;
navigator.getBattery?.().then(b => { battery = b; }).catch(() => {});
const ms = v => (v === null ? '-' : `${Math.round(v)} ms`);
function renderPerf() {
  const live = camera.active();
  $('pFps').textContent = live ? perf.fps().toFixed(1) : 'Paused';
  $('pCamFps').textContent = live ? camFps.toFixed(0) : 'Paused';
  $('pMs').textContent = ms(perf.median());
  $('pP95').textContent = ms(perf.pct(0.95));
  $('pBackend').textContent = models.state.delegate || '-';
  $('pHeat').textContent = perf.baseline === null ? 'Measuring' : perf.throttled() ? 'Slowing' : 'Normal';
  $('pMem').textContent = performance.memory ? `${Math.round(performance.memory.usedJSHeapSize / 1048576)} MB` : 'n/a';
  $('pBat').textContent = battery ? `${Math.round(battery.level * 100)}%${battery.charging ? ' ⚡' : ''}` : 'n/a';
  const c = $('chart'), g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  if (!perf.times.length) return;
  const max = Math.max(...perf.times, 50);
  g.strokeStyle = '#22d3ee'; g.lineWidth = 3; g.beginPath();
  perf.times.forEach((t, i) => g.lineTo(i * c.width / 89, c.height - (t / max) * (c.height - 30)));
  g.stroke();
  g.fillStyle = '#8ca3c7'; g.font = '20px system-ui';
  g.fillText(`${Math.round(max)} ms`, 8, 22);
}
// The camera pauses off the Live screen, so this shows the last measured run.
setInterval(() => view === 'perf' && !document.hidden && renderPerf(), 1000);

/* ---------- settings ---------- */
$('resSelect').value = settings.res;
$('filterSelect').value = settings.filter;
$('filterSelect').onchange = e => { settings.filter = e.target.value; save(); };
$('modeSelect').value = settings.mode;
$('modeSelect').onchange = e => { settings.mode = e.target.value; save(); };
$('delegateSelect').value = settings.delegate;
$('delegateSelect').onchange = async e => {
  settings.delegate = e.target.value; save();
  if (models.state.model) await ensureModel(models.state.model.id, true);
};
$('adaptCheck').checked = settings.adapt;
$('adaptCheck').onchange = e => { settings.adapt = e.target.checked; save(); };
$('confRange').value = settings.conf;
$('confOut').textContent = `${settings.conf}%`;
$('confRange').oninput = e => ($('confOut').textContent = `${e.target.value}%`);
$('confRange').onchange = async e => {
  settings.conf = Number(e.target.value); save();
  await models.state.detector?.setOptions({ scoreThreshold: settings.conf / 100 });
};


/* ---------- advanced neural laboratory ---------- */
let labImage = null;
let motionReference = null;
const labCanvas = $('labCanvas'), labCtx = labCanvas.getContext('2d');
function labMessage(message) { $('labStatus').textContent = message; }
function showLabImage(bitmap, label) {
  labImage = bitmap;
  const max = 960, scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  labCanvas.width = Math.max(1, Math.round(bitmap.width * scale));
  labCanvas.height = Math.max(1, Math.round(bitmap.height * scale));
  labCtx.clearRect(0, 0, labCanvas.width, labCanvas.height);
  labCtx.drawImage(bitmap, 0, 0, labCanvas.width, labCanvas.height);
  $('labPreview').src = labCanvas.toDataURL('image/jpeg', .82);
  $('labPreview').hidden = false;
  $('labInputHint').textContent = `${label} · ${labCanvas.width}×${labCanvas.height}`;
  $('labResults').textContent = 'Image ready. Choose a neural task.';
}
$('labImage').onchange = async e => {
  const file = e.target.files?.[0]; e.target.value = '';
  if (!file) return;
  try { const bmp = await createImageBitmap(file); showLabImage(bmp, file.name); }
  catch (err) { labMessage(`Could not open image: ${err.message}`); }
};
$('useFrameBtn').onclick = async () => {
  try {
    if (camera.active() && video.videoWidth) {
      const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);
      if (lastFrame.width) { motionReference = document.createElement('canvas'); motionReference.width = lastFrame.width; motionReference.height = lastFrame.height; motionReference.getContext('2d').drawImage(lastFrame, 0, 0); }
      lastFrame.width = c.width; lastFrame.height = c.height; lastFrame.getContext('2d').drawImage(c, 0, 0);
      const bmp = await createImageBitmap(c); showLabImage(bmp, 'Current camera frame');
    } else if (lastFrame.width) {
      const bmp = await createImageBitmap(lastFrame); showLabImage(bmp, 'Last captured camera frame');
    } else toast('Start the camera first, then capture a frame.');
  } catch (err) { labMessage(`Frame capture failed: ${err.message}`); }
};
function drawLandmarkSet(points, color, radius = 3) {
  labCtx.fillStyle = color;
  for (const p of points || []) {
    const x = p.x * labCanvas.width, y = p.y * labCanvas.height;
    if (Number.isFinite(x) && Number.isFinite(y)) { labCtx.beginPath(); labCtx.arc(x, y, radius, 0, Math.PI * 2); labCtx.fill(); }
  }
}
function summarizeAdvanced(kind, out) {
  const r = out.result;
  if (kind === 'classify') return (r.classifications?.[0]?.categories || []).map(x => `${x.categoryName}: ${(x.score * 100).toFixed(1)}%`).join('\n') || 'No classification result.';
  if (kind === 'face') {
    (r.faceLandmarks || []).forEach(face => drawLandmarkSet(face, '#22d3ee', 1.5));
    return `${r.faceLandmarks?.length || 0} face landmark set(s) detected. Face landmarks only; no identity recognition.`;
  }
  if (kind === 'hands') {
    (r.landmarks || []).forEach((hand, i) => drawLandmarkSet(hand, i ? '#fbbf24' : '#22d3ee', 3));
    return (r.handedness || []).map((h, i) => `Hand ${i + 1}: ${h[0]?.categoryName || 'unknown'} · 21 landmarks`).join('\n') || 'No hands detected.';
  }
  if (kind === 'pose') {
    (r.landmarks || []).forEach(pose => drawLandmarkSet(pose, '#a78bfa', 3));
    return `${r.landmarks?.length || 0} pose(s) detected. Each pose uses 33 body landmarks.`;
  }
  if (kind === 'segment') {
    const mask = r.categoryMask;
    if (mask) {
      const data = mask.getAsUint8Array();
      const counts = {};
      for (const n of data) counts[n] = (counts[n] || 0) + 1;
      return `Segmentation mask: ${mask.width}×${mask.height}\nCategory pixel counts: ${JSON.stringify(counts)}\nMask generated locally. The visual mask is summarized numerically to conserve memory.`;
    }
    return 'Segmentation completed; no category mask was returned.';
  }
  return JSON.stringify(r, null, 2);
}
async function runLabTask(kind) {
  if (!labImage) return toast('Choose an image or capture a camera frame first.');
  const buttons = [...document.querySelectorAll('[data-task]')]; buttons.forEach(b => b.disabled = true);
  labMessage(`Running ${kind}… Keep other apps closed on the 4 GB phone.`);
  try {
    const started = performance.now();
    let output;
    if (kind === 'motion') {
      if (!motionReference) throw new Error('Capture a camera frame, then capture a second frame. The earlier capture becomes the motion reference.');
      const prev = document.createElement('canvas'); prev.width = 96; prev.height = 72;
      const cur = document.createElement('canvas'); cur.width = 96; cur.height = 72;
      prev.getContext('2d').drawImage(motionReference, 0, 0, 96, 72);
      cur.getContext('2d').drawImage(labImage, 0, 0, 96, 72);
      const a = prev.getContext('2d').getImageData(0, 0, 96, 72).data;
      const b = cur.getContext('2d').getImageData(0, 0, 96, 72).data;
      let changed = 0;
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i+1] - b[i+1]) + Math.abs(a[i+2] - b[i+2]) > 90) changed++;
      output = `Frame difference: ${(changed / (96 * 72) * 100).toFixed(1)}% of sampled pixels changed.\nThis compares the selected image with the last camera frame; it is not continuous optical-flow tracking.`;
    } else if (kind === 'scene') {
      if (!await ensureModel()) throw new Error('Object detector did not load.');
      const det = models.state.detector;
      await det.setOptions({ runningMode: 'IMAGE' });
      let result;
      try { result = det.detect(labImage); }
      finally { await det.setOptions({ runningMode: 'VIDEO' }); }
      const counts = {};
      result.detections.forEach(d => { const name = d.categories[0]?.categoryName || 'unknown'; counts[name] = (counts[name] || 0) + 1; });
      output = Object.keys(counts).length ? `Detected scene contents:\n${Object.entries(counts).map(([k,v]) => `${k}: ${v}`).join('\n')}\n\nThis is a detector-based summary, not human-level scene reasoning.` : 'No supported COCO objects detected.';
      result.detections.forEach(d => { const box = d.boundingBox; labCtx.strokeStyle = '#22d3ee'; labCtx.lineWidth = 2; labCtx.strokeRect(box.originX * labCanvas.width / labImage.width, box.originY * labCanvas.height / labImage.height, box.width * labCanvas.width / labImage.width, box.height * labCanvas.height / labImage.height); });
    } else {
      const result = await advanced.analyze(kind, labImage);
      output = kind === 'ocr' ? `OCR confidence: ${Number(result.confidence || 0).toFixed(1)}%\n\n${result.text || '(No readable text found)'}` : summarizeAdvanced(kind, result);
    }
    labMessage(`${kind} completed in ${Math.round(performance.now() - started)} ms.`);
    $('labResults').textContent = output || 'No result.';
    $('labPreview').src = labCanvas.toDataURL('image/jpeg', .82);
  } catch (err) {
    console.error(err); labMessage(`${kind} failed: ${err.message}`); $('labResults').textContent = 'Check your connection for the first model download, then retry. If memory is low, reload and run only one task.';
  } finally { buttons.forEach(b => b.disabled = false); }
}
document.querySelectorAll('[data-task]').forEach(b => b.onclick = () => runLabTask(b.dataset.task));
// Recognition starts automatically when the camera starts; no model selector is exposed.
addEventListener('pagehide', () => { liveVision.release(); advanced.releaseAux(); });
$('releaseAuxBtn').onclick = () => { advanced.releaseAux(); $('labResults').textContent = 'Auxiliary model released. Downloaded model files remain cached.'; labMessage('No auxiliary model retained.'); };
$('clearAuxBtn').onclick = async () => { if (!confirm('Delete all cached advanced models? They will need to download again.')) return; advanced.releaseAux(); await advanced.clearAuxCache(); labMessage('Cached advanced models deleted.'); };
async function imageFromFile(file) { const bmp = await createImageBitmap(file); const c = document.createElement('canvas'); const scale = Math.min(1, 512 / Math.max(bmp.width, bmp.height)); c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale)); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.(); return c; }
$('compareBtn').onclick = async () => {
  const a = $('compareA').files?.[0], b = $('compareB').files?.[0];
  if (!a || !b) return toast('Choose both images first.');
  $('compareResult').textContent = 'Comparing…';
  try {
    const [ca, cb] = await Promise.all([imageFromFile(a), imageFromFile(b)]);
    const w = 128, h = 128; const xa = document.createElement('canvas'), xb = document.createElement('canvas'); xa.width = xb.width = w; xa.height = xb.height = h;
    xa.getContext('2d').drawImage(ca, 0, 0, w, h); xb.getContext('2d').drawImage(cb, 0, 0, w, h);
    const da = xa.getContext('2d').getImageData(0,0,w,h).data, db = xb.getContext('2d').getImageData(0,0,w,h).data;
    let sum = 0; for (let i=0;i<da.length;i+=4) sum += (Math.abs(da[i]-db[i])+Math.abs(da[i+1]-db[i+1])+Math.abs(da[i+2]-db[i+2]))/3;
    $('compareResult').textContent = `Mean pixel difference: ${(sum/(w*h)).toFixed(1)} / 255. Lower means more visually similar after resizing. This is a basic pixel metric, not semantic image search.`;
  } catch(e) { $('compareResult').textContent = `Comparison failed: ${e.message}`; }
};

$('semanticCompareBtn').onclick = async () => {
  const a = $('compareA').files?.[0], b = $('compareB').files?.[0];
  if (!a || !b) return toast('Choose both images first.');
  const btn = $('semanticCompareBtn'); btn.disabled = true;
  $('semanticCompareResult').textContent = 'Loading on-device image embedding model…';
  try {
    const [imageA, imageB] = await Promise.all([imageFromFile(a), imageFromFile(b)]);
    const similarity = await advanced.compareSemanticImages(imageA, imageB);
    $('semanticCompareResult').textContent = `Semantic cosine similarity: ${similarity.toFixed(4)} (${(similarity * 100).toFixed(1)}% score). Higher means the model considers the image features more alike; this is not a calibrated probability.`;
  } catch(e) { $('semanticCompareResult').textContent = `Semantic comparison failed: ${e.message}`; }
  finally { btn.disabled = false; }
};

$('analyzeVideoBtn').onclick = async () => {
  const file = $('labVideo').files?.[0];
  if (!file) return toast('Choose a video clip first.');
  if (!await ensureModel()) return;
  const btn = $('analyzeVideoBtn'); btn.disabled = true;
  const url = URL.createObjectURL(file); const clip = document.createElement('video'); clip.preload = 'metadata'; clip.muted = true; clip.playsInline = true; clip.src = url;
  try {
    await new Promise((resolve, reject) => { clip.onloadedmetadata = resolve; clip.onerror = () => reject(new Error('This video format could not be decoded by the browser.')); });
    if (!Number.isFinite(clip.duration) || clip.duration <= 0) throw new Error('Video duration is unavailable.');
    if (clip.readyState < 2) await new Promise((resolve, reject) => { clip.addEventListener('loadeddata', resolve, { once: true }); clip.addEventListener('error', () => reject(new Error('Video frame decoding failed')), { once: true }); });
    const duration = Math.min(clip.duration, 120); const samples = Math.min(12, Math.max(1, Math.ceil(duration / 2)));
    const detector = models.state.detector; await detector.setOptions({ runningMode: 'IMAGE' });
    const totals = {}; let sampled = 0;
    try {
      for (let i = 0; i < samples; i++) {
        const t = samples === 1 ? 0 : (duration - .05) * i / (samples - 1);
        if (Math.abs(clip.currentTime - t) > .02) await new Promise((resolve, reject) => { clip.addEventListener('seeked', resolve, { once: true }); clip.addEventListener('error', () => reject(new Error('Video seek failed')), { once: true }); clip.currentTime = t; });
        const result = detector.detect(clip); sampled++;
        for (const d of result.detections) { const name = d.categories[0]?.categoryName || 'unknown'; totals[name] = (totals[name] || 0) + 1; }
      }
    } finally { await detector.setOptions({ runningMode: 'VIDEO' }); }
    const summary = Object.entries(totals).sort((a,b)=>b[1]-a[1]).map(([name,count])=>`${name}: ${count} detections across sampled frames`).join('\n');
    $('labResults').textContent = `Video sampled: ${sampled} frames\nDuration analysed: ${duration.toFixed(1)} seconds (maximum 120 seconds)\n\n${summary || 'No supported objects detected.'}\n\nThis is sparse frame sampling, not continuous video tracking.`;
    labMessage(`Video analysis complete: ${sampled} frames.`);
  } catch(e) { labMessage(`Video analysis failed: ${e.message}`); }
  finally { URL.revokeObjectURL(url); btn.disabled = false; }
};
function colorHistogram(source) {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(source,0,0,64,64);
  const pixels = g.getImageData(0,0,64,64).data, hist = new Float64Array(48);
  for (let i=0;i<pixels.length;i+=4) { hist[Math.min(15,pixels[i]>>4)]++; hist[16+Math.min(15,pixels[i+1]>>4)]++; hist[32+Math.min(15,pixels[i+2]>>4)]++; }
  for (let i=0;i<hist.length;i++) hist[i] /= 4096; return hist;
}
$('visualSearchBtn').onclick = async () => {
  if (!labImage) return toast('Choose a reference image first.');
  const files = [...($('searchImages').files || [])]; if (!files.length) return toast('Choose candidate images first.');
  const btn = $('visualSearchBtn'); btn.disabled = true;
  try {
    const ref = colorHistogram(labImage), ranked = [];
    for (const file of files.slice(0,30)) {
      const img = await imageFromFile(file), hist = colorHistogram(img); let distance = 0;
      for (let i=0;i<ref.length;i++) distance += Math.abs(ref[i]-hist[i]);
      ranked.push({name:file.name, score:Math.max(0,100*(1-distance/6))});
    }
    ranked.sort((a,b)=>b.score-a.score);
    $('visualSearchResult').textContent = `Top matches (up to 30 candidate images):\n${ranked.slice(0,10).map((x,i)=>`${i+1}. ${x.name} — ${x.score.toFixed(1)}% color similarity`).join('\n')}\n\nColor similarity is not object or meaning recognition.`;
  } catch(e) { $('visualSearchResult').textContent = `Visual search failed: ${e.message}`; }
  finally { btn.disabled = false; }
};

$('cloudSendBtn').onclick = async () => {
  const endpoint = $('cloudEndpoint').value.trim();
  if (!endpoint.startsWith('https://')) return toast('Enter a valid HTTPS endpoint first.');
  if (!labImage) return toast('Choose an image first.');
  if (!confirm('Send this selected image to the endpoint you entered?')) return;
  $('cloudResult').textContent = 'Preparing image…';
  try {
    const c = document.createElement('canvas'); const scale = Math.min(1, 768 / Math.max(labCanvas.width, labCanvas.height)); c.width = Math.max(1,Math.round(labCanvas.width*scale)); c.height = Math.max(1,Math.round(labCanvas.height*scale)); c.getContext('2d').drawImage(labCanvas,0,0,c.width,c.height);
    const blob = await new Promise(resolve => c.toBlob(resolve, 'image/jpeg', .78));
    const response = await fetch(endpoint, { method:'POST', headers:{'Content-Type':'image/jpeg'}, body:blob });
    if (!response.ok) throw new Error(`Endpoint returned HTTP ${response.status}`);
    const textResult = await response.text(); $('cloudResult').textContent = textResult.slice(0,4000) || 'Endpoint returned an empty response.';
  } catch(e) { $('cloudResult').textContent = `Cloud request failed: ${e.message}. The endpoint must allow browser CORS.`; }
};

/* ---------- PWA ---------- */
let installEvent = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('installBtn').hidden = false; });
$('installBtn').onclick = async () => { await installEvent?.prompt(); installEvent = null; $('installBtn').hidden = true; };
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(e => console.warn('Service worker registration failed', e));
  navigator.serviceWorker.ready.then(renderHome).catch(() => {});
}
go('home');
