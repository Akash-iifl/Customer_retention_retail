import React, { useState } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, PieChart, Pie, Cell,
} from 'recharts';
import { fmt } from '../utils';
import AISummaryButton from './AISummaryButton';
import { MIS_KEYS, BRANCHES, SEGMENTS, aggregate, filterBranches, misReport } from '../mock/mockData';
import { ProductDropdown } from './OptionDropdown';
import { downloadFile } from '../download';
import './MisReport.css';

// Design palette: one blue family for the status donut, red reserved for Not Logged In.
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

// Same columns for both sections. Every % is out of the section's own pool,
// and Disbursed + Logged In + Not Logged In = Total Pool.
const MIS_COLS = [
  { key: MIS_KEYS.pool,           label: 'Total Pool' },
  { key: MIS_KEYS.disbursed,      label: 'Disbursed' },
  { key: MIS_KEYS.disbursedPct,   label: 'Disbursed %', isPct: true },
  { key: MIS_KEYS.loggedIn,       label: 'Logged In' },
  { key: MIS_KEYS.loggedInPct,    label: 'Logged In %', isPct: true },
  { key: MIS_KEYS.notLoggedIn,    label: 'Not Logged In' },
  { key: MIS_KEYS.notLoggedInPct, label: 'Not Logged In %', isPct: true, isNa: true },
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
  const branchByState = {};

  const gt = safeSection.find(r => r['Row Type'] === 'grand_total') || {};
  const pieData = [
    { name: 'Disbursed',     value: gt[MIS_KEYS.disbursed] || 0 },
    { name: 'Logged In',     value: gt[MIS_KEYS.loggedIn] || 0 },
    { name: 'Not Logged In', value: gt[MIS_KEYS.notLoggedIn] || 0 },
  ].filter(d => d.value > 0);

  statesToShow.forEach(state => {
    // state total
    const stRow = safeSection.find(r => r['Row Type'] === 'state_total' && r['StateName']?.startsWith(state));
    if (stRow) {
      stateBar.push({
        state: stateLabel(state),
        'Disbursed %':     +(stRow[MIS_KEYS.disbursedPct] || 0).toFixed(1),
        'Logged In %':     +(stRow[MIS_KEYS.loggedInPct] || 0).toFixed(1),
        'Not Logged In %': +(stRow[MIS_KEYS.notLoggedInPct] || 0).toFixed(1),
      });
    }

    // branches by state
    const rows = safeSection.filter(r => r['Row Type'] === 'data' && r['StateName'] === state);
    const branchAgg = {};
    rows.forEach(row => {
      const branch = row[MIS_KEYS.branch] || '—';
      if (!branchAgg[branch]) branchAgg[branch] = { total: 0, notLoggedIn: 0, disbursed: 0 };
      branchAgg[branch].total += row[MIS_KEYS.pool] || 0;
      branchAgg[branch].notLoggedIn += row[MIS_KEYS.notLoggedIn] || 0;
      branchAgg[branch].disbursed += row[MIS_KEYS.disbursed] || 0;
    });
    branchByState[state] = Object.entries(branchAgg)
      .map(([name, v]) => ({
        name,
        naPct: v.total ? +((v.notLoggedIn / v.total) * 100).toFixed(1) : 0,
        dPct:  v.total ? +((v.disbursed / v.total) * 100).toFixed(1) : 0,
      }))
      .sort((a, b) => b.naPct - a.naPct);
  });

  return { stateBar, pieData, branchByState };
}

// ── Lollipop rows (pure CSS/HTML — no SVG foreignObject issues) ──────────────
function LollipopChart({ data, stateLabel, accentColor }) {
  if (!data || !data.length) return <div className="mis-no-data">No data for {stateLabel}</div>;

  return (
    <div className="lollipop-wrap">
      <div className="lollipop-legend">
        <span className="lollipop-dot" style={{ background: '#dc2626' }} /> Not Logged In %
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

// ── KPI tiles (shared by the consolidated card and each section's strip) ─────
// Pulled from `summary` (the Decision Tree's data, already filtered by the
// app-wide FilterBar), not from the MIS rows, so these headline numbers always
// agree with the Decision Tree. Disbursed + Logged In + Not Logged In = total,
// so the three % tiles add up to 100.
const C_LOGGED = '#d97706';

function kpiTiles(total, disbursed, loggedIn, notLoggedIn, poolLabel, poolTitle) {
  const pct = (n) => (total ? ((n / total) * 100).toFixed(1) : '0.0');
  return [
    { label: poolLabel, value: fmt(total), color: C_TEXT, title: poolTitle },
    { label: 'Disbursed', value: fmt(disbursed), color: C_DISB,
      title: 'Disbursed this month' },
    { label: 'Disbursed %', value: `${pct(disbursed)}%`, color: C_DISB },
    { label: 'Logged In', value: fmt(loggedIn), color: C_LOGGED,
      title: 'Has a loan application in the loan pipeline, not yet disbursed' },
    { label: 'Logged In %', value: `${pct(loggedIn)}%`, color: C_LOGGED },
    { label: 'Not Logged In', value: fmt(notLoggedIn), color: C_NA,
      title: 'No loan application and not disbursed' },
    { label: 'Not Logged In %', value: `${pct(notLoggedIn)}%`, color: C_NA },
  ];
}

function ConsolidatedCard({ summary, scopeLabel }) {
  const both = key => (summary?.[`pActive${key}`] || 0) + (summary?.[`pInactive${key}`] || 0);
  const tiles = kpiTiles(
    (summary?.pActive || 0) + (summary?.pInactive || 0),
    both('Disbursed'), both('LoggedIn'), both('NotLoggedIn'),
    'Total Pre-approved', 'Active and inactive pre-approved customers');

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
  const prefix = segment === 'inactive' ? 'pInactive' : 'pActive';
  const name = segment === 'inactive' ? 'Inactive' : 'Active';
  const tiles = kpiTiles(
    summary?.[prefix] || 0,
    summary?.[`${prefix}Disbursed`] || 0,
    summary?.[`${prefix}LoggedIn`] || 0,
    summary?.[`${prefix}NotLoggedIn`] || 0,
    `${name} Pre-approved`, `${name} pre-approved customers`);

  return (
    <div className="mis-kpi-strip">
      {tiles.map((k) => (
        <div key={k.label} className="mis-kpi-card" title={k.title}>
          <div className="mis-kpi-value" style={{ color: k.color }}>{k.value}</div>
          <div className="mis-kpi-label">{k.label}</div>
        </div>
      ))}
    </div>
  );
}

// ── Charts panel ─────────────────────────────────────────────────────────────
function MisCharts({ section, barStates, branchStates }) {
  const { stateBar, pieData, branchByState } = buildChartData(section, barStates);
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
            <Bar dataKey="Disbursed %"     fill={C_DISB}   radius={[3,3,0,0]} barSize={barSize} />
            <Bar dataKey="Logged In %"     fill={C_LOGGED} radius={[3,3,0,0]} barSize={barSize} />
            <Bar dataKey="Not Logged In %" fill={C_NA}     radius={[3,3,0,0]} barSize={barSize} />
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
      {branchStates.length === 0 ? (
        <div className="mis-chart-card">
          <div className="mis-chart-title">Branch-wise Not Logged In % vs Disbursed %</div>
          <div className="mis-no-data">Apply a state filter to see the branch-wise breakdown.</div>
        </div>
      ) : (
        branchStates.map((state, i) => (
          <div className="mis-chart-card" key={state}>
            <div className="mis-chart-title">Branch-wise Not Logged In % vs Disbursed % — {state}</div>
            <LollipopChart
              data={branchByState[state]}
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
            <th>State</th><th>Branch</th>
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
                    <td>{row[MIS_KEYS.branch]}</td>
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
function MisSection({ title, section, cols, barStates, branchStates, segment, summary }) {
  const [showTable, setShowTable] = useState(false);
  const total = (section || []).find(r => r['Row Type'] === 'grand_total');
  if (total && !total[MIS_KEYS.pool]) {
    return (
      <div className="mis-section">
        <div className="mis-section-header"><div className="mis-table-title">{title}</div></div>
        <div className="mis-no-data">No {segment} pre-approved customers</div>
      </div>
    );
  }
  return (
    <div className="mis-section">
      <div className="mis-section-header">
        <div className="mis-table-title">{title}</div>
        <button className="mis-toggle-btn" onClick={() => setShowTable((v) => !v)}>
          {showTable ? '▲ Hide Table' : '▼ Detail Table'}
        </button>
      </div>
      <KpiStrip summary={summary} segment={segment} />
      <MisCharts section={section} barStates={barStates} branchStates={branchStates} />
      {showTable && <div className="mis-table-wrap" style={{ borderRadius: 0 }}><MisTable data={section} cols={cols} statesToShow={barStates} /></div>}
    </div>
  );
}

const DOWNLOADS = [
  ['branch', 'Branch-wise MIS Report', '/api/mis-report/download', 'MIS_Branchwise_Report.xlsx'],
  ['state', 'State MIS Report', '/api/mis-report/state-summary', 'State_MIS_Report.xlsx'],
  ['zonal', 'State & Zonal Head Summary', '/api/mis-report/state-summary/summary-only', 'MIS_State_Zonal_Head_Summary.xlsx'],
];

// One product's figures, shaped like the `data` and `summary` props (which
// cover both products): MIS rows for every state, headline counts for the
// State / Branch filter.
function productView(product, filters, states) {
  const ofProduct = b => b.product === product;
  const branchId = filters?.branchId && filters.branchId !== 'All Branches' ? filters.branchId : '';
  const { seg } = aggregate(filterBranches({ states, branchId }).filter(ofProduct));
  const summary = {};
  SEGMENTS.forEach(s => {
    summary[s] = seg[s].count;
    summary[`${s}Disbursed`] = seg[s].disbursed;
    summary[`${s}LoggedIn`] = seg[s].loggedIn;
    summary[`${s}NotLoggedIn`] = seg[s].notLoggedIn;
  });
  return { data: misReport(BRANCHES.filter(ofProduct)), summary };
}

// ── Main ──────────────────────────────────────────────────────────────────────
function MisReport({ data: allData, loading, error, filters, summary: allSummary }) {
  const [product, setProduct] = useState('');     // '' = UBL and SBL together
  const [busy, setBusy] = useState('');

  const download = async (key, path, name) => {
    if (busy) return;
    setBusy(key);
    try {
      await downloadFile(`${path}${product ? `?product=${product}` : ''}`, name);
    } finally {
      setBusy('');
    }
  };

  if (loading) return <div className="mis-state">Loading MIS Report...</div>;
  if (error)   return <div className="mis-state mis-error">Error: {error}</div>;

  // The per-state branch-wise charts only appear once a state filter is applied.
  // The overview (state-bar + donut) and detail tables stay on all states.
  const selected = (Array.isArray(filters?.state) ? filters.state : [])
    .filter(s => s && String(s).trim().toLowerCase() !== 'all states');
  const hasFilter = selected.length > 0;
  const { data, summary } = product
    ? productView(product, filters, selected)
    : { data: allData, summary: allSummary };

  const activeBar    = hasFilter ? resolveStates(data.active,   selected) : sectionStates(data.active);
  const inactiveBar  = hasFilter ? resolveStates(data.inactive, selected) : sectionStates(data.inactive);
  const activeCm     = hasFilter ? activeBar   : [];
  const inactiveCm   = hasFilter ? inactiveBar : [];

  const productPart = product ? `${product} · ` : '';
  const subheading = productPart + (hasFilter
    ? `${selected.join(', ')} · Active and Inactive segments`
    : 'All states · Active and Inactive segments');

  return (
    <div className="mis-wrap">
      <div className="mis-header-row">
        <div>
          <div className="mis-heading">MIS Report — Pre Approved Customers</div>
          <div className="mis-subheading">{subheading}</div>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <ProductDropdown selected={product} onChange={setProduct} />
          <AISummaryButton tab="mis" data={allData} />
          {DOWNLOADS.map(([key, label, path, name]) => (
            <button key={key} className="mis-download-btn" disabled={Boolean(busy)}
              onClick={() => download(key, path, name)}>
              {busy === key ? 'Preparing...' : `⬇ ${label}`}
            </button>
          ))}
        </div>
      </div>

      <ConsolidatedCard
        summary={summary}
        scopeLabel={`- ${productPart}${hasFilter ? selected.join(', ') : 'All states'}`}
      />

      <MisSection title="Pre-approved Active Customers"   section={data.active}   cols={MIS_COLS}   barStates={activeBar}   branchStates={activeCm}   segment="active"   summary={summary} />
      <div style={{ height: 24 }} />
      <MisSection title="Pre-approved Inactive Customers" section={data.inactive} cols={MIS_COLS} barStates={inactiveBar} branchStates={inactiveCm} segment="inactive" summary={summary} />
    </div>
  );
}

export default MisReport;
