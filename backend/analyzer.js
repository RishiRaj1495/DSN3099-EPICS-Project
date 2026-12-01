// Gemini Vision waste & material analyzer.
// Classifies any scanned object (wrappers, cream tubes, perfume bottles, pens, chairs, food, e-waste...)
// by material, condition, and waste category, and maps it deterministically to rules.json bins.
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './service.js';

export function loadEnvFiles(baseDir) {
  for (const rel of ['.env', 'backend/.env']) {
    const p = path.join(baseDir, rel);
    if (!fs.existsSync(p)) continue;
    const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m || process.env[m[1]] !== undefined) continue;
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

const MATERIALS = [
  'organic_food',
  'paper_cardboard',
  'rigid_plastic',
  'mlp_wrapper_film',
  'glass',
  'metal',
  'cosmetic_composite',
  'ewaste',
  'hazardous_chemical',
  'bulky_furniture',
  'mixed_other',
];

const CONDITIONS = ['clean_dry', 'food_soiled_wet', 'liquid_left', 'broken_sharp', 'intact'];
const CATEGORIES = ['wet', 'dry', 'recyclable', 'ewaste', 'hazardous', 'domestic_hazardous'];

const MATERIAL_FALLBACK_ITEM = {
  organic_food: 'material_wet_food',
  paper_cardboard: 'material_dry_paper',
  rigid_plastic: 'material_dry_plastic',
  mlp_wrapper_film: 'material_mlp_wrapper',
  glass: 'material_glass_metal',
  metal: 'material_glass_metal',
  cosmetic_composite: 'cream_tube',
  ewaste: 'material_ewaste',
  hazardous_chemical: 'material_hazardous',
  bulky_furniture: 'chair_broken',
  mixed_other: 'material_dry_plastic',
};

const CATEGORY_FALLBACK_ITEM = {
  wet: 'material_wet_food',
  dry: 'material_dry_plastic',
  recyclable: 'material_dry_paper',
  ewaste: 'material_ewaste',
  hazardous: 'material_hazardous',
  domestic_hazardous: 'material_domestic_hazardous',
};

const ITEM_PROPS = {
  itemName: { type: 'STRING' },
  itemNameHi: { type: 'STRING' },
  material: { type: 'STRING', enum: MATERIALS },
  condition: { type: 'STRING', enum: CONDITIONS },
  wasteCategory: { type: 'STRING', enum: CATEGORIES },
  matchedItemId: { type: 'STRING' },
  confidence: { type: 'NUMBER' },
  reasonEn: { type: 'STRING' },
  reasonHi: { type: 'STRING' },
  heatmapFocus: { type: 'STRING' },
  box_2d: { type: 'ARRAY', items: { type: 'INTEGER' } },
};

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    ...ITEM_PROPS,
    itemsDetected: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: ITEM_PROPS,
        required: ['itemName', 'itemNameHi', 'material', 'condition', 'wasteCategory', 'confidence', 'reasonEn', 'reasonHi'],
      },
    },
  },
  required: ['itemName', 'itemNameHi', 'material', 'condition', 'wasteCategory', 'confidence', 'reasonEn', 'reasonHi', 'heatmapFocus'],
};

function stripDataUrl(raw, fallbackMime = 'image/jpeg') {
  const s = String(raw || '').trim();
  const m = s.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
  if (m) return { mimeType: m[1], base64: m[2].replace(/\s+/g, '') };
  return { mimeType: /^image\/[a-zA-Z0-9.+-]+$/.test(fallbackMime) ? fallbackMime : 'image/jpeg', base64: s.replace(/\s+/g, '') };
}

function normalizeOne(raw, rules, itemIds) {
  const material = MATERIALS.includes(raw.material) ? raw.material : 'mixed_other';
  const condition = CONDITIONS.includes(raw.condition) ? raw.condition : 'clean_dry';
  let wasteCategory = CATEGORIES.includes(raw.wasteCategory) ? raw.wasteCategory : 'dry';

  if (material === 'organic_food' || (material === 'paper_cardboard' && condition === 'food_soiled_wet')) {
    wasteCategory = 'wet';
  }

  let matchedItemId = raw.matchedItemId && itemIds.has(raw.matchedItemId) ? raw.matchedItemId : '';
  if (!matchedItemId) {
    const byCat = CATEGORY_FALLBACK_ITEM[wasteCategory];
    const byMat = MATERIAL_FALLBACK_ITEM[material];
    const preferCat = wasteCategory === 'wet' || condition === 'food_soiled_wet';
    const picked = preferCat ? (byCat || byMat) : (byMat || byCat);
    matchedItemId = picked && itemIds.has(picked) ? picked : rules.items[0].id;
  }

  const matchedItem = rules.items.find((i) => i.id === matchedItemId);
  const effectiveCategory = matchedItem ? matchedItem.category : wasteCategory;
  const cat = rules.categories[effectiveCategory] || rules.categories.dry;
  const bin = cat.bin;
  const binObj = rules.bins[bin];
  const box = Array.isArray(raw.box_2d) && raw.box_2d.length === 4 ? raw.box_2d.map((n) => Math.max(0, Math.min(1000, Number(n) || 0))) : null;

  return {
    itemName: String(raw.itemName || (matchedItem ? matchedItem.name.en : 'Scanned item')).trim().slice(0, 80),
    itemNameHi: String(raw.itemNameHi || (matchedItem ? matchedItem.name.hi : 'स्कैन की गई वस्तु')).trim().slice(0, 100),
    material,
    condition,
    wasteCategory: effectiveCategory,
    bin,
    binHex: binObj.hex,
    points: matchedItem ? matchedItem.points : 10,
    matchedItemId,
    confidence: Math.max(0, Math.min(1, Number(raw.confidence) || 0.85)),
    reasonEn: String(raw.reasonEn || (matchedItem ? matchedItem.reason.en : 'Place in the suggested bin.')).trim().slice(0, 220),
    reasonHi: String(raw.reasonHi || (matchedItem ? matchedItem.reason.hi : 'सुझाए गए डिब्बे में डालें।')).trim().slice(0, 260),
    heatmapFocus: String(raw.heatmapFocus || '').trim().slice(0, 120),
    box_2d: box,
  };
}

export function normalizeAnalysis(raw, rules) {
  const itemIds = new Set(rules.items.map((i) => i.id));
  const primary = normalizeOne(raw, rules, itemIds);
  const extra = Array.isArray(raw.itemsDetected)
    ? raw.itemsDetected.slice(0, 5).map((x) => normalizeOne(x, rules, itemIds))
    : [];
  primary.itemsDetected = extra.length ? extra : [primary];
  return primary;
}

export async function analyzeWasteImage({ image, mimeType, rules, apiKey = process.env.GEMINI_API_KEY, model = process.env.GEMINI_MODEL || 'gemini-2.5-flash', fetchImpl = fetch } = {}) {
  if (!apiKey) throw new HttpError(503, 'gemini_not_configured');
  const parsed = stripDataUrl(image, mimeType);
  if (!parsed.base64 || parsed.base64.length < 32) throw new HttpError(400, 'invalid_image');
  if (parsed.base64.length > 4_000_000) throw new HttpError(413, 'too_large');

  const itemSummary = rules.items.map((i) => `${i.id} (${i.category}): ${i.name.en}`).join('; ');
  const prompt = [
    'You are an Indian urban waste segregation & material classification expert.',
    'Analyze the primary waste object in the photo (including branded packets like Nirma/detergent wrappers, chips packets, cream/lotion tubes, glass perfume bottles, pens, cardboard boxes, furniture/chairs, cooked food, fruit peels, electronics, batteries, medicines, sanitary items).',
    'Classify:',
    '1. itemName (concise English name) and itemNameHi (natural Hindi name)',
    '2. material (exact physical material) and condition (e.g. clean_dry vs food_soiled_wet)',
    '3. wasteCategory: wet (food/organic/soiled paper), dry (wrappers, clean plastic, furniture, stationery), recyclable (clean glass/metal/paper/PET), ewaste, hazardous (batteries, chemicals, bulbs, expired medicine), domestic_hazardous (pads, diapers, masks, blades)',
    '4. matchedItemId: pick the closest id from this list, or empty string if none fits well: ' + itemSummary,
    '5. reasonEn and reasonHi: short 1-sentence disposal instruction (e.g. rinse/empty/wrap).',
    '6. heatmapFocus: brief phrase naming the visual material/texture cue you focused on (e.g. "multilayer foil packet edges", "moist cooked rice texture", "amber glass spray bottle").',
    '7. box_2d: [ymin, xmin, ymax, xmax] bounding box normalized 0..1000, and if multiple waste items are visible in the photo, list up to 5 in itemsDetected with their own box_2d and classification.',
  ].join('\n');

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  let res;
  try {
    res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inlineData: { mimeType: parsed.mimeType, data: parsed.base64 } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: SCHEMA,
        },
      }),
    });
  } catch {
    throw new HttpError(502, 'gemini_unreachable');
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = res.status === 429 ? 429 : 502;
    const err = new HttpError(code, payload?.error?.status || 'gemini_error');
    err.detail = payload?.error?.message || `HTTP ${res.status}`;
    console.error('[analyzer] Gemini API error:', res.status, err.detail);
    throw err;
  }

  const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new HttpError(502, 'gemini_empty');
  let parsedJson;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    throw new HttpError(502, 'gemini_bad_json');
  }

  return normalizeAnalysis(parsedJson, rules);
}
