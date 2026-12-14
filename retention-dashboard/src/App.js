import React, { useState, useCallback, useEffect } from 'react';
import './App.css';
import FilterBar from './components/FilterBar';
import Header from './components/Header';
import Tab1 from './components/Tab1';
import MisReport from './components/MisReport';
import BranchAnalysis from './components/BranchAnalysis';
import PreapprovedFunnelTrend from './components/PreapprovedFunnelTrend';
import LoginPage from './components/LoginPage';
import SplashScreen from './components/SplashScreen';
import AdminLogin from './components/AdminLogin';
import DataUpload from './components/DataUpload';
import { getAdminToken, setAdminToken, clearAdminToken } from './admin';

import { useApiData } from './hooks/useApiData';
import { isLoggedIn, logout, handleAuthCallback, authHeaders } from './auth';

const TABS = [
  'Strategic Overview',
  'MIS Report',
  'Branch-wise Analysis',
  'Preapproved Conversion',
];

// How often the dashboard tells the backend "still here" while visible, so
// services/usage_log.py can derive stayback time from the gap between a
// session's login and its last ping. See routes/usage.py's /api/usage/ping.
const USAGE_PING_INTERVAL_MS = 30_000;

// activeTab value for the admin-only Data Upload tab, which sits outside TABS.
const ADMIN_TAB = -1;

function App() {
  const [loggedIn, setLoggedIn] = useState(true);
  const [showSplash, setShowSplash] = useState(false);
  const handleSplashDone = useCallback(() => setShowSplash(false), []);
  const [adminToken, setAdminTokenState] = useState(getAdminToken);
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const [activeTab, setActiveTab] = useState(() => (getAdminToken() ? ADMIN_TAB : 0));

  const handleAdminSignedIn = useCallback((token) => {
    setAdminToken(token);
    setAdminTokenState(token);
    setShowAdminLogin(false);
    setActiveTab(ADMIN_TAB);
  }, []);
  const closeAdminLogin = useCallback(() => setShowAdminLogin(false), []);
  const exitAdmin = useCallback(() => {
    clearAdminToken();
    setAdminTokenState('');
    setActiveTab(0);
  }, []);
  const handleAdminExpired = useCallback(() => {
    exitAdmin();
    setShowAdminLogin(true);
  }, [exitAdmin]);
  const [filters, setFilters] = useState({
    lob: 'MFI (Microfinance)',
    metric: 'Number of Customers',
    zone: 'All Zones',
    state: [],
    branchId: 'All Branches',
    zonalHead: '',
    division: 'All Divisions',
    area: 'All Areas',
    dateFrom: '2025-01-01',
    dateTo: new Date().toISOString().slice(0, 10),
  });
  const { data, loading, filtering, error, misData, misLoading, misError, dataTimestamp, prevMonthDisbursement } = useApiData(filters, loggedIn);

  // Heartbeat for the Usage Analytics tab — only while logged in and the tab
  // is actually visible, so stayback time reflects focus time, not a
  // minimized/backgrounded browser left open overnight.
  useEffect(() => {
    if (!loggedIn) return;
    const ping = () => {
      if (document.visibilityState !== 'visible') return;
      fetch('/api/usage/ping', { method: 'POST', headers: authHeaders() }).catch(() => {});
    };
    ping();
    const id = setInterval(ping, USAGE_PING_INTERVAL_MS);
    return () => clearInterval(id);
  }, [loggedIn]);

  if (!loggedIn) return (
    <>
      <LoginPage onLogin={() => setLoggedIn(true)} />
      {showSplash && <SplashScreen onDone={handleSplashDone} />}
    </>
  );

  function handleLogout() {
    exitAdmin();
    logout();
    setLoggedIn(false);
  }

  const onAdminTab = activeTab === ADMIN_TAB && Boolean(adminToken);

  const renderTabContent = () => {
    if (onAdminTab) return <DataUpload token={adminToken} onSessionExpired={handleAdminExpired} />;
    if (activeTab === 0) return <Tab1 data={data} loading={loading} error={error} filters={filters} prevMonthDisbursement={prevMonthDisbursement} />;
    // Retention Strategies is out of TABS for now (not in the Retail design):
    // <RetentionStrategies disb={rawDisb} rej={rawRej} summary={data} loading={loading} gnaniFunnel={gnaniFunnel} distaFunnel={distaFunnel} />
    if (activeTab === 1) return <MisReport data={misData} loading={misLoading} error={misError} filters={filters} summary={data} />;
    if (activeTab === 2) return (
      <BranchAnalysis
        selectedStates={filters.state}
        selectedZonalHeads={filters.zonalHead ? filters.zonalHead.split(',').map(z => z.trim()).filter(Boolean) : []}
      />
    );
    if (activeTab === 3) return <PreapprovedFunnelTrend />;
    return null;
  };

  return (
    <div className="app-shell">
      <Header
        onLogout={handleLogout}
        dataTimestamp={dataTimestamp}
        isAdmin={Boolean(adminToken)}
        // Admin (Data Upload) always talks to the real backend, mock mode or not.
        onAdminToggle={adminToken ? exitAdmin : () => setShowAdminLogin(true)}
      />

      {showAdminLogin && <AdminLogin onSuccess={handleAdminSignedIn} onCancel={closeAdminLogin} />}

      {filtering && !loading && !onAdminTab && (
        <div style={{ position: 'sticky', top: 0, zIndex: 100 }}>
          <div style={{
            height: 3,
            background: 'linear-gradient(90deg, var(--brand), #93c5fd, var(--brand))',
            backgroundSize: '200% 100%',
            animation: 'filterSweep 1.2s linear infinite',
          }} />
          <div style={{
            background: 'var(--brand-tint)',
            borderBottom: '1px solid rgba(47,111,181,0.18)',
            padding: '5px 16px',
            fontSize: 12,
            color: 'var(--brand-dark)',
            fontWeight: 500,
            letterSpacing: 0.2,
          }}>
            Updating data for selected filters…
          </div>
        </div>
      )}

      <div className="tabs-container">
        <div className="tab-list">
          {adminToken && (
            <button
              className={`tab-btn ${activeTab === ADMIN_TAB ? 'active' : ''}`}
              onClick={() => setActiveTab(ADMIN_TAB)}
            >
              Data Upload
            </button>
          )}
          {TABS.map((t, i) => (
            <button
              key={i}
              className={`tab-btn ${activeTab === i ? 'active' : ''}`}
              onClick={() => setActiveTab(i)}
            >
              {t}
            </button>
          ))}
        </div>
        {!onAdminTab && <FilterBar filters={filters} setFilters={setFilters} />}
      </div>

      <div className="tab-content">
        {renderTabContent()}

        {!onAdminTab && (
          <div className="tab-nav">
            <button
              className="nav-btn"
              onClick={() => setActiveTab((t) => t - 1)}
              disabled={activeTab === 0}
            >
              ← Previous
            </button>
            <button
              className="nav-btn"
              onClick={() => setActiveTab((t) => t + 1)}
              disabled={activeTab === TABS.length - 1}
            >
              Next →
            </button>
          </div>
        )}
      </div>

      <div className="footer">
        © {new Date().getFullYear()} IIFL Samasta · All rights reserved
      </div>
    </div>
  );
}

export default App;
