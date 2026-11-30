// Vercel Serverless Function for POST /api/analyze (uses GEMINI_API_KEY from Vercel env vars).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { analyzeWasteImage } from '../backend/analyzer.js';
import { HttpError } from '../backend/service.js';

const rules = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../public/rules.json', import.meta.url)), 'utf8'));

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });

  try {
    const { image, mimeType } = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const result = await analyzeWasteImage({ image, mimeType, rules });
    return res.status(200).json({ ok: true, result });
  } catch (e) {
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, ...(e.detail ? { detail: e.detail } : {}) });
    console.error(e);
    return res.status(500).json({ error: 'server_error' });
  }
}
