import test from 'node:test';
import assert from 'node:assert/strict';
import { iou, Tracker } from './tracker.js';
import { Perf } from './perf.js';
import { MODELS, MODES, RESOLUTIONS } from './config.js';

test('IoU is 1 for identical boxes and 0 for disjoint boxes', () => {
  const a = { x: 0, y: 0, w: 10, h: 10 };
  assert.equal(iou(a, { ...a }), 1);
  assert.equal(iou(a, { x: 20, y: 20, w: 10, h: 10 }), 0);
});

test('tracker preserves IDs for overlapping same-class detections', () => {
  const tracker = new Tracker();
  const first = tracker.update([{ label: 'person', score: 0.9, x: 10, y: 10, w: 40, h: 60 }], 1000);
  const id = first[0].id;
  const next = tracker.update([{ label: 'person', score: 0.92, x: 12, y: 11, w: 40, h: 60 }], 1100);
  assert.equal(next[0].id, id);
});

test('tracker expires stale tracks and rejects malformed boxes', () => {
  const tracker = new Tracker(500);
  tracker.update([{ label: 'car', x: 0, y: 0, w: 20, h: 20 }], 1000);
  const result = tracker.update([
    { label: 'car', x: 0, y: 0, w: -1, h: 20 },
    { label: 'car', x: 100, y: 100, w: 20, h: 20 },
  ], 1700);
  assert.equal(result.length, 1);
  assert.notEqual(result[0].id, 1);
});

test('performance pacing respects configured FPS cap', () => {
  const perf = new Perf();
  assert.equal(perf.interval(MODES.low), 1000 / 6);
  assert.equal(perf.interval(MODES.balanced), 1000 / 15);
  assert.equal(perf.interval(MODES.performance), 40);
});

test('hardware presets and model catalog are present and bounded', () => {
  assert.deepEqual(RESOLUTIONS.low, [320, 240]);
  assert.ok(MODELS.length >= 3);
  assert.ok(MODELS.every(model => model.url.startsWith('https://') && model.input <= 448));
});


test('IoU handles zero-area and malformed boxes without producing invalid values', () => {
  assert.equal(iou({ x: 0, y: 0, w: 0, h: 10 }, { x: 0, y: 0, w: 10, h: 10 }), 0);
  assert.equal(Number.isFinite(iou({ x: 0, y: 0, w: -1, h: 10 }, { x: 0, y: 0, w: 10, h: 10 })), true);
});

test('all model entries have valid IDs, URLs and realistic input sizes', () => {
  assert.equal(new Set(MODELS.map(model => model.id)).size, MODELS.length);
  assert.ok(MODELS.every(model => model.id && model.url.startsWith('https://') && model.mb > 0 && model.input > 0));
});

import { taskInfo } from './advanced.js';
test('advanced neural task catalog covers requested auxiliary vision modes', () => {
  assert.deepEqual(Object.keys(taskInfo).sort(), ['classify', 'embed', 'face', 'hands', 'pose', 'segment']);
  assert.ok(Object.values(taskInfo).every(task => task.path.startsWith('https://')));
});
