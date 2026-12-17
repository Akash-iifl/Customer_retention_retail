// v7: disbursement rules changed, amounts added - older entries
// hold different figures, so they must not be read back.
const PREFIX = 'crd_v7_';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export function saveCache(key, data) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ data, ts: Date.now() }));
  } catch {}
}

export function loadCache(key) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const { data, ts } = JSON.parse(raw);
    if (Date.now() - ts > MAX_AGE_MS) return null;
    return data;
  } catch {
    return null;
  }
}
