# Open-source notices — A50 Neural Vision 3.1

This project integrates open-source runtimes and pretrained model assets. It does not vendor the upstream repositories wholesale. The project calls documented APIs and downloads selected model files at runtime.

## MediaPipe Tasks Vision

- Upstream project: https://github.com/google-ai-edge/mediapipe
- Licence: Apache License 2.0
- Used for: object detection, face/hand/pose landmarks, Holistic Landmarker, image segmentation, image classification, image embeddings and gesture recognition fallback.
- Runtime: @mediapipe/tasks-vision, pinned in config.js.
- Official documentation: https://developers.google.com/edge/mediapipe/solutions/vision

## MediaPipe Holistic Landmarker model

- Model URL: https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/1/holistic_landmarker.task
- Model size: approximately 13.68 MB.
- SHA-256: e2dab61191e2dcd0a15f943d8e3ed1dce13c82dfa597b9dd39f562975a50c3f8
- Model repository/provenance: https://huggingface.co/litert-community/MediaPipe-HolisticLandmarker
- Licence indicated by model card: Apache-2.0.
- The app verifies this digest before caching when Web Crypto is available.

## MediaPipe Image Embedder model

- Model URL: https://storage.googleapis.com/mediapipe-models/image_embedder/mobilenet_v3_small/float32/1/mobilenet_v3_small.tflite
- Used for: optional local semantic feature-vector comparison of two selected images.
- API documentation: https://developers.google.com/edge/mediapipe/solutions/vision/image_embedder
- Check the upstream model card and licence before redistributing the model binary.

## Tesseract.js

- Upstream project: https://github.com/naptha/tesseract.js
- Used for: on-demand English OCR.
- Loaded from CDN only when OCR is requested. Follow the licence and notices in the exact version served by the CDN.

## Reference projects evaluated

These projects are not loaded as extra runtimes in the current A50 build. They are documented here as possible future adapters, not claimed as integrated features.

- TensorFlow.js models: https://github.com/tensorflow/tfjs-models — Apache-2.0.
- OpenCV: https://github.com/opencv/opencv — Apache-2.0 for current releases.
- ONNX Runtime: https://github.com/microsoft/onnxruntime — MIT.
- Transformers.js: https://github.com/huggingface/transformers.js — Apache-2.0.

Avoid bundling multiple overlapping inference engines without a specific feature requirement and a measured memory/latency benefit on the target phone. Third-party packages, model weights, datasets and sample code can have separate licences. Verify each exact artifact's licence before redistribution, retain required notices, and do not assume that a repository's software licence automatically covers every dataset or model hosted with it.
