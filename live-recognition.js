// Live, on-demand MediaPipe tasks. One auxiliary model at a time for 4 GB devices.
import { MP_BASE } from './config.js';
import { PoseTrackManager, poseAngles, estimatePoseAction, classifyHandGesture } from './recognition-core.js';
const URLS = {
  pose:'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task',
  hands:'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task',
  face:'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task',
  segment:'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite'
};
let runtime=null, active=null, mode='off', loading=null, lastTimestamp=-1;
const poseTracks=new PoseTrackManager();
const maskCanvas=document.createElement('canvas');
async function bytes(url) {
  const key='a50-live-models-v1'; let cache;
  try { cache=await caches.open(key); const hit=await cache.match(url); if(hit)return new Uint8Array(await hit.arrayBuffer()); } catch {}
  const res=await fetch(url); if(!res.ok)throw new Error(`Model download failed (HTTP ${res.status})`);
  const data=new Uint8Array(await res.arrayBuffer()); if(!data.length)throw new Error('Model download was empty.');
  try { await cache?.put(url,new Response(data)); } catch {}
  return data;
}
async function getRuntime() {
  if(!runtime) {
    const lib=await import(`${MP_BASE}/vision_bundle.mjs`);
    const files=await lib.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
    runtime={lib,files};
  }
  return runtime;
}
export function release() { try{active?.task?.close?.();}catch{} active=null; loading=null; poseTracks.reset(); lastTimestamp=-1; }
export function currentMode(){return mode;}
export async function setMode(next) {
  if(!['off','pose','hands','face','segment'].includes(next)) throw new Error('Unknown live vision mode');
  mode=next;
  if(next==='off'){release();return 'Live auxiliary vision off.';}
  if(active?.kind===next)return `${next} model ready.`;
  if(loading)return loading;
  release();
  loading=(async()=>{
    const {lib,files}=await getRuntime(), model=await bytes(URLS[next]);
    const baseOptions={modelAssetBuffer:model.slice(),delegate:'CPU'};
    let task;
    if(next==='pose')task=await lib.PoseLandmarker.createFromOptions(files,{baseOptions,runningMode:'VIDEO',numPoses:2,minPoseDetectionConfidence:.5,minPosePresenceConfidence:.5,minTrackingConfidence:.5});
    if(next==='hands')task=await lib.HandLandmarker.createFromOptions(files,{baseOptions,runningMode:'VIDEO',numHands:2,minHandDetectionConfidence:.5,minHandPresenceConfidence:.5,minTrackingConfidence:.5});
    if(next==='face')task=await lib.FaceLandmarker.createFromOptions(files,{baseOptions,runningMode:'VIDEO',numFaces:2,outputFaceBlendshapes:false,outputFacialTransformationMatrixes:false});
    if(next==='segment')task=await lib.ImageSegmenter.createFromOptions(files,{baseOptions,runningMode:'VIDEO',outputCategoryMask:true,outputConfidenceMasks:false});
    active={kind:next,task};
    return `${next} model ready (CPU).`;
  })().finally(()=>{loading=null;});
  return loading;
}
export function process(video, timestamp) {
  if(!active||active.kind!==mode||video.readyState<2)return null;
  const t=Math.max(timestamp,lastTimestamp+1); lastTimestamp=t;
  if(mode==='pose') {
    const r=active.task.detectForVideo(video,t), poses=r.landmarks||[];
    const tracked=poseTracks.update(poses,t);
    return {kind:'pose',people:tracked.map(person=>{
      const angles=poseAngles(person.landmarks);
      return {...person,angles,action:estimatePoseAction(person.landmarks,angles),movement:person.motionSpeed>.12?'moving':person.motionSpeed>.035?'small movement':'mostly still'};
    })};
  }
  if(mode==='hands') {
    const r=active.task.detectForVideo(video,t), hands=r.landmarks||[];
    const labels=hands.map((landmarks,i)=>({index:i,gesture:classifyHandGesture(landmarks),handedness:r.handedness?.[i]?.[0]?.categoryName||'unknown',landmarks}));
    return {kind:'hands',hands:labels};
  }
  if(mode==='face') {
    const r=active.task.detectForVideo(video,t);
    return {kind:'face',faces:r.faceLandmarks||[]};
  }
  if(mode==='segment') {
    const r=active.task.segmentForVideo(video,t);
    const mask=r.categoryMask;
    return {kind:'segment',mask:mask?{width:mask.width,height:mask.height,data:mask.getAsUint8Array()}:null};
  }
  return null;
}
const CONNECTIONS=[[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,29],[29,31],[28,30],[30,32]];
export function draw(ctx,out,w,h,mirror=false) {
  if(!out)return;
  const xOf=p=>(mirror?1-p.x:p.x)*w, yOf=p=>p.y*h;
  if(out.kind==='pose') {
    ctx.save(); ctx.lineWidth=Math.max(1.5,w/420); ctx.strokeStyle='#a78bfa'; ctx.fillStyle='#f0abfc';
    for(const person of out.people) {
      const p=person.landmarks;
      for(const [a,b] of CONNECTIONS) if(p[a]&&p[b]&&(p[a].visibility??1)>.25&&(p[b].visibility??1)>.25) {
        ctx.beginPath();ctx.moveTo(xOf(p[a]),yOf(p[a]));ctx.lineTo(xOf(p[b]),yOf(p[b]));ctx.stroke();
      }
      p.forEach((q,i)=>{if((q.visibility??1)>.35){ctx.beginPath();ctx.arc(xOf(q),yOf(q),Math.max(2,w/260),0,Math.PI*2);ctx.fill();}});
      ctx.fillStyle='#f0abfc';ctx.font=`bold ${Math.max(11,w/55)}px system-ui`;
      const shoulder=p[11]; if(shoulder)ctx.fillText(`P${person.id} · ${person.action}`,xOf(shoulder),Math.max(14,yOf(shoulder)-10));
    }
    ctx.restore();
  } else if(out.kind==='hands') {
    ctx.save();ctx.fillStyle='#fbbf24';ctx.strokeStyle='#fbbf24';ctx.lineWidth=Math.max(1.5,w/500);
    for(const hand of out.hands) {
      const p=hand.landmarks;
      for(let i=0;i<p.length;i++){ctx.beginPath();ctx.arc(xOf(p[i]),yOf(p[i]),Math.max(2,w/320),0,Math.PI*2);ctx.fill();}
      ctx.font=`bold ${Math.max(11,w/55)}px system-ui`;ctx.fillText(`${hand.handedness}: ${hand.gesture}`,xOf(p[0]),yOf(p[0])-12);
    }ctx.restore();
  } else if(out.kind==='face') {
    ctx.save();ctx.fillStyle='#22d3ee';
    for(const face of out.faces) for(let i=0;i<face.length;i+=4){ctx.beginPath();ctx.arc(xOf(face[i]),yOf(face[i]),Math.max(1,w/600),0,Math.PI*2);ctx.fill();}
    ctx.restore();
  } else if(out.kind==='segment'&&out.mask) {
    const {width,height,data}=out.mask; maskCanvas.width=width;maskCanvas.height=height;
    const s=maskCanvas.getContext('2d'), img=s.createImageData(width,height);
    for(let i=0;i<data.length;i++){const person=data[i]>0&&data[i]<5;img.data[i*4]=34;img.data[i*4+1]=211;img.data[i*4+2]=238;img.data[i*4+3]=person?75:0;}
    s.putImageData(img,0,0);ctx.save();ctx.globalAlpha=.55;ctx.drawImage(maskCanvas,0,0,w,h);ctx.restore();
  }
}
export function describe(out) {
  if(!out)return 'Waiting for a camera frame.';
  if(out.kind==='pose')return out.people.map(p=>`Person #${p.id}: ${p.action}; ${p.movement} (landmark speed estimate ${p.motionSpeed.toFixed(2)} normalized frame units/s); joint angles: ${Object.entries(p.angles).map(([k,v])=>`${k} ${v==null?'—':Math.round(v)+'°'}`).join(', ')}`).join('\n')||'No body pose detected.';
  if(out.kind==='hands')return out.hands.map(h=>`${h.handedness} hand: ${h.gesture} (21 landmarks)`).join('\n')||'No hands detected.';
  if(out.kind==='face')return `${out.faces.length} face landmark set(s); facial landmarks only, not identity recognition.`;
  if(out.kind==='segment')if(!out.mask)return 'No segmentation mask returned.'; let personPixels=0; for(const value of out.mask.data) if(value===1)personPixels++; return `Person/background segmentation mask: ${out.mask.width}×${out.mask.height}; person pixels ${personPixels}.`;
  return '';
}
