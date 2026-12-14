import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import reportWebVitals from './reportWebVitals';
import { handleAuthCallback, authHeaders, getToken, clearToken } from './auth';
import { USE_MOCK } from './mock/config';
import { installMockApi } from './mock/mockApi';

// Mock mode (default): every /api/* call is answered in the browser from
// src/mock/ - the backend is never contacted. REACT_APP_USE_MOCK=false to
// switch back to the real API.
if (USE_MOCK) installMockApi();

// Capture the SAML callback token (?token=...) BEFORE React mounts, so the app
// boots already authenticated.
handleAuthCallback();

// ── Global fetch interceptor ─────────────────────────────────────────────────
// latest-version's components call fetch('/api/...') without auth headers. The
// backend now enforces a JWT on every /api/ route, so transparently attach the
// Bearer token to same-origin /api/ requests and bounce to login on 401.
const _origFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const url = typeof input === 'string' ? input : (input && input.url) || '';
  const isApi = url.startsWith('/api/') || url.includes('/api/');
  if (isApi && getToken()) {
    init = { ...init, headers: { ...(init.headers || {}), ...authHeaders() } };
  }
  return _origFetch(input, init).then((res) => {
    if (res.status === 401 && isApi) {
      console.warn('API returned 401:', url);
    }
    return res;
  });
};

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// If you want to start measuring performance in your app, pass a function
// to log results (for example: reportWebVitals(console.log))
// or send to an analytics endpoint. Learn more: https://bit.ly/CRA-vitals
reportWebVitals();
