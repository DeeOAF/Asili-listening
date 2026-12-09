// Tests after lessons (AC9.3). Pass mark and attempts are config (TO CONFIRM: 70%, unlimited).
export function scoreTest(test, answers, passMark) {
  let score = 0; const missed = [];
  for (const q of test.questions) {
    if (answers[q.id] === q.answer) score++;
    else if (!missed.includes(q.topic)) missed.push(q.topic);
  }
  const total = test.questions.length;
  return { score, total, pct: total ? score / total : 0, passed: total ? score / total >= passMark : false, topicsToRevisit: missed };
}

export function canRetake(attempts, maxAttempts) { return maxAttempts == null || attempts < maxAttempts; }

/** Share of lessons opened, for the progress ring. */
export function progress(catalog, done) {
  const ids = catalog.crops.flatMap(c => c.stages.flatMap(s => s.lessons.map(l => l.id)));
  return ids.length ? ids.filter(id => done[id]).length / ids.length : 0;
}
