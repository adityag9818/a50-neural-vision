# A50 Neural Vision 3.0

A mobile-first Progressive Web App (PWA) for on-device object detection on Android phones, including the Samsung Galaxy A50 (4 GB RAM). It uses MediaPipe Tasks Vision in the browser. Live camera frames and local analysis are processed on-device. Selected images are transmitted only if the user explicitly configures and confirms the optional cloud-description request. MediaPipe may send usage/performance metrics; its documentation states that input images and video are not sent to Google.

## Included in this release

- Live rear/front camera object detection, bounding boxes, confidence scores, short-lived IoU tracking IDs and object counts
- Still-photo detection, annotated screenshots, JSON/CSV result logs
- Four selectable object detector models with CPU/GPU fallback
- On-demand image classification, face landmarks (no identity recognition), 21-point hand landmarks, 33-point pose landmarks, person/background segmentation and OCR (English)
- Unified live human landmark pipeline using MediaPipe Holistic Landmarker: face landmarks, 33 body landmarks, left/right 21-point hand landmarks and 3D pose world coordinates
- Live hand landmark tracking with basic geometry-based labels (open palm, fist, pointing and finger count); live face landmarks without identity recognition
- Estimated 3D joint angles from pose world landmarks when available, with 2D fallback; short-term pose tracking IDs and movement estimates. The fallback path retains the separate trained MediaPipe Gesture Recognizer.
- Motion difference between two tapped camera-frame captures; detector-based scene summary
- Sparse video-clip analysis (up to 12 frames from the first 120 seconds)
- Local visual matching across up to 30 selected images using a lightweight color histogram
- Two-image pixel comparison plus optional on-device semantic image similarity using MediaPipe Image Embedder (MobileNetV3 Small)
- Optional cloud description through a user-supplied HTTPS endpoint; image transmission requires an explicit button press and confirmation
- SHA-256 verification of the pinned 13.68 MB Holistic model before caching, GPU-first initialization with CPU fallback, and optional models loaded only when needed
- Low/balanced/performance inference pacing, adaptive resolution, performance monitor and PWA caching
- GitHub Actions workflow for static-site deployment to GitHub Pages

Advanced models are downloaded only when first selected. The first OCR run downloads Tesseract.js and English language data. Offline use of the MediaPipe advanced tasks requires their runtime and model files to have been cached successfully first. OCR uses Tesseract.js and English language data from a CDN; first-run offline OCR is not guaranteed.

## Galaxy A50 recommended starting settings

- Camera resolution: Low (480x360)
- Model: EfficientDet-Lite0 int8
- Power mode: Low or Balanced
- Processor: Auto initially; compare CPU and GPU on the device
- Keep only one model loaded; close other camera-heavy apps

The browser does not expose a reliable phone-temperature sensor. The slowdown indicator is only an inference-latency proxy. JS heap readings do not include all native model or GPU allocations.

## Deploy from your phone using GitHub Pages

1. Extract this ZIP on your phone.
2. Create a GitHub repository named `a50-neural-vision`.
3. Upload the *contents* of this folder to the repository root, including the `.github` directory and `.nojekyll` file. Do not upload the ZIP itself.
4. Open **Settings → Pages** in the repository. Under **Build and deployment**, choose **GitHub Actions** as the source.
5. Open the **Actions** tab. The workflow runs on pushes to `main`; you can also run **Deploy A50 Neural Vision to GitHub Pages** manually.
6. When the workflow succeeds, open the Pages URL shown in the deployment job. It will normally be `https://YOUR-USERNAME.github.io/a50-neural-vision/`.
7. Open it in Chrome, allow camera access, load the default model once while online, and use Chrome's menu to install the app.

GitHub Pages requires a GitHub account and repository permission. This source package cannot publish itself without those account permissions.

## Run checks locally

Requires Node.js 18 or later. No npm packages are required.

```bash
npm test
npm run check
npm run validate
```

A camera requires HTTPS or localhost; opening `index.html` with a `file://` URL will not grant camera access.

## Physical-device acceptance checklist

The following tests must be completed on the actual Galaxy A50; automated desktop tests cannot certify Android camera drivers, thermal behavior, battery drain or GPU compatibility.

- [ ] Open the HTTPS site and install the PWA
- [ ] Download the default model and verify live detections
- [ ] Start/stop rear camera 10 times; confirm camera indicator turns off after stopping
- [ ] Switch front/rear camera and confirm bounding boxes align with the mirrored preview
- [ ] Analyze portrait and landscape photos
- [ ] Test each Neural Lab task separately; release its model before testing another
- [ ] Test OCR on clear printed English text
- [ ] Test pixel and semantic image comparison with identical, similar and unrelated images
- [ ] Test live Holistic landmarks with one person at low resolution; compare GPU and CPU fallback
- [ ] Verify cloud upload only to a trusted HTTPS endpoint after explicit confirmation
- [ ] Compare CPU and GPU; verify fallback if GPU inference fails
- [ ] Change confidence, category filter, resolution and power mode
- [ ] Export PNG, JSON and CSV; open each output
- [ ] Switch apps, lock/unlock screen and return; confirm camera resumes only when explicitly started
- [ ] Load app, MediaPipe runtime and model once; enable airplane mode and verify cached operation
- [ ] Run for 10 minutes; record median/P95 inference time, FPS, battery percentage and perceived heat

Record actual values; do not assume a target FPS before testing. Stop the test if the phone becomes excessively hot or unstable.

## Open-source integrations and attribution

- [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) — Apache-2.0. Used for object detection, Holistic Landmarker, face/hand/pose tasks, segmentation, classification and image embeddings.
- [MediaPipe Web Samples](https://github.com/google-ai-edge/mediapipe-samples-web) — official implementation examples used as API/architecture reference; the sample application is not copied wholesale.
- [Tesseract.js](https://github.com/naptha/tesseract.js) — OCR dependency loaded on demand; retain its upstream licence and notices.
- TensorFlow.js, OpenCV.js, ONNX Runtime Web and Transformers.js were evaluated as possible integrations. They are not all loaded into the current runtime: redundant inference engines would increase download size, memory use and heat without a demonstrated benefit on a 4 GB phone. Add another runtime only for a specific capability that the existing MediaPipe stack cannot provide.

Model weights and third-party packages remain subject to their own upstream licences and notices. Verify the licence of any replacement model before redistribution.

## Known limitations

- Detection is limited to the classes supported by the selected model; it is not general scene understanding.
- Tracking IDs are temporary and may change after occlusion or movement.
- The object detector remains limited to its trained COCO label set (about 80 classes); 10,000-class object recognition is not included because no compatible trained model is bundled. A taxonomy or larger label list alone cannot add recognition capability.
- RGB cameras estimate visible surface landmarks and joint geometry; they cannot see internal bones or directly measure every bone's motion. Pose-derived activity labels and gestures in the unified Holistic path are geometric estimates, not trained temporal action/sign-language models. The fallback path uses a trained gesture classifier. Holistic is optimized for one primary person, not robust multi-person identity tracking.
- General-purpose scene reasoning, multi-person identity recognition, bundled cloud AI provider, accounts and server-side storage are not included. The visual search ranks color similarity; semantic image comparison is an optional separate embedding task. Video analysis samples frames rather than tracking objects continuously through the clip. Holistic inference speed depends on browser GPU support, device thermal state and memory. OCR language is English by default. Cloud endpoint compatibility depends on its request format and CORS policy.
- Performance varies with lighting, browser version, model, available RAM, GPU driver and thermal state.
- Do not use for medical, driving, security or other safety-critical decisions.
