// Priority-weighted completion measure (AC8.5): planned work completed, weighted by
// priority, as a share of planned work. Pilot target 70%.
export function creditFor(status, partlyCredit = 0.5) {
  if (status === 'done') return 1;
  if (status === 'partly_done') return partlyCredit;
  return 0;
}

/** Latest completion per item wins. completions: [{itemId, status, at}] */
export function latestByItem(completions) {
  const m = new Map();
  for (const c of completions) {
    const prev = m.get(c.itemId);
    if (!prev || new Date(c.at) >= new Date(prev.at)) m.set(c.itemId, c);
  }
  return m;
}

export function completionMeasure(items, completions, partlyCredit = 0.5) {
  const latest = latestByItem(completions);
  let planned = 0, done = 0;
  for (const it of items) {
    const w = Number(it.weight) || 1;
    planned += w;
    done += w * creditFor(latest.get(it.id)?.status, partlyCredit);
  }
  return { planned, completed: done, share: planned ? done / planned : 0, items: items.length };
}
