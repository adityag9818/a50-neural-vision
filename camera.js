// Camera start/stop with readable errors.
import { RESOLUTIONS } from './config.js';

let stream = null;
let token = 0;

export const active = () => !!stream;

export async function start(video, facing, res, onLost) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('The camera needs HTTPS and a recent Chrome. Open the deployed https:// link.');
  }
  stop(video);
  const mine = ++token;
  const [width, height] = RESOLUTIONS[res] || RESOLUTIONS.low;
  const attempts = [
    { audio: false, video: { facingMode: { ideal: facing }, width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: 24, max: 30 } } },
    { audio: false, video: { facingMode: { ideal: facing } } },
  ];
  let next;
  try {
    let lastError;
    for (const constraints of attempts) {
      try { next = await navigator.mediaDevices.getUserMedia(constraints); break; }
      catch (error) {
        lastError = error;
        if (!['OverconstrainedError', 'ConstraintNotSatisfiedError'].includes(error.name)) throw error;
      }
    }
    if (!next) throw lastError || new Error('Could not open a camera.');
    if (mine !== token) { next.getTracks().forEach(t => t.stop()); return false; }
    const track = next.getVideoTracks()[0];
    if (!track) { next.getTracks().forEach(t => t.stop()); throw new Error('The selected camera did not provide a video track.'); }
    stream = next;
    track.addEventListener('ended', () => { if (stream === next) onLost(); }, { once: true });
    video.srcObject = stream;
    await video.play();
    if (mine !== token) { next.getTracks().forEach(t => t.stop()); if (stream === next) stream = null; return false; }
    return true;
  } catch (error) {
    if (next) next.getTracks().forEach(t => t.stop());
    if (stream === next) stream = null;
    if (video.srcObject === next) video.srcObject = null;
    throw error;
  }
}

export function stop(video) {
  token++;
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  video.srcObject = null;
}

export function explain(e) {
  return ({
    NotAllowedError: 'Camera permission was denied. Tap the icon beside the address bar, allow Camera, then press Start again.',
    NotFoundError: 'No camera was found.',
    NotReadableError: 'The camera is busy. Close other camera apps and press Start again.',
    OverconstrainedError: 'This camera does not support that setting. Choose a lower resolution.',
  })[e.name] || e.message || String(e);
}
