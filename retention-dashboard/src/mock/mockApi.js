// ─────────────────────────────────────────────────────────────────────────────
// In-browser API layer: answers the dashboard's fetch('/api/...') calls from
// the live retail base (GET /api/retail-base), so the per-branch counts are
// fetched once and every filter / view is aggregated here without a round
// trip. Client lists, admin upload and the base itself go to the backend.
// Installed from src/index.js.
// ─────────────────────────────────────────────────────────────────────────────
import {
  BRANCHES, STATE_NAMES, aggregate, filterBranches, categoryData, misReport,
  geography, branchStats, SEGMENTS, PRODUCTS, isBaseBranch, branchIds, productSplit, disbursementAmounts, DATA_META, setBase,
} from './mockData';
import { authHeaders } from '../auth';

// Calls that always go to the backend: the admin Data
// Upload flow (sign-in, file list, discard, publish) has side effects on the
// server's data files, so faking it would be misleading. The upload itself is
// an XMLHttpRequest (see src/admin.js) and never passes through fetch anyway.
// /api/retail-base is the live data everything here is built on, and the
// /api/export/clients + outside-disbursed downloads are the real customer
// lists (login-protected); they always come from the backend.
const REAL_BACKEND_PREFIXES = [
  '/api/admin/', '/api/retail-base', '/api/export/clients', '/api/export/outside-disbursed',
];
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
        console.info(`[api] live retail base loaded (built ${base.meta.built_at}, disbursals to ${base.meta.disbursement_to})`);
      }
    })
    .catch(() => { /* backend unreachable: keep the current base */ });
  baseReady = Promise.race([loading, sleep(BASE_WAIT_MS)]);
  return baseReady;
}

const fmtAsOf = iso => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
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
const notFound = path => json({ detail: `Not found: ${path}` }, 404);
const today = () => new Date().toISOString().slice(0, 10);

/* ── Filters from the query string ──────────────────────────────────────── */
const list = v => (v ? v.split(',').map(s => s.trim()).filter(Boolean) : []);
const filtersOf = params => ({
  states: list(params.get('state')).filter(s => s.toLowerCase() !== 'all states'),
  branchId: params.get('branch_id') || '',
});
const selection = params => filterBranches(filtersOf(params));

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
      renewal_conversion_rate: +((agg.preDisbursed / (agg.preapproved || 1)) * 100).toFixed(1),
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
    disbursed: s.disbursed,
    logged_in: s.loggedIn,
    not_logged_in: s.notLoggedIn,
  };
}

// Pre-approved = pActive + pInactive; Not Pre-approved = npActive + npInactive.
function poolPayload(agg, segs) {
  const sum = k => segs.reduce((a, s) => a + agg.seg[s][k], 0);
  return segPayload({ count: sum('count'), disbursed: sum('disbursed'), loggedIn: sum('loggedIn'), notLoggedIn: sum('notLoggedIn') });
}

function productPayload(agg) {
  return {
    count: agg.clients,
    preapproved: poolPayload(agg, ['pActive', 'pInactive']),
    not_preapproved: poolPayload(agg, ['npActive', 'npInactive']),
  };
}

function disbursementPayload(agg, branches) {
  const cats = categoryData(agg);
  const out = {};
  SEGMENTS.forEach(k => { out[k] = segPayload(agg.seg[k]); });
  const split = productSplit(branches);
  return {
    ...out,
    products: Object.fromEntries(PRODUCTS.map(p => [p, productPayload(split[p])])),
    part_of_preapproved: agg.preDisbursed,
    not_part_of_preapproved: agg.npDisbursed,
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
  const touched = a.preDisbursed + a.preLoggedIn;
  const notLogged = a.seg.pActive.notLoggedIn + a.seg.pInactive.notLoggedIn;
  const pc = (n, d) => `${((n / (d || 1)) * 100).toFixed(1)}%`;
  const n = v => v.toLocaleString('en-IN');
  return {
    headline: tab === 'mis'
      ? `Only ${pc(touched, a.preapproved)} of the ${n(a.preapproved)} pre-approved customers have logged in or been disbursed so far this month.`
      : `${pc(a.preapproved, a.clients)} of the retail base is pre-approved, but ${pc(notLogged, a.preapproved)} of that pool has not logged in.`,
    metrics: [
      { label: 'Pre-approved', value: n(a.preapproved) },
      { label: 'Logged In', value: n(a.preLoggedIn) },
      { label: 'Disbursed', value: n(a.preDisbursed) },
    ],
    bullets: [
      { tag: 'RISK', text: `${n(a.seg.pInactive.notLoggedIn)} inactive pre-approved customers have not logged in this cycle.` },
      { tag: 'RISK', text: `${n(a.preDisbursed)} pre-approved customers disbursed so far, against ${n(a.newCustomers + a.lostCustomers)} disbursements to clients outside the pre-approved file.` },
      { tag: 'ACTION', text: `Follow up the ${n(a.preLoggedIn)} pre-approved customers who logged in but are not yet disbursed, and reach the ${n(a.seg.pActive.notLoggedIn)} active ones who have not logged in.` },
      { tag: 'INFO', text: `All figures are real: disbursals ${DATA_META.disbursement_from} to ${DATA_META.disbursement_to}, log-ins from the loan pipeline${DATA_META.pipeline_report_date ? ` (${DATA_META.pipeline_report_date})` : ''}.` },
    ],
  };
}

/* ── Aggregate downloads (built in the browser from the same counts) ───── */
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

function decisionTreeRows(agg, branches) {
  const rows = [{ Node: 'Total Customer Base', Count: agg.clients }];
  const split = productSplit(branches);
  PRODUCTS.forEach(p => {
    const pp = productPayload(split[p]);
    rows.push({ Node: p, Count: pp.count });
    [['Preapproved', pp.preapproved], ['Not Preapproved', pp.not_preapproved]].forEach(([label, x]) => {
      if (!x.count) return;                 // UBL has no Not Preapproved loans
      rows.push(
        { Node: `${p} / ${label}`, Count: x.count },
        { Node: `${p} / ${label} / Actioned`, Count: x.disbursed + x.logged_in },
        { Node: `${p} / ${label} / Actioned / Disbursed`, Count: x.disbursed },
        { Node: `${p} / ${label} / Actioned / Logged In`, Count: x.logged_in },
        { Node: `${p} / ${label} / Not Actioned`, Count: x.not_logged_in },
        { Node: `${p} / ${label} / Not Actioned / Not Logged In`, Count: x.not_logged_in },
      );
    });
  });
  return rows;
}

// MIS workbooks cover every state; ?product=UBL|SBL narrows them to one product.
function misDownload(params) {
  const product = params.get('product') || '';
  const branches = product ? BRANCHES.filter(b => b.product === product) : BRANCHES;
  return { mis: misReport(branches), tag: product ? `${product}_` : '' };
}

// One row per state plus the Grand Total. The rows are the branch-wise
// report's state totals ("Karnataka Total"); with no branches listed above
// them, the state's own name is enough.
export function stateSummaryRows(section) {
  return section.filter(r => r['Row Type'] !== 'data').map(r => {
    const { 'Row Type': type, Branch: _b, StateName, ...rest } = r;
    return { State: type === 'state_total' ? StateName.replace(/ Total$/, '') : StateName, ...rest };
  });
}

/* ── Router ─────────────────────────────────────────────────────────────── */
async function route(path, params, method, init) {
  // Core dashboard feeds
  if (path === '/api/summary') return json(summaryPayload(aggregate(selection(params))));
  if (path === '/api/disbursement-stats') {
    const branches = selection(params);
    return json({ ...disbursementPayload(aggregate(branches), branches), amounts: disbursementAmounts(filtersOf(params)) });
  }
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
    if (state) return json({ branches: branchIds(selection(params).filter(isBaseBranch)) });
    return json({ states: STATE_NAMES });
  }

  // Branch-wise analysis
  if (path === '/api/branch-wise/geography') return json(geography());
  if (path === '/api/branch-stats') return json(branchStats());

  // Assistant / AI
  if (path === '/api/ai-summary') {
    let tab = 'overview';
    try { tab = JSON.parse(init?.body || '{}').tab || tab; } catch { /* default */ }
    await sleep(600);
    return json(aiSummaryPayload(tab));
  }
  // Housekeeping
  if (path === '/api/usage/ping') return new Response(null, { status: 204 });
  if (path === '/api/refresh-cache') {
    // Rebuild the base on the server now, then pull it in.
    const res = await realFetchRef('/api/retail-base/refresh', { method: 'POST', headers: authHeaders() });
    if (res.ok) await loadLiveBase();
    return json({ status: res.ok ? 'ok' : 'failed' }, res.ok ? 200 : res.status);
  }

  // Downloads
  if (path === '/api/export/decision-tree') {
    return file(await xlsx([{ name: 'Decision Tree', rows: decisionTreeRows(aggregate(selection(params)), selection(params)) }]),
      `Decision_Tree_Summary_${today()}.xlsx`, XLSX);
  }
  if (path === '/api/mis-report/download') {
    const { mis, tag } = misDownload(params);
    return file(await xlsx([{ name: 'Active', rows: mis.active }, { name: 'Inactive', rows: mis.inactive }]),
      `MIS_Branchwise_Report_${tag}${today()}.xlsx`, XLSX);
  }
  if (path === '/api/mis-report/state-summary' || path === '/api/mis-report/state-summary/summary-only') {
    const { mis, tag } = misDownload(params);
    return file(await xlsx([
      { name: 'Active State Summary', rows: stateSummaryRows(mis.active) },
      { name: 'Inactive State Summary', rows: stateSummaryRows(mis.inactive) },
    ]), `${path.endsWith('summary-only') ? 'MIS_State_Zonal_Head_Summary' : 'State_MIS_Report'}_${tag}${today()}.xlsx`, XLSX);
  }

  console.warn(`[api] no handler for ${method} ${path} - returning 404`);
  return notFound(path);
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
    await baseReady;
    const method = (init.method || (typeof input !== 'string' && input.method) || 'GET').toUpperCase();
    try {
      return await route(url.pathname, url.searchParams, method, init);
    } catch (err) {
      console.error('[api] handler failed', url.pathname, err);
      return json({ detail: String(err?.message || err) }, 500);
    }
  };
}
