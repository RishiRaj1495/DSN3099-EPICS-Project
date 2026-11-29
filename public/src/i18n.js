import { STRINGS } from './strings.js';
import { settings } from './settings.js';

export const getLang = () => settings.get('lang');

/** Translate a UI key. %{name} placeholders are filled from params. */
export function t(key, params) {
  const dict = STRINGS[getLang()] || STRINGS.en;
  let s = dict[key] ?? STRINGS.en[key] ?? key;
  if (params) s = s.replace(/%\{(\w+)\}/g, (_, k) => (params[k] ?? ''));
  return s;
}

/** Pick the current language from a {en, hi} object (falls back to English). */
export function L(obj) {
  if (!obj) return '';
  if (typeof obj === 'string') return obj;
  return obj[getLang()] || obj.en || '';
}

export function applyLang() {
  document.documentElement.lang = getLang();
}
