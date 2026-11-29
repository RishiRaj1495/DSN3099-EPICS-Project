// "Scan Bin QR" sheet: live camera QR scanning (BarcodeDetector or jsQR).
import { t } from '../i18n.js';
import { openSheet } from '../ui.js';
import { startQrScan } from '../qr.js';
import { closeStream, cameraMessageKey } from '../camera.js';

export function openQrScanner({ onCode }) {
  let stop = null;
  let closed = false;
  let video = null;

  const sheet = openSheet(t('bins.scanQr'), (body) => {
    body.innerHTML = `
      <video class="qr-video" id="qv" playsinline muted aria-label="${t('bins.scanQr')}"></video>
      <p class="small sub" id="qs" role="status" style="margin-top:10px">${t('bins.pointCamera')}</p>`;
    video = body.querySelector('#qv');
    const status = body.querySelector('#qs');
    startQrScan(video, (text) => {
      sheet.close();
      onCode(text);
    })
      .then((st) => {
        stop = st;
        if (closed) st();
      })
      .catch((e) => {
        status.textContent = t(e && e.code ? cameraMessageKey(e.code) : 'err.generic');
      });
  });

  sheet.onClose = () => {
    closed = true;
    if (stop) stop();
    if (video) closeStream(video);
  };
}
