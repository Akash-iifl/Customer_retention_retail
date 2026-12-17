import React, { useState, useEffect } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Cell, LabelList,
} from 'recharts';
import './BranchAnalysis.css';
import { saveCache, loadCache } from '../localCache';
import { ExpandableCard } from './ChartExpand';

// Retail design palette: mostly one blue family, with a few contrasting
// accents so neighbouring bars stay distinguishable.
const STATE_PALETTE = [
  '#5b9bd5', '#3f7fcf', '#2f6fb5', '#4a86c5', '#5b9bd5',
  '#3f7fcf', '#ef4444', '#2f6fb5', '#255f9e', '#2f6fb5',
  '#3f7fcf', '#255f9e', '#334155', '#f87191', '#5b9bd5',
  '#4a86c5', '#255f9e', '#334155', '#f87171', '#5b9bd5',
  '#3f7fcf',
];
function stateColor(s, i) { return STATE_PALETTE[i % STATE_PALETTE.length]; }

const COO_PALETTE = [
  '#4472C4', '#00B050', '#f59e0b', '#ec4899', '#8b5cf6',
  '#06b6d4', '#ef4444', '#10b981', '#f97316', '#6366f1',
];
function cooColor(i) { return COO_PALETTE[i % COO_PALETTE.length]; }

const TOOLTIP_STYLE = {
  background: '#1e293b', padding: '12px 16px',
  borderRadius: 8, fontSize: 15, color: '#f1f5f9',
};

function useBranchData() {
  const [geo,      setGeo]      = useState(() => loadCache('geographyStats') || []);
  const [summary,  setSummary]  = useState(() => loadCache('branchSummary')  || null);
  const [branches, setBranches] = useState(() => loadCache('branchStats')    || []);
  const [loading,  setLoading]  = useState(() => loadCache('geographyStats') === null);

  useEffect(() => {
    Promise.all([
      fetch('/api/branch-wise/geography').then(r => r.ok ? r.json() : null),
      fetch('/api/summary').then(r => r.ok ? r.json() : null),
      fetch('/api/branch-stats').then(r => r.ok ? r.json() : null),
    ]).then(([g, s, b]) => {
      if (Array.isArray(g)) { setGeo(g);      saveCache('geographyStats', g); }
      if (s && !s.detail)   { setSummary(s);  saveCache('branchSummary',  s); }
      if (Array.isArray(b)) { setBranches(b); saveCache('branchStats',    b); }
    }).finally(() => setLoading(false));
  }, []);

  return { geo, summary, branches, loading };
}

function SectionDivider({ title, subtitle, color = '#4472C4' }) {
  return (
    <div className="ba-section-divider" style={{ borderLeftColor: color }}>
      <div className="ba-section-title" style={{ color: color === '#4472C4' ? '#1e3a8a' : '#065f46' }}>{title}</div>
      {subtitle && <div className="ba-section-subtitle">{subtitle}</div>}
    </div>
  );
}

function CardTitle({ children }) {
  return <div className="ba-card-title">{children}</div>;
}


/* ── Geography Charts ──────────────────────────────────────────────────── */

function StatePreapprovedPctChart({ data }) {
  if (!data.length) return <div className="ba-empty">No data</div>;
  const sorted = [...data].sort((a, b) => b.preapproved_pct - a.preapproved_pct);
  return (
    <ResponsiveContainer width="100%" height={380}>
      <BarChart data={sorted} margin={{ bottom: 80, left: 10 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
        <XAxis dataKey="state" tick={{ fontSize: 12 }} angle={-35} textAnchor="end" interval={0} />
        <YAxis tick={{ fontSize: 15 }} tickFormatter={v => `${v}%`} domain={[0, 100]} />
        <Tooltip
          content={({ payload, label }) => {
            if (!payload?.length) return null;
            const d = payload[0]?.payload || {};
            return (
              <div style={TOOLTIP_STYLE}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>{label}</div>
                <div>Total Clients (Active and Inactive): <strong>{(d.total_clients || 0).toLocaleString()}</strong></div>
                <div>Pre-approved Clients: <strong style={{ color: '#4472C4' }}>{(d.preapproved || 0).toLocaleString()}</strong></div>
                
                <div style={{ marginTop: 4 }}>= <strong style={{ color: '#4472C4', fontSize: 14 }}>{d.preapproved_pct}%</strong></div>
              </div>
            );
          }}
        />
        <Bar dataKey="preapproved_pct" name="Pre-approval Coverage %" radius={[6, 6, 0, 0]}>
          {sorted.map((d, i) => <Cell key={i} fill={stateColor(d.state, i)} />)}
          <LabelList dataKey="preapproved_pct" position="top" formatter={v => `${v}%`}
            style={{ fontSize: 14, fontWeight: 700, fill: '#1e293b' }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function StateDisbRateChart({ data }) {
  if (!data.length) return <div className="ba-empty">No data</div>;
  const sorted = [...data].sort((a, b) => b.disb_rate - a.disb_rate);
  return (
    <ResponsiveContainer width="100%" height={380}>
      <BarChart data={sorted} margin={{ bottom: 80, left: 10 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
        <XAxis dataKey="state" tick={{ fontSize: 12 }} angle={-35} textAnchor="end" interval={0} />
        <YAxis tick={{ fontSize: 15 }} tickFormatter={v => `${v}%`} />
        <Tooltip
          content={({ payload, label }) => {
            if (!payload?.length) return null;
            const d = payload[0]?.payload || {};
            return (
              <div style={TOOLTIP_STYLE}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>{label}</div>
                <div>Pre-approved Clients: <strong>{(d.preapproved || 0).toLocaleString()}</strong></div>
                <div>Disbursed Clients: <strong style={{ color: '#10b981' }}>{(d.disbursed || 0).toLocaleString()}</strong></div>
                
                <div style={{ marginTop: 4 }}>= <strong style={{ color: '#10b981', fontSize: 14 }}>{d.disb_rate}%</strong></div>
              </div>
            );
          }}
        />
        <Bar dataKey="disb_rate" name="Disbursement Conversion Rate %" radius={[6, 6, 0, 0]}>
          {sorted.map((d, i) => (
            <Cell key={i} fill={d.disb_rate >= 50 ? '#10b981' : d.disb_rate >= 25 ? '#f59e0b' : '#ef4444'} />
          ))}
          <LabelList dataKey="disb_rate" position="top" formatter={v => `${v}%`}
            style={{ fontSize: 14, fontWeight: 700, fill: '#1e293b' }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

const PAGE_SIZE = 15;

function PageControls({ page, totalPages, onPage }) {
  if (totalPages <= 1) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, marginTop: 10 }}>
      <button
        onClick={() => onPage(p => Math.max(0, p - 1))}
        disabled={page === 0}
        style={{
          padding: '5px 14px', borderRadius: 6, border: '1.5px solid #cbd5e1',
          background: page === 0 ? '#f8fafc' : '#fff', color: page === 0 ? '#94a3b8' : '#1e293b',
          fontWeight: 600, fontSize: 13, cursor: page === 0 ? 'default' : 'pointer',
        }}
      >← Prev</button>
      <span style={{ fontSize: 13, color: '#64748b', fontWeight: 500 }}>
        Page {page + 1} / {totalPages}
      </span>
      <button
        onClick={() => onPage(p => Math.min(totalPages - 1, p + 1))}
        disabled={page === totalPages - 1}
        style={{
          padding: '5px 14px', borderRadius: 6, border: '1.5px solid #cbd5e1',
          background: page === totalPages - 1 ? '#f8fafc' : '#fff',
          color: page === totalPages - 1 ? '#94a3b8' : '#1e293b',
          fontWeight: 600, fontSize: 13, cursor: page === totalPages - 1 ? 'default' : 'pointer',
        }}
      >Next →</button>
    </div>
  );
}

function BranchPreapprovedPctChart({ data, page, onPage }) {
  if (!data.length) return <div className="ba-empty">No branch data for selected state(s)</div>;
  const sorted     = [...data].sort((a, b) => b.preapproved_pct - a.preapproved_pct);
  const totalPages = Math.ceil(sorted.length / PAGE_SIZE);
  const slice      = sorted.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  return (
    <>
      <ResponsiveContainer width="100%" height={340}>
        <BarChart data={slice} margin={{ bottom: 80, left: 10, right: 10 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
          <XAxis dataKey="label" tick={{ fontSize: 11 }} angle={-35} textAnchor="end" interval={0} />
          <YAxis tick={{ fontSize: 13 }} tickFormatter={v => `${v}%`} domain={[0, 100]} />
          <Tooltip
            content={({ payload, label }) => {
              if (!payload?.length) return null;
              const d = payload[0]?.payload || {};
              return (
                <div style={TOOLTIP_STYLE}>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>{d.branch_name || label}</div>
                  <div>Total Clients: <strong>{(d.total_clients || 0).toLocaleString()}</strong></div>
                  <div>Pre-approved: <strong style={{ color: '#4472C4' }}>{(d.preapproved || 0).toLocaleString()}</strong></div>
                  <div style={{ marginTop: 4 }}>Coverage: <strong style={{ color: '#4472C4', fontSize: 14 }}>{d.preapproved_pct}%</strong></div>
                </div>
              );
            }}
          />
          <Bar dataKey="preapproved_pct" name="Pre-approval Coverage %" radius={[4, 4, 0, 0]}>
            {slice.map((d, i) => <Cell key={i} fill={cooColor(page * PAGE_SIZE + i)} />)}
            <LabelList dataKey="preapproved_pct" position="top" formatter={v => `${v}%`}
              style={{ fontSize: 11, fontWeight: 700, fill: '#1e293b' }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <PageControls page={page} totalPages={totalPages} onPage={onPage} />
    </>
  );
}

function BranchDisbRateChart({ data, page, onPage }) {
  if (!data.length) return <div className="ba-empty">No branch data for selected state(s)</div>;
  const sorted     = [...data].sort((a, b) => b.disb_pct - a.disb_pct);
  const totalPages = Math.ceil(sorted.length / PAGE_SIZE);
  const slice      = sorted.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  return (
    <>
      <ResponsiveContainer width="100%" height={340}>
        <BarChart data={slice} margin={{ bottom: 80, left: 10, right: 10 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
          <XAxis dataKey="label" tick={{ fontSize: 11 }} angle={-35} textAnchor="end" interval={0} />
          <YAxis tick={{ fontSize: 13 }} tickFormatter={v => `${v}%`} />
          <Tooltip
            content={({ payload, label }) => {
              if (!payload?.length) return null;
              const d = payload[0]?.payload || {};
              return (
                <div style={TOOLTIP_STYLE}>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>{d.branch_name || label}</div>
                  <div>Pre-approved: <strong>{(d.preapproved || 0).toLocaleString()}</strong></div>
                  <div>Disbursed: <strong style={{ color: '#10b981' }}>{(d.disbursed || 0).toLocaleString()}</strong></div>
                  <div style={{ marginTop: 4 }}>Conversion: <strong style={{ color: '#10b981', fontSize: 14 }}>{d.disb_pct}%</strong></div>
                </div>
              );
            }}
          />
          <Bar dataKey="disb_pct" name="Disbursement Conversion Rate %" radius={[4, 4, 0, 0]}>
            {slice.map((d, i) => (
              <Cell key={i} fill={d.disb_pct >= 50 ? '#10b981' : d.disb_pct >= 25 ? '#f59e0b' : '#ef4444'} />
            ))}
            <LabelList dataKey="disb_pct" position="top" formatter={v => `${v}%`}
              style={{ fontSize: 11, fontWeight: 700, fill: '#1e293b' }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <PageControls page={page} totalPages={totalPages} onPage={onPage} />
    </>
  );
}
/* ── State tab bar ─────────────────────────────────────────────────────── */

function StateTabBar({ states, activeState, onSelect, stateColorMap }) {
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 16 }}>
      {states.map((s, i) => {
        const color  = stateColorMap[s];
        const active = s === activeState;
        return (
          <button
            key={s}
            onClick={() => onSelect(s)}
            style={{
              padding: '7px 18px', borderRadius: 8, fontSize: 13, fontWeight: 600,
              cursor: 'pointer', transition: 'all 0.15s',
              background: active ? color : color + '18',
              color:      active ? '#fff' : color,
              border:     `2px solid ${color}`,
              boxShadow:  active ? `0 2px 8px ${color}44` : 'none',
            }}
          >
            {s}
          </button>
        );
      })}
    </div>
  );
}

/* ── Mini KPI row for a single state (shown inside tab) ─────────────────── */

function StateKpiStrip({ branchesForState, stateColor }) {
  const totalPre  = branchesForState.reduce((s, b) => s + (b.preapproved  || 0), 0);
  const totalDisb = branchesForState.reduce((s, b) => s + (b.disbursed    || 0), 0);
  const totalCli  = branchesForState.reduce((s, b) => s + (b.total_clients|| 0), 0);
  const prePct    = totalCli > 0 ? (totalPre / totalCli * 100).toFixed(1) : '—';
  const disbPct   = totalPre > 0 ? (totalDisb / totalPre * 100).toFixed(1) : '—';
  const items = [
    { label: 'Branches',            value: branchesForState.length },
    { label: 'Total Clients',       value: totalCli.toLocaleString() },
    { label: 'Pre-approved',        value: totalPre.toLocaleString() },
    { label: 'Pre-approval %',      value: prePct !== '—' ? `${prePct}%` : '—' },
    { label: 'Disbursed',           value: totalDisb.toLocaleString() },
    { label: 'Disbursement Conv. %',value: disbPct !== '—' ? `${disbPct}%` : '—' },
  ];
  return (
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
      {items.map(k => (
        <div key={k.label} style={{
          background: stateColor + '10', border: `1.5px solid ${stateColor}33`,
          borderRadius: 10, padding: '8px 16px', minWidth: 110, textAlign: 'center',
        }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: stateColor }}>{k.value}</div>
          <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>{k.label}</div>
        </div>
      ))}
    </div>
  );
}

/* ── Main component ────────────────────────────────────────────────────── */

export default function BranchAnalysis({ selectedStates = [] }) {
  const { geo, summary, branches, loading } = useBranchData();

  const hasStateFilter = selectedStates && selectedStates.length > 0;
  const multiState     = selectedStates && selectedStates.length > 1;

  // Active tab — reset when selectedStates changes
  const [activeTab, setActiveTab] = useState(() => selectedStates?.[0] || null);
  const [branchPage, setBranchPage] = useState(0);
  const statesKey = (selectedStates || []).join(',');
  useEffect(() => {
    setActiveTab(selectedStates?.[0] || null);
    setBranchPage(0);
  }, [statesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const stateColorMap = {};
  (selectedStates || []).forEach((s, i) => {
    stateColorMap[s] = STATE_PALETTE[i % STATE_PALETTE.length];
  });

  const allBranchData = branches
    .filter(b => !hasStateFilter || selectedStates.includes(b.state))
    .map(b => {
      const totalClients    = (b.active || 0) + (b.inactive || 0);
      const preapproved_pct = totalClients > 0
        ? parseFloat((b.preapproved / totalClients * 100).toFixed(1)) : 0;
      const disb_pct = b.preapproved > 0
        ? parseFloat((b.disbursed / b.preapproved * 100).toFixed(1)) : 0;
      const name = b.branch_name || b.branch_id;
      return { ...b, total_clients: totalClients, preapproved_pct, disb_pct,
               branch_name: name, label: name };
    });

  const tabBranches = multiState
    ? allBranchData.filter(b => b.state === activeTab)
    : allBranchData;
  const tabColor = stateColorMap[activeTab] || '#4472C4';

  let totalClients, totalPre, overallPrePct, totalPreDisb, overallDisbPct;
  if (hasStateFilter && allBranchData.length > 0) {
    totalClients   = allBranchData.reduce((s, b) => s + (b.total_clients || 0), 0);
    totalPre       = allBranchData.reduce((s, b) => s + (b.preapproved   || 0), 0);
    totalPreDisb   = allBranchData.reduce((s, b) => s + (b.disbursed     || 0), 0);
    overallPrePct  = totalClients > 0 ? (totalPre / totalClients * 100).toFixed(1) : '—';
    overallDisbPct = totalPre > 0     ? (totalPreDisb / totalPre * 100).toFixed(1) : '—';
  } else {
    totalClients  = summary?.total_customer_base ?? '—';
    totalPre      = summary?.preapproved ?? '—';
    overallPrePct = (summary?.total_customer_base && summary?.preapproved)
      ? (summary.preapproved / summary.total_customer_base * 100).toFixed(1) : '—';
    totalPreDisb  = geo.reduce((s, d) => s + (d.pre_disbursed || 0), 0);
    overallDisbPct = (summary?.preapproved && totalPreDisb)
      ? (totalPreDisb / summary.preapproved * 100).toFixed(1) : '—';
  }

  const fmtNum = v => typeof v === 'number' ? v.toLocaleString() : v;

  return (
    <div className="ba-wrap">
      <div className="ba-page-header">
        <div className="ba-heading">Branch-wise Analysis</div>
      </div>

      <div className="ba-kpi-row">
        {[
          { label: 'Total Clients',                  value: loading ? '—' : fmtNum(totalClients), color: '#0f172a' },
          { label: 'Total Pre-approved Clients',     value: loading ? '—' : fmtNum(totalPre),     color: '#2f6fb5' },
          { label: 'Pre-approval Coverage %',        value: loading ? '—' : (overallPrePct !== '—' ? `${overallPrePct}%` : '—'), color: '#2f6fb5' },
          { label: 'Disbursement Conversion Rate %', value: loading ? '—' : (overallDisbPct !== '—' ? `${overallDisbPct}%` : '—'), color: '#2f6fb5' },
        ].map(k => (
          <div key={k.label} className="ba-kpi-card">
            <div className="ba-kpi-value" style={{ color: k.color }}>{k.value}</div>
            <div className="ba-kpi-label">{k.label}</div>
          </div>
        ))}
      </div>

      {!hasStateFilter && (
        <>
          <SectionDivider title="State Wise"
            subtitle="State-level preapproval coverage · Disbursement conversion · Select a state to see its branches"
            color="#4472C4" />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginBottom: 20 }}>
            <ExpandableCard className="ba-card ba-card-wide" title="State-wise Pre-approval Coverage %">
              <CardTitle>State-wise Pre-approval Coverage %</CardTitle>
              <div style={{ fontSize: 14, color: '#64748b', marginBottom: 12 }}>
                Pre-approved clients as % of total client base per state
              </div>
              {loading ? <div className="ba-empty">Loading...</div> : <StatePreapprovedPctChart data={geo} />}
            </ExpandableCard>
            <ExpandableCard className="ba-card ba-card-wide" title="State-wise Disbursement Conversion Rate %">
              <CardTitle>State-wise Disbursement Conversion Rate %</CardTitle>
              <div style={{ fontSize: 14, color: '#64748b', marginBottom: 12 }}>
                Disbursements as % of pre-approved pool per state
              </div>
              {loading ? <div className="ba-empty">Loading...</div> : <StateDisbRateChart data={geo} />}
            </ExpandableCard>
          </div>
        </>
      )}

      {hasStateFilter && (
        <>
          <SectionDivider title="Branch Wise"
            subtitle={multiState
              ? 'Select a state tab to view its branches · Pre-approval coverage & disbursement conversion'
              : 'Branch-level pre-approval coverage & disbursement conversion'}
            color="#4472C4" />

          {multiState && (
            <StateTabBar
              states={selectedStates} activeState={activeTab}
              onSelect={s => { setActiveTab(s); setBranchPage(0); }}
              stateColorMap={stateColorMap}
            />
          )}

          {!loading && tabBranches.length > 0 && (
            <StateKpiStrip branchesForState={tabBranches} stateColor={tabColor} />
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginBottom: 20 }}>
            <ExpandableCard className="ba-card ba-card-wide" title="Branch-wise Pre-approval Coverage %">
              <CardTitle>Branch-wise Pre-approval Coverage %</CardTitle>
              <div style={{ fontSize: 14, color: '#64748b', marginBottom: 12 }}>
                Pre-approved clients as % of total client base per branch
              </div>
              {loading ? <div className="ba-empty">Loading...</div>
                : <BranchPreapprovedPctChart data={tabBranches} page={branchPage} onPage={setBranchPage} />}
            </ExpandableCard>

            <ExpandableCard className="ba-card" title="Branch-wise Disbursement Conversion Rate %">
              <CardTitle>Branch-wise Disbursement Conversion Rate %</CardTitle>
              <div style={{ fontSize: 14, color: '#64748b', marginBottom: 12 }}>
                Disbursements as % of pre-approved pool per branch
              </div>
              {loading ? <div className="ba-empty">Loading...</div>
                : <BranchDisbRateChart data={tabBranches} page={branchPage} onPage={setBranchPage} />}
            </ExpandableCard>
          </div>
        </>
      )}
    </div>
  );
}
