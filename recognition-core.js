// Lightweight geometry and temporal heuristics. These are estimates, not a trained action classifier.
const visible = p => p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.visibility == null || p.visibility >= 0.25);
export function jointAngle(a, b, c) {
  if (![a,b,c].every(visible)) return null;
  const v1 = [a.x-b.x, a.y-b.y], v2 = [c.x-b.x, c.y-b.y];
  const n1 = Math.hypot(...v1), n2 = Math.hypot(...v2);
  if (!n1 || !n2) return null;
  const dot = (v1[0]*v2[0] + v1[1]*v2[1]) / (n1*n2);
  return Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
}
export function poseAngles(p) {
  if (!p || p.length < 29) return {};
  const pairs = {
    leftElbow:[11,13,15], rightElbow:[12,14,16],
    leftShoulder:[13,11,23], rightShoulder:[14,12,24],
    leftHip:[11,23,25], rightHip:[12,24,26],
    leftKnee:[23,25,27], rightKnee:[24,26,28],
    leftAnkle:[25,27,31], rightAnkle:[26,28,32]
  };
  return Object.fromEntries(Object.entries(pairs).map(([k, ids]) => [k, jointAngle(...ids.map(i=>p[i]))]));
}
export function jointAngle3D(a,b,c) {
  if (![a,b,c].every(p => visible(p) && Number.isFinite(p.z))) return null;
  const u=[a.x-b.x,a.y-b.y,a.z-b.z], v=[c.x-b.x,c.y-b.y,c.z-b.z];
  const nu=Math.hypot(...u), nv=Math.hypot(...v);
  if (!nu || !nv) return null;
  const dot=(u[0]*v[0]+u[1]*v[1]+u[2]*v[2])/(nu*nv);
  return Math.acos(Math.max(-1,Math.min(1,dot)))*180/Math.PI;
}
export function poseAngles3D(p) {
  if (!p || p.length < 29) return {};
  const pairs={leftElbow:[11,13,15],rightElbow:[12,14,16],leftShoulder:[13,11,23],rightShoulder:[14,12,24],leftHip:[11,23,25],rightHip:[12,24,26],leftKnee:[23,25,27],rightKnee:[24,26,28],leftAnkle:[25,27,31],rightAnkle:[26,28,32]};
  return Object.fromEntries(Object.entries(pairs).map(([k,ids])=>[k,jointAngle3D(...ids.map(i=>p[i]))]));
}
export function classifyHandGesture(p) {
  if (!p || p.length < 21) return 'unknown';
  const dist = (a,b) => Math.hypot(p[a].x-p[b].x, p[a].y-p[b].y);
  const fingers = [[8,6],[12,10],[16,14],[20,18]].map(([tip,pip]) => dist(0,tip) > dist(0,pip)*1.12);
  const thumb = dist(0,4) > dist(0,2)*1.18;
  const count = fingers.filter(Boolean).length + Number(thumb);
  if (count >= 4) return 'open palm';
  if (count <= 1 && !fingers[0]) return 'fist';
  if (fingers[0] && !fingers[1] && !fingers[2] && !fingers[3]) return 'pointing';
  if (fingers[0] && fingers[1] && !fingers[2] && !fingers[3]) return 'two fingers';
  return `${count} fingers extended`;
}
export function estimatePoseAction(p, angles = poseAngles(p)) {
  if (!p || p.length < 29) return 'uncertain';
  const wristRaised = (p[15]?.y < p[11]?.y - 0.06) || (p[16]?.y < p[12]?.y - 0.06);
  const knees = [angles.leftKnee, angles.rightKnee].filter(Number.isFinite);
  const hips = [angles.leftHip, angles.rightHip].filter(Number.isFinite);
  if (wristRaised) return 'arms raised';
  if (knees.length && knees.some(a => a < 125) && hips.some(a => a < 125)) return 'possibly seated / crouching';
  if (knees.length && knees.every(a => a > 150)) return 'standing-like pose';
  return 'pose observed; action uncertain';
}
export class PoseTrackManager {
  constructor(maxAgeMs=1200) { this.maxAgeMs=maxAgeMs; this.nextId=1; this.tracks=[]; }
  update(poses, now) {
    this.tracks = this.tracks.filter(t => now-t.seen <= this.maxAgeMs);
    const centers = poses.map(p => {
      const valid = p.filter(visible);
      return valid.length ? {x:valid.reduce((s,q)=>s+q.x,0)/valid.length,y:valid.reduce((s,q)=>s+q.y,0)/valid.length} : {x:0,y:0};
    });
    const pairs=[];
    centers.forEach((c,i)=>this.tracks.forEach(t=>{
      const d=Math.hypot(c.x-t.x,c.y-t.y);
      if (d < 0.22) pairs.push({d,i,t});
    }));
    pairs.sort((a,b)=>a.d-b.d);
    const usedPoses=new Set(), usedTracks=new Set(), output=[];
    for (const pair of pairs) {
      if (usedPoses.has(pair.i)||usedTracks.has(pair.t)) continue;
      usedPoses.add(pair.i); usedTracks.add(pair.t);
      const dt=Math.max(1,now-pair.t.seen)/1000;
      const previous=pair.t.landmarks||[];
      const deltas=poses[pair.i].map((p,j)=>visible(p)&&visible(previous[j])?Math.hypot(p.x-previous[j].x,p.y-previous[j].y):null).filter(Number.isFinite);
      const motionSpeed=deltas.length?deltas.reduce((a,b)=>a+b,0)/deltas.length/dt:0;
      Object.assign(pair.t, centers[pair.i], {seen:now, landmarks:poses[pair.i],motionSpeed});
      output[pair.i]={id:pair.t.id,landmarks:poses[pair.i],motionSpeed};
    }
    poses.forEach((landmarks,i)=>{
      if (usedPoses.has(i)) return;
      const c=centers[i], t={id:this.nextId++,...c,seen:now,landmarks,motionSpeed:0};
      this.tracks.push(t); output[i]={id:t.id,landmarks,motionSpeed:0};
    });
    return output;
  }
  reset(){this.nextId=1;this.tracks=[];}
}
