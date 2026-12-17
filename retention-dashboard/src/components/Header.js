import React, { useState } from 'react';
import './Header.css';
import { DATA_META } from '../mock/mockData';

function Header({ onLogout, dataTimestamp, isAdmin, onAdminToggle }) {
  // The month the disbursement data covers, not today's month.
  const asOf = new Date(`${DATA_META?.disbursement_to || ''}T00:00:00`);
  const monthYear = (Number.isNaN(asOf.getTime()) ? new Date() : asOf)
    .toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMsg, setRefreshMsg] = useState('');

  async function handleRefresh() {
    setRefreshing(true);
    setRefreshMsg('');
    try {
      const res = await fetch('/api/refresh-cache', { method: 'POST' });
      setRefreshMsg(res.ok ? 'Refresh started' : 'Failed');
    } catch {
      setRefreshMsg('Error');
    } finally {
      setRefreshing(false);
      setTimeout(() => setRefreshMsg(''), 3000);
    }
  }

  return (
    <header className="dashboard-header">
      <div className="header-side" />

      <div className="header-center">
        <div className="header-logo">
          <img src="/logo.png" alt="IIFL Samasta" />
        </div>
        <div className="header-title">Customer Retention</div>
        <span className="header-lob-badge">Retail</span>
      </div>

      <div className="header-side header-actions">
        {dataTimestamp && (
          <span className="header-asof" title={`Data last updated/synced: ${dataTimestamp}`}>
            Data as of {dataTimestamp}
          </span>
        )}
        <div className="date-badge">
          <span className="date-badge-icon" aria-hidden="true">📅</span> {monthYear}
        </div>
        <button
          className={`header-btn${refreshMsg === 'Refresh started' ? ' header-btn--ok' : ''}`}
          onClick={handleRefresh}
          disabled={refreshing}
          title="Refresh backend cache"
        >
          <span aria-hidden="true">🔄</span>
          {refreshMsg || (refreshing ? 'Refreshing…' : 'Refresh')}
        </button>
        {onAdminToggle && (
          <button className={`header-btn${isAdmin ? ' header-btn--admin' : ''}`} onClick={onAdminToggle}>
            {isAdmin ? 'Exit Admin' : 'Switch to Admin'}
          </button>
        )}
        {onLogout && (
          <button className="header-btn header-btn--danger" onClick={onLogout}>
            Sign Out
          </button>
        )}
      </div>
    </header>
  );
}

export default Header;
