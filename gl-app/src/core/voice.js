// Mark a priority by voice (AC8.1). The recognised status is only *proposed*; the GL taps to confirm.
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();

/** words: { done: [...], partly_done: [...], not_done: [...] } in both languages. */
export function parseStatusUtterance(text, words) {
  const t = ` ${norm(text)} `;
  // Check the more specific phrases first ("not done" contains "done").
  for (const status of ['not_done', 'partly_done', 'done']) {
    if ((words[status] || []).some(w => t.includes(` ${norm(w)} `))) return status;
  }
  return null;
}
