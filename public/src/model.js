// The AI model hook. A "model adapter" has two functions:
//   load(config)            -> Promise<model>
//   detect(model, element)  -> Promise<[{label, score, bbox|null}]>   (bbox = [x, y, width, height] in source pixels)
// Built in: 'coco-ssd' (default) and 'teachable-image' (Google Teachable Machine image project).
// To plug in your own, either call registerModel('name', {load, detect}) or put {load, detect} straight into
// config.js as MODEL. Labels are mapped to items by resolveLabel() using rules.json (classMap / labelMap / item ids).
import { loadScript } from './loader.js';
import { resolveLabel } from './rules.js';

const TF4 = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js';
const COCO = 'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js';
// Teachable Machine's library needs the older TensorFlow.js 1.x, so it is only loaded when that model is chosen.
const TF1 = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@1.3.1/dist/tf.min.js';
const TM = 'https://cdn.jsdelivr.net/npm/@teachablemachine/image@0.8/dist/teachablemachine-image.min.js';

const adapters = {
  'coco-ssd': {
    async load() {
      await loadScript(TF4);
      await loadScript(COCO);
      return window.cocoSsd.load({ base: 'lite_mobilenet_v2' });
    },
    async detect(model, el) {
      const preds = await model.detect(el, 8, 0.3);
      return preds.map((p) => ({ label: p.class, score: p.score, bbox: p.bbox }));
    },
  },
  'teachable-image': {
    async load(cfg) {
      if (!cfg.url) throw new Error('MODEL.url is required for teachable-image');
      await loadScript(TF1);
      await loadScript(TM);
      const base = cfg.url.endsWith('/') ? cfg.url : cfg.url + '/';
      return window.tmImage.load(base + 'model.json', base + 'metadata.json');
    },
    async detect(model, el) {
      // Teachable Machine classifies the whole frame, so there is no box (the overlay draws a centred frame).
      const preds = await model.predict(el);
      const best = preds.reduce((a, b) => (b.probability > a.probability ? b : a));
      return [{ label: best.className, score: best.probability, bbox: null }];
    },
  },
};

export function registerModel(name, adapter) {
  adapters[name] = adapter;
}

/** Load the configured detector. Returns { type, detect(el) -> [{itemId,label,score,bbox}] }. */
export async function loadDetector(cfg) {
  const adapter = typeof cfg.load === 'function' && typeof cfg.detect === 'function' ? cfg : adapters[cfg.type];
  if (!adapter) throw new Error('Unknown model type: ' + cfg.type);
  const model = await adapter.load(cfg);
  return {
    type: cfg.type || 'custom',
    async detect(el) {
      const raw = await adapter.detect(model, el);
      return raw.map((r) => ({ ...r, itemId: resolveLabel(r.label) }));
    },
  };
}
