// ─────────────────────────────────────────────────────────────────────────────
// Mock API: answers the dashboard's fetch('/api/...') calls in the browser,
// with the same response shapes the FastAPI backend returns, so no component
// has to know whether it is talking to the real server or to this file.
// Installed from src/index.js when USE_MOCK is on (see ./config.js).
// ─────────────────────────────────────────────────────────────────────────────
import { MOCK_AS_OF } from './config';
import {
  BRANCHES, STATE_NAMES, ZONAL_HEADS, aggregate, filterBranches, categoryData,
  rejectionReasons, npInternalBreakdown, previousMonthDisbursement, misReport,
  geography, humanforce, branchStats, workforceSummary, SEGMENTS, isBaseBranch, DATA_META, setBase,
} from './mockData';
import { authHeaders } from '../auth';

const LATENCY_MS = 180;

// Calls that always go to the REAL backend, even in mock mode: the admin Data
// Upload flow (sign-in, file list, discard, publish) has side effects on the
// server's data files, so faking it would be misleading. The upload itself is
// an XMLHttpRequest (see src/admin.js) and never passes through fetch anyway.
// /api/retail-base is the live data the mock is built on (customer base and
// disbursements); it always comes from the backend.
const REAL_BACKEND_PREFIXES = ['/api/admin/', '/api/retail-base'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ── Live base (GET /api/retail-base) ───────────────────────────────────── */
// Loaded once at start-up - every mock answer waits for it, so the first
// screen already shows live numbers - then re-checked on the dashboard's own
// /api/data-version poll at most once a minute. A changed built_at swaps the
// base in and bumps the data-version ts, which makes the dashboard refetch
// every panel. If the backend can't be reached the bundled copy stays.
const BASE_RECHECK_MS = 60 * 1000;
let realFetchRef = null;
let baseReady = Promise.resolve();
let lastBaseCheck = 0;

// Longest a mock answer waits for the live base. A cold backend build can take
// ~20s; past this the bundled copy answers and the live base is swapped in when
// it lands (the next data-version poll then triggers a full refetch).
const BASE_WAIT_MS = 8000;

function loadLiveBase() {
  lastBaseCheck = Date.now();
  const loading = realFetchRef('/api/retail-base', { headers: authHeaders(), cache: 'no-store' })
    .then(res => (res.ok ? res.json() : null))
    .then(base => {
      if (base && Array.isArray(base.branches) && base.meta
          && (!DATA_META.live || base.meta.built_at !== DATA_META.built_at)) {
        setBase(base);
        // eslint-disable-next-line no-console
        console.info(`[mock api] live retail base loaded (built ${base.meta.built_at}, disbursals to ${base.meta.disbursement_to})`);
      }
    })
    .catch(() => { /* backend unreachable: keep the current base */ });
  baseReady = Promise.race([loading, sleep(BASE_WAIT_MS)]);
  return baseReady;
}

const fmtAsOf = iso => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return MOCK_AS_OF;
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
};

/* ── Response helpers ───────────────────────────────────────────────────── */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' },
  });
}
function file(blobOrText, filename, type) {
  const blob = blobOrText instanceof Blob ? blobOrText : new Blob([blobOrText], { type });
  return new Response(blob, {
    status: 200,
    headers: {
      'Content-Type': type,
      'Content-Length': String(blob.size),
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}
const notAvailable = what => json({ detail: `${what} is not available in mock mode` }, 404);
const today = () => new Date().toISOString().slice(0, 10);

/* ── Filters from the query string ──────────────────────────────────────── */
const list = v => (v ? v.split(',').map(s => s.trim()).filter(Boolean) : []);
function selection(params) {
  return filterBranches({
    states: list(params.get('state')).filter(s => s.toLowerCase() !== 'all states'),
    branchId: params.get('branch_id') || '',
    zonalHeads: list(params.get('zonal_head')),
  });
}

/* ── Backend-shaped payloads ────────────────────────────────────────────── */
function summaryPayload(agg) {
  const cats = categoryData(agg);
  return {
    total_customer_base: agg.clients,
    active: agg.active,
    inactive: agg.inactive,
    preapproved: agg.preapproved,
    active_preapproved: agg.pActive,
    inactive_preapproved: agg.pInactive,
    not_preapproved: agg.notPreapproved,
    kpis: {
      active_retention_rate: +((agg.active / (agg.clients || 1)) * 100).toFixed(1),
      portfolio_at_risk_pct: 3.8,
      renewal_conversion_rate: +((agg.preDisbursed / (agg.preapproved || 1)) * 100).toFixed(1),
      avg_loan_cycle: 2.7,
    },
    preapproved_categories: cats.categories,
    preapproved_category_eligibility: cats.eligibility,
    active_category_eligibility: cats.activeEligibility,
    inactive_category_eligibility: cats.inactiveEligibility,
  };
}

function segPayload(s) {
  return {
    count: s.count,
    dropout: s.dropout,
    pipeline: s.pipeline,
    bre_rejected: s.bre,
    sndb: s.sndb,
    disbursed: s.disbursed,
    not_actioned: s.notActioned,
  };
}

function disbursementPayload(agg) {
  const cats = categoryData(agg);
  const out = {};
  SEGMENTS.forEach(k => { out[k] = segPayload(agg.seg[k]); });
  return {
    ...out,
    part_of_preapproved: agg.preDisbursed,
    not_part_of_preapproved: agg.npDisbursed,
    np_internal_breakdown: npInternalBreakdown(agg),
    new_customers: agg.newCustomers,
    lost_customers: agg.lostCustomers,
    total_disbursed: agg.preDisbursed + agg.npDisbursed + agg.newCustomers + agg.lostCustomers,
    cat_elig_breakdown: cats.breakdown,
    active_cat_elig_breakdown: cats.activeBreakdown,
    inactive_cat_elig_breakdown: cats.inactiveBreakdown,
  };
}

function aiSummaryPayload(tab) {
  const a = aggregate(BRANCHES);
  const actioned = a.seg.pActive.actioned + a.seg.pInactive.actioned;
  const pc = (n, d) => `${((n / d) * 100).toFixed(1)}%`;
  return {
    headline: tab === 'mis'
      ? `Only ${pc(actioned, a.preapproved)} of the ${a.preapproved.toLocaleString('en-IN')} pre-approved customers have been actioned so far this month.`
      : `${pc(a.preapproved, a.clients)} of the retail base is pre-approved, but ${pc(a.seg.pActive.notActioned + a.seg.pInactive.notActioned, a.preapproved)} of that pool is still not actioned.`,
    metrics: [
      { label: 'Pre-approved', value: a.preapproved.toLocaleString('en-IN') },
      { label: 'Disbursed', value: a.preDisbursed.toLocaleString('en-IN') },
      { label: 'Conversion', value: pc(a.preDisbursed, a.preapproved) },
    ],
    bullets: [
      { tag: 'RISK', text: `${a.seg.pInactive.notActioned.toLocaleString('en-IN')} inactive pre-approved customers have had no contact this cycle.` },
      { tag: 'RISK', text: `${a.preDisbursed.toLocaleString('en-IN')} pre-approved customers disbursed so far, against ${(a.newCustomers + a.lostCustomers).toLocaleString('en-IN')} disbursements to clients outside the pre-approved file.` },
      { tag: 'ACTION', text: `Focus field teams on the ${a.seg.pActive.notActioned.toLocaleString('en-IN')} active pre-approved customers not yet actioned.` },
      { tag: 'INFO', text: `Base and disbursals are real (${DATA_META.disbursement_from} to ${DATA_META.disbursement_to}); tracker statuses are mock.` },
    ],
  };
}

/* ── Downloads (built in the browser from the same mock data) ───────────── */
async function xlsx(sheets) {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  sheets.forEach(({ name, rows }) => {
    const ws = wb.addWorksheet(name.slice(0, 31));
    if (!rows.length) return;
    const header = ws.addRow(Object.keys(rows[0]));
    header.eachCell(c => {
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } };
    });
    rows.forEach(r => ws.addRow(Object.values(r)));
    ws.columns.forEach(col => { col.width = 18; });
  });
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function csv(rows) {
  if (!rows.length) return '';
  const esc = v => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [Object.keys(rows[0]).join(','), ...rows.map(r => Object.values(r).map(esc).join(','))].join('\n');
}

// Fake client list: one row per customer in the chosen bucket, capped so the
// file stays small. IDs are obviously synthetic (MOCK prefix).
function clientRows(branches, pick, limit = 2000) {
  const rows = [];
  branches.forEach(b => {
    const n = pick(b);
    for (let i = 0; i < n && rows.length < limit; i++) {
      rows.push({
        ClientID: `MOCK${b.branch_id}${String(i + 1).padStart(5, '0')}`,
        State: b.state, BranchID: b.branch_id, BranchName: b.branch_name, ClusterManager: b.cm,
      });
    }
  });
  return rows;
}

function decisionTreeRows(agg) {
  const rows = [
    { Node: 'Total Customer Base', Count: agg.clients },
    { Node: 'Preapproved', Count: agg.preapproved },
    { Node: 'Not Preapproved', Count: agg.notPreapproved },
  ];
  const label = { pActive: 'Preapproved / Active', pInactive: 'Preapproved / Inactive', npActive: 'Not Preapproved / Active', npInactive: 'Not Preapproved / Inactive' };
  SEGMENTS.forEach(k => {
    const s = agg.seg[k];
    rows.push(
      { Node: label[k], Count: s.count },
      { Node: `${label[k]} / Actioned`, Count: s.actioned },
      { Node: `${label[k]} / Not Actioned`, Count: s.notActioned },
    );
  });
  return rows;
}

function stateSummaryRows(section) {
  return section.filter(r => r['Row Type'] !== 'data').map(r => {
    const { 'Row Type': _t, 'CM name': _c, ...rest } = r;
    return rest;
  });
}

/* ── Router ─────────────────────────────────────────────────────────────── */
async function route(path, params, method, init) {
  // Core dashboard feeds
  if (path === '/api/summary') return json(summaryPayload(aggregate(selection(params))));
  if (path === '/api/disbursement-stats') return json(disbursementPayload(aggregate(selection(params))));
  if (path === '/api/rejection-reasons') return json(rejectionReasons(aggregate(selection(params))));
  if (path === '/api/previous-month-disbursement') return json(previousMonthDisbursement(aggregate(selection(params))));
  if (path === '/api/data-version') {
    // ts follows the live base's build time, so a backend rebuild makes the
    // dashboard refetch every panel.
    if (Date.now() - lastBaseCheck > BASE_RECHECK_MS) await loadLiveBase();
    return json({ ts: Date.parse(DATA_META.built_at) / 1000 || 1, last_updated: fmtAsOf(DATA_META.built_at), mock_base: DATA_META });
  }
  if (path === '/api/mis-report') return json(misReport(selection(params)));

  // Filter dropdowns
  if (path === '/api/filters') {
    const state = params.get('state');
    const zh = params.get('zonal_head');
    if (state || zh) return json({ branches: selection(params).filter(isBaseBranch).map(b => b.branch_id) });
    return json({ states: STATE_NAMES, zonalHeads: ZONAL_HEADS });
  }

  // Branch-wise analysis
  if (path === '/api/branch-wise/geography') return json(geography());
  if (path === '/api/branch-wise/humanforce') return json(humanforce());
  if (path === '/api/branch-stats') return json(branchStats());
  if (path === '/api/v1/workforce-summary') return json(workforceSummary());

  // Assistant / AI
  if (path === '/api/ai-summary') {
    let tab = 'overview';
    try { tab = JSON.parse(init?.body || '{}').tab || tab; } catch { /* default */ }
    await sleep(600);
    return json(aiSummaryPayload(tab));
  }
  if (path === '/api/chat') {
    return json({ reply: 'This dashboard is running in mock mode, so the assistant is not connected. Turn mock mode off (REACT_APP_USE_MOCK=false) to chat with live data.' });
  }

  // Housekeeping
  if (path === '/api/usage/ping') return new Response(null, { status: 204 });
  if (path === '/api/refresh-cache') return json({ status: 'ok', mock: true });
  if (path === '/api/approval/request') {
    return json({ to: ['nobody - mock mode, no email was sent'] });
  }

  // Downloads
  if (path === '/api/export/decision-tree') {
    return file(await xlsx([{ name: 'Decision Tree', rows: decisionTreeRows(aggregate(selection(params))) }]),
      `Decision_Tree_Summary_${today()}.xlsx`, XLSX);
  }
  if (path === '/api/export/preapproved-list') {
    const rows = clientRows(BRANCHES, b => b.seg.pActive.notActioned + b.seg.pInactive.notActioned);
    return file(csv(rows), `Preapproved_List_${today()}.csv`, 'text/csv');
  }
  if (path === '/api/export/not-preapproved-disbursed') {
    const rows = clientRows(selection(params), b => b.seg.npActive.disbursed + b.seg.npInactive.disbursed);
    return file(csv(rows), `Not_Part_Of_Preapproved_${today()}.csv`, 'text/csv');
  }
  if (path === '/api/export/prev-month-disbursement') {
    const rows = clientRows(BRANCHES, b => Math.round((b.seg.npActive.disbursed + b.seg.npInactive.disbursed) / 2));
    return file(csv(rows), `Previous_Month_${params.get('bucket') || 'list'}_${today()}.csv`, 'text/csv');
  }
  if (path === '/api/mis-report/download') {
    const mis = misReport(BRANCHES);
    return file(await xlsx([{ name: 'Active', rows: mis.active }, { name: 'Inactive', rows: mis.inactive }]),
      `MIS_CMwise_Report_${today()}.xlsx`, XLSX);
  }
  if (path === '/api/mis-report/state-summary' || path === '/api/mis-report/state-summary/summary-only') {
    const mis = misReport(BRANCHES);
    return file(await xlsx([
      { name: 'Active State Summary', rows: stateSummaryRows(mis.active) },
      { name: 'Inactive State Summary', rows: stateSummaryRows(mis.inactive) },
    ]), `State_MIS_Report_${today()}.xlsx`, XLSX);
  }

  // Not modelled in mock mode - callers already treat these as optional.
  if (path === '/api/gnani-funnel' || path === '/api/dista-funnel') return notAvailable('Call/visit funnel');
  if (path === '/api/mis-report/state-summary/start-export') return notAvailable('Background export');
  if (path === '/api/mis-report/state-summary/current-month') return notAvailable('Live current-month funnel');

  console.warn(`[mock api] no mock for ${method} ${path} - returning 404`);
  return notAvailable(path);
}

export function installMockApi() {
  const realFetch = window.fetch.bind(window);
  realFetchRef = realFetch;
  loadLiveBase();
  window.fetch = async (input, init = {}) => {
    const raw = typeof input === 'string' ? input : (input && input.url) || '';
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')
        || REAL_BACKEND_PREFIXES.some(p => url.pathname.startsWith(p))) {
      return realFetch(input, init);
    }
    await Promise.all([sleep(LATENCY_MS), baseReady]);
    const method = (init.method || (typeof input !== 'string' && input.method) || 'GET').toUpperCase();
    try {
      return await route(url.pathname, url.searchParams, method, init);
    } catch (err) {
      console.error('[mock api] handler failed', url.pathname, err);
      return json({ detail: String(err?.message || err) }, 500);
    }
  };
  // eslint-disable-next-line no-console
  console.info('%c[mock api] Dashboard is using mock data - no backend calls are made.', 'color:#2f6fb5;font-weight:bold');
}
