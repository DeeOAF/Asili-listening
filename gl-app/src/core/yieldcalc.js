// Quick yield estimate (AC-Y1..Y6). yield = f(region, variety, acreage) with a factor table
// loaded from config. The fixture factors are FICTIONAL.
export function perAcreFactor(table, crop, region, variety) {
  const c = table.crops[crop];
  if (!c) return null;
  const r = c.regions?.[region];
  return r?.varieties?.[variety] ?? r?.perAcre ?? c.varieties?.[variety] ?? c.perAcre ?? null;
}

export function harvestCount(table, crop) { return table.crops[crop]?.harvests ?? 1; }

/** One farmer, one crop. Splits the season total across harvests (chilli: 3). */
export function estimate(table, { crop, region, variety, acres }) {
  const c = table.crops[crop];
  const f = perAcreFactor(table, crop, region, variety);
  if (!c || f == null || !(acres > 0)) return null;
  const total = f * acres;
  const n = c.harvests ?? 1;
  const shares = c.harvestShares?.length === n ? c.harvestShares : Array(n).fill(1 / n);
  const w = c.rangePct ?? 0.25;
  return {
    crop, unit: c.unit, perAcre: f, acres, total,
    low: total * (1 - w), high: total * (1 + w),
    harvests: shares.map((s, i) => ({ n: i + 1, estimate: total * s })),
    factorVersion: table.version,
  };
}

/** Group view: members growing the crop, ranked by estimate. */
export function groupEstimate(table, members, crop, region, overrides = {}) {
  const rows = [];
  for (const m of members) {
    for (const p of m.crops || []) {
      if (p.crop !== crop) continue;
      const o = overrides[`${m.id}:${crop}`] || {};
      const e = estimate(table, { crop, region, variety: o.variety ?? p.variety, acres: o.acres ?? p.acres });
      if (e) rows.push({ member: m, variety: o.variety ?? p.variety, ...e });
    }
  }
  rows.sort((a, b) => b.total - a.total);
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const acres = sum('acres');
  return {
    crop, rows, acres,
    total: sum('total'), low: sum('low'), high: sum('high'),
    perAcre: acres ? sum('total') / acres : 0,
    unit: table.crops[crop]?.unit,
  };
}

/** Actuals per farmer per harvest, totalled, compared with the estimate (AC-Y4, AC-Y5). */
export function compareActuals(est, actuals) {
  const byHarvest = new Map();
  for (const a of actuals) {
    const prev = byHarvest.get(a.harvest);
    if (!prev || new Date(a.at) >= new Date(prev.at)) byHarvest.set(a.harvest, a);
  }
  const recorded = [...byHarvest.values()];
  const actualTotal = recorded.reduce((s, a) => s + Number(a.amount || 0), 0);
  const complete = est ? recorded.length >= est.harvests.length : false;
  return { actualTotal, harvestsRecorded: recorded.length, complete, diff: est ? actualTotal - est.total : null };
}
