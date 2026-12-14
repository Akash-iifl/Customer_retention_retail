import React, { useState, useEffect } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Cell, LabelList,
} from 'recharts';
import './BranchAnalysis.css';
import { saveCache, loadCache } from '../localCache';
import { authHeaders } from '../auth';
import { ExpandableCard } from './ChartExpand';
import GeographicalView from './GeographicalView';
import WorkforceView from './WorkforceView';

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
  const [geo,        setGeo]        = useState(() => loadCache('geographyStats')    || []);
  const [humanforce, setHumanforce] = useState(() => loadCache('humanforceStats')   || []);
  const [summary,    setSummary]    = useState(() => loadCache('branchSummary')     || null);
  const [branches,   setBranches]   = useState(() => loadCache('branchStats')       || []);
  const [workforce,  setWorkforce]  = useState(() => loadCache('workforceSummary')  || []);
  const [loading,    setLoading]    = useState(
    () => loadCache('geographyStats') === null || loadCache('humanforceStats') === null
  );

  useEffect(() => {
    Promise.all([
      fetch('/api/branch-wise/geography').then(r => r.ok ? r.json() : null),
      fetch('/api/branch-wise/humanforce').then(r => r.ok ? r.json() : null),
      fetch('/api/summary').then(r => r.ok ? r.json() : null),
      fetch('/api/branch-stats').then(r => r.ok ? r.json() : null),
      fetch('/api/v1/workforce-summary').then(r => r.ok ? r.json() : null),
    ]).then(([g, h, s, b, w]) => {
      if (Array.isArray(g)) { setGeo(g);       saveCache('geographyStats',   g); }
      if (Array.isArray(h)) { setHumanforce(h);saveCache('humanforceStats',  h); }
      if (s && !s.detail)   { setSummary(s);   saveCache('branchSummary',    s); }
      if (Array.isArray(b)) { setBranches(b);  saveCache('branchStats',      b); }
      if (Array.isArray(w)) { setWorkforce(w); saveCache('workforceSummary', w); }
    }).finally(() => setLoading(false));
  }, []);

  return { geo, humanforce, summary, branches, workforce, loading };
}

// Branch IDs under the selected zonal head(s) — {zonalHead: [branchId, ...]}.
// Fetched lazily per zonal head (not re-fetched when only the state filter
// changes) and cached in localStorage the same way FilterBar caches it, so
// switching tabs or re-picking a zonal head later is instant.
function useZhBranchIds(selectedZonalHeads) {
  const [zhBranchesMap, setZhBranchesMap] = useState(() => loadCache('filterBranchMapZh') || {});
  const zhKey = (selectedZonalHeads || []).join(',');

  useEffect(() => {
    if (!selectedZonalHeads || !selectedZonalHeads.length) return;
    const cached = loadCache('filterBranchMapZh') || {};
    // An empty cached list is never a real answer (every zonal head manages
    // hundreds of branches) - it can only be a leftover from a pre-fix build
    // that did cache failed fetches, or another edge case. Retrying it here
    // makes any such stale entry self-heal on the next selection instead of
    // requiring a manual localStorage clear.
    const missing = selectedZonalHeads.filter(z => !(z in cached) || !cached[z].length);
    if (!missing.length) {
      setZhBranchesMap(cached);
      return;
    }
    Promise.all(missing.map(z =>
      fetch(`/api/filters?zonal_head=${encodeURIComponent(z)}`, { headers: authHeaders() })
        .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then(d => ({ z, branches: (d && d.branches) || [], ok: true }))
        // A failed fetch (503 mid-reload, network error) must NOT be cached as
        // "this zonal head has zero branches" - that would look identical to a
        // genuinely-empty result on the next `z in cached` check and never
        // retry. Only successful lookups are written to the cache; a failed
        // one just leaves that zonal head out of zhBranchesMap for this
        // render (unioned as empty via `|| []` below) and stays "missing" so
        // the next selection change or reload retries it for real.
        .catch(() => ({ z, ok: false }))
    )).then(results => {
      const map = { ...cached };
      results.forEach(({ z, branches, ok }) => { if (ok) map[z] = branches; });
      setZhBranchesMap(map);
      saveCache('filterBranchMapZh', map);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zhKey]);

  if (!selectedZonalHeads || !selectedZonalHeads.length) return null;
  const ids = new Set();
  selectedZonalHeads.forEach(z => (zhBranchesMap[z] || []).forEach(b => ids.add(b)));
  return ids;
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

function TopPerformingStatesTable({ data }) {
  const [expanded, setExpanded] = useState(false);
  const sorted = [...data].sort((a, b) => b.top_performing_pct - a.top_performing_pct);
  const visible = expanded ? sorted : sorted.slice(0, 5);
  return (
    <div>
      <table className="ba-table">
        <thead>
          <tr>
            <th>Rank</th>
            <th>State</th>
            <th>Total Clients</th>
            <th>Disbursed</th>
            <th title="Disbursed ÷ Total Clients × 100">Overall Disbursement Rate %</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((row, i) => (
            <tr key={i}>
              <td style={{ fontWeight: 700, color: i < 3 ? '#10b981' : '#64748b' }}>#{i + 1}</td>
              <td>
                <span style={{
                  background: stateColor(row.state) + '22', color: stateColor(row.state),
                  padding: '4px 10px', borderRadius: 6, fontWeight: 700, fontSize: 14,
                }}>{row.state}</span>
              </td>
              <td>{(row.total_clients || 0).toLocaleString()}</td>
              <td style={{ fontWeight: 700, color: '#10b981' }}>{(row.total_disbursed ?? row.disbursed ?? 0).toLocaleString()}</td>
              <td>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div style={{ flex: 1, height: 10, background: '#f1f5f9', borderRadius: 4 }}>
                    <div style={{
                      width: `${Math.min(row.top_performing_pct, 100)}%`, height: '100%', borderRadius: 4,
                      background: row.top_performing_pct >= 15 ? '#10b981' : row.top_performing_pct >= 7 ? '#f59e0b' : '#ef4444',
                    }} />
                  </div>
                  <span style={{
                    fontSize: 15, fontWeight: 800, minWidth: 52,
                    color: row.top_performing_pct >= 15 ? '#10b981' : row.top_performing_pct >= 7 ? '#d97706' : '#dc2626',
                  }}>
                    {row.top_performing_pct}%
                  </span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {sorted.length > 5 && (
        <div style={{ textAlign: 'center', marginTop: 12 }}>
          <button
            onClick={() => setExpanded(e => !e)}
            style={{
              background: 'none', border: '1.5px solid #4472C4', color: '#4472C4',
              borderRadius: 8, padding: '6px 20px', fontSize: 13, fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {expanded ? '▲ Show Less' : `▼ Show All States`}
          </button>
        </div>
      )}
    </div>
  );
}

/* ── Humanforce Charts ─────────────────────────────────────────────────── */

function COOPreapprovedChart({ data }) {
  if (!data.length) return <div className="ba-empty">No data</div>;
  const sorted = [...data].sort((a, b) => b.preapproved_pct - a.preapproved_pct);
  return (
    <ResponsiveContainer width="100%" height={Math.max(320, sorted.length * 52)}>
      <BarChart data={sorted} layout="vertical" margin={{ left: 20, right: 70 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
        <XAxis type="number" tick={{ fontSize: 14 }} tickFormatter={v => `${v}%`} domain={[0, 100]} />
        <YAxis type="category" dataKey="coo" tick={{ fontSize: 13 }} width={170} />
        <Tooltip
          content={({ payload }) => {
            if (!payload?.length) return null;
            const d = payload[0]?.payload || {};
            return (
              <div style={TOOLTIP_STYLE}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>{d.coo}</div>
                <div>Total Clients (Active + Dropout): <strong>{(d.total_clients || 0).toLocaleString()}</strong></div>
                <div>Pre-approved Clients: <strong style={{ color: '#4472C4' }}>{(d.preapproved || 0).toLocaleString()}</strong></div>
                
                <div style={{ marginTop: 4 }}>= <strong style={{ color: '#4472C4', fontSize: 14 }}>{d.preapproved_pct}%</strong></div>
              </div>
            );
          }}
        />
        <Bar dataKey="preapproved_pct" name="Pre-approval Coverage %" radius={[0, 4, 4, 0]}>
          {sorted.map((d, i) => <Cell key={i} fill={cooColor(i)} />)}
          <LabelList dataKey="preapproved_pct" position="right" formatter={v => `${v}%`}
            style={{ fontSize: 14, fontWeight: 700, fill: '#1e293b' }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function COODisbursementChart({ data }) {
  if (!data.length) return <div className="ba-empty">No data</div>;
  const sorted = [...data].sort((a, b) => b.disb_pct - a.disb_pct);
  return (
    <ResponsiveContainer width="100%" height={Math.max(320, sorted.length * 52)}>
      <BarChart data={sorted} layout="vertical" margin={{ left: 20, right: 70 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
        <XAxis type="number" tick={{ fontSize: 14 }} tickFormatter={v => `${v}%`} domain={[0, 100]} />
        <YAxis type="category" dataKey="coo" tick={{ fontSize: 13 }} width={170} />
        <Tooltip
          content={({ payload }) => {
            if (!payload?.length) return null;
            const d = payload[0]?.payload || {};
            return (
              <div style={TOOLTIP_STYLE}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>{d.coo}</div>
                <div>Pre-approved Clients: <strong>{(d.preapproved || 0).toLocaleString()}</strong></div>
                <div>Disbursed Clients: <strong style={{ color: '#10b981' }}>{(d.disbursed || 0).toLocaleString()}</strong></div>
                
                <div style={{ marginTop: 4 }}>= <strong style={{ color: '#10b981', fontSize: 14 }}>{d.disb_pct}%</strong></div>
              </div>
            );
          }}
        />
        <Bar dataKey="disb_pct" name="Disbursement %" radius={[0, 4, 4, 0]}>
          {sorted.map((d, i) => (
            <Cell key={i} fill={d.disb_pct >= 15 ? '#10b981' : d.disb_pct >= 7 ? '#f59e0b' : '#ef4444'} />
          ))}
          <LabelList dataKey="disb_pct" position="right" formatter={v => `${v}%`}
            style={{ fontSize: 14, fontWeight: 700, fill: '#1e293b' }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/* ── State Head Charts (shown when a single Zonal Head is selected) ────── */

function SHPreapprovedChart({ data }) {
  if (!data.length) return <div className="ba-empty">No data</div>;
  const sorted = [...data].sort((a, b) => b.preapproved_pct - a.preapproved_pct);
  return (
    <ResponsiveContainer width="100%" height={Math.max(320, sorted.length * 52)}>
      <BarChart data={sorted} layout="vertical" margin={{ left: 20, right: 70 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
        <XAxis type="number" tick={{ fontSize: 14 }} tickFormatter={v => `${v}%`} domain={[0, 100]} />
        <YAxis type="category" dataKey="sh_name" tick={{ fontSize: 13 }} width={170} />
        <Tooltip
          content={({ payload }) => {
            if (!payload?.length) return null;
            const d = payload[0]?.payload || {};
            return (
              <div style={TOOLTIP_STYLE}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>{d.sh_name}</div>
                {d.sh_name === 'Not Assigned' && (
                  <div style={{ color: '#f59e0b', marginBottom: 4 }}>
                    No State Head in the SOP sheet for: {(d.states || []).join(', ') || '—'}
                  </div>
                )}
                <div>Total Clients (Active + Dropout): <strong>{(d.total_clients || 0).toLocaleString()}</strong></div>
                <div>Pre-approved Clients: <strong style={{ color: '#4472C4' }}>{(d.preapproved || 0).toLocaleString()}</strong></div>
                <div style={{ marginTop: 4 }}>= <strong style={{ color: '#4472C4', fontSize: 14 }}>{d.preapproved_pct}%</strong></div>
              </div>
            );
          }}
        />
        <Bar dataKey="preapproved_pct" name="Pre-approval Coverage %" radius={[0, 4, 4, 0]}>
          {sorted.map((d, i) => <Cell key={i} fill={d.sh_name === 'Not Assigned' ? '#94a3b8' : cooColor(i)} />)}
          <LabelList dataKey="preapproved_pct" position="right" formatter={v => `${v}%`}
            style={{ fontSize: 14, fontWeight: 700, fill: '#1e293b' }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function SHDisbChart({ data }) {
  if (!data.length) return <div className="ba-empty">No data</div>;
  const sorted = [...data].sort((a, b) => b.disb_pct - a.disb_pct);
  return (
    <ResponsiveContainer width="100%" height={Math.max(320, sorted.length * 52)}>
      <BarChart data={sorted} layout="vertical" margin={{ left: 20, right: 70 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
        <XAxis type="number" tick={{ fontSize: 14 }} tickFormatter={v => `${v}%`} domain={[0, 100]} />
        <YAxis type="category" dataKey="sh_name" tick={{ fontSize: 13 }} width={170} />
        <Tooltip
          content={({ payload }) => {
            if (!payload?.length) return null;
            const d = payload[0]?.payload || {};
            return (
              <div style={TOOLTIP_STYLE}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>{d.sh_name}</div>
                {d.sh_name === 'Not Assigned' && (
                  <div style={{ color: '#f59e0b', marginBottom: 4 }}>
                    No State Head in the SOP sheet for: {(d.states || []).join(', ') || '—'}
                  </div>
                )}
                <div>Pre-approved Clients: <strong>{(d.preapproved || 0).toLocaleString()}</strong></div>
                <div>Disbursed Clients: <strong style={{ color: '#10b981' }}>{(d.disbursed || 0).toLocaleString()}</strong></div>
                <div style={{ marginTop: 4 }}>= <strong style={{ color: '#10b981', fontSize: 14 }}>{d.disb_pct}%</strong></div>
              </div>
            );
          }}
        />
        <Bar dataKey="disb_pct" name="Disbursement %" radius={[0, 4, 4, 0]}>
          {sorted.map((d, i) => (
            <Cell key={i} fill={d.sh_name === 'Not Assigned' ? '#94a3b8' : d.disb_pct >= 15 ? '#10b981' : d.disb_pct >= 7 ? '#f59e0b' : '#ef4444'} />
          ))}
          <LabelList dataKey="disb_pct" position="right" formatter={v => `${v}%`}
            style={{ fontSize: 14, fontWeight: 700, fill: '#1e293b' }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/* ── Branch-level charts (shown when state(s) selected) ───────────────── */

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

/* ── CM-wise charts (shown when state(s) selected) ─────────────────────── */

function CMPreapprovedChart({ data, stateColorMap, multiState }) {
  if (!data.length) return <div className="ba-empty">No CM data for selected state(s)</div>;
  const sorted = [...data].sort((a, b) => b.preapproved_pct - a.preapproved_pct);
  const barH   = Math.max(320, sorted.length * 48);
  return (
    <ResponsiveContainer width="100%" height={barH}>
      <BarChart data={sorted} layout="vertical" margin={{ left: 10, right: 70 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
        <XAxis type="number" tick={{ fontSize: 13 }} tickFormatter={v => `${v}%`} domain={[0, 100]} />
        <YAxis type="category" dataKey="label" tick={{ fontSize: 12 }} width={multiState ? 220 : 180} />
        <Tooltip
          content={({ payload }) => {
            if (!payload?.length) return null;
            const d = payload[0]?.payload || {};
            return (
              <div style={TOOLTIP_STYLE}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>{d.cm_name}</div>
                {multiState && <div style={{ color: stateColorMap[d.state], fontWeight: 600, marginBottom: 4 }}>{d.state}</div>}
                <div style={{ borderBottom: '1px solid #334155', marginBottom: 6, paddingBottom: 6 }}>
                  <div>Active Clients: <strong>{(d.active || 0).toLocaleString()}</strong>
                    {d.active_pre > 0 && <span style={{ color: '#4472C4' }}> ({d.active_pre.toLocaleString()} pre-approved)</span>}
                  </div>
                  <div>Inactive Clients: <strong>{(d.inactive || 0).toLocaleString()}</strong>
                    {d.inactive_pre > 0 && <span style={{ color: '#8b5cf6' }}> ({d.inactive_pre.toLocaleString()} pre-approved)</span>}
                  </div>
                </div>
                <div>Total Pre-approved: <strong style={{ color: '#4472C4' }}>{(d.preapproved || 0).toLocaleString()}</strong></div>
                <div style={{ marginTop: 4 }}>Coverage: <strong style={{ color: '#4472C4', fontSize: 14 }}>{d.total_clients > 0 ? `${d.preapproved_pct}%` : '—'}</strong></div>
              </div>
            );
          }}
        />
        <Bar dataKey="preapproved_pct" name="Pre-approval Coverage %" radius={[0, 4, 4, 0]}>
          {sorted.map((d, i) => <Cell key={i} fill={stateColorMap[d.state] || cooColor(i)} />)}
          <LabelList dataKey="preapproved_pct" position="right" formatter={v => `${v}%`}
            style={{ fontSize: 13, fontWeight: 700, fill: '#1e293b' }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function CMDisbChart({ data, stateColorMap, multiState }) {
  if (!data.length) return <div className="ba-empty">No CM data for selected state(s)</div>;
  const sorted = [...data].sort((a, b) => b.disb_pct - a.disb_pct);
  const barH   = Math.max(320, sorted.length * 48);
  return (
    <ResponsiveContainer width="100%" height={barH}>
      <BarChart data={sorted} layout="vertical" margin={{ left: 10, right: 70 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
        <XAxis type="number" tick={{ fontSize: 13 }} tickFormatter={v => `${v}%`} />
        <YAxis type="category" dataKey="label" tick={{ fontSize: 12 }} width={multiState ? 220 : 180} />
        <Tooltip
          content={({ payload }) => {
            if (!payload?.length) return null;
            const d = payload[0]?.payload || {};
            return (
              <div style={TOOLTIP_STYLE}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>{d.cm_name}</div>
                {multiState && <div style={{ color: stateColorMap[d.state], fontWeight: 600, marginBottom: 4 }}>{d.state}</div>}
                <div>Pre-approved: <strong>{(d.preapproved || 0).toLocaleString()}</strong></div>
                <div>Disbursed: <strong style={{ color: '#10b981' }}>{(d.disbursed || 0).toLocaleString()}</strong></div>
                <div style={{ marginTop: 4 }}>Conversion: <strong style={{ color: '#10b981', fontSize: 14 }}>{d.disb_pct}%</strong></div>
              </div>
            );
          }}
        />
        <Bar dataKey="disb_pct" name="Disbursement Conversion %" radius={[0, 4, 4, 0]}>
          {sorted.map((d, i) => <Cell key={i} fill={stateColorMap[d.state] || cooColor(i)} />)}
          <LabelList dataKey="disb_pct" position="right" formatter={v => `${v}%`}
            style={{ fontSize: 13, fontWeight: 700, fill: '#1e293b' }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function StateLegend({ stateColorMap }) {
  const entries = Object.entries(stateColorMap);
  if (entries.length <= 1) return null;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px', marginBottom: 12 }}>
      {entries.map(([state, color]) => (
        <span key={state} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <span style={{ width: 12, height: 12, borderRadius: 3, background: color, display: 'inline-block' }} />
          <span style={{ color: '#374151', fontWeight: 500 }}>{state}</span>
        </span>
      ))}
    </div>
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

function StateKpiStrip({ branchesForState, cmDataForState, stateColor }) {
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

export default function BranchAnalysis({ selectedStates = [], selectedZonalHeads = [] }) {
  const { geo, humanforce, summary, branches, workforce, loading } = useBranchData();
  const zhBranchIds = useZhBranchIds(selectedZonalHeads);

  const hasStateFilter = selectedStates && selectedStates.length > 0;
  const multiState     = selectedStates && selectedStates.length > 1;
  const hasZhFilter    = !!zhBranchIds;

  // Active tab — reset when selectedStates changes
  const [activeTab, setActiveTab] = useState(() => selectedStates?.[0] || null);
  const [branchPage, setBranchPage] = useState(0);
  const statesKey = (selectedStates || []).join(',');
  const zhKey     = (selectedZonalHeads || []).join(',');
  useEffect(() => {
    setActiveTab(selectedStates?.[0] || null);
    setBranchPage(0);
  }, [statesKey, zhKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Build state → color map
  const stateColorMap = {};
  if (selectedStates) {
    selectedStates.forEach((s, i) => {
      stateColorMap[s] = STATE_PALETTE[i % STATE_PALETTE.length];
    });
  }

  // Branch name lookup from SOP (workforce-summary is the authoritative source)
  const branchNameMap = {};
  workforce.forEach(w => { if (w.branch_id) branchNameMap[w.branch_id] = w.branch_name; });

  // ── All branch data (for selected states / zonal heads) ─────────────────
  const allBranchData = branches
    .filter(b => !hasStateFilter || selectedStates.includes(b.state))
    .filter(b => !hasZhFilter || zhBranchIds.has(b.branch_id))
    .map(b => {
      const totalClients    = (b.active || 0) + (b.inactive || 0);
      const preapproved_pct = totalClients > 0
        ? parseFloat((b.preapproved / totalClients * 100).toFixed(1)) : 0;
      const disb_pct = b.preapproved > 0
        ? parseFloat((b.disbursed / b.preapproved * 100).toFixed(1)) : 0;
      const name = branchNameMap[b.branch_id] || b.branch_name || b.branch_id;
      return { ...b, total_clients: totalClients, preapproved_pct, disb_pct,
               branch_name: name, label: name };
    });

  // ── Branches for the active tab ─────────────────────────────────────────
  const tabBranches = multiState
    ? allBranchData.filter(b => b.state === activeTab)
    : allBranchData;

  // ── CM data keyed by state ──────────────────────────────────────────────
  const cmByState = {};
  const filteredWorkforce = workforce
    .filter(w => !hasStateFilter || selectedStates.includes(w.state))
    .filter(w => !hasZhFilter || zhBranchIds.has(w.branch_id));

  filteredWorkforce.forEach(w => {
    const cmEntry = (w.path || []).find(p => p.role === 'Cluster Manager');
    if (!cmEntry) return;
    const st  = w.state;
    const key = `${cmEntry.label}__${st}`;
    if (!cmByState[st]) cmByState[st] = {};
    if (!cmByState[st][key]) {
      cmByState[st][key] = {
        cm_name: cmEntry.label, state: st,
        preapproved: 0, active_pre: 0, inactive_pre: 0,
        disbursed: 0, active: 0, inactive: 0,
      };
    }
    cmByState[st][key].preapproved  += w.preapproved  || 0;
    cmByState[st][key].active_pre   += w.active_pre   || 0;
    cmByState[st][key].inactive_pre += w.inactive_pre || 0;
    cmByState[st][key].disbursed    += w.disbursed    || 0;
    cmByState[st][key].active       += w.active       || 0;
    cmByState[st][key].inactive     += w.inactive     || 0;
  });

  const toCmChartData = (stateObj) => Object.values(stateObj || {}).map(d => {
    const total_clients   = (d.active || 0) + (d.inactive || 0);
    const preapproved_pct = total_clients > 0
      ? parseFloat((d.preapproved / total_clients * 100).toFixed(1)) : 0;
    const disb_pct = d.preapproved > 0
      ? parseFloat((d.disbursed / d.preapproved * 100).toFixed(1)) : 0;
    return { ...d, total_clients, preapproved_pct, disb_pct, label: d.cm_name };
  });

  const tabCmData = multiState
    ? toCmChartData(cmByState[activeTab] || {})
    : toCmChartData(Object.values(cmByState).reduce((acc, s) => ({ ...acc, ...s }), {}));

  const tabColor = stateColorMap[activeTab] || '#4472C4';

  // ── Zonal Head selected (no state - mutually exclusive with State now):
  // State Wise narrows to just the states this zonal head manages, and State
  // Head Wise replaces the national Zonal Head Wise comparison (comparing
  // zonal heads stops being meaningful once exactly one is selected). Reuses
  // filteredWorkforce, which is already narrowed to zhBranchIds when no state
  // is active. Any branch with no State Head in the SOP sheet is pooled into
  // one "Not Assigned" bucket rather than silently dropped - it can only ever
  // combine branches from the currently selected zonal head, since
  // filteredWorkforce never contains another zonal head's branches to begin with.
  // The Active/Dropout/Preapproved files (geo's source) never use "Bihar-1"/
  // "Bihar-2" - checked all three, they only ever say "Bihar". Only the SOP
  // sheet splits it into sub-regions (each under exactly one Zonal COO,
  // never the same one). STATE_MERGE_MAP only folds "Bihar-2" -> "Bihar" (a
  // no-op for these files - neither variant appears in them at all); mapping
  // "Bihar-1" here too, so a zone managing the Bihar-1 half still matches
  // geo's single "Bihar" row instead of silently matching nothing.
  const zhStates = hasZhFilter
    ? new Set(filteredWorkforce.map(w => (w.state === 'Bihar-1' ? 'Bihar' : w.state)).filter(Boolean))
    : null;
  // "Bihar" here is a merged label - but Bihar-1 and Bihar-2 are each under
  // exactly one Zonal COO, never the same one, so a merged "Bihar" bar in a
  // zonal-head-scoped chart would only ever be that zone's half of Bihar,
  // not the whole state. Relabelled with the zonal head name so that partial
  // coverage doesn't read as full-state coverage.
  const scopedGeo = hasZhFilter
    ? geo.filter(d => zhStates.has(d.state)).map(d => (
        d.state === 'Bihar' ? { ...d, state: `Bihar (${selectedZonalHeads.join(', ')})` } : d
      ))
    : geo;

  const shByZone = {};
  if (hasZhFilter) {
    filteredWorkforce.forEach(w => {
      const shEntry = (w.path || []).find(p => p.role === 'State Head');
      const key = shEntry ? shEntry.label : 'Not Assigned';
      if (!shByZone[key]) {
        shByZone[key] = {
          sh_name: key, preapproved: 0, active_pre: 0, inactive_pre: 0,
          disbursed: 0, active: 0, inactive: 0, states: new Set(),
        };
      }
      shByZone[key].preapproved  += w.preapproved  || 0;
      shByZone[key].active_pre   += w.active_pre   || 0;
      shByZone[key].inactive_pre += w.inactive_pre || 0;
      shByZone[key].disbursed    += w.disbursed    || 0;
      shByZone[key].active       += w.active       || 0;
      shByZone[key].inactive     += w.inactive     || 0;
      if (w.state) shByZone[key].states.add(w.state);
    });
  }
  const shZoneData = Object.values(shByZone).map(d => {
    const total_clients   = (d.active || 0) + (d.inactive || 0);
    const preapproved_pct = total_clients > 0
      ? parseFloat((d.preapproved / total_clients * 100).toFixed(1)) : 0;
    const disb_pct = d.preapproved > 0
      ? parseFloat((d.disbursed / d.preapproved * 100).toFixed(1)) : 0;
    return { ...d, total_clients, preapproved_pct, disb_pct, states: [...d.states].sort() };
  });

  // ── Global KPI values ───────────────────────────────────────────────────
  let totalClients, totalPre, overallPrePct, totalPreDisb, overallDisbPct;

  if ((hasStateFilter || hasZhFilter) && allBranchData.length > 0) {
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

      {/* Global KPI strip */}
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

      {/* ── No state selected: state-level (+ COO-wise, or State Head Wise
           when a Zonal Head is active - State and Zonal Head are mutually
           exclusive filters, so this is never both at once) ───────────── */}
      {!hasStateFilter && (
        <>
          <SectionDivider title="State Wise"
            subtitle={hasZhFilter
              ? `States managed by ${selectedZonalHeads.join(', ')} · Preapproval coverage & disbursement conversion`
              : 'State-level preapproval coverage · Disbursement conversion'}
            color="#4472C4" />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginBottom: 20 }}>
            <ExpandableCard className="ba-card ba-card-wide" title="State-wise Pre-approval Coverage %">
              <CardTitle>State-wise Pre-approval Coverage %</CardTitle>
              <div style={{ fontSize: 14, color: '#64748b', marginBottom: 12 }}>
                Pre-approved clients as % of total client base per state
              </div>
              {loading ? <div className="ba-empty">Loading...</div> : <StatePreapprovedPctChart data={scopedGeo} />}
            </ExpandableCard>
            <ExpandableCard className="ba-card ba-card-wide" title="State-wise Disbursement Conversion Rate %">
              <CardTitle>State-wise Disbursement Conversion Rate %</CardTitle>
              <div style={{ fontSize: 14, color: '#64748b', marginBottom: 12 }}>
                Disbursements as % of pre-approved pool per state
              </div>
              {loading ? <div className="ba-empty">Loading...</div> : <StateDisbRateChart data={scopedGeo} />}
            </ExpandableCard>
          </div>

          {hasZhFilter ? (
            <>
              <SectionDivider title="State Head Wise"
                subtitle={`State Head-level performance under ${selectedZonalHeads.join(', ')} · States with no State Head in the SOP sheet are grouped as "Not Assigned"`}
                color="#00B050" />
              <div className="ba-grid" style={{ marginBottom: 20 }}>
                <ExpandableCard className="ba-card" title="State Head-wise Pre-approval Coverage %">
                  <CardTitle>State Head-wise Pre-approval Coverage %</CardTitle>
                  <div style={{ fontSize: 14, color: '#64748b', marginBottom: 12 }}>
                    Pre-approved clients as % of total clients under each State Head's branches
                  </div>
                  {loading ? <div className="ba-empty">Loading...</div>
                    : <SHPreapprovedChart data={shZoneData} />}
                </ExpandableCard>
                <ExpandableCard className="ba-card" title="State Head-wise Disbursement Conversion Rate %">
                  <CardTitle>State Head-wise Disbursement Conversion Rate %</CardTitle>
                  <div style={{ fontSize: 14, color: '#64748b', marginBottom: 12 }}>
                    Disbursed clients as % of pre-approved pool under each State Head's branches
                  </div>
                  {loading ? <div className="ba-empty">Loading...</div>
                    : <SHDisbChart data={shZoneData} />}
                </ExpandableCard>
              </div>
            </>
          ) : (
            <>
              <SectionDivider title="Zonal Head Wise"
                subtitle="Zonal COO-level preapproval and disbursement performance across all managed branches"
                color="#00B050" />
              <div className="ba-grid" style={{ marginBottom: 20 }}>
                <ExpandableCard className="ba-card" title="Zonal Head-wise Pre-approval Coverage %">
                  <CardTitle>Zonal Head-wise Pre-approval Coverage %</CardTitle>
                  <div style={{ fontSize: 14, color: '#64748b', marginBottom: 12 }}>
                    Pre-approved clients as % of total clients under each Zonal Head's branches
                  </div>
                  {loading ? <div className="ba-empty">Loading...</div>
                    : humanforce.length ? <COOPreapprovedChart data={humanforce} />
                    : <div className="ba-empty">No COO data available</div>}
                </ExpandableCard>
                <ExpandableCard className="ba-card" title="Zonal Head-wise Disbursement Conversion Rate %">
                  <CardTitle>Zonal Head-wise Disbursement Conversion Rate %</CardTitle>
                  <div style={{ fontSize: 14, color: '#64748b', marginBottom: 12 }}>
                    Disbursed clients as % of pre-approved pool under each Zonal Head's branches
                  </div>
                  {loading ? <div className="ba-empty">Loading...</div>
                    : humanforce.length ? <COODisbursementChart data={humanforce} />
                    : <div className="ba-empty">No COO data available</div>}
                </ExpandableCard>
              </div>
            </>
          )}
        </>
      )}

      {/* ── State(s) selected: tabbed branch + CM view ──────────────── */}
      {hasStateFilter && (
        <>
          {/* ── Branch Wise ─────────────────────────── */}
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

          {/* Per-state KPI strip */}
          {!loading && tabBranches.length > 0 && (
            <StateKpiStrip
              branchesForState={tabBranches}
              cmDataForState={tabCmData}
              stateColor={tabColor}
            />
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

          {/* ── CM Wise ─────────────────────────────── */}
          <SectionDivider title="Cluster Manager Wise"
            subtitle={multiState
              ? `CM performance for ${activeTab || '—'} · Switch state tab above to compare`
              : 'CM-level aggregated performance'}
            color="#00B050" />

          {multiState && (
            <StateTabBar
              states={selectedStates} activeState={activeTab}
              onSelect={setActiveTab} stateColorMap={stateColorMap}
            />
          )}

          <div className="ba-grid" style={{ marginBottom: 20 }}>
            <ExpandableCard className="ba-card" title="CM-wise Pre-approval Coverage %">
              <CardTitle>CM-wise Pre-approval Coverage %</CardTitle>
              <div style={{ fontSize: 14, color: '#64748b', marginBottom: 12 }}>
                Pre-approved clients as % of active clients under each Cluster Manager
              </div>
              {loading ? <div className="ba-empty">Loading...</div>
                : <CMPreapprovedChart data={tabCmData} stateColorMap={stateColorMap} multiState={false} />}
            </ExpandableCard>

            <ExpandableCard className="ba-card" title="CM-wise Disbursement Conversion Rate %">
              <CardTitle>CM-wise Disbursement Conversion Rate %</CardTitle>
              <div style={{ fontSize: 14, color: '#64748b', marginBottom: 12 }}>
                Disbursed clients as % of pre-approved pool under each Cluster Manager
              </div>
              {loading ? <div className="ba-empty">Loading...</div>
                : <CMDisbChart data={tabCmData} stateColorMap={stateColorMap} multiState={false} />}
            </ExpandableCard>
          </div>
        </>
      )}
    </div>
  );
}
