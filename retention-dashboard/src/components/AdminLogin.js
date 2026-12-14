import React, { useEffect, useState } from 'react';
import { adminLogin } from '../admin';
import './Admin.css';

export default function AdminLogin({ onSuccess, onCancel }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onCancel(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  async function handleSubmit(e) {
    e.preventDefault();
    setChecking(true);
    setError('');
    try {
      onSuccess(await adminLogin(password));
    } catch (err) {
      setError(err.message);
      setChecking(false);
    }
  }

  return (
    <div className="admin-overlay" onMouseDown={onCancel}>
      <form
        className="admin-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Admin sign in"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="admin-title">Switch to Admin</div>
        <div className="admin-sub">Enter the admin password to upload data files.</div>
        <input
          type="password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Admin password"
          className="admin-input"
        />
        {error && <div className="admin-alert bad">{error}</div>}
        <div className="admin-actions">
          <button type="button" className="admin-btn secondary" onClick={onCancel}>Cancel</button>
          <button type="submit" className="admin-btn" disabled={checking || !password}>
            {checking ? 'Checking…' : 'Sign in'}
          </button>
        </div>
      </form>
    </div>
  );
}
