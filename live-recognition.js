// Unified on-device human perception pipeline.
// Primary: MediaPipe Holistic Landmarker (face + pose + both hands).
// Fallback: the earlier Pose + Gesture + Face tasks if Holistic cannot initialize.
import { MP_BASE } from './config.js';
import { PoseTrackManager, poseAngles, poseAngles3D, estimatePoseAction, classifyHandGesture } from './recognition-core.js';

const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/1/holistic_landmarker.task';
const MODEL_SHA256 = 'e2dab61191e2dcd0a15f943d8e3ed1dce13c82dfa597b9dd39f562975a50c3f8';
const FALLBACK_URLS = {
  pose: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task',
  gesture: 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
  face: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
};
let runtime = null, holisticTask = null, poseTask = null, gestureTask = null, faceTask = null, loading = null;
let lastTimestamp = -1, lastFallbackPoseAt = 0, lastFallbackGestureAt = 0, lastFallbackFaceAt = 0;
let lastOutput = {kind:'holistic',people:[],hands:[],faces:[]};
const tracks = new PoseTrackManager(1600);
const MODEL_CACHE = 'a50-holistic-models-v5';
const FALLBACK_CADENCE = {pose:240, gesture:420, face:700};

async function modelBytes(url, expectedSha256 = null) {
  let cache;
  try { cache = await caches.open(MODEL_CACHE); } catch {}
  const valid = async response => {
    if (!response) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length) return null;
    if (expectedSha256 && globalThis.crypto?.subtle) {
      const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
      const hex = [...digest].map(v => v.toString(16).padStart(2,'0')).join('');
      if (hex !== expectedSha256) return null;
    }
    return bytes;
  };
  try {
    const hit = await cache?.match(url);
    const bytes = await valid(hit);
    if (bytes) return bytes;
    if (hit) await cache.delete(url);
  } catch {}
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Model download failed (HTTP ${response.status})`);
  const bytes = await valid(response.clone());
  if (!bytes) throw new Error('Model file failed integrity validation or was empty.');
  try { await cache?.put(url, response.clone()); } catch {}
  return bytes;
}
async function getRuntime() {
  if (!runtime) {
    const lib = await import(`${MP_BASE}/vision_bundle.mjs`);
    const files = await lib.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
    runtime = {lib, files};
  }
  return runtime;
}
export function currentMode() { return !!(holisticTask || (poseTask && gestureTask)); }

export async function startAuto(onStatus = () => {}) {
  if (currentMode()) return 'Unified human landmark pipeline ready.';
  if (loading) return loading;
  loading = (async () => {
    const {lib, files} = await getRuntime();
    onStatus('Loading unified Holistic model (face + body + hands)…');
    try {
      const bytes = await modelBytes(MODEL_URL, MODEL_SHA256);
      // Prefer GPU on capable browsers; retry on CPU if WebGL delegate setup fails.
      let task, delegateUsed = 'GPU';
      try {
        task = await lib.HolisticLandmarker.createFromOptions(files, {
          baseOptions:{modelAssetBuffer:bytes.slice(),delegate:'GPU'},
          runningMode:'VIDEO',
          minFaceDetectionConfidence:.45,
          minFacePresenceConfidence:.45,
          minPoseDetectionConfidence:.45,
          minPosePresenceConfidence:.45,
          minHandLandmarksConfidence:.45,
          minTrackingConfidence:.5,
          outputFaceBlendshapes:false,
          outputPoseSegmentationMasks:false
        });
      } catch (gpuError) {
        console.warn('Holistic GPU initialization failed; trying CPU.', gpuError);
        delegateUsed = 'CPU';
        task = await lib.HolisticLandmarker.createFromOptions(files, {
          baseOptions:{modelAssetBuffer:bytes.slice(),delegate:'CPU'},
          runningMode:'VIDEO',
          minFaceDetectionConfidence:.45,
          minFacePresenceConfidence:.45,
          minPoseDetectionConfidence:.45,
          minPosePresenceConfidence:.45,
          minHandLandmarksConfidence:.45,
          minTrackingConfidence:.5,
          outputFaceBlendshapes:false,
          outputPoseSegmentationMasks:false
        });
      }
      holisticTask = task;
      tracks.reset(); lastTimestamp = -1;
      lastOutput = {kind:'holistic',delegate:delegateUsed,people:[],hands:[],faces:[]};
      onStatus(`Unified Holistic model active · ${delegateUsed} · face, pose and hands`);
      return `Unified Holistic model active on ${delegateUsed}.`;
    } catch (holisticError) {
      console.warn('Holistic model unavailable; activating compatible fallback tasks.', holisticError);
      onStatus('Holistic model unavailable. Loading separate fallback models…');
      await startFallback(lib, files, onStatus);
      return 'Fallback body + hand + face landmark models active.';
    }
  })().catch(error => {
    release();
    throw error;
  }).finally(() => { loading = null; });
  return loading;
}

async function startFallback(lib, files, onStatus) {
  const poseBytes = await modelBytes(FALLBACK_URLS.pose);
  poseTask = await lib.PoseLandmarker.createFromOptions(files,{
    baseOptions:{modelAssetBuffer:poseBytes.slice(),delegate:'CPU'},
    runningMode:'VIDEO',numPoses:1,
    minPoseDetectionConfidence:.45,minPosePresenceConfidence:.45,minTrackingConfidence:.5
  });
  onStatus('Fallback body model ready. Loading gesture model…');
  const gestureBytes = await modelBytes(FALLBACK_URLS.gesture);
  gestureTask = await lib.GestureRecognizer.createFromOptions(files,{
    baseOptions:{modelAssetBuffer:gestureBytes.slice(),delegate:'CPU'},
    runningMode:'VIDEO',numHands:2,
    minHandDetectionConfidence:.45,minHandPresenceConfidence:.45,minTrackingConfidence:.5,
    cannedGesturesClassifierOptions:{scoreThreshold:.55}
  });
  try {
    onStatus('Loading fallback face landmarks…');
    const faceBytes = await modelBytes(FALLBACK_URLS.face);
    faceTask = await lib.FaceLandmarker.createFromOptions(files,{
      baseOptions:{modelAssetBuffer:faceBytes.slice(),delegate:'CPU'},
      runningMode:'VIDEO',numFaces:1,
      minFaceDetectionConfidence:.45,minFacePresenceConfidence:.45,minTrackingConfidence:.5
    });
  } catch (error) {
    faceTask = null;
    console.warn('Fallback face model unavailable.',error);
  }
  tracks.reset(); lastTimestamp=-1;
  const now=performance.now();
  lastFallbackPoseAt=now-FALLBACK_CADENCE.pose;
  lastFallbackGestureAt=now;
  lastFallbackFaceAt=now;
  lastOutput={kind:'fallback',people:[],hands:[],faces:[]};
  onStatus('Fallback pose + gesture + face pipeline active.');
}

export function release() {
  for (const task of [holisticTask,poseTask,gestureTask,faceTask]) {
    try { task?.close?.(); } catch {}
  }
  holisticTask=poseTask=gestureTask=faceTask=null;
  loading=null; tracks.reset(); lastTimestamp=-1;
  lastFallbackPoseAt=lastFallbackGestureAt=lastFallbackFaceAt=0;
  lastOutput={kind:'holistic',people:[],hands:[],faces:[]};
}

export function process(video,timestamp) {
  if (video.readyState<2 || video.currentTime<0 || !currentMode()) return lastOutput;
  const t=Math.max(Math.floor(timestamp),lastTimestamp+1);
  lastTimestamp=t;
  if (holisticTask) {
    const result=holisticTask.detectForVideo(video,t);
    const poses=result.poseLandmarks||[];
    lastOutput.people=tracks.update(poses,t).map((person,index)=>{
      const world=result.poseWorldLandmarks?.[index]||[];
      const worldAngles=poseAngles3D(world);
      const angles=Object.values(worldAngles).some(Number.isFinite)?worldAngles:poseAngles(person.landmarks);
      return {...person,worldLandmarks:world,angles,angleSpace:Object.values(worldAngles).some(Number.isFinite)?'3D world':'2D image',action:estimatePoseAction(person.landmarks,angles),
        movement:person.motionSpeed>.12?'moving':person.motionSpeed>.035?'small movement':'mostly still'};
    });
    const hands=[];
    for (const [side,collection] of [['left',result.leftHandLandmarks||[]],['right',result.rightHandLandmarks||[]]]) {
      collection.forEach((landmarks,index)=>hands.push({
        index,handedness:side,gesture:classifyHandGesture(landmarks),confidence:null,landmarks,
        worldLandmarks:(side==='left'?result.leftHandWorldLandmarks:result.rightHandWorldLandmarks)?.[index]||[]
      }));
    }
    lastOutput.hands=hands;
    lastOutput.faces=(result.faceLandmarks||[]).map((landmarks,index)=>({index,landmarks}));
    lastOutput.kind='holistic';
    return lastOutput;
  }

  if (t-lastFallbackPoseAt>=FALLBACK_CADENCE.pose) {
    lastFallbackPoseAt=t;
    const result=poseTask.detectForVideo(video,t);
    lastOutput.people=tracks.update(result.landmarks||[],t).map(person=>{
      const angles=poseAngles(person.landmarks);
      return {...person,angles,action:estimatePoseAction(person.landmarks,angles),
        movement:person.motionSpeed>.12?'moving':person.motionSpeed>.035?'small movement':'mostly still'};
    });
  }
  if (t-lastFallbackGestureAt>=FALLBACK_CADENCE.gesture) {
    lastFallbackGestureAt=t;
    const result=gestureTask.recognizeForVideo(video,t);
    lastOutput.hands=(result.landmarks||[]).map((landmarks,index)=>{
      const category=result.gestures?.[index]?.[0];
      return {index,gesture:category?.categoryName||'unclassified',confidence:category?.score??0,
        handedness:result.handedness?.[index]?.[0]?.categoryName||'hand',landmarks};
    });
  }
  if (faceTask&&t-lastFallbackFaceAt>=FALLBACK_CADENCE.face) {
    lastFallbackFaceAt=t;
    const result=faceTask.detectForVideo(video,t);
    lastOutput.faces=(result.faceLandmarks||[]).map((landmarks,index)=>({index,landmarks}));
  }
  return lastOutput;
}

const POSE_LINKS=[[0,1],[1,2],[2,3],[3,7],[0,4],[4,5],[5,6],[6,8],[9,10],[11,12],[11,13],[13,15],[15,17],[15,19],[15,21],[17,19],[12,14],[14,16],[16,18],[16,20],[16,22],[18,20],[11,23],[12,24],[23,24],[23,25],[24,26],[25,27],[26,28],[27,29],[28,30],[29,31],[30,32],[27,31],[28,32]];
const FINGERS=[[0,1,2,3,4],[0,5,6,7,8],[0,9,10,11,12],[0,13,14,15,16],[0,17,18,19,20]];
export function draw(ctx,out,width,height,mirror=false) {
  if(!out)return;
  const x=p=>(mirror?1-p.x:p.x)*width,y=p=>p.y*height;
  ctx.save();ctx.lineCap='round';ctx.lineJoin='round';
  for(const person of out.people||[]){
    const pts=person.landmarks;ctx.strokeStyle='#5eead4';ctx.fillStyle='#f0fdfa';ctx.lineWidth=Math.max(2,width/360);
    for(const [a,b] of POSE_LINKS)if(pts[a]&&pts[b]&&(pts[a].visibility??1)>.25&&(pts[b].visibility??1)>.25){
      ctx.beginPath();ctx.moveTo(x(pts[a]),y(pts[a]));ctx.lineTo(x(pts[b]),y(pts[b]));ctx.stroke();
    }
    pts.forEach(pt=>{if((pt.visibility??1)>.3){ctx.beginPath();ctx.arc(x(pt),y(pt),Math.max(2,width/250),0,Math.PI*2);ctx.fill();}});
    const anchor=pts[11];if(anchor){ctx.font=`600 ${Math.max(12,width/48)}px system-ui`;ctx.fillText(`P${person.id} · ${person.action}`,x(anchor),Math.max(15,y(anchor)-12));}
  }
  for(const hand of out.hands||[]){
    const pts=hand.landmarks;ctx.strokeStyle=hand.handedness==='left'?'#fbbf24':'#fb923c';ctx.fillStyle='#fef3c7';ctx.lineWidth=Math.max(1.5,width/500);
    for(const chain of FINGERS){ctx.beginPath();chain.forEach((id,i)=>i?ctx.lineTo(x(pts[id]),y(pts[id])):ctx.moveTo(x(pts[id]),y(pts[id])));ctx.stroke();}
    pts.forEach(pt=>{ctx.beginPath();ctx.arc(x(pt),y(pt),Math.max(1.8,width/320),0,Math.PI*2);ctx.fill();});
    ctx.font=`600 ${Math.max(11,width/55)}px system-ui`;
    ctx.fillText(`${hand.handedness}: ${hand.gesture}${Number.isFinite(hand.confidence)?' '+Math.round(hand.confidence*100)+'%':''}`,x(pts[0]),Math.max(12,y(pts[0])-10));
  }
  for(const face of out.faces||[]){
    const pts=face.landmarks;ctx.fillStyle='#f472b6';
    for(let i=0;i<pts.length;i+=4){const pt=pts[i];ctx.beginPath();ctx.arc(x(pt),y(pt),Math.max(1.2,width/600),0,Math.PI*2);ctx.fill();}
    const anchor=pts[10];if(anchor){ctx.fillStyle='#fbcfe8';ctx.font=`600 ${Math.max(10,width/58)}px system-ui`;ctx.fillText('FACE LANDMARKS',x(anchor),Math.max(12,y(anchor)-12));}
  }
  ctx.restore();
}

export function describe(out) {
  if(!out)return 'Waiting for camera frames…';
  const lines=[out.kind==='holistic'?'Unified MediaPipe Holistic model':'MediaPipe fallback tasks'];
  for(const p of out.people||[]){
    const a=p.angles||{};
    lines.push(`PERSON #${p.id} · ${p.action} · ${p.movement}`);
    lines.push(`Joint angles (${p.angleSpace||'2D image'}): elbows ${fmt(a.leftElbow)}/${fmt(a.rightElbow)} · shoulders ${fmt(a.leftShoulder)}/${fmt(a.rightShoulder)} · hips ${fmt(a.leftHip)}/${fmt(a.rightHip)} · knees ${fmt(a.leftKnee)}/${fmt(a.rightKnee)} · ankles ${fmt(a.leftAnkle)}/${fmt(a.rightAnkle)}`);
  }
  for(const h of out.hands||[])lines.push(`${h.handedness} hand · ${h.gesture}${Number.isFinite(h.confidence)?' · neural confidence '+Math.round(h.confidence*100)+'%':' · geometric estimate'}`);
  lines.push(`Faces tracked: ${(out.faces||[]).length}`);
  lines.push('Landmarks estimate visible surface geometry; they do not detect internal bones.');
  return lines.join('\n');
}
function fmt(v){return Number.isFinite(v)?Math.round(v)+'°':'—';}
