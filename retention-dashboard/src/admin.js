// Admin mode: the token returned by POST /api/admin/login, and calls that use it.
// sessionStorage so a page refresh keeps the session but closing the tab ends it.
import { authHeaders } from './auth';

const KEY = 'admin_token';

export function getAdminToken() {
  try { return sessionStorage.getItem(KEY) || ''; } catch { return ''; }
}

export function setAdminToken(token) {
  try { sessionStorage.setItem(KEY, token); } catch { /* private window */ }
}

export function clearAdminToken() {
  try { sessionStorage.removeItem(KEY); } catch { /* private window */ }
}

function adminHeaders(token) {
  return { ...authHeaders(), 'X-Admin-Token': token };
}

function errorMessage(body, status) {
  if (body && typeof body.detail === 'string') return body.detail;
  if (status === 404) return 'Admin API not found - restart the backend to load it.';
  // No JSON body from the backend: the dev proxy / nginx answered because the
  // API itself is down or unreachable.
  if ([500, 502, 503, 504].includes(status)) {
    return 'The backend is not reachable - start the API (uvicorn main:app --port 9005) and try again.';
  }
  return `Request failed (${status})`;
}

async function backendFetch(url, options) {
  try {
    return await fetch(url, options);
  } catch {
    const err = new Error(errorMessage(null, 502));
    err.status = 502;
    throw err;
  }
}

export async function adminLogin(password) {
  const res = await backendFetch('/api/admin/login', {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errorMessage(body, res.status));
  return body.token;
}

export async function adminRequest(token, url, options = {}) {
  const res = await backendFetch(url, {
    ...options,
    headers: { ...adminHeaders(token), ...(options.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(errorMessage(body, res.status));
    err.status = res.status;
    throw err;
  }
  return body;
}

// XMLHttpRequest rather than fetch: only it reports upload progress. Resolves
// with the validation report for both accepted (200) and rejected (422) files.
export function uploadDataFile(token, slotId, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/admin/files/${slotId}?filename=${encodeURIComponent(file.name)}`);
    Object.entries(adminHeaders(token)).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status === 200 || (xhr.status === 422 && body.errors)) {
        resolve(body);
        return;
      }
      const err = new Error(errorMessage(body, xhr.status));
      err.status = xhr.status;
      reject(err);
    };
    xhr.onerror = () => reject(new Error('Upload failed - the connection was interrupted'));
    xhr.send(file);
  });
}
