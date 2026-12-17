import React, { useState, useRef, useEffect } from 'react';
import {
  Bar, ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, LabelList, Legend,
} from 'recharts';
import ExcelJS from 'exceljs';
import { funnelMonths, PRODUCTS } from '../mock/mockData';
import OptionDropdown, { ProductDropdown } from './OptionDropdown';
import { downloadFile } from '../download';

// Color plan: Disbursed and Logged In take the first two validated categorical
// slots (blue / orange); Not Logged In is a desaturated gray so it reads as
// the untouched rest of the pool. Fixed per bucket, so the same bucket keeps
// the same color in every chart on this tab, including the state-wise section.
const COLOR = {
  disbursed:   '#2a78d6', // slot 1 - success outcome, leads the legend
  loggedIn:    '#eb6834', // slot 2
  notLoggedIn: '#64748b', // de-emphasis gray - the untouched rest of the pool
};

// Disbursed / Logged In / Not Logged In never overlap and add up to the pool.
const ALL_METRICS = [
  { key: 'disbursed',   label: 'Disbursed' },
  { key: 'loggedIn',    label: 'Logged In' },
  { key: 'notLoggedIn', label: 'Not Logged In' },
];

const TOOLTIP_STYLE = {
  background: '#1e293b', padding: '12px 16px',
  borderRadius: 8, fontSize: 13, color: '#f1f5f9',
};

function fmt(n) {
  return (n || 0).toLocaleString('en-IN');
}
function pct(n, d) {
  return d ? (n / d) * 100 : null;
}

// Real .xlsx (not CSV) via ExcelJS, built client-side - a plain blue fill +
// white bold text on row 1, the way the backend's xlsxwriter-built reports
// style their header rows (see mis_state_summary_july2026.py), but generated
// in the browser since this chart's data never leaves the frontend.
const EXCEL_HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
const EXCEL_HEADER_FONT = { color: { argb: 'FFFFFFFF' }, bold: true };

// Every funnel bucket goes in, not just whichever metric is plotted right
// now, so each file is a standalone summary rather than a screenshot of its
// chart. Each bucket's count is immediately followed by its own "% of
// Pre-approved" column, matching the value+rate pairing already shown on the
// chart bars.
function sheetHeaderRow() {
  const cols = ['Month', 'Pre-approved'];
  ALL_METRICS.forEach(c => cols.push(c.label, `${c.label} %`));
  return cols;
}

function sheetDataRow(row) {
  const vals = [row.month, row.preapproved ?? 0];
  ALL_METRICS.forEach(c => {
    const p = pct(row[c.key], row.preapproved);
    vals.push(row[c.key] ?? 0, p == null ? '' : `${p.toFixed(1)}%`);
  });
  return vals;
}

const CENTER_MIDDLE = { horizontal: 'center', vertical: 'middle' };

function addSummarySheet(workbook, name, rows) {
  // Sheet names are capped at 31 chars and can't hold most special chars -
  // state names here are plain enough that only the length cap ever bites.
  const sheet = workbook.addWorksheet(name.slice(0, 31));
  const header = sheet.addRow(sheetHeaderRow());
  header.eachCell(cell => {
    cell.fill = EXCEL_HEADER_FILL;
    cell.font = EXCEL_HEADER_FONT;
    cell.alignment = CENTER_MIDDLE;
  });
  rows.forEach(row => {
    const dataRow = sheet.addRow(sheetDataRow(row));
    dataRow.eachCell(cell => { cell.alignment = CENTER_MIDDLE; });
  });
  sheet.columns.forEach(col => { col.width = 16; });
}

async function downloadExcel(filename, fillWorkbook) {
  const workbook = new ExcelJS.Workbook();
  fillWorkbook(workbook);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Sums every state's counts into one all-India row per month, and derives
// rates from those summed counts rather than averaging per-state
// percentages (which would misweight small states against Bihar/UP).
function buildNationalTrend(monthsData) {
  return monthsData.map(({ month, states }) => {
    const keys = ['preapproved', ...ALL_METRICS.map(m => m.key)];
    const t = Object.fromEntries(keys.map(k => [k, 0]));
    states.forEach(s => keys.forEach(k => { t[k] += s[k] || 0; }));
    return { month, ...t };
  });
}

// Same shape as buildNationalTrend but for a single state instead of summed
// across all of them - one row per month, straight from that state's own
// counts (no aggregation needed, there's only one state to pull per month).
function buildStateTrend(monthsData, stateName) {
  return monthsData.map(({ month, states }) => {
    const row = states.find(s => s.state === stateName) || {};
    return { month, ...row };
  });
}

// Same chart the existing Preapproved Conversion tab uses for Pre-approved
// vs Disbursed (PreapprovedConversion.js's MonthlyComboChart) - reproduced
// here rather than imported, so that file is never touched - generalized so
// the second bar/line can be any funnel metric instead of being hardcoded to
// Disbursed. Two bars per month (Pre-approved indigo, the selected metric in
// its fixed color) each with a value + growth-multiple label, plus a
// metric-rate line on its own axis. Colors, label style, legend and tooltip
// shape are unchanged from that original chart - only the metric is now a
// parameter instead of being fixed.
// A deep navy, same blue family as Disbursed's bar (so the two read as a
// matched pair) but dark enough to stay clearly distinct from it - the
// earlier dark-slate gray felt flat next to the bright metric colors, and
// before that an indigo was close enough to the default Disbursed blue to
// blend in.
const PRE_APPROVED_COLOR = '#1e3a8a';
const RATE_LINE_COLOR = '#f59e0b';

function NationalComboChart({ data, metricKey, metricLabel, metricColor, countAxis, rateAxis }) {
  const basePre = data[0]?.preapproved || null;
  const baseMetric = data[0]?.[metricKey] || null;
  const withRate = data.map(d => ({
    ...d,
    rate: d.preapproved ? (d[metricKey] / d.preapproved) * 100 : null,
    preMult: basePre ? d.preapproved / basePre : null,
    metricMult: baseMetric ? d[metricKey] / baseMetric : null,
  }));
  // Pre-approved bar: value + growth-multiple ("x") vs the first month.
  // Metric bar: value + its own conversion rate (%) off Pre-approved -
  // the "x" multiple is only meaningful on the Pre-approved bar, so the
  // metric bar shows the rate instead rather than repeating it.
  function valueAndMultLabel(isPre) {
    return ({ x, y, width, index }) => {
      const d = withRate[index];
      const sub = isPre ? (d.preMult == null ? '' : `${d.preMult.toFixed(2)}x`) : (d.rate == null ? '' : `${d.rate.toFixed(1)}%`);
      const val = isPre ? d.preapproved : d[metricKey];
      const color = isPre ? PRE_APPROVED_COLOR : RATE_LINE_COLOR;
      return (
        <g>
          <text x={x + width / 2} y={y - 22} textAnchor="middle" style={{ fontSize: 14, fontWeight: 700, fill: '#1e293b' }}>
            {fmt(val)}
          </text>
          <text x={x + width / 2} y={y - 7} textAnchor="middle" style={{ fontSize: 13, fontWeight: 700, fill: color }}>
            {sub}
          </text>
        </g>
      );
    };
  }
  return (
    <ResponsiveContainer width="100%" height={420}>
      <ComposedChart data={withRate} margin={{ top: 42, right: 16, bottom: 8, left: 8 }} barGap={35}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
        <XAxis dataKey="month" tick={{ fontSize: 13, fill: '#475569' }} axisLine={{ stroke: '#e2e8f0' }} tickLine={false} />
        <YAxis yAxisId="count" {...countAxis} tick={{ fontSize: 12, fill: '#94a3b8' }} tickFormatter={fmt} width={72} axisLine={false} tickLine={false} />
        <YAxis yAxisId="rate" orientation="right" {...rateAxis} tick={{ fontSize: 12, fill: '#94a3b8' }}
          tickFormatter={v => `${v}%`} width={48} axisLine={false} tickLine={false} />
        <Tooltip
          cursor={{ fill: 'rgba(148,163,184,0.12)' }}
          content={({ payload, label: month }) => {
            if (!payload?.length) return null;
            const d = payload[0]?.payload || {};
            return (
              <div style={TOOLTIP_STYLE}>
                <div style={{ fontWeight: 700, marginBottom: 4 }}>{month}</div>
                <div>Pre-approved: <strong style={{ color: PRE_APPROVED_COLOR }}>{fmt(d.preapproved)}</strong>
                  {d.preMult != null && <span style={{ color: '#94a3b8' }}> ({d.preMult.toFixed(2)}x)</span>}</div>
                <div>{metricLabel}: <strong style={{ color: metricColor }}>{fmt(d[metricKey])}</strong>
                  {d.metricMult != null && <span style={{ color: '#94a3b8' }}> ({d.metricMult.toFixed(2)}x)</span>}</div>
                <div>{metricLabel} rate: <strong style={{ color: RATE_LINE_COLOR }}>{d.rate == null ? '—' : `${d.rate.toFixed(1)}%`}</strong></div>
              </div>
            );
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar yAxisId="count" dataKey="preapproved" name="Pre-approved" fill={PRE_APPROVED_COLOR} radius={[4, 4, 0, 0]} barSize={56}>
          <LabelList dataKey="preapproved" position="top" content={valueAndMultLabel(true)} />
        </Bar>
        <Bar yAxisId="count" dataKey={metricKey} name={metricLabel} fill={metricColor} radius={[4, 4, 0, 0]} barSize={56}>
          <LabelList dataKey={metricKey} position="top" content={valueAndMultLabel(false)} />
        </Bar>
        <Line yAxisId="rate" type="monotone" dataKey="rate" name={`${metricLabel} %`} stroke={RATE_LINE_COLOR} strokeWidth={2}
          dot={{ r: 4, fill: RATE_LINE_COLOR }}
          label={({ x, y, value }) => (
            <text x={x} y={y - 12} textAnchor="middle" style={{ fontSize: 11, fontWeight: 700, fill: '#b45309' }}>
              {value == null ? '' : `${value.toFixed(1)}%`}
            </text>
          )}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

// Axis from 0 to a round number at or above `max`, in 4 equal steps.
function axisTo(max) {
  if (!(max > 0)) return { domain: [0, 1], ticks: [0, 1] };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10].find(m => m * mag >= raw - 1e-9) * mag;
  const ticks = [0, 1, 2, 3, 4].map(i => +(i * step).toPrecision(6));
  return { domain: [0, ticks[4]], ticks };
}

// One chart per product, next to each other on the same scale. `trends` is
// [{ product, rows }]; a single product fills the width.
function ProductCharts({ trends, metricKey, metricLabel }) {
  const rows = trends.flatMap(t => t.rows);
  const countAxis = axisTo(Math.max(...rows.map(r => r.preapproved || 0)));
  const rateAxis = axisTo(Math.max(...rows.map(r => pct(r[metricKey] || 0, r.preapproved) || 0)));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))', gap: 24 }}>
      {trends.map(({ product, rows: data }) => (
        <div key={product} style={{ minWidth: 0 }}>
          {trends.length > 1 && (
            <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a', textAlign: 'center' }}>{product}</div>
          )}
          {data.some(r => r.preapproved) ? (
            <NationalComboChart data={data} metricKey={metricKey} metricLabel={metricLabel} metricColor={COLOR[metricKey]}
              countAxis={countAxis} rateAxis={rateAxis} />
          ) : (
            <div style={{ padding: 40, textAlign: 'center', color: '#64748b', fontSize: 13 }}>
              No {product} loans in this state
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// The current month's state-wise MIS workbook (real data, built in the browser).
function MasterDataDownload({ month, year }) {
  const [busy, setBusy] = useState(false);
  const onClick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await downloadFile('/api/mis-report/state-summary', `State_MIS_Report_${month}_${year}.xlsx`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      onClick={onClick}
      disabled={busy}
      style={{
        padding: '9px 18px', borderRadius: 8, border: 'none',
        background: '#1d4ed8', color: '#fff', fontSize: 13, fontWeight: 600,
        cursor: busy ? 'default' : 'pointer', whiteSpace: 'nowrap',
      }}
    >
      {busy ? 'Preparing...' : `⬇ Download ${month} ${year} Data`}
    </button>
  );
}

// Multi-select state filter, same interaction shape as the dropdown-with-
// outside-click-close pattern MasterDataDownload already uses on this tab
// (the app's global FilterBar has an equivalent MultiSelect, but it's a
// local, unexported component tied to FilterBar.css - this is a standalone
// copy with inline styles so this file doesn't reach into another file).
// Only narrows the state-wise chart below - showing all 21 states in that
// per-state bar+bar+line format at once isn't readable, so this exists to
// pick a manageable handful; the all-India trend above is unaffected.
function StateFilter({ allStates, selected, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    function handler(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const toggle = (s) =>
    onChange(selected.includes(s) ? selected.filter(x => x !== s) : [...selected, s]);

  const label =
    selected.length === 0 ? 'Select a state' :
    selected.length === 1 ? selected[0] :
    `${selected.length} states`;

  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          padding: '7px 12px', borderRadius: 6, border: '1px solid #dfe4ea', fontSize: 13,
          background: '#fff', color: '#0f172a', cursor: 'pointer', minWidth: 150,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
        }}
      >
        <span>{label}</span>
        <span style={{ color: '#94a3b8', fontSize: 11 }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 20, minWidth: 210,
          maxHeight: 280, overflowY: 'auto',
          background: '#fff', border: '1px solid #dfe4ea', borderRadius: 8,
          boxShadow: '0 4px 16px rgba(15,23,42,0.12)',
        }}>
          <div
            onClick={() => { onChange(['Andhra Pradesh']); setOpen(false); }}
            style={{ padding: '9px 14px', fontSize: 13, fontWeight: 600, color: '#1d4ed8', cursor: 'pointer', borderBottom: '1px solid #f1f5f9' }}
          >
            Reset to default (Andhra Pradesh)
          </div>
          {allStates.map(s => (
            <div
              key={s}
              onClick={() => toggle(s)}
              style={{ padding: '8px 14px', fontSize: 13, color: '#0f172a', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}
              onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc'; }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
            >
              <span style={{ width: 14, color: '#1d4ed8' }}>{selected.includes(s) ? '✓' : ''}</span>
              {s}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function PreapprovedFunnelTrend() {
  // Only the current cycle is real (the disbursement table holds one month).
  // Computed per render, not at import: the base is swapped for the live
  // /api/retail-base copy after the app has loaded.
  const [product, setProduct] = useState('');
  const titlePrefix = product ? `${product}: ` : '';
  const filePart = product ? `${product}_` : '';
  const year = Object.keys(funnelMonths())[0];
  // All = UBL and SBL next to each other, never added together.
  const views = (product ? [product] : PRODUCTS).map(p => ({ product: p, months: funnelMonths(p)[year] || [] }));
  const monthsData = views[0].months;          // month and state names are the same for every product
  const nationalTrends = views.map(v => ({ product: v.product, rows: buildNationalTrend(v.months) }));

  // Metric for the all-India trend chart above.
  const [selectedMetric, setSelectedMetric] = useState('disbursed');
  // Separate metric for the state-wise charts below - independent of the
  // all-India one, so you can e.g. watch Disbursed nationally while
  // checking Logged In for a particular state.
  const [selectedStateMetric, setSelectedStateMetric] = useState('disbursed');
  // State filter, defaulting to Andhra Pradesh - each selected state gets
  // its own month-on-month chart below, in the exact same Pre-approved +
  // metric + rate-line format as the all-India chart above.
  const [selectedStates, setSelectedStates] = useState(['Andhra Pradesh']);

  const allStateNames = [...(monthsData[0]?.states.map(s => s.state) || [])].sort();
  const metricDef = ALL_METRICS.find(m => m.key === selectedMetric);
  const stateMetricDef = ALL_METRICS.find(m => m.key === selectedStateMetric);
  const stateTrends = selectedStates.map(state => ({
    state,
    trends: views.map(v => ({ product: v.product, rows: buildStateTrend(v.months, state) })),
  }));

  const handleDownloadNationalData = () => {
    downloadExcel(`Preapproved_Funnel_Trend_${filePart}AllIndia_${year}.xlsx`, wb => {
      nationalTrends.forEach(t => addSummarySheet(wb, `${t.product} All-India`, t.rows));
    });
  };
  const handleDownloadStateData = () => {
    downloadExcel(`Preapproved_Funnel_Trend_${filePart}States_${year}.xlsx`, wb => {
      stateTrends.forEach(({ state, trends }) => trends.forEach(t =>
        addSummarySheet(wb, `${t.product} ${state}`, t.rows)));
    });
  };

  if (!monthsData.length) {
    return <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>No data for {year}</div>;
  }

  return (
    <div style={{ padding: '8px 0' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#0f172a' }}>Preapproved Funnel Breakdown</div>
          <div style={{ fontSize: 13, color: '#64748b', marginTop: 2 }}>
            Pre-approved customers by funnel stage
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4 }}>
              Product
            </span>
            <ProductDropdown selected={product} onChange={setProduct} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4 }}>
              Metric
            </span>
            <OptionDropdown options={ALL_METRICS} selected={selectedMetric} onChange={setSelectedMetric} />
          </div>
          <MasterDataDownload month={monthsData[0]?.month} year={year} />
        </div>
      </div>

      <div style={{ background: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 4px rgba(0,0,0,0.07)', marginBottom: 28 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 4 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a' }}>
            {titlePrefix}Pre-approved vs {metricDef.label} — Monthly Trend
          </div>
          <button
            onClick={handleDownloadNationalData}
            style={{
              padding: '6px 14px', borderRadius: 6, border: '1px solid #1d4ed8',
              background: '#fff', color: '#1d4ed8', fontSize: 12, fontWeight: 600,
              cursor: 'pointer', whiteSpace: 'nowrap',
            }}
          >
            ⬇ Download Summary
          </button>
        </div>
        <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
          Pool size, what reached {metricDef.label.toLowerCase()}, and the {metricDef.label.toLowerCase()} rate — all-India
        </div>
        <ProductCharts trends={nationalTrends} metricKey={selectedMetric} metricLabel={metricDef.label} />
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a' }}>
            {titlePrefix}State-wise Monthly Trend
          </div>
          <div style={{ fontSize: 13, color: '#64748b', marginTop: 2 }}>
            Pre-approved vs {stateMetricDef.label} by state
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4 }}>
              Metric
            </span>
            <OptionDropdown options={ALL_METRICS} selected={selectedStateMetric} onChange={setSelectedStateMetric} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4 }}>
              State
            </span>
            <StateFilter allStates={allStateNames} selected={selectedStates} onChange={setSelectedStates} />
          </div>
          <button
            onClick={handleDownloadStateData}
            disabled={stateTrends.length === 0}
            style={{
              padding: '7px 14px', borderRadius: 6, border: '1px solid #1d4ed8',
              background: '#fff', color: '#1d4ed8', fontSize: 12, fontWeight: 600,
              cursor: stateTrends.length === 0 ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap',
              opacity: stateTrends.length === 0 ? 0.5 : 1,
            }}
          >
            ⬇ Download Summary
          </button>
        </div>
      </div>

      {stateTrends.length === 0 ? (
        <div style={{ background: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 4px rgba(0,0,0,0.07)' }}>
          <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8', fontSize: 13 }}>
            Select at least one state from the filter above
          </div>
        </div>
      ) : stateTrends.map(({ state, trends }) => (
        <div key={state} style={{ background: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 4px rgba(0,0,0,0.07)', marginBottom: 20 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a', marginBottom: 4 }}>
            {state} — {titlePrefix}Pre-approved vs {stateMetricDef.label}
          </div>
          <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
            Pool size, what reached {stateMetricDef.label.toLowerCase()}, and the {stateMetricDef.label.toLowerCase()} rate
          </div>
          <ProductCharts trends={trends} metricKey={selectedStateMetric} metricLabel={stateMetricDef.label} />
        </div>
      ))}
    </div>
  );
}
