// Per-device settings (language, voice, demo mode). Always stored locally, whatever the backend is.
import CONFIG from '../config.js';

const KEY = 'sortright:settings';

const defaults = () => ({
  lang: String(navigator.language || 'en').toLowerCase().startsWith('hi') ? 'hi' : 'en',
  voice: false,
  largeText: false,
  theme: 'light',
  geminiKey: '',
  demo: CONFIG.DEMO_MODE_DEFAULT,
  demoBin: 'BIN-A-G1',
});

const state = defaults();
try {
  Object.assign(state, JSON.parse(localStorage.getItem(KEY) || '{}'));
} catch {
  /* private mode or blocked storage: keep defaults */
}

const subs = new Set();

export const settings = {
  get: (k) => state[k],
  all: () => ({ ...state }),
  set(patch) {
    Object.assign(state, patch);
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
    subs.forEach((f) => f(patch));
  },
  subscribe(fn) {
    subs.add(fn);
    return () => subs.delete(fn);
  },
};
