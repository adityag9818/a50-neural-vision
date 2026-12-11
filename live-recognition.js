// On-device neural inference: Pose Landmarker + Gesture Recognizer + Face Landmarker.
import { MP_BASE } from './config.js';
import { PoseTrackManager, poseAngles, estimatePoseAction } from './recognition-core.js';

const URLS = {
  pose: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task',
  gesture: 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
  face: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
};
let runtime = null, poseTask = null, gestureTask = null, faceTask = null, loading = null;
let lastPoseAt = 0, lastGestureAt = 0, lastFaceAt = 0, lastTimestamp = -1;
let lastOutput = {kind:'combined',people:[],hands:[],faces:[]};
const tracks = new PoseTrackManager(1600);
// Stagger inference to limit CPU load and heat on 4 GB Android phones.
const CADENCE = { pose: 220, gesture: 420, face: 700 };
const cacheName = 'a50-live-models-v4';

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
  if (poseTask && gestureTask) return 'Body, hand, gesture and face landmark pipeline ready.';
  if (loading) return loading;
  loading = (async () => {
    const {lib, files} = await getRuntime();
    onStatus('Loading neural body-pose network…');
    const poseBytes = await modelBytes(URLS.pose);
    poseTask = await lib.PoseLandmarker.createFromOptions(files, {
      baseOptions: {modelAssetBuffer: poseBytes.slice(), delegate:'CPU'},
      runningMode:'VIDEO', numPoses:1,
      minPoseDetectionConfidence:.45, minPosePresenceConfidence:.45, minTrackingConfidence:.5
    });

    onStatus('Body tracking ready. Loading trained hand and gesture recognizer…');
    const gestureBytes = await modelBytes(URLS.gesture);
    gestureTask = await lib.GestureRecognizer.createFromOptions(files, {
      baseOptions: {modelAssetBuffer: gestureBytes.slice(), delegate:'CPU'},
      runningMode:'VIDEO', numHands:2,
      minHandDetectionConfidence:.45, minHandPresenceConfidence:.45, minTrackingConfidence:.5,
      cannedGesturesClassifierOptions: { scoreThreshold:.55 }
    });

    // Face landmarks are an additional model. If it cannot load, body and hand
    // tracking remain available instead of failing the entire live session.
    try {
      onStatus('Body and hand tracking ready. Loading face landmark network…');
      const faceBytes = await modelBytes(URLS.face);
      faceTask = await lib.FaceLandmarker.createFromOptions(files, {
        baseOptions: {modelAssetBuffer: faceBytes.slice(), delegate:'CPU'},
        runningMode:'VIDEO', numFaces:1,
        minFaceDetectionConfidence:.45, minFacePresenceConfidence:.45,
        minTrackingConfidence:.5, outputFaceBlendshapes:false,
        outputFacialTransformationMatrixes:false
      });
    } catch (error) {
      faceTask = null;
      console.warn('Face landmark model unavailable; continuing with body and hands.', error);
      onStatus('Body + hand + gesture active. Face landmarks unavailable; check connection and retry.');
    }

    tracks.reset();
    const readyAt = performance.now();
    lastPoseAt = readyAt - CADENCE.pose;
    lastGestureAt = readyAt;
    lastFaceAt = readyAt;
    lastTimestamp = -1;
    lastOutput = {kind:'combined',people:[],hands:[],faces:[]};
    if (faceTask) onStatus('Body + hand + gesture + face landmarks active on this phone.');
    return faceTask ? 'Body + hand + gesture + face landmarks active on this phone.' : 'Body + hand + gesture active; face landmarks could not load.';
  })().catch(error => {
    release();
    throw error;
  }).finally(() => { loading = null; });
  return loading;
}
export function release() {
  try { poseTask?.close?.(); } catch {}
  try { gestureTask?.close?.(); } catch {}
  try { faceTask?.close?.(); } catch {}
  poseTask = gestureTask = faceTask = null; loading = null;
  tracks.reset(); lastTimestamp = -1; lastPoseAt = lastGestureAt = lastFaceAt = 0;
  lastOutput = {kind:'combined',people:[],hands:[],faces:[]};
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
  if (faceTask && t - lastFaceAt >= CADENCE.face) {
    lastFaceAt = t;
    const result = faceTask.detectForVideo(video, t);
    lastOutput.faces = (result.faceLandmarks || []).map((landmarks, index) => ({index, landmarks}));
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
  // Draw a lightweight sample of face landmarks to keep the A50 rendering workload low.
  for (const face of out.faces || []) {
    const pts = face.landmarks;
    ctx.fillStyle = '#f472b6';
    for (let i=0; i<pts.length; i+=6) {
      const pt=pts[i]; ctx.beginPath(); ctx.arc(x(pt),y(pt),Math.max(1.2,width/600),0,Math.PI*2); ctx.fill();
    }
    const anchor=pts[10];
    if(anchor){ctx.fillStyle='#fbcfe8';ctx.font=`600 ${Math.max(10,width/58)}px system-ui`;ctx.fillText('FACE LANDMARKS',x(anchor),Math.max(12,y(anchor)-12));}
  }
  ctx.restore();
}
export function describe(out) {
  if (!out) return 'Waiting for camera frames…';
  const lines=['Neural networks: Pose Landmarker + Gesture Recognizer + Face Landmarker'];
  for(const p of out.people||[]) {
    const a=p.angles||{};
    lines.push(`PERSON #${p.id} · ${p.action} · ${p.movement}`);
    lines.push(`Elbows ${fmt(a.leftElbow)}/${fmt(a.rightElbow)} · shoulders ${fmt(a.leftShoulder)}/${fmt(a.rightShoulder)} · hips ${fmt(a.leftHip)}/${fmt(a.rightHip)} · knees ${fmt(a.leftKnee)}/${fmt(a.rightKnee)} · ankles ${fmt(a.leftAnkle)}/${fmt(a.rightAnkle)}`);
  }
  for(const h of out.hands||[]) lines.push(`${h.handedness} hand · ${h.gesture} · neural confidence ${Math.round(h.confidence*100)}%`);
  lines.push(`Faces tracked: ${(out.faces||[]).length}${faceTask ? ' (face landmark model active)' : ' (face model unavailable)'}`);
  return lines.join('\n');
}
function fmt(v){return Number.isFinite(v)?Math.round(v)+'°':'—';}
