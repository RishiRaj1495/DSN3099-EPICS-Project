// getUserMedia wrapper with camera flip and torch support. Works on Android Chrome and iOS Safari (HTTPS required).
export class CameraError extends Error {
  constructor(code) {
    super(code);
    this.code = code; // 'insecure' | 'unsupported' | 'denied' | 'notfound' | 'unknown'
  }
}

export async function openStream(videoEl, { facingMode = 'environment' } = {}) {
  if (!window.isSecureContext) throw new CameraError('insecure');
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('unsupported');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch (e) {
    const n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') throw new CameraError('denied');
    if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') throw new CameraError('notfound');
    throw new CameraError('unknown');
  }
  videoEl.setAttribute('playsinline', '');
  videoEl.muted = true;
  videoEl.srcObject = stream;
  try {
    await videoEl.play();
  } catch {
    /* autoplay quirks: the stream is still attached */
  }
  return stream;
}

export function supportsTorch(videoEl) {
  const track = videoEl?.srcObject?.getVideoTracks?.()[0];
  try {
    return !!(track && track.getCapabilities && track.getCapabilities().torch);
  } catch {
    return false;
  }
}

export async function setTorch(videoEl, on) {
  const track = videoEl?.srcObject?.getVideoTracks?.()[0];
  if (!track || !track.applyConstraints) return false;
  try {
    await track.applyConstraints({ advanced: [{ torch: !!on }] });
    return true;
  } catch {
    return false;
  }
}

export function closeStream(videoEl) {
  const s = videoEl && videoEl.srcObject;
  if (s && s.getTracks) s.getTracks().forEach((t) => t.stop());
  if (videoEl) videoEl.srcObject = null;
}

export const cameraMessageKey = (code) =>
  ({
    insecure: 'scan.camInsecure',
    unsupported: 'scan.camUnsupported',
    denied: 'scan.camDenied',
    notfound: 'scan.camNone',
  })[code] || 'scan.camError';
