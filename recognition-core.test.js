import test from 'node:test';
import assert from 'node:assert/strict';
import { jointAngle, jointAngle3D, poseAngles, poseAngles3D, classifyHandGesture, PoseTrackManager } from './recognition-core.js';

test('joint angle computes a right angle and rejects missing landmarks', () => {
  assert.equal(Math.round(jointAngle({x:1,y:0},{x:0,y:0},{x:0,y:1})), 90);
  assert.equal(jointAngle(null,{x:0,y:0},{x:1,y:1}), null);
});

test('3D joint angle computes a right angle and rejects missing depth', () => {
  assert.equal(Math.round(jointAngle3D({x:1,y:0,z:0},{x:0,y:0,z:0},{x:0,y:1,z:0})),90);
  assert.equal(jointAngle3D({x:1,y:0},{x:0,y:0,z:0},{x:0,y:1,z:0}),null);
});

test('pose angle output contains left and right limb joints', () => {
  const p=Array.from({length:33},(_,i)=>({x:i/100,y:i/100,visibility:1}));
  const result=poseAngles(p);
  assert.ok('leftElbow' in result && 'rightKnee' in result && 'leftAnkle' in result);
  const world=p.map(q=>({...q,z:0}));
  const result3d=poseAngles3D(world);
  assert.ok('leftElbow' in result3d && 'rightKnee' in result3d && 'leftAnkle' in result3d);
});

test('hand gesture classifier detects a synthetic open palm and fist', () => {
  const hand=Array.from({length:21},()=>({x:0,y:0}));
  for (const [tip,pip,x] of [[8,6,-.2],[12,10,-.1],[16,14,.1],[20,18,.2]]) {
    hand[pip]={x,y:.55}; hand[tip]={x,y:1};
  }
  hand[2]={x:-.3,y:.1}; hand[3]={x:-.5,y:.2}; hand[4]={x:-.8,y:.35};
  assert.equal(classifyHandGesture(hand),'open palm');
  for (const [tip,pip] of [[8,6],[12,10],[16,14],[20,18]]) {
    hand[pip]={x:0,y:.5}; hand[tip]={x:0,y:.2};
  }
  hand[2]={x:.1,y:.1}; hand[3]={x:.12,y:.1}; hand[4]={x:.15,y:.1};
  assert.equal(classifyHandGesture(hand),'fist');
});

test('pose tracker retains IDs and reports landmark movement', () => {
  const tracker=new PoseTrackManager();
  const first=Array.from({length:33},(_,i)=>({x:.3+(i%3)*.001,y:.3+(i%5)*.001,visibility:1}));
  const a=tracker.update([first],1000)[0];
  const second=first.map(p=>({...p,x:p.x+.02}));
  const b=tracker.update([second],1100)[0];
  assert.equal(a.id,b.id);
  assert.ok(b.motionSpeed>0);
});
