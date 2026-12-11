// On-demand advanced vision tasks. Only one auxiliary model is retained at a time.
import { MP_BASE } from './config.js';
let runtime;
let active = null;
const AUX_CACHE = 'a50-aux-models-v1';
async function modelBytes(url) {
  let cache; try { cache = await caches.open(AUX_CACHE); const hit = await cache.match(url); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch {}
  const response = await fetch(url); if (!response.ok) throw new Error(`Auxiliary model download failed (HTTP ${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer()); if (!bytes.length) throw new Error('Downloaded model is empty.');
  try { await cache?.put(url, new Response(bytes)); } catch (e) { console.warn('Auxiliary model cache unavailable', e); }
  return bytes;
}
export async function clearAuxCache() { try { await caches.delete(AUX_CACHE); } catch {} }
const TASKS = {
  face: { name: 'Face landmarks (no identity)', path: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task' },
  hands: { name: 'Hand landmarks', path: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task' },
  pose: { name: 'Pose landmarks', path: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task' },
  segment: { name: 'Image segmentation', path: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite' },
  classify: { name: 'Image classification', path: 'https://storage.googleapis.com/mediapipe-models/image_classifier/efficientnet_lite0/float32/1/efficientnet_lite0.tflite' },
  embed: { name: 'Semantic image embeddings', path: 'https://storage.googleapis.com/mediapipe-models/image_embedder/mobilenet_v3_small/float32/1/mobilenet_v3_small.tflite' }
};
async function getRuntime() {
  if (!runtime) {
    const lib = await import(`${MP_BASE}/vision_bundle.mjs`);
    const files = await lib.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
    runtime = { lib, files };
  }
  return runtime;
}
export function releaseAux() { try { active?.close?.(); } catch {} active = null; }
async function taskFor(kind) {
  if (!TASKS[kind]) throw new Error('Unknown vision task');
  if (active?.kind === kind) return active.task;
  releaseAux();
  const { lib, files } = await getRuntime();
  const bytes = await modelBytes(TASKS[kind].path);
  const baseOptions = { modelAssetBuffer: bytes.slice(), delegate: 'CPU' };
  let task;
  if (kind === 'face') task = await lib.FaceLandmarker.createFromOptions(files, { baseOptions, runningMode: 'IMAGE', numFaces: 3, outputFaceBlendshapes: false, outputFacialTransformationMatrixes: false });
  if (kind === 'hands') task = await lib.HandLandmarker.createFromOptions(files, { baseOptions, runningMode: 'IMAGE', numHands: 2 });
  if (kind === 'pose') task = await lib.PoseLandmarker.createFromOptions(files, { baseOptions, runningMode: 'IMAGE', numPoses: 2 });
  if (kind === 'segment') task = await lib.ImageSegmenter.createFromOptions(files, { baseOptions, runningMode: 'IMAGE', outputCategoryMask: true, outputConfidenceMasks: false });
  if (kind === 'classify') task = await lib.ImageClassifier.createFromOptions(files, { baseOptions, runningMode: 'IMAGE', maxResults: 5 });
  if (kind === 'embed') task = await lib.ImageEmbedder.createFromOptions(files, { baseOptions, runningMode: 'IMAGE', l2Normalize: true, quantize: false });
  active = { kind, task };
  return task;
}
export async function analyze(kind, image) {
  if (kind === 'ocr') return ocr(image);
  const task = await taskFor(kind);
  if (kind === 'face') return { kind, result: task.detect(image) };
  if (kind === 'hands') return { kind, result: task.detect(image) };
  if (kind === 'pose') return { kind, result: task.detect(image) };
  if (kind === 'segment') return { kind, result: task.segment(image) };
  if (kind === 'classify') return { kind, result: task.classify(image) };
  if (kind === 'embed') return { kind, result: task.embed(image) };
}

export async function compareSemanticImages(imageA, imageB) {
  const task = await taskFor('embed');
  const a = task.embed(imageA).embeddings?.[0];
  const b = task.embed(imageB).embeddings?.[0];
  if (!a || !b) throw new Error('The image embedder did not return both feature vectors.');
  const similarity = runtime.lib.ImageEmbedder.cosineSimilarity(a, b);
  return Math.max(-1, Math.min(1, similarity));
}
async function ocr(image) {
  if (!window.Tesseract) await new Promise((resolve, reject) => {
    const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = resolve; s.onerror = () => reject(new Error('OCR library download failed; connect to the internet once.')); document.head.append(s);
  });
  const worker = await window.Tesseract.createWorker('eng', 1, { logger: () => {} });
  try { const { data } = await worker.recognize(image); return { kind: 'ocr', text: data.text, confidence: data.confidence }; }
  finally { await worker.terminate(); }
}
export const taskInfo = TASKS;
