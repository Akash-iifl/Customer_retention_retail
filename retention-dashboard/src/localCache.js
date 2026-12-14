import { USE_MOCK } from './mock/config';

// Mock data gets its own namespace so it never mixes with cached live data.
// v2: mock rebuilt on the real pre-approved base - v1 entries are the old sample.
const PREFIX = USE_MOCK ? 'crd_mock_v2_' : 'crd_v2_';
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
