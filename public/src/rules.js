// Loads rules.json once and offers lookups. Everything about bins, categories and items comes from that file.
import { L } from './i18n.js';

let rules = null;
let byId = new Map();
let haystack = new Map();

export async function loadRules() {
  if (rules) return rules;
  const res = await fetch('rules.json');
  if (!res.ok) throw new Error('Could not load rules.json');
  rules = await res.json();
  byId = new Map(rules.items.map((i) => [i.id, i]));
  haystack = new Map(
    rules.items.map((i) => [
      i.id,
      [i.name.en, i.name.hi, ...(i.aliases || []), rules.categories[i.category].name.en, rules.categories[i.category].name.hi]
        .join(' ')
        .toLowerCase(),
    ])
  );
  return rules;
}

export const getRules = () => rules;
export const itemById = (id) => byId.get(id) || null;

export const binKeyFor = (item) => rules.categories[item.category].bin;
export const binInfo = (key) => ({ key, ...rules.bins[key] });
export const catInfo = (key) => rules.categories[key];

export const binName = (key) => L(rules.bins[key]?.name);
export const catName = (key) => L(rules.categories[key]?.name);

/** Everything the UI needs to describe an item's guidance. */
export function guidance(itemId) {
  const item = itemById(itemId);
  if (!item) return null;
  const binKey = binKeyFor(item);
  return {
    item,
    name: L(item.name),
    reason: L(item.reason),
    category: catName(item.category),
    categoryKey: item.category,
    binKey,
    binName: binName(binKey),
    hex: rules.bins[binKey].hex,
    points: item.points,
  };
}

/** Map a model label (COCO class, Teachable Machine class name, ...) to an item id, or null. */
export function resolveLabel(label) {
  if (!label || !rules) return null;
  const raw = String(label).trim();
  const s = raw.toLowerCase();
  const direct = rules.labelMap?.[raw] ?? rules.labelMap?.[s] ?? rules.classMap?.[s];
  if (direct && byId.has(direct)) return direct;
  const slug = s.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  if (byId.has(slug)) return slug;
  for (const i of rules.items) {
    if (i.name.en.toLowerCase() === s || (i.aliases || []).some((a) => a.toLowerCase() === s)) return i.id;
  }
  return null;
}

/** Free-text search over names, aliases and categories in both languages. */
export function searchItems(query) {
  const tokens = String(query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return rules.items.slice();
  return rules.items.filter((i) => {
    const h = haystack.get(i.id);
    return tokens.every((tok) => h.includes(tok));
  });
}
