import React, { useState, useCallback } from 'react';
import DecisionTree from './DecisionTree';
import DisbursementSection from './DisbursementSection';
import AmountSection from './AmountSection';
import AISummaryButton from './AISummaryButton';
import { fmt, pctOf } from '../utils';
import './Tab1.css';
import { downloadFile, filterParams } from '../download';

function DownloadButton({ label, url, fallbackName }) {
  const [busy, setBusy] = useState(false);
  const handleDownload = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try { await downloadFile(url, fallbackName); } finally { setBusy(false); }
  }, [busy, url, fallbackName]);
  return (
    <button onClick={handleDownload} disabled={busy} className="t1-btn">
      {busy ? 'Preparing...' : label}
    </button>
  );
}

function DownloadMasterButton({ filters = {} }) {
  const qs = filterParams(filters).toString();
  return <DownloadButton label="⬇ Download Summary"
    url={`/api/export/decision-tree${qs ? `?${qs}` : ''}`}
    fallbackName={`Decision_Tree_Summary_${new Date().toISOString().slice(0, 10)}.xlsx`} />;
}

// Every pre-approved customer in the current filter, with their status
// (Disbursed / Logged In / Not Logged In) - the real list behind the tree.
function DownloadPreapprovedListButton({ filters = {} }) {
  const qs = filterParams(filters, { preapproved: 'true' }).toString();
  return <DownloadButton label="⬇ Download Preapproved List"
    url={`/api/export/clients?${qs}`}
    fallbackName={`Preapproved_${new Date().toISOString().slice(0, 10)}.csv`} />;
}

function SectionHeader({ title, subtitle }) {
  return (
    <div className="section-header">
      <div className="section-title">{title}</div>
      {subtitle && <div className="section-sub">{subtitle}</div>}
    </div>
  );
}

function SplitBarCard({ title, total, totalLabel, parts }) {
  const sum = parts.reduce((a, p) => a + p.value, 0) || 1;
  return (
    <div className="split-card">
      <div className="split-card-title">{title}</div>
      <div className="split-card-total">{fmt(total)}</div>
      <div className="split-card-total-label">{totalLabel}</div>
      <div className="split-bar" role="img" aria-label={parts.map(p => `${p.label} ${fmt(p.value)}`).join(', ')}>
        {parts.map(p => (
          <div key={p.label} className="split-bar-seg" style={{ width: `${(p.value / sum) * 100}%`, background: p.color }} />
        ))}
      </div>
      <div className="split-legend">
        {parts.map(p => (
          <div key={p.label} className="split-legend-row">
            <span className="split-dot" style={{ background: p.color }} />
            <span className="split-legend-label">{p.label}</span>
            <span className="split-legend-value">{fmt(p.value)}</span>
            <span className="split-legend-pct">{pctOf(p.value, total)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ActionFunnel({ data }) {
  if (!data) return null;
  const sum = key => (data[`pActive${key}`] || 0) + (data[`pInactive${key}`] || 0);
  return (
    <SplitBarCard
      title="Preapproved Log-in Funnel"
      total={data.preapproved || 0}
      totalLabel="Pre-approved"
      parts={[
        { label: 'Disbursed',     value: sum('Disbursed'),   color: 'var(--c-active)' },
        { label: 'Logged In',     value: sum('LoggedIn'),    color: '#f59e0b' },
        { label: 'Not Logged In', value: sum('NotLoggedIn'), color: '#334155' },
      ]}
    />
  );
}

function PortfolioFunnel({ data }) {
  if (!data) return null;
  return (
    <SplitBarCard
      title="Preapproved Active and Inactive Funnel"
      total={data.preapproved || 0}
      totalLabel="Pre-approved Pool"
      parts={[
        { label: 'Active Preapproved',   value: data.pActive || 0,   color: 'var(--c-active)' },
        { label: 'Inactive Preapproved', value: data.pInactive || 0, color: '#a7c4e6' },
      ]}
    />
  );
}

const SPOTLIGHT_KEY = 'crd_spotlight_pct_toggle_seen';

function Tab1({ data, loading, error, filters = {} }) {
  const [showPct, setShowPct] = useState(false);
  const [spotlightDone, setSpotlightDone] = useState(
    () => !!localStorage.getItem(SPOTLIGHT_KEY)
  );

  function dismissSpotlight() {
    localStorage.setItem(SPOTLIGHT_KEY, '1');
    setSpotlightDone(true);
  }

  if (loading && !data) {
    return <div style={{ padding: 40, textAlign: 'center', color: '#64748b' }}>Loading data...</div>;
  }
  if (error && !data) {
    return <div style={{ padding: 40, textAlign: 'center', color: '#dc2626' }}>Error: {error}</div>;
  }

  return (
    <div style={{ position: 'relative', opacity: loading ? 0.5 : 1, pointerEvents: loading ? 'none' : 'auto', transition: 'opacity 0.2s' }}>
      {error && (
        <div style={{ padding: '8px 16px', background: '#fef2f2', color: '#dc2626', borderRadius: 8, marginBottom: 16, fontSize: 13 }}>
          API unavailable — showing fallback data. ({error})
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 8 }}>
        <SectionHeader
          title="Retail Portfolio Churn Tracking"
          subtitle="Strategy Overview: Retail"
        />
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <DownloadMasterButton filters={filters} />
          <DownloadPreapprovedListButton filters={filters} />
          {/* Toggle: # / % with first-time spotlight */}
          <div style={{ position: 'relative' }}>
            {/* Spotlight popover — shown only on first visit */}
            {!spotlightDone && (
              <div style={{
                position: 'absolute', top: 'calc(100% + 12px)', right: 0,
                width: 230, background: '#fff', color: '#1e293b',
                borderRadius: 12, padding: '14px 16px',
                boxShadow: '0 8px 24px rgba(47,111,181,0.18), 0 2px 8px rgba(0,0,0,0.08)',
                border: '1px solid rgba(47,111,181,0.25)',
                zIndex: 999,
                animation: 'fadeInDown 0.25s ease',
              }}>
                {/* Arrow pointing up */}
                <div style={{
                  position: 'absolute', top: -7, right: 18,
                  width: 14, height: 14,
                  background: '#fff',
                  border: '1px solid rgba(47,111,181,0.25)',
                  borderBottom: 'none', borderRight: 'none',
                  transform: 'rotate(45deg)',
                  borderRadius: 2,
                }} />
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6, color: 'var(--brand)' }}>
                  <span>💡</span> Switch view
                </div>
                <div style={{ fontSize: 12, color: '#64748b', lineHeight: 1.6, marginBottom: 12 }}>
                  Toggle between <strong style={{ color: '#0f172a' }}>counts (#)</strong> and <strong style={{ color: '#0f172a' }}>percentages (%)</strong> across the entire decision tree.
                </div>
                <button
                  onClick={dismissSpotlight}
                  style={{
                    width: '100%', padding: '6px 0', fontSize: 12, fontWeight: 600,
                    background: 'var(--brand)', color: '#fff', border: 'none',
                    borderRadius: 7, cursor: 'pointer',
                  }}
                >
                  Got it
                </button>
              </div>
            )}

            <div style={{
              display: 'flex', alignItems: 'center',
              background: '#fff', borderRadius: 20,
              padding: '3px 4px', gap: 2,
              border: spotlightDone ? '1px solid #d5dde8' : '2px solid var(--brand)',
              boxShadow: spotlightDone ? 'none' : '0 0 0 3px rgba(47,111,181,0.15)',
              transition: 'all 0.3s',
            }}>
              <button
                onClick={() => setShowPct(false)}
                style={{
                  padding: '4px 12px', fontSize: 12, fontWeight: 600,
                  borderRadius: 16, border: 'none', cursor: 'pointer',
                  background: !showPct ? 'var(--brand)' : 'transparent',
                  color: !showPct ? '#fff' : '#64748b',
                  transition: 'all 0.15s',
                }}
              >#</button>
              <button
                onClick={() => { setShowPct(true); dismissSpotlight(); }}
                style={{
                  padding: '4px 12px', fontSize: 12, fontWeight: 600,
                  borderRadius: 16, border: 'none', cursor: 'pointer',
                  background: showPct ? 'var(--brand)' : 'transparent',
                  color: showPct ? '#fff' : '#64748b',
                  transition: 'all 0.15s',
                }}
              >%</button>
            </div>
          </div>
          <AISummaryButton tab="overview" data={data} />
        </div>
      </div>

      <DecisionTree data={data} showPct={showPct} />

      <hr className="divider" />

      <SectionHeader title="Preapproved" subtitle="Disbursement action breakdown and portfolio preapproval depth" />
      <div className="split-card-grid">
        <PortfolioFunnel data={data} />
        <ActionFunnel data={data} />
      </div>

      <hr className="divider" />

      <SectionHeader title="Retail Disbursement Status" subtitle="Breakdown of disbursed customers by source classification" />
      <DisbursementSection data={data} />

      <hr className="divider" />

      <SectionHeader title="Total Disbursement vs Net Payable"
        subtitle="Net payable as a share of the total disbursement" />
      <AmountSection amounts={data.amounts} />

    </div>
  );
}

export default Tab1;
