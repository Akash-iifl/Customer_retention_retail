import { authHeaders } from './auth';

// Query string for the dashboard's State / Branch filter.
export function filterParams(filters = {}, extra = {}) {
  const params = new URLSearchParams(extra);
  const states = filters.state;
  if (states && states.length > 0 && !states.includes('All States')) params.set('state', states.join(','));
  const branch = filters.branchId;
  if (branch && branch !== 'All Branches') params.set('branch_id', branch);
  return params;
}

// Fetch a file and save it under the server's filename (or `fallbackName`).
export async function downloadFile(url, fallbackName) {
  let res;
  try {
    res = await fetch(url, { headers: authHeaders() });
  } catch (err) {
    alert('Download failed: the server could not be reached. Please try again.');
    return;
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    alert(body?.detail || `Export failed (${res.status}). Please try again.`);
    return;
  }
  const match = (res.headers.get('Content-Disposition') || '').match(/filename="?([^";]+)"?/);
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = match ? match[1] : fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}
