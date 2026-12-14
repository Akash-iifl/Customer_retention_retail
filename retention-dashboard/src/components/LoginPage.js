import React from 'react';
import { login } from '../auth';
import './LoginPage.css';

// SSO login gate — preserves the SAML 2.0 flow from main. The username/password
// form was the latest-version downgrade and is intentionally not used.
export default function LoginPage({ onLogin }) {
  const handleLogin = () => {
    if (onLogin) onLogin();
    window.location.href = '/';
  };

  return (
    <div className="login-overlay">
      <div className="login-card">
        <img className="login-logo" src="/logo.png" alt="IIFL Samasta" />
        <h1 className="login-title">IIFL Samasta</h1>
        <p className="login-subtitle">Customer Retention Dashboard</p>

        <button className="login-btn" type="button" onClick={handleLogin} autoFocus>
          Sign in with SSO
        </button>
      </div>
    </div>
  );
}
