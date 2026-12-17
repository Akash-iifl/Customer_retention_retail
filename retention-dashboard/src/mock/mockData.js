// ─────────────────────────────────────────────────────────────────────────────
// Mock dataset for the Retail dashboard (December 2026 cycle).
//
// Built on REAL numbers: the live per-branch counts from GET /api/retail-base
// (services/retail_base.py - refreshed every 15 min), installed with setBase()
// by mockApi.js. Until that answers, or if the backend can't be reached, the
// bundled ./mockBase.json is used (regenerate: build_mock_base.py). Sources:
//   • SBL loans                           ← Preapproved.xlsx (key AccountID),
//                                           Pre-approved from its "Final Remarks"
//   • UBL loans                           ← the UBL business file (key Loan id),
//                                           sheet Overall - all pre-approved
//   • Active / Inactive                   ← outstanding principal > 0 / = 0
//   • Disbursed, New, Lost customers      ← loan account found in the Old Loan
//                                           AccountID of [Enc].[Daily_Disbursement]
//   • Logged In                           ← loan account found in the account_number
//                                           of [dbo].[loan_pipeline_1]
// Each branch entry is one product (UBL / SBL) at one branch. Each pool splits
// into Disbursed / Logged In / Not Logged In, which never overlap (Disbursed
// wins) and add up to the pool.
// Nothing here is made up: every figure comes from those sources.
//
// Every higher level (state, all-India) is a plain sum of branches, so any
// State / Branch filter stays consistent and Total Disbursed always equals the
// table's unique disbursed clients.
// ─────────────────────────────────────────────────────────────────────────────
import BUNDLED_BASE from './mockBase.json';

let BASE = BUNDLED_BASE;

export const SEGMENTS = ['pActive', 'pInactive', 'npActive', 'npInactive'];
export const PRODUCTS = ['UBL', 'SBL'];
const LEAVES = ['disbursed', 'loggedIn', 'notLoggedIn'];

const round1 = v => Math.round(v * 10) / 10;
const round2 = v => Math.round(v * 100) / 100;
const pct = (n, d) => (d ? (n / d) * 100 : 0);

/* ── Branches from the real base ────────────────────────────────────────── */
// A base cell is [customers, disbursed, logged in]; not logged in is the rest.
function leavesFor([n = 0, d = 0, li = 0]) {
  return { disbursed: d, loggedIn: li, notLoggedIn: n - d - li };
}

const POOL_OF = { pActive: 'pa', pInactive: 'pi', npActive: 'npa', npInactive: 'npi' };
const ruleTotals = cells => Object.values(cells || {}).reduce(
  (a, [n = 0, d = 0, li = 0]) => [a[0] + n, a[1] + d, a[2] + li], [0, 0, 0]);
const zeroLeaves = () => Object.fromEntries(LEAVES.map(l => [l, 0]));

function buildBranches() {
  return BASE.branches.map(src => {
    const b = {
      branch_id: src.id,
      branch_name: src.name,
      state: src.state,
      product: src.product || '',
      // base=false: branch only appears in Daily_Disbursement (clients disbursed
      // outside the pre-approved file). It carries New / Lost customers so state
      // and all-India totals reconcile, but has no customer base, so it is kept
      // out of the branch picker, branch tables and the MIS report.
      base: src.base,
      seg: {},
      rules: { pActive: {}, pInactive: {} },
      newCustomers: src.new,
      lostCustomers: src.lost,
    };
    if (!src.base) {
      SEGMENTS.forEach(s => { b.seg[s] = zeroLeaves(); });
      return b;
    }
    SEGMENTS.forEach(s => {
      const cell = src.cells[POOL_OF[s]];
      b.seg[s] = leavesFor(Array.isArray(cell) ? cell : ruleTotals(cell));
    });
    b.rules = { pActive: src.cells.pa, pInactive: src.cells.pi };
    return b;
  });
}

// Live bindings: importers always see the current base after setBase().
export let BRANCHES;
let BASE_BRANCHES;
export let STATE_NAMES;
let BASE_STATE_NAMES;
export let DATA_META;

// Swap in a new base (the live /api/retail-base payload). Everything below
// derives from BRANCHES on each call, so the next request reflects it.
export function setBase(base) {
  BASE = base;
  BRANCHES = buildBranches();
  BASE_BRANCHES = BRANCHES.filter(b => b.base);
  STATE_NAMES = [...new Set(BRANCHES.map(b => b.state))].sort();
  BASE_STATE_NAMES = [...new Set(BASE_BRANCHES.map(b => b.state))].sort();
  DATA_META = { ...BASE.meta, live: base !== BUNDLED_BASE };
}
setBase(BUNDLED_BASE);

/* ── Aggregation ────────────────────────────────────────────────────────── */
export function aggregate(branches) {
  const seg = {};
  SEGMENTS.forEach(s => {
    seg[s] = {};
    LEAVES.forEach(l => { seg[s][l] = branches.reduce((a, b) => a + b.seg[s][l], 0); });
    seg[s].count = seg[s].disbursed + seg[s].loggedIn + seg[s].notLoggedIn;
  });
  // Real [count, disbursed, logged in] per approval rule, for the category tree.
  const rules = { pActive: {}, pInactive: {} };
  branches.forEach(b => ['pActive', 'pInactive'].forEach(s =>
    Object.entries(b.rules[s]).forEach(([r, [n = 0, d = 0, li = 0]]) => {
      const t = (rules[s][r] = rules[s][r] || [0, 0, 0]); t[0] += n; t[1] += d; t[2] += li;
    })));
  const pActive = seg.pActive.count;
  const pInactive = seg.pInactive.count;
  const active = pActive + seg.npActive.count;
  const inactive = pInactive + seg.npInactive.count;
  return {
    seg,
    rules,
    clients: active + inactive,
    active, inactive,
    preapproved: pActive + pInactive,
    pActive, pInactive,
    notPreapproved: seg.npActive.count + seg.npInactive.count,
    preDisbursed: seg.pActive.disbursed + seg.pInactive.disbursed,
    npDisbursed:  seg.npActive.disbursed + seg.npInactive.disbursed,
    preLoggedIn:  seg.pActive.loggedIn + seg.pInactive.loggedIn,
    npLoggedIn:   seg.npActive.loggedIn + seg.npInactive.loggedIn,
    newCustomers:  branches.reduce((a, b) => a + b.newCustomers, 0),
    lostCustomers: branches.reduce((a, b) => a + b.lostCustomers, 0),
  };
}

const sameText = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

export function filterBranches({ states = [], branchId = '' } = {}) {
  return BRANCHES.filter(b =>
    (!states.length || states.some(s => sameText(s, b.state))) &&
    (!branchId || sameText(branchId, b.branch_id)));
}

// Rupee totals of the disbursed loans for a filter:
// TotalDisbursement and Net Payable amount. `states` is sorted, largest first.
export function disbursementAmounts({ states = [], branchId = '' } = {}) {
  const rows = (BASE.amounts || []).filter(a =>
    (!states.length || states.some(s => sameText(s, a.state))) &&
    (!branchId || sameText(branchId, a.id)));
  const total = list => {
    const sum = k => list.reduce((t, r) => t + r[k], 0);
    return { loans: sum('loans'), total: sum('total_amt'), net: sum('net_amt') };
  };
  return {
    ...total(rows),
    states: [...new Set(rows.map(r => r.state))]
      .map(state => ({ state, ...total(rows.filter(r => r.state === state)) }))
      .sort((a, b) => b.total - a.total),
  };
}
export const isBaseBranch = b => b.base;

// One aggregate per product, for the UBL / SBL level of the decision tree.
export function productSplit(branches) {
  return Object.fromEntries(PRODUCTS.map(p => [p, aggregate(branches.filter(b => b.product === p))]));
}

// A branch can hold both products: merge its entries into one row per branch.
function byBranch(branches) {
  const groups = new Map();
  branches.forEach(b => {
    if (!groups.has(b.branch_id)) groups.set(b.branch_id, []);
    groups.get(b.branch_id).push(b);
  });
  return [...groups.values()];
}
export const branchIds = branches => [...new Set(branches.map(b => b.branch_id))];

/* ── Pre-approved category breakdown (real approval rules) ──────────────── */
// Every figure per rule is real; each rule's three buckets add up to its count.
function categoryTree(ruleCounts) {
  const rules = Object.keys(ruleCounts).sort();
  const cells = rules.map(r => {
    const [n, d, li] = ruleCounts[r];
    return { count: n, disbursed: d, logged_in: li, not_logged_in: n - d - li };
  });
  const elig = {};
  const breakdown = {};
  rules.forEach((r, i) => {
    const [cat, sub] = BASE.rules[r] || ['Other-Preapproved', r];
    (elig[cat] = elig[cat] || {})[sub] = cells[i].count;
    (breakdown[cat] = breakdown[cat] || {})[sub] = cells[i];
  });
  return { elig, breakdown };
}

export function categoryData(agg) {
  const act = categoryTree(agg.rules.pActive);
  const inact = categoryTree(agg.rules.pInactive);
  const merged = {};
  const mergedBreakdown = {};
  [act, inact].forEach(({ elig, breakdown }) => {
    Object.entries(elig).forEach(([cat, subs]) => {
      merged[cat] = merged[cat] || {};
      mergedBreakdown[cat] = mergedBreakdown[cat] || {};
      Object.entries(subs).forEach(([sub, n]) => {
        merged[cat][sub] = (merged[cat][sub] || 0) + n;
        const b = breakdown[cat][sub];
        const m = mergedBreakdown[cat][sub] || Object.fromEntries(Object.keys(b).map(k => [k, 0]));
        Object.keys(m).forEach(k => { m[k] += b[k]; });
        mergedBreakdown[cat][sub] = m;
      });
    });
  });
  const categories = {};
  Object.entries(merged).forEach(([cat, subs]) => {
    categories[cat] = Object.values(subs).reduce((a, v) => a + v, 0);
  });
  return {
    categories,
    eligibility: merged,
    activeEligibility: act.elig,
    inactiveEligibility: inact.elig,
    breakdown: mergedBreakdown,
    activeBreakdown: act.breakdown,
    inactiveBreakdown: inact.breakdown,
  };
}

/* ── MIS report rows (branch-wise, per state) ─────────────────────────── */
// Column keys shared with MisReport.js. 'Active Pre approved Total' is the
// pool size in both sections (the inactive one reuses the name).
export const MIS_KEYS = {
  branch: 'Branch',
  pool: 'Active Pre approved Total',
  loggedIn: 'Logged In', loggedInPct: 'Logged In %',
  notLoggedIn: 'Not Logged In', notLoggedInPct: 'Not Logged In %',
  disbursed: 'Disbursed', disbursedPct: 'Disbursed %',
};

function misRow(leaves, extra) {
  const count = leaves.disbursed + leaves.loggedIn + leaves.notLoggedIn;
  return {
    ...extra,
    [MIS_KEYS.pool]: count,
    [MIS_KEYS.loggedIn]: leaves.loggedIn,
    [MIS_KEYS.loggedInPct]: round2(pct(leaves.loggedIn, count)),
    [MIS_KEYS.notLoggedIn]: leaves.notLoggedIn,
    [MIS_KEYS.notLoggedInPct]: round2(pct(leaves.notLoggedIn, count)),
    [MIS_KEYS.disbursed]: leaves.disbursed,
    [MIS_KEYS.disbursedPct]: round2(pct(leaves.disbursed, count)),
  };
}

const branchLabel = b => `${b.branch_name} (${b.branch_id})`;

function sumLeaves(branches, seg) {
  const out = {};
  LEAVES.forEach(l => { out[l] = branches.reduce((a, b) => a + b.seg[seg][l], 0); });
  return out;
}

function misSection(branches, segment) {
  const seg = segment === 'inactive' ? 'pInactive' : 'pActive';
  const rows = [];
  BASE_STATE_NAMES.forEach(state => {
    const inState = branches.filter(b => b.state === state);
    if (!inState.length) return;
    byBranch(inState).forEach(group => {
      rows.push(misRow(sumLeaves(group, seg),
        { 'Row Type': 'data', StateName: state, [MIS_KEYS.branch]: branchLabel(group[0]) }));
    });
    rows.push(misRow(sumLeaves(inState, seg),
      { 'Row Type': 'state_total', StateName: `${state} Total`, [MIS_KEYS.branch]: '' }));
  });
  rows.push(misRow(sumLeaves(branches, seg),
    { 'Row Type': 'grand_total', StateName: 'Grand Total', [MIS_KEYS.branch]: '' }));
  return rows;
}

export function misReport(branches) {
  const base = branches.filter(isBaseBranch);
  return { active: misSection(base, 'active'), inactive: misSection(base, 'inactive') };
}

/* ── Branch-wise analysis feeds ─────────────────────────────────────────── */
function geoRow(label, branches, key) {
  const a = aggregate(branches);
  // Every disbursed client in the area, including those outside the file, so
  // the states' total_disbursed adds up to the all-India Total Disbursed.
  const totalDisbursed = a.preDisbursed + a.npDisbursed + a.newCustomers + a.lostCustomers;
  return {
    [key]: label,
    total_clients: a.clients,
    active: a.active,
    inactive: a.inactive,
    preapproved: a.preapproved,
    preapproved_pct: round1(pct(a.preapproved, a.clients)),
    disbursed: a.preDisbursed,
    pre_disbursed: a.preDisbursed,
    disb_rate: round1(pct(a.preDisbursed, a.preapproved)),
    disb_pct: round1(pct(a.preDisbursed, a.preapproved)),
    total_disbursed: totalDisbursed,
    top_performing_pct: round1(pct(totalDisbursed, a.clients)),
  };
}

export function geography() {
  return STATE_NAMES.map(s => geoRow(s, BRANCHES.filter(b => b.state === s), 'state'));
}

export function branchStats() {
  return byBranch(BASE_BRANCHES).map(group => {
    const a = aggregate(group);
    const b = group[0];
    return {
      branch_id: b.branch_id, branch_name: b.branch_name, state: b.state,
      active: a.active, inactive: a.inactive, preapproved: a.preapproved, disbursed: a.preDisbursed,
    };
  });
}

/* ── Month-on-month funnel (Preapproved Conversion tab) ─────────────────── */
// Only the current cycle: Daily_Disbursement holds just this month, so there
// is no real history to show yet.
function funnelStateRow(state, leaves) {
  return {
    state,
    preapproved: leaves.disbursed + leaves.loggedIn + leaves.notLoggedIn,
    disbursed: leaves.disbursed,
    loggedIn: leaves.loggedIn,
    notLoggedIn: leaves.notLoggedIn,
  };
}

// `product` ('UBL' / 'SBL') narrows it to one product; '' is both. Every state is
// always listed, with zeros where the product has no loans.
export function funnelMonths(product = '') {
  const states = BASE_STATE_NAMES.map(state => {
    const a = aggregate(BASE_BRANCHES.filter(b => b.state === state && (!product || b.product === product)));
    const leaves = {};
    LEAVES.forEach(l => { leaves[l] = a.seg.pActive[l] + a.seg.pInactive[l]; });
    return funnelStateRow(state, leaves);
  });
  const to = new Date(`${DATA_META.disbursement_to || ''}T00:00:00`);
  const valid = !Number.isNaN(to.getTime());
  const month = valid ? to.toLocaleString('en-GB', { month: 'long' }) : 'Current';
  return { [valid ? to.getFullYear() : new Date().getFullYear()]: [{ month, states }] };
}
