// On-device neural inference: Pose Landmarker + trained Gesture Recognizer.
import { MP_BASE } from './config.js';
import { PoseTrackManager, poseAngles, estimatePoseAction } from './recognition-core.js';

const URLS = {
  pose: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task',
  gesture: 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task'
};
let runtime = null, poseTask = null, gestureTask = null, loading = null;
let lastPoseAt = 0, lastGestureAt = 0, lastTimestamp = -1;
let lastOutput = {kind:'combined',people:[],hands:[]};
const tracks = new PoseTrackManager(1600);
const CADENCE = { pose: 180, gesture: 360 };
const cacheName = 'a50-live-models-v3';

async function modelBytes(url) {
  let cache;
  try { cache = await caches.open(cacheName); const hit = await cache.match(url); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch {}
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Neural model download failed (HTTP ${response.status})`);
  const data = new Uint8Array(await response.arrayBuffer());
  if (!data.length) throw new Error('Neural model download was empty.');
  try { await cache?.put(url, new Response(data)); } catch {}
  return data;
}
async function getRuntime() {
  if (!runtime) {
    const lib = await import(`${MP_BASE}/vision_bundle.mjs`);
    const files = await lib.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
    runtime = {lib, files};
  }
  return runtime;
}
export function currentMode() { return poseTask && gestureTask ? 'auto' : 'off'; }

export async function startAuto(onStatus = () => {}) {
  if (poseTask && gestureTask) return 'Neural pose and gesture networks ready.';
  if (loading) return loading;
  loading = (async () => {
    onStatus('Loading neural pose network…');
    const {lib, files} = await getRuntime();
    const poseBytes = await modelBytes(URLS.pose);
    poseTask = await lib.PoseLandmarker.createFromOptions(files, {
      baseOptions: {modelAssetBuffer: poseBytes.slice(), delegate:'CPU'},
      runningMode:'VIDEO', numPoses:1,
      minPoseDetectionConfidence:.45, minPosePresenceConfidence:.45, minTrackingConfidence:.5
    });
    onStatus('Pose network ready. Loading trained neural gesture recognizer…');
    const gestureBytes = await modelBytes(URLS.gesture);
    gestureTask = await lib.GestureRecognizer.createFromOptions(files, {
      baseOptions: {modelAssetBuffer: gestureBytes.slice(), delegate:'CPU'},
      runningMode:'VIDEO', numHands:2,
      minHandDetectionConfidence:.45, minHandPresenceConfidence:.45, minTrackingConfidence:.5,
      cannedGesturesClassifierOptions: { scoreThreshold:.55 }
    });
    tracks.reset();
    const readyAt = performance.now();
    lastPoseAt = readyAt - CADENCE.pose;
    lastGestureAt = readyAt;
    lastTimestamp = -1;
    lastOutput = {kind:'combined',people:[],hands:[]};
    onStatus('Neural pose + trained gesture networks active.');
    return 'Neural pose and gesture networks ready.';
  })().catch(error => {
    release();
    throw error;
  }).finally(() => { loading = null; });
  return loading;
}
export function release() {
  try { poseTask?.close?.(); } catch {}
  try { gestureTask?.close?.(); } catch {}
  poseTask = gestureTask = null; loading = null;
  tracks.reset(); lastTimestamp = -1; lastPoseAt = lastGestureAt = 0;
  lastOutput = {kind:'combined',people:[],hands:[]};
}
export function process(video, timestamp) {
  if (!poseTask || !gestureTask || video.readyState < 2 || video.currentTime < 0) return lastOutput;
  const t = Math.max(Math.floor(timestamp), lastTimestamp + 1);
  lastTimestamp = t;
  if (t - lastPoseAt >= CADENCE.pose) {
    lastPoseAt = t;
    const result = poseTask.detectForVideo(video, t);
    lastOutput.people = tracks.update(result.landmarks || [], t).map(person => {
      const angles = poseAngles(person.landmarks);
      return {...person, angles, action:estimatePoseAction(person.landmarks, angles),
        movement:person.motionSpeed > .12 ? 'moving' : person.motionSpeed > .035 ? 'small movement' : 'mostly still'};
    });
  }
  if (t - lastGestureAt >= CADENCE.gesture) {
    lastGestureAt = t;
    const result = gestureTask.recognizeForVideo(video, t);
    lastOutput.hands = (result.landmarks || []).map((landmarks, index) => {
      const category = result.gestures?.[index]?.[0];
      return {
        index,
        gesture:category?.categoryName || 'unclassified',
        confidence:category?.score ?? 0,
        handedness:result.handedness?.[index]?.[0]?.categoryName || 'hand',
        landmarks
      };
    });
  }
  return lastOutput;
}
const LINKS = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,29],[29,31],[28,30],[30,32]];
const FINGERS = [[0,1,2,3,4],[0,5,6,7,8],[0,9,10,11,12],[0,13,14,15,16],[0,17,18,19,20]];
export function draw(ctx, out, width, height, mirror = false) {
  if (!out) return;
  const x = p => (mirror ? 1-p.x : p.x) * width, y = p => p.y * height;
  ctx.save(); ctx.lineCap='round'; ctx.lineJoin='round';
  for (const person of out.people || []) {
    const pts = person.landmarks;
    ctx.strokeStyle='#5eead4'; ctx.fillStyle='#f0fdfa'; ctx.lineWidth=Math.max(2,width/360);
    for (const [a,b] of LINKS) if (pts[a] && pts[b] && (pts[a].visibility ?? 1)>.25 && (pts[b].visibility ?? 1)>.25) {
      ctx.beginPath(); ctx.moveTo(x(pts[a]),y(pts[a])); ctx.lineTo(x(pts[b]),y(pts[b])); ctx.stroke();
    }
    pts.forEach(pt=>{if((pt.visibility??1)>.3){ctx.beginPath();ctx.arc(x(pt),y(pt),Math.max(2,width/250),0,Math.PI*2);ctx.fill();}});
    const shoulder=pts[11];
    if(shoulder){ctx.font=`600 ${Math.max(12,width/48)}px system-ui`;ctx.fillText(`P${person.id} · ${person.action}`,x(shoulder),Math.max(15,y(shoulder)-12));}
  }
  for (const hand of out.hands || []) {
    const pts=hand.landmarks; ctx.strokeStyle='#fbbf24';ctx.fillStyle='#fef3c7';ctx.lineWidth=Math.max(1.5,width/500);
    for(const chain of FINGERS){ctx.beginPath();chain.forEach((id,i)=>i?ctx.lineTo(x(pts[id]),y(pts[id])):ctx.moveTo(x(pts[id]),y(pts[id])));ctx.stroke();}
    pts.forEach(pt=>{ctx.beginPath();ctx.arc(x(pt),y(pt),Math.max(1.8,width/320),0,Math.PI*2);ctx.fill();});
    ctx.font=`600 ${Math.max(11,width/55)}px system-ui`;
    ctx.fillText(`${hand.handedness}: ${hand.gesture} ${Math.round(hand.confidence*100)}%`,x(pts[0]),Math.max(12,y(pts[0])-10));
  }
  ctx.restore();
}
export function describe(out) {
  if (!out) return 'Waiting for camera frames…';
  const lines=['Neural networks: Pose Landmarker + trained Gesture Recognizer'];
  for(const p of out.people||[]) {
    const a=p.angles||{};
    lines.push(`PERSON #${p.id} · ${p.action} · ${p.movement}`);
    lines.push(`Elbows ${fmt(a.leftElbow)}/${fmt(a.rightElbow)} · shoulders ${fmt(a.leftShoulder)}/${fmt(a.rightShoulder)} · hips ${fmt(a.leftHip)}/${fmt(a.rightHip)} · knees ${fmt(a.leftKnee)}/${fmt(a.rightKnee)} · ankles ${fmt(a.leftAnkle)}/${fmt(a.rightAnkle)}`);
  }
  for(const h of out.hands||[]) lines.push(`${h.handedness} hand · ${h.gesture} · neural confidence ${Math.round(h.confidence*100)}%`);
  return lines.join('\n') || 'Move into the camera view; neural body and hand tracking will appear automatically.';
}
function fmt(v){return Number.isFinite(v)?Math.round(v)+'°':'—';}
