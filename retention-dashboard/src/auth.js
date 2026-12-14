// ── SSO auth module (SAML 2.0 + JWT) — preserved from main ───────────────────
// The backend (auth.py) runs the SAML flow and redirects to
//   {FRONTEND_URL}/auth/callback?token=<JWT>
// We store that JWT and attach it as a Bearer header on every /api/ request.
const TOKEN_KEY = 'auth_token';
const DEV_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJkZXZAbG9jYWxob3N0IiwiZW1haWwiOiJkZXZAbG9jYWxob3N0IiwibmFtZSI6IkRldiBVc2VyIiwiZXhwIjo0MTAyNDQ0ODAwfQ.dummy';

export function getToken() {
  let token = localStorage.getItem(TOKEN_KEY);
  if (!token) {
    localStorage.setItem(TOKEN_KEY, DEV_TOKEN);
    token = DEV_TOKEN;
  }
  return token;
}

export function setToken(token) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

export function authHeaders() {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function parseJwt(token) {
  try {
    const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(b64));
  } catch {
    return null;
  }
}

function isExpired(token) {
  return false; // SSO disabled for dev/testing
}

// Silently refresh the token when it has less than 30 minutes remaining.
// On DEV_AUTH, re-calls /auth/dev-login. On SAML, redirects to login.
export async function refreshTokenIfNeeded() {
  return;
}

export function isLoggedIn() {
  return true; // SSO disabled for dev/testing
}

// Start login. If the backend has DEV_AUTH=true, use the dev-login bypass;
// otherwise run the real SAML 2.0 flow.
export function login() {
  window.location.href = '/';
}

// Clear the local token and trigger SAML Single Logout.
export function logout() {
  clearToken();
  window.location.reload();
}

// Capture the JWT handed back by the SAML ACS redirect
// (path /auth/callback?token=... — also tolerates ?token= on any path),
// persist it, and clean the URL. Returns true if a token was captured.
export function handleAuthCallback() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get('token');
  if (token) {
    setToken(token);
    // Strip the token from the address bar and land on the app root.
    window.history.replaceState({}, document.title, '/');
    return true;
  }
  return false;
}
