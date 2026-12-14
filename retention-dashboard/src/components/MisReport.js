import React, { useState } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, PieChart, Pie, Cell,
} from 'recharts';
import { fmt } from '../utils';
import AISummaryButton from './AISummaryButton';
import './MisReport.css';

const authHeaders = () => {
  const token = localStorage.getItem('auth_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

// Design palette: one blue family for the status donut, red reserved for Not Actioned.
const PIE_COLORS = ['#2f6fb5', '#7aa7dc', '#1e3a8a', '#5b9bd5', '#b9d2ee'];
const C_DISB = '#3f7fcf';
const C_NA   = '#f47174';
const C_TEXT = '#0f172a';
const LOLLIPOP_ACCENTS = ['#4472C4', '#00B050', '#FF6B35', '#7c3aed', '#dc2626', '#0891b2', '#d97706'];

// Short label for the state-comparison bar chart axis.
const STATE_ABBR = { 'Telangana': 'TG', 'Andhra Pradesh': 'AP' };
function stateLabel(s) {
  return STATE_ABBR[s] || s;
}

// Unique StateNames present in a section (data rows), in encounter order
// (the backend already orders AP/Telangana first, then the rest alphabetically).
function sectionStates(section) {
  const safe = Array.isArray(section) ? section : [];
  const seen = [];
  safe.forEach(r => {
    const s = r['StateName'];
    if (r['Row Type'] === 'data' && s && !seen.includes(s)) seen.push(s);
  });
  return seen;
}

// Resolve which states to display: the selected state filter (case-insensitive)
// intersected with what's actually in the data; falls back to all states present.
function resolveStates(section, selected) {
  const present = sectionStates(section);
  const sel = (Array.isArray(selected) ? selected : [])
    .map(s => String(s).trim().toLowerCase())
    .filter(s => s && s !== 'all states');
  if (!sel.length) return present;
  return present.filter(s => sel.includes(s.trim().toLowerCase()));
}

const ACT_COLS = [
  { key: 'Active Pre approved Total', label: 'Total Pool' },
  { key: 'Actioned Total', label: 'Actioned Total' },
  { key: 'Actioned %', label: 'Actioned %', isPct: true },
  { key: 'Not actioned', label: 'Not Actioned' },
  { key: 'Not actioned %', label: 'Not Actioned %', isPct: true, isNa: true },
  { key: 'Customer dropout', label: 'Customer Dropout' },
  { key: 'Drop out % - out of actioned', label: 'Drop Out %', isPct: true },
  { key: 'Pipeline files', label: 'Pipeline Files' },
  { key: 'Pipeline files % out of actioned', label: 'Pipeline %', isPct: true },
  { key: 'BRE Rejected', label: 'BRE Rejected' },
  { key: 'BRE Rejected % out of actioned', label: 'BRE Rej %', isPct: true },
  { key: 'SNDB', label: 'SNDB' },
  { key: 'SNDB % - out of actioned', label: 'SNDB %', isPct: true },
  { key: 'Disbursed', label: 'Disbursed' },
  { key: 'Disbursement % out of actioned', label: 'Disbursed % (Act)', isPct: true },
  { key: 'Disbursement % from total Active customer base', label: 'Disbursed % (Total)', isPct: true },
];

const INACT_COLS = [
  { key: 'Active Pre approved Total', label: 'Total Pool' },
  { key: 'Actioned Total', label: 'Actioned Total' },
  { key: 'Actioned %', label: 'Actioned %', isPct: true },
  { key: 'Not actioned', label: 'Not Actioned' },
  { key: 'Not actioned %', label: 'Not Actioned %', isPct: true, isNa: true },
  { key: 'Customer dropout', label: 'Customer Dropout' },
  { key: 'Drop out % - out of actioned', label: 'Drop Out %', isPct: true },
  { key: 'Pipeline files', label: 'Pipeline Files' },
  { key: 'Pipeline files % out of actioned', label: 'Pipeline %', isPct: true },
  { key: 'BRE Rejected', label: 'BRE Rejected' },
  { key: 'BRE Rejected % out of actioned', label: 'BRE Rej %', isPct: true },
  { key: 'SNDB', label: 'SNDB' },
  { key: 'SNDB % - out of actioned', label: 'SNDB %', isPct: true },
  { key: 'Disbursed', label: 'Disbursed' },
  { key: 'Disbursement % out of actioned', label: 'Disbursed % (Act)', isPct: true },
  { key: 'Disbursement % from total Inactive customer base', label: 'Disbursed % (Total)', isPct: true },
];

function naPctColor(pct) {
  if (pct >= 80) return '#FF0000';
  if (pct >= 70) return '#FF4500';
  if (pct >= 60) return '#FF8C00';
  if (pct >= 50) return '#FFA500';
  if (pct >= 40) return '#FFD700';
  if (pct >= 30) return '#ADFF2F';
  if (pct >= 20) return '#90EE90';
  return '#00CC00';
}

function buildChartData(section, statesToShow) {
  const safeSection = Array.isArray(section) ? section : [];
  const stateBar  = [];
  const cmByState = {};

  const gt = safeSection.find(r => r['Row Type'] === 'grand_total') || {};
  const pieData = [
    { name: 'Disbursed',    value: gt['Disbursed'] || 0 },
    { name: 'SNDB',         value: gt['SNDB'] || 0 },
    { name: 'BRE Rejected', value: gt['BRE Rejected'] || 0 },
    { name: 'Not Actioned', value: gt['Not actioned'] || 0 },
  ].filter(d => d.value > 0);

  statesToShow.forEach(state => {
    // state total
    const stRow = safeSection.find(r => r['Row Type'] === 'state_total' && r['StateName']?.startsWith(state));
    if (stRow) {
      stateBar.push({
        state: stateLabel(state),
        'Not Actioned %': +(stRow['Not actioned %'] || 0).toFixed(1),
        'Disbursed %':    +(stRow['Disbursement % from total Active customer base'] || stRow['Disbursement % from total Inactive customer base'] || 0).toFixed(1),
        'BRE Rej %':      +(((stRow['BRE Rejected']||0) / (stRow['Active Pre approved Total']||1))*100).toFixed(1),
        'SNDB %':         +(((stRow['SNDB']||0) / (stRow['Active Pre approved Total']||1))*100).toFixed(1),
      });
    }
    
    // cm by state
    const rows = safeSection.filter(r => r['Row Type'] === 'data' && r['StateName'] === state);
    const cmAgg = {};
    rows.forEach(row => {
      const cm = row['CM name'] || '—';
      if (!cmAgg[cm]) cmAgg[cm] = { total: 0, not_actioned: 0, disbursed: 0 };
      cmAgg[cm].total += row['Active Pre approved Total'] || 0;
      cmAgg[cm].not_actioned += row['Not actioned'] || 0;
      cmAgg[cm].disbursed += row['Disbursed'] || 0;
    });
    cmByState[state] = Object.entries(cmAgg)
      .map(([name, v]) => ({
        name,
        naPct: v.total ? +((v.not_actioned / v.total) * 100).toFixed(1) : 0,
        dPct:  v.total ? +((v.disbursed / v.total) * 100).toFixed(1) : 0,
      }))
      .sort((a, b) => b.naPct - a.naPct);
  });

  return { stateBar, pieData, cmByState };
}

// ── Lollipop rows (pure CSS/HTML — no SVG foreignObject issues) ──────────────
function LollipopChart({ data, stateLabel, accentColor }) {
  if (!data || !data.length) return <div className="mis-no-data">No data for {stateLabel}</div>;

  return (
    <div className="lollipop-wrap">
      <div className="lollipop-legend">
        <span className="lollipop-dot" style={{ background: '#dc2626' }} /> Not Actioned %
        <span className="lollipop-dot" style={{ background: C_DISB, marginLeft: 12 }} /> Disbursed %
      </div>
      {data.map((d, i) => {
        const naColor = d.naPct >= 80 ? '#dc2626' : d.naPct >= 60 ? '#d97706' : '#16a34a';
        return (
          <div key={i} className="lollipop-row">
            <div className="lollipop-label" title={d.name}>
              {d.name.length > 18 ? d.name.slice(0, 17) + '…' : d.name}
            </div>
            <div className="lollipop-track-wrap">
              <div className="lollipop-track">
                {/* NA% filled bar (ghost) */}
                <div className="lollipop-fill"
                  style={{ width: `${d.naPct}%`, background: naColor, opacity: 0.15 }} />
                {/* NA% dot */}
                <div className="lollipop-dot-marker"
                  style={{ left: `${d.naPct}%`, background: naColor, border: `2px solid #fff` }}>
                  <span className="lollipop-val" style={{ color: naColor }}>{d.naPct}%</span>
                </div>
                {/* Disb% dot */}
                <div className="lollipop-dot-marker lollipop-dot-sm"
                  style={{ left: `${Math.max(d.dPct, 0.4)}%`, background: C_DISB }}>
                  <span className="lollipop-val" style={{ color: C_DISB }}>{d.dPct}%</span>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Consolidated card (Active + Inactive, sits above both sections) ──────────
// Note: 'Active Pre approved Total' is the pool-size key in BOTH sections — the
// inactive section reuses the column name for its own (inactive) pool rather
// than defining a separate one. See INACT_COLS above.
const CONSOLIDATED_KEYS = ['Active Pre approved Total', 'Actioned Total', 'Not actioned', 'Disbursed'];

// Sum the requested columns over the per-state total rows for the visible states.
//
// Deliberately NOT shared with KpiStrip, which always falls back to grand_total.
// That fallback is wrong here: with a state filter on, a section holding none of
// the selected states contributes genuinely nothing, and falling back would add
// the entire unfiltered pool of that section back into the consolidated figures.
function sumSection(section, statesToShow, hasFilter, keys) {
  const safe   = Array.isArray(section) ? section : [];
  const states = statesToShow || [];
  const stateTotals = safe.filter(
    r => r['Row Type'] === 'state_total' && states.some(s => r['StateName']?.startsWith(s))
  );
  const src = stateTotals.length
    ? stateTotals
    : hasFilter ? [] : [safe.find(r => r['Row Type'] === 'grand_total') || {}];

  const out = {};
  keys.forEach(k => { out[k] = src.reduce((a, r) => a + (r[k] || 0), 0); });
  return out;
}

// Total Pre-approved / Disbursed / Actioned / Not Actioned on this card and the
// two KpiStrips below are pulled from `summary` (Tab 1/Decision Tree's data -
// compute_disbursement_result()'s pActive/pInactive segments), not from the
// MIS report's own `data` (mis_result / build_mis_csv()) - so these headline
// numbers agree with the Decision Tree. `summary` already reflects whatever
// State filter is applied, since it comes from the same app-wide FilterBar/
// useApiData fetch every other tab uses - no separate per-tab filtering needed
// here. The CM-wise detail table, charts, and every download/report below
// still read `data` (mis_result) exactly as before - untouched.
function ConsolidatedCard({ summary, scopeLabel }) {
  const total       = (summary?.pActive           || 0) + (summary?.pInactive           || 0);
  const disbursed   = (summary?.pActiveDisbursed  || 0) + (summary?.pInactiveDisbursed  || 0);
  const notActioned = (summary?.pActiveNotActioned || 0) + (summary?.pInactiveNotActioned || 0);
  const actioned    = total - notActioned;

  const pct = (n) => (total ? ((n / total) * 100).toFixed(1) : '0.0');

  const tiles = [
    { label: 'Total Pre-approved', value: fmt(total), color: C_TEXT,
      title: 'Active pre-approved pool + Inactive pre-approved pool, from the Decision Tree (Tab 1)' },
    { label: 'Disbursed', value: fmt(disbursed), color: C_DISB,
      title: 'Disbursed customers across both pools' },
    // Disbursed is a subset of Actioned, so this % overlaps Actioned % — only
    // Actioned % and Not Actioned % are complements that reach 100.
    { label: 'Disbursed %', value: `${pct(disbursed)}%`, color: C_DISB,
      title: 'Disbursed ÷ Total Pre-approved. Disbursed is a subset of Actioned, so this overlaps Actioned %.' },
    { label: 'Actioned', value: fmt(actioned), color: C_TEXT,
      title: 'Dropout + Pipeline + BRE Rejected + SNDB + Disbursed, across both pools' },
    { label: 'Actioned %', value: `${pct(actioned)}%`, color: C_TEXT,
      title: 'Actioned ÷ Total Pre-approved' },
    { label: 'Not Actioned', value: fmt(notActioned), color: C_NA,
      title: 'Pre-approved customers with no action recorded, across both pools' },
    { label: 'Not Actioned %', value: `${pct(notActioned)}%`, color: C_NA,
      title: 'Not Actioned ÷ Total Pre-approved' },
  ];

  return (
    <div className="mis-consolidated">
      <div className="mis-consolidated-header">
        <div className="mis-consolidated-title">Overall Pre-approved Performance</div>
        <div className="mis-consolidated-sub">{scopeLabel}</div>
      </div>
      <div className="mis-kpi-strip">
        {tiles.map((k) => (
          <div key={k.label} className="mis-kpi-card" title={k.title}>
            <div className="mis-kpi-value" style={{ color: k.color }}>{k.value}</div>
            <div className="mis-kpi-label">{k.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── KPI strip ─────────────────────────────────────────────────────────────────
function KpiStrip({ summary, segment }) {
  // Same Decision Tree source as ConsolidatedCard above - pActive*/pInactive*
  // fields already reflect whatever State filter is currently applied.
  const prefix = segment === 'inactive' ? 'pInactive' : 'pActive';
  const total        = summary?.[prefix]                 || 0;
  const disbursed     = summary?.[`${prefix}Disbursed`]   || 0;
  const not_actioned  = summary?.[`${prefix}NotActioned`] || 0;
  const actioned      = total - not_actioned;

  const naPct = total ? ((not_actioned / total) * 100).toFixed(1) : '0';
  const dPct  = total ? ((disbursed / total) * 100).toFixed(1) : '0';
  // Out of the section's own pool, so it lines up with Disbursed % and Not
  // Actioned % here — NOT the "out of actioned" denominator the detail table uses.
  const aPct  = total ? ((actioned / total) * 100).toFixed(1) : '0';

  return (
    <div className="mis-kpi-strip">
      {[
        // The pool this section is built on: Active ∩ Pre-approved for the active
        // section, Inactive ∩ Pre-approved for the inactive one. Every percentage
        // below is a share of this number, so all four tiles reconcile.
        // BRE Rejected and SNDB stay in the detail table only — they're sub-buckets
        // of Actioned and were double-counting the story the strip already tells.
        { label: segment === 'inactive' ? 'Inactive Pre-approved' : 'Active Pre-approved',
          value: fmt(total),
          color: C_TEXT,
          title: `${segment === 'inactive' ? 'Inactive' : 'Active'} pre-approved customers, from the Decision Tree (Tab 1)` },
        { label: 'Disbursed',      value: fmt(disbursed),    color: C_DISB },
        { label: 'Disbursed %',    value: `${dPct}%`,        color: C_DISB,
          title: 'Disbursed ÷ this section’s pre-approved pool. Disbursed is a subset of Actioned.' },
        { label: 'Actioned', value: fmt(actioned),     color: C_TEXT,
          title: 'Dropout + Pipeline + BRE Rejected + SNDB + Disbursed' },
        { label: 'Actioned %',     value: `${aPct}%`,        color: C_TEXT,
          title: 'Actioned ÷ this section’s pre-approved pool' },
        { label: 'Not Actioned',   value: fmt(not_actioned), color: C_NA },
        { label: 'Not Actioned %', value: `${naPct}%`,       color: C_NA,
          title: 'Not Actioned ÷ this section’s pre-approved pool' },
      ].map((k) => (
        <div key={k.label} className="mis-kpi-card" title={k.title}>
          <div className="mis-kpi-value" style={{ color: k.color }}>{k.value}</div>
          <div className="mis-kpi-label">{k.label}</div>
        </div>
      ))}
    </div>
  );
}

// ── Charts panel ─────────────────────────────────────────────────────────────
function MisCharts({ section, barStates, cmStates }) {
  const { stateBar, pieData, cmByState } = buildChartData(section, barStates);
  const barSize = Math.max(8, Math.min(28, Math.floor(240 / Math.max(stateBar.length, 1))));

  return (
    <div className="mis-charts-grid">
      {/* State comparison bar */}
      <div className="mis-chart-card">
        <div className="mis-chart-title">State-wise Performance (%)</div>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={stateBar} barGap={3} barCategoryGap="25%">
            <CartesianGrid strokeDasharray="3 3" stroke="#e8edf3" />
            <XAxis dataKey="state" tick={{ fontSize: 11 }} interval={0} />
            <YAxis tick={{ fontSize: 11 }} unit="%" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} />
            <Tooltip formatter={(v) => `${v}%`} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="Disbursed %"    fill={C_DISB} radius={[3,3,0,0]} barSize={barSize} />
            <Bar dataKey="Not Actioned %" fill={C_NA}   radius={[3,3,0,0]} barSize={barSize} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Donut pie */}
      <div className="mis-chart-card">
        <div className="mis-chart-title">Customer Status Breakdown</div>
        <ResponsiveContainer width="100%" height={240}>
          <PieChart>
            <Pie data={pieData} cx="50%" cy="50%"
              innerRadius={55} outerRadius={85} paddingAngle={3} dataKey="value"
              label={({ percent }) => `${(percent * 100).toFixed(0)}%`}>
              {pieData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
            </Pie>
            <Tooltip formatter={(v) => fmt(v)} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
          </PieChart>
        </ResponsiveContainer>
      </div>

      {/* Lollipop — only shown when a state filter is applied (one chart per selected state) */}
      {cmStates.length === 0 ? (
        <div className="mis-chart-card">
          <div className="mis-chart-title">CM-wise NA% vs Disbursed%</div>
          <div className="mis-no-data">Apply a state filter to see the CM-wise breakdown.</div>
        </div>
      ) : (
        cmStates.map((state, i) => (
          <div className="mis-chart-card" key={state}>
            <div className="mis-chart-title">CM-wise NA% vs Disbursed% — {state}</div>
            <LollipopChart
              data={cmByState[state]}
              stateLabel={state}
              accentColor={LOLLIPOP_ACCENTS[i % LOLLIPOP_ACCENTS.length]}
            />
          </div>
        ))
      )}
    </div>
  );
}

// ── Detail table ─────────────────────────────────────────────────────────────
function MisTable({ data, cols, statesToShow }) {
  const safeData = Array.isArray(data) ? data : [];
  return (
    <div className="mis-scroll">
      <table className="mis-table">
        <thead>
          <tr>
            <th>State</th><th>CM Name</th>
            {cols.map((c) => <th key={c.key}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {statesToShow.map((state) => {
            const rows = safeData.filter(r => r['Row Type'] === 'data' && r['StateName'] === state);
            const totalRow = safeData.find(r => r['Row Type'] === 'state_total' && r['StateName']?.startsWith(state));
            if (!rows.length) return null;
            return (
              <React.Fragment key={state}>
                {rows.map((row, i) => (
                  <tr key={i}>
                    {i === 0 && (
                      <td rowSpan={rows.length} className="mis-state-cell">{state}</td>
                    )}
                    <td>{row['CM name']}</td>
                    {cols.map((c) => {
                      const val = row[c.key];
                      if (c.isPct) {
                        const style = c.isNa
                          ? { background: naPctColor(val), color: '#000', fontWeight: 700 }
                          : {};
                        return <td key={c.key} className="mis-pct" style={style}>{val?.toFixed(1)}%</td>;
                      }
                      return <td key={c.key} className={c.key === 'Disbursed' ? 'mis-disb' : ''}>{fmt(val)}</td>;
                    })}
                  </tr>
                ))}
                {totalRow && (
                  <tr className="mis-total-row">
                    <td colSpan={2}>{state} Total</td>
                    {cols.map((c) => {
                      const val = totalRow[c.key];
                      return c.isPct
                        ? <td key={c.key} className="mis-pct">{val?.toFixed(1)}%</td>
                        : <td key={c.key}>{fmt(val)}</td>;
                    })}
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── Section ───────────────────────────────────────────────────────────────────
function MisSection({ title, section, cols, barStates, cmStates, segment, summary }) {
  const [showTable, setShowTable] = useState(false);
  return (
    <div className="mis-section">
      <div className="mis-section-header">
        <div className="mis-table-title">{title}</div>
        <button className="mis-toggle-btn" onClick={() => setShowTable((v) => !v)}>
          {showTable ? '▲ Hide Table' : '▼ Detail Table'}
        </button>
      </div>
      <KpiStrip summary={summary} segment={segment} />
      <MisCharts section={section} barStates={barStates} cmStates={cmStates} />
      {showTable && <div className="mis-table-wrap" style={{ borderRadius: 0 }}><MisTable data={section} cols={cols} statesToShow={barStates} /></div>}
    </div>
  );
}

// ── State summary Excel download (HTML-table trick, no extra packages) ────────
function downloadStateSummaryCSV(data) {
  // Use the same col definitions as the table — label as header, isPct to format values
  const SHARED_COLS = [
    { key: 'Active Pre approved Total',                label: 'Pre-Approved Count' },
    { key: 'Actioned Total',                           label: 'Actioned Total (includes dropout)' },
    { key: 'Actioned %',                               label: 'Actioned %',         isPct: true },
    { key: 'Not actioned',                             label: 'Not Actioned' },
    { key: 'Not actioned %',                           label: 'Not Actioned %',      isPct: true },
    { key: 'Customer dropout',                         label: 'Customer Dropout' },
    { key: 'Drop out % - out of actioned',             label: 'Drop Out %',          isPct: true },
    { key: 'Pipeline files',                           label: 'Pipeline Files' },
    { key: 'Pipeline files % out of actioned',         label: 'Pipeline %',          isPct: true },
    { key: 'BRE Rejected',                             label: 'BRE Rejected' },
    { key: 'BRE Rejected % out of actioned',           label: 'BRE Rejected %',      isPct: true },
    { key: 'SNDB',                                     label: 'SNDB' },
    { key: 'SNDB % - out of actioned',                 label: 'SNDB %',              isPct: true },
    { key: 'Disbursed',                                label: 'Disbursed' },
    { key: 'Disbursement % out of actioned',           label: 'Disbursed % (Actioned)', isPct: true },
  ];
  const ACT_TOTAL_COL   = { key: 'Disbursement % from total Active customer base',   label: 'Disbursed % (Pre-Approved)', isPct: true };
  const INACT_TOTAL_COL = { key: 'Disbursement % from total Inactive customer base', label: 'Disbursed % (Pre-Approved)', isPct: true };

  const colHeaders = ['State', ...SHARED_COLS.map(c => c.label), 'Disbursed % (Pre-Approved)'];

  const sections = [
    { label: 'Active Customers (Pre-Approved)',   section: data.active,   totalCol: ACT_TOTAL_COL,   bannerColor: '#1F4E79', rowColor: '#DDEEFF' },
    { label: 'Inactive Customers (Pre-Approved)', section: data.inactive, totalCol: INACT_TOTAL_COL, bannerColor: '#375623', rowColor: '#E2EFDA' },
  ];

  const cell = (val, style = '') =>
    `<td style="border:1px solid #ccc;padding:5px 8px;font-size:11px;${style}">${val ?? ''}</td>`;

  const date = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

  let html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
    <head><meta charset="UTF-8"/></head>
    <body><table style="border-collapse:collapse;font-family:Arial,sans-serif;">
    <tr><td colspan="${colHeaders.length}" style="font-size:14px;font-weight:bold;padding:8px;background:#2E4057;color:white;">
      MIS State Summary Report &mdash; ${date}
    </td></tr>
    <tr><td colspan="${colHeaders.length}" style="height:8px;"></td></tr>
  `;

  sections.forEach(({ label, section, totalCol, bannerColor, rowColor }) => {
    const safe = Array.isArray(section) ? section : [];
    const stateRows = safe.filter(r => r['Row Type'] === 'state_total');
    const gt = safe.find(r => r['Row Type'] === 'grand_total');

    // Section banner
    html += `<tr><td colspan="${colHeaders.length}" style="background:${bannerColor};color:white;font-weight:bold;font-size:12px;padding:6px 8px;">${label}</td></tr>`;

    // Column headers
    html += '<tr>' + colHeaders.map(h =>
      `<th style="background:#4472C4;color:white;font-weight:bold;border:1px solid #ccc;padding:5px 8px;font-size:11px;white-space:nowrap;">${h}</th>`
    ).join('') + '</tr>';

    // State rows
    stateRows.forEach((r, i) => {
      const stateName = (r['StateName'] || '').replace(/\s*Total\s*$/i, '').trim();
      const bg = i % 2 === 0 ? '#FFFFFF' : rowColor;
      html += '<tr>';
      html += cell(stateName, `background:${bg};font-weight:bold;`);
      SHARED_COLS.forEach(col => {
        const v = r[col.key];
        const display = v == null ? '' : col.isPct ? `${Number(v).toFixed(1)}%` : Number(v).toLocaleString('en-IN');
        html += cell(display, `background:${bg};text-align:${col.isPct ? 'center' : 'right'};`);
      });
      const tv = r[totalCol.key];
      const tDisplay = tv == null ? '' : `${Number(tv).toFixed(1)}%`;
      html += cell(tDisplay, `background:#00B050;color:white;font-weight:bold;text-align:center;`);
      html += '</tr>';
    });

    // Grand total row
    if (gt) {
      html += '<tr>';
      html += cell('GRAND TOTAL', 'background:#1F3864;color:white;font-weight:bold;');
      SHARED_COLS.forEach(col => {
        const v = gt[col.key];
        const display = v == null ? '' : col.isPct ? `${Number(v).toFixed(1)}%` : Number(v).toLocaleString('en-IN');
        html += cell(display, 'background:#1F3864;color:white;font-weight:bold;text-align:right;');
      });
      const gtv = gt[totalCol.key];
      html += cell(gtv == null ? '' : `${Number(gtv).toFixed(1)}%`, 'background:#00B050;color:white;font-weight:bold;text-align:center;');
      html += '</tr>';
    }

    // Spacer between sections
    html += `<tr><td colspan="${colHeaders.length}" style="height:12px;"></td></tr>`;
  });

  html += '</table></body></html>';

  const blob = new Blob([html], { type: 'application/vnd.ms-excel' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url;
  a.download = `MIS_State_Summary_${new Date().toISOString().slice(0, 10)}.xls`;
  a.click();
  URL.revokeObjectURL(url);
}

// ── Main ──────────────────────────────────────────────────────────────────────
function MisReport({ data, loading, error, filters, summary }) {
  const [downloading, setDownloading] = useState(false);
  // The state-summary build re-joins the pre-approved pool against GDR + the loan
  // tracker on every click, so the button can sit busy for a while — the spinner
  // is the only signal that anything is happening.
  const [sumBusy, setSumBusy] = useState(false);
  // Download progress for the State MIS Report: null until bytes start arriving,
  // then 0-100 when the total size is known, or -1 when it isn't.
  const [sumPct, setSumPct] = useState(null);
  const [sumMsg, setSumMsg] = useState(null);
  const [sumReceivedMB, setSumReceivedMB] = useState(0);
  // Preapproved + Zonal Head summary only, no Master sheet — much lighter than
  // the full workbook, but still a real build (same pool classification), so
  // it gets its own busy flag rather than reusing sumBusy.
  const [sumOnlyBusy, setSumOnlyBusy] = useState(false);

  async function handleStateSummary() {
    setSumBusy(true);
    setSumPct(null);
    setSumReceivedMB(0);
    setSumMsg('Preparing export…');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    try {
      // 1. Asynchronous Celery/Worker export (fast <10ms dispatch, no Uvicorn freeze)
      let startRes;
      try {
        setSumMsg('Dispatching background export…');
        startRes = await fetch('/api/mis-report/state-summary/start-export', {
          method: 'POST',
          headers: authHeaders(),
        });
      } catch (e) {
        startRes = null;
      }

      if (startRes && startRes.ok) {
        const { job_id } = await startRes.json();
        let attempts = 0;
        const MAX_POLLS = 180;
        while (attempts++ < MAX_POLLS) {
          await sleep(2000);
          const statusRes = await fetch(`/api/mis-report/state-summary/export-status/${job_id}`, {
            headers: authHeaders(),
          });
          if (!statusRes.ok) throw new Error(`Status check failed: ${statusRes.status}`);
          const statusData = await statusRes.json();

          if (statusData.status === 'SUCCESS') {
            setSumMsg('Starting download…');
            const token = localStorage.getItem('auth_token');
            const downloadUrl = token
              ? `${statusData.download_url}${statusData.download_url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`
              : statusData.download_url;
            const a = document.createElement('a');
            a.href = downloadUrl;
            a.download = statusData.filename || `State_MIS_Report_${new Date().toISOString().slice(0, 10)}.xlsx`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            return;
          } else if (statusData.status === 'FAILED') {
            throw new Error(statusData.error || 'Export generation failed on server');
          } else if (statusData.status === 'PROCESSING') {
            setSumMsg(statusData.progress ? `Building (${statusData.progress}%)…` : 'Worker generating workbook…');
          }
        }
        throw new Error('Export generation timed out. Please try again.');
      }

      // 2. Fallback: Direct stream with Range resume
      const MAX_RETRIES = 6;
      const url = '/api/mis-report/state-summary';
      const chunks = [];
      let received = 0;
      let total = 0;
      let etag = null;
      let failures = 0;
      for (;;) {
        const headers = { ...authHeaders() };
        if (received > 0) {
          headers.Range = `bytes=${received}-`;
          if (etag) headers['If-Range'] = etag;
        }
        let res;
        try {
          res = await fetch(url, { headers });
        } catch (netErr) {
          if (++failures > MAX_RETRIES) throw netErr;
          await sleep(1500 * failures);
          continue;
        }
        if (res.status !== 200 && res.status !== 206) throw new Error(`Failed: ${res.status}`);

        if (res.status === 200) {
          chunks.length = 0;
          received = 0;
          total = Number(res.headers.get('content-length')) || 0;
        } else {
          const m = (res.headers.get('content-range') || '').match(/\/(\d+)$/);
          if (m) total = Number(m[1]);
        }
        etag = res.headers.get('etag') || etag;

        try {
          const reader = res.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.length;
            setSumReceivedMB(received / 1048576);
            setSumPct(total ? Math.round((received / total) * 100) : -1);
          }
          break; // whole file received
        } catch (streamErr) {
          if (++failures > MAX_RETRIES) throw streamErr;
          await sleep(1500 * failures);
        }
      }
      const blob = new Blob(chunks);
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `State_MIS_Report_${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(objUrl);
    } catch (e) {
      alert(e.message);
    } finally {
      setSumBusy(false);
      setSumPct(null);
      setSumReceivedMB(0);
    }
  }

  async function handleSummaryOnly() {
    setSumOnlyBusy(true);
    try {
      const res = await fetch('/api/mis-report/state-summary/summary-only', { headers: authHeaders() });
      if (!res.ok) throw new Error(`Failed: ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `MIS_State_Zonal_Head_Summary_${new Date().toISOString().slice(0,10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) { alert(e.message); }
    finally { setSumOnlyBusy(false); }
  }

  async function handleDownload() {
    setDownloading(true);
    try {
      const res = await fetch('/api/mis-report/download', { headers: authHeaders() });
      if (!res.ok) throw new Error(`Download failed: ${res.status}`);
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href = url; a.download = `MIS_CMwise_Report_${new Date().toISOString().slice(0,10)}.xlsx`;
      a.click(); URL.revokeObjectURL(url);
    } catch (e) { alert(e.message); }
    finally { setDownloading(false); }
  }

  if (loading) return <div className="mis-state">Loading MIS Report...</div>;
  if (error)   return <div className="mis-state mis-error">Error: {error}</div>;

  // The per-state CM-wise charts only appear once a state filter is applied.
  // The overview (state-bar + donut) and detail tables stay on all states.
  const selected = (Array.isArray(filters?.state) ? filters.state : [])
    .filter(s => s && String(s).trim().toLowerCase() !== 'all states');
  const hasFilter = selected.length > 0;

  const activeBar    = hasFilter ? resolveStates(data.active,   selected) : sectionStates(data.active);
  const inactiveBar  = hasFilter ? resolveStates(data.inactive, selected) : sectionStates(data.inactive);
  const activeCm     = hasFilter ? activeBar   : [];
  const inactiveCm   = hasFilter ? inactiveBar : [];

  const subheading = hasFilter
    ? `${selected.join(', ')} · Active and Inactive segments`
    : 'All states · Active and Inactive segments';

  return (
    <div className="mis-wrap">
      <div className="mis-header-row">
        <div>
          <div className="mis-heading">MIS Report — Pre Approved Customers</div>
          <div className="mis-subheading">{subheading}</div>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <AISummaryButton tab="mis" data={data} />
          <button className="mis-download-btn" onClick={handleDownload} disabled={downloading}>
            {downloading ? 'Downloading...' : '⬇ CM-wise MIS Report'}
          </button>
          <button className="mis-download-btn" onClick={handleStateSummary} disabled={sumBusy}>
            {sumBusy ? (
              <span className="mis-btn-busy">
                <span className="mis-spinner" />
                {sumPct === null
                  ? (sumMsg || 'Preparing Full Summary…')
                  : sumPct >= 0
                    ? `Downloading ${sumPct}%`
                    : `Downloading ${sumReceivedMB.toFixed(1)} MB`}
              </span>
            ) : '⬇ State MIS Report'}
          </button>
          <button className="mis-download-btn" onClick={handleSummaryOnly} disabled={sumOnlyBusy}>
            {sumOnlyBusy ? (
              <span className="mis-btn-busy">
                <span className="mis-spinner" />
                Preparing Summary…
              </span>
            ) : '⬇ State & Zonal Head Summary'}
          </button>
        </div>
      </div>

      <ConsolidatedCard
        summary={summary}
        scopeLabel={`- ${hasFilter ? selected.join(', ') : 'All states'}`}
      />

      <MisSection title="Pre-approved Active Customers"   section={data.active}   cols={ACT_COLS}   barStates={activeBar}   cmStates={activeCm}   segment="active"   summary={summary} />
      <div style={{ height: 24 }} />
      <MisSection title="Pre-approved Inactive Customers" section={data.inactive} cols={INACT_COLS} barStates={inactiveBar} cmStates={inactiveCm} segment="inactive" summary={summary} />
    </div>
  );
}

export default MisReport;
