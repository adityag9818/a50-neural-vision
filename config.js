// Pinned versions. Change MP_VERSION here AND in sw.js together.
export const MP_VERSION = '1.3.0';
export const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;

const HF = 'https://huggingface.co/litert-community/MediaPipe-ObjectDetector-';
const m = (id, name, repo, file, mb, input, delegate, note) =>
  ({ id, name, url: `${HF}${repo}/resolve/main/${file}`, mb, input, delegate, note });

export const MODELS = [
  m('lite0-int8', 'EfficientDet-Lite0 int8', 'EfficientDet-Lite0', 'efficientdet_lite0_int8.tflite', 4.6, 320, 'CPU', 'Recommended start. Smallest download, tuned for CPU.'),
  m('lite0-f16', 'EfficientDet-Lite0 float16', 'EfficientDet-Lite0', 'efficientdet_lite0_float16.tflite', 7.3, 320, 'GPU', 'Try this on the GPU and compare with the benchmark.'),
  m('ssd-f16', 'SSD MobileNetV2 float16', 'SSD-MobileNet-V2', 'ssd_mobilenet_v2_float16.tflite', 5.9, 256, 'GPU', 'Smaller input, generally less accurate.'),
  m('lite2-int8', 'EfficientDet-Lite2 int8', 'EfficientDet-Lite2', 'efficientdet_lite2_int8.tflite', 7.5, 448, 'CPU', 'More accurate and clearly slower.'),
];

export const RESOLUTIONS = { low: [480, 360], mid: [640, 480], high: [1280, 720] };
export const MODES = { low: 6, balanced: 15, performance: 25 };
export const GROUPS = {
  people: ['person'],
  vehicles: ['bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat'],
  animals: ['bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe'],
  furniture: ['chair', 'couch', 'bed', 'dining table', 'bench', 'toilet'],
};
