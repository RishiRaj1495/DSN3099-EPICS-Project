// Static sample data (wards, bins, tips, quiz bank). Used by the local adapter and for tips in REST mode.
let seed = null;

export async function loadSeed() {
  if (seed) return seed;
  const res = await fetch('data/seed.json');
  if (!res.ok) throw new Error('Could not load data/seed.json');
  seed = await res.json();
  return seed;
}
