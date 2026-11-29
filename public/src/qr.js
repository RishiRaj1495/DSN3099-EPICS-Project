// Bin QR scanning. Uses the native BarcodeDetector when present (Android Chrome),
// otherwise jsQR (iOS Safari and desktop). QR payload format: SORTRIGHT:BIN:<binId>
import { openStream, closeStream } from './camera.js';
import { loadScript } from './loader.js';

const JSQR = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';

/** Turn scanned or typed text into a bin object (or null). Accepts the full payload, a bare id, or ?bin=<id> URLs. */
export function parseBinCode(text, bins) {
  if (!text) return null;
  let s = String(text).trim();
  try {
    const u = new URL(s);
    const p = u.searchParams.get('bin');
    if (p) s = p;
  } catch {
    /* not a URL */
  }
  s = s.replace(/^SORTRIGHT:BIN:/i, '').trim();
  return bins.find((b) => b.id.toLowerCase() === s.toLowerCase()) || null;
}

/**
 * Start scanning with the camera. Calls onCode(text) once, then stops itself.
 * Returns stop(). Throws CameraError if the camera cannot open.
 */
export async function startQrScan(videoEl, onCode) {
  await openStream(videoEl);
  let alive = true;
  let detector = null;
  if ('BarcodeDetector' in window) {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats.includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    } catch {
      detector = null;
    }
  }
  if (!detector) await loadScript(JSQR);

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const stop = () => {
    alive = false;
    closeStream(videoEl);
  };

  (async function loop() {
    while (alive) {
      await new Promise((r) => setTimeout(r, 200));
      if (!alive || videoEl.readyState < 2 || !videoEl.videoWidth) continue;
      let text = null;
      try {
        if (detector) {
          const codes = await detector.detect(videoEl);
          if (codes.length) text = codes[0].rawValue;
        } else {
          const scale = Math.min(1, 640 / videoEl.videoWidth);
          canvas.width = Math.round(videoEl.videoWidth * scale);
          canvas.height = Math.round(videoEl.videoHeight * scale);
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const res = window.jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
          if (res) text = res.data;
        }
      } catch {
        /* keep trying */
      }
      if (text && alive) {
        stop();
        onCode(text);
        return;
      }
    }
  })();

  return stop;
}
