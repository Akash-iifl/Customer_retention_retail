// ─────────────────────────────────────────────────────────────────────────────
// Mock dataset for the Retail dashboard (December 2026 cycle).
//
// Built on REAL numbers: the live per-branch counts from GET /api/retail-base
// (services/retail_base.py - refreshed every 15 min), installed with setBase()
// by mockApi.js. Until that answers, or if the backend can't be reached, the
// bundled ./mockBase.json is used (regenerate: build_mock_base.py). Sources:
//   • branches, states, customer base     ← Preapproved.xlsx
//   • Pre-approved / Not pre-approved     ← its "Final Remarks" column
//   • Active / Inactive                   ← CurrentPrincipalOutstanding > 0 / = 0
//   • approval-rule category tree         ← its "Remarks" column
//   • Disbursed, New, Lost customers      ← ClientID found in
//                                           [PerdixMIS_AutoReports].[Enc].[Daily_Disbursement]
// MOCK (generated, deterministic - no Math.random): Loan Application Tracker
// statuses (dropout, pipeline, BRE rejected, SNDB), rejection reasons, previous
// month, earlier months of the funnel trend, and all people.
//
// Every mock status is generated per branch *inside* the real numbers: a
// segment's statuses only ever fill count - real disbursed, so Not Actioned is
// never negative. Every higher level (state, zone, all-India) is a plain sum of
// branches, so any State / Branch / Zonal Head filter stays consistent and
// Total Disbursed always equals the table's unique disbursed clients.
// ─────────────────────────────────────────────────────────────────────────────
import BUNDLED_BASE from './mockBase.json';

let BASE = BUNDLED_BASE;

export const SEGMENTS = ['pActive', 'pInactive', 'npActive', 'npInactive'];
export const OUTCOMES = ['dropout', 'pipeline', 'bre', 'sndb', 'disbursed'];
const STATUSES = ['dropout', 'pipeline', 'bre', 'sndb'];          // mock (tracker)
const LEAVES = [...OUTCOMES, 'notActioned'];

/* ── Deterministic helpers ──────────────────────────────────────────────── */
function hash01(str) {
  // FNV-1a → [0, 1)
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}
const jitter = (key, spread = 0.3) => 1 - spread + 2 * spread * hash01(key);

// Split `total` into integers proportional to `weights` (largest remainder),
// so the parts always add back to exactly `total`. With `capped`, no part
// exceeds its weight (the total is then at most the sum of the weights).
export function apportion(total, weights, capped = false) {
  const w = weights.map(v => Math.max(0, v));
  const sumW = w.reduce((s, v) => s + v, 0);
  if (!total || !sumW) return weights.map(() => 0);
  const n = capped ? Math.min(total, sumW) : total;
  const raw = w.map(v => (v / sumW) * n);
  const out = raw.map(Math.floor);
  let rest = n - out.reduce((s, v) => s + v, 0);
  raw
    .map((v, i) => [v - Math.floor(v), i])
    .sort((a, b) => b[0] - a[0])
    .forEach(([, i]) => { if (rest > 0 && (!capped || out[i] < w[i])) { out[i] += 1; rest -= 1; } });
  for (let i = 0; rest > 0 && i < out.length; i++) {            // only when caps saturate
    const k = capped ? Math.min(w[i] - out[i], rest) : rest;
    out[i] += k; rest -= k;
  }
  return out;
}

const round1 = v => Math.round(v * 10) / 10;
const round2 = v => Math.round(v * 100) / 100;
const pct = (n, d) => (d ? (n / d) * 100 : 0);
const sum = arr => arr.reduce((a, v) => a + v, 0);

/* ── People (fictional placeholders) ────────────────────────────────────── */
const ZONE_OF_STATE = {
  Punjab: 'North', Haryana: 'North', Rajasthan: 'North', 'Uttar Pradesh': 'North',
  Bihar: 'East',
  'Tamil Nadu': 'South', Karnataka: 'South', 'Andhra Pradesh': 'South', Telangana: 'South',
  'Madhya Pradesh': 'West & Central', Maharashtra: 'West & Central', Gujarat: 'West & Central',
};
const ZONAL_HEAD_NAMES = {
  'North':          'Rajesh Verma',
  'East':           'Anita Das',
  'South':          'S. Venkatesh',
  'West & Central': 'Meera Kulkarni',
};
const zoneOf = state => ZONE_OF_STATE[state] || 'North';
const zonalHeadLabel = zone => `${ZONAL_HEAD_NAMES[zone]} (${zone})`;
export const ZONAL_HEADS = Object.entries(ZONAL_HEAD_NAMES).map(([zone, name]) => `${name} (${zone})`);

const FIRST = ['Amit', 'Priya', 'Ravi', 'Sunita', 'Kiran', 'Deepak', 'Lakshmi', 'Arun', 'Pooja', 'Manoj', 'Neha', 'Suresh', 'Kavita', 'Vijay', 'Rekha', 'Sanjay', 'Divya', 'Rahul', 'Geeta', 'Ashok'];
const LAST  = ['Sharma', 'Reddy', 'Nair', 'Patel', 'Singh', 'Kumar', 'Iyer', 'Ghosh', 'Mishra', 'Rao', 'Joshi', 'Das', 'Pillai', 'Yadav', 'Mehta', 'Behera', 'Gupta', 'Naidu', 'Bose', 'Pandey'];
function personName(key) {
  const a = Math.floor(hash01(`f:${key}`) * FIRST.length);
  const b = Math.floor(hash01(`l:${key}`) * LAST.length);
  return `${FIRST[a]} ${LAST[b]}`;
}
// n distinct names for one state: the MIS report groups branches by CM name,
// so two CMs sharing a name would each be credited with both branch sets.
function distinctNames(prefix, n) {
  const out = [];
  for (let k = 0; out.length < n; k++) {
    const name = personName(`${prefix}:${k}`);
    if (!out.includes(name)) out.push(name);
    else if (k > 50 * n) out.push(`${name} ${out.length + 1}`);
  }
  return out;
}

/* ── Branches from the real base ────────────────────────────────────────── */
// Share of a segment with a (mock) tracker status, and how those divide.
const ACT_RATE = { pActive: 0.055, pInactive: 0.03, npActive: 0.016, npInactive: 0.012 };
const MIX_PRE    = { dropout: 0.34, pipeline: 0.15, bre: 0.05, sndb: 0.013 };
const MIX_NONPRE = { dropout: 0.46, pipeline: 0.11, bre: 0.26, sndb: 0.004 };

function leavesFor(key, seg, count, disbursed) {
  const leaf = { dropout: 0, pipeline: 0, bre: 0, sndb: 0, disbursed, notActioned: 0 };
  const room = count - disbursed;
  const target = Math.min(room, Math.round(count * ACT_RATE[seg] * jitter(`${key}|act`, 0.25)));
  const mix = seg.startsWith('p') ? MIX_PRE : MIX_NONPRE;
  const parts = apportion(target, STATUSES.map(s => mix[s] * jitter(`${key}|${s}`, 0.25)));
  STATUSES.forEach((s, i) => { leaf[s] = parts[i]; });
  leaf.notActioned = room - target;
  return leaf;
}

const POOL_OF = { pActive: 'pa', pInactive: 'pi', npActive: 'npa', npInactive: 'npi' };
const ruleTotals = cells => Object.values(cells || {}).reduce((a, [n, d]) => [a[0] + n, a[1] + d], [0, 0]);
const zeroLeaves = () => Object.fromEntries(LEAVES.map(l => [l, 0]));

function buildBranches() {
  const baseByState = {};
  BASE.branches.filter(b => b.base).forEach(b => { (baseByState[b.state] = baseByState[b.state] || []).push(b); });
  const cmsByState = {};
  Object.entries(baseByState).forEach(([state, list]) => {
    cmsByState[state] = distinctNames(`cm:${state}`, Math.max(1, Math.ceil(list.length / 2)));
  });
  const seen = {};

  return BASE.branches.map(src => {
    const zone = zoneOf(src.state);
    const b = {
      branch_id: src.id,
      branch_name: src.name,
      state: src.state,
      zone,
      zonalHead: zonalHeadLabel(zone),
      stateHead: personName(`sh:${src.state}`),
      cm: '',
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
    const i = (seen[src.state] = (seen[src.state] ?? -1) + 1);
    b.cm = cmsByState[src.state][Math.floor(i / 2) % cmsByState[src.state].length];
    SEGMENTS.forEach(s => {
      const cell = src.cells[POOL_OF[s]];
      const [n, d] = Array.isArray(cell) ? cell : ruleTotals(cell);
      b.seg[s] = leavesFor(`${src.id}|${s}`, s, n, d);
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
    seg[s].actioned = OUTCOMES.reduce((a, o) => a + seg[s][o], 0);
    seg[s].count = seg[s].actioned + seg[s].notActioned;
  });
  // Real [count, disbursed] per approval rule, for the category tree.
  const rules = { pActive: {}, pInactive: {} };
  branches.forEach(b => ['pActive', 'pInactive'].forEach(s =>
    Object.entries(b.rules[s]).forEach(([r, [n, d]]) => {
      const t = (rules[s][r] = rules[s][r] || [0, 0]); t[0] += n; t[1] += d;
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
    newCustomers:  branches.reduce((a, b) => a + b.newCustomers, 0),
    lostCustomers: branches.reduce((a, b) => a + b.lostCustomers, 0),
  };
}

const sameText = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

export function filterBranches({ states = [], branchId = '', zonalHeads = [] } = {}) {
  return BRANCHES.filter(b =>
    (!states.length || states.some(s => sameText(s, b.state))) &&
    (!branchId || sameText(branchId, b.branch_id)) &&
    (!zonalHeads.length || zonalHeads.some(z => sameText(z, b.zonalHead))));
}
export const isBaseBranch = b => b.base;

/* ── Pre-approved category breakdown (real approval rules) ──────────────── */
// Count and disbursed per rule are real. The segment's mock tracker statuses
// are spread over the rules in proportion to each rule's undisbursed
// customers, capped so no rule goes negative - every field still sums to the
// segment's own figure.
const BREAKDOWN_KEYS = { dropout: 'dropout', pipeline: 'pipeline', bre: 'bre_rejected', sndb: 'sndb' };

function categoryTree(ruleCounts, segLeaves) {
  const rules = Object.keys(ruleCounts).sort();
  const room = rules.map(r => ruleCounts[r][0] - ruleCounts[r][1]);
  const cells = rules.map(r => ({
    count: ruleCounts[r][0], disbursed: ruleCounts[r][1],
    dropout: 0, pipeline: 0, bre_rejected: 0, sndb: 0, not_actioned: 0,
  }));
  STATUSES.forEach(s => {
    apportion(segLeaves[s], room, true).forEach((v, i) => { cells[i][BREAKDOWN_KEYS[s]] = v; room[i] -= v; });
  });
  room.forEach((v, i) => { cells[i].not_actioned = v; });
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
  const act = categoryTree(agg.rules.pActive, agg.seg.pActive);
  const inact = categoryTree(agg.rules.pInactive, agg.seg.pInactive);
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

/* ── Rejection reasons (mock text, counts tied to the selection) ────────── */
// Rejected reasons add up to the selection's BRE Rejected count; eligibility
// reasons add up to its Not Pre-approved customer count.
const INTERNAL_REJECTED = [
  ['Recent disbursement activity detected within restricted period', 9820],
  ['Write-off amount exceeding permissible threshold of ₹4,000', 6410],
  ['Failure against NEW_DPD_POS_RULE risk assessment', 5385],
  ['Total monthly Obligation > 12000 ceiling', 4110],
  ['Credit bureau CB_SCORE < 550 benchmark', 3225],
  ['Count of active lenders above limit of 3', 2515],
  ['IGL position exceeds 55% of total loan valuation', 1880],
  ['Eligibility impacted by adverse spouse-linked credit observations', 1215],
];
const INTERNAL_ELIGIBLE = [
  ['Maximum internal Days Past Due (DPD) above limit of 5 days', 8260],
  ['Other_MFI_Balance > 150000 with other lenders', 5705],
  ['Tenure < 11 months of active IGL completed', 3862],
  ['loan_status_check failed during portfolio verification', 2834],
  ['Internal Not Eligible — Tenure Norms not met', 2133],
  ['Spouse-linked adverse IGL position observation', 1355],
];

function reasonList(rows, total) {
  const counts = apportion(total, rows.map(r => r[1]));
  return rows.map(([reason], i) => ({ reason, count: counts[i], pct: round1(pct(counts[i], total)) }))
    .filter(r => r.count > 0);
}

export function rejectionReasons(agg) {
  const bre = sum(SEGMENTS.map(s => agg.seg[s].bre));
  return {
    internalRejectedReasons: reasonList(INTERNAL_REJECTED, bre),
    internalEligibleReasons: reasonList(INTERNAL_ELIGIBLE, agg.notPreapproved),
  };
}

/* ── Disbursement splits ────────────────────────────────────────────────── */
const NP_INTERNAL_SPLIT = { internal_rejected: 238, internal_eligible: 163 };
const PREV_MONTH = {
  part:    { internal_rejected: 41, internal_eligible: 65 },
  notPart: { internal_rejected: 52, internal_eligible: 35 },
};
// Daily_Disbursement holds only the current month; last month is projected
// from this month's real part / not-part split (full month vs 12 days MTD).
const PREV_MONTH_FACTOR = 2.3;

function scaleSplit(split, total) {
  const keys = Object.keys(split);
  const vals = apportion(total, keys.map(k => split[k]));
  const out = { unspecified: 0 };
  keys.forEach((k, i) => { out[k] = vals[i]; });
  return out;
}

export function npInternalBreakdown(agg) {
  return scaleSplit(NP_INTERNAL_SPLIT, agg.npDisbursed);
}

export function previousMonthDisbursement(agg) {
  const part = Math.round(agg.preDisbursed * PREV_MONTH_FACTOR);
  const notPart = Math.round(agg.npDisbursed * PREV_MONTH_FACTOR);
  return {
    grandTotal: part + notPart,
    partOfPreapproved: part,
    notPartOfPreapproved: notPart,
    partOfInternalBreakdown: scaleSplit(PREV_MONTH.part, part),
    notPartOfInternalBreakdown: scaleSplit(PREV_MONTH.notPart, notPart),
  };
}

/* ── MIS report rows (CM-wise, per state) ───────────────────────────────── */
function misRow(leaves, segment, extra) {
  const count = OUTCOMES.reduce((a, o) => a + leaves[o], 0) + leaves.notActioned;
  const actioned = count - leaves.notActioned;
  const baseKey = segment === 'inactive'
    ? 'Disbursement % from total Inactive customer base'
    : 'Disbursement % from total Active customer base';
  return {
    ...extra,
    'Active Pre approved Total': count,
    'Actioned Total': actioned,
    'Actioned %': round2(pct(actioned, count)),
    'Not actioned': leaves.notActioned,
    'Not actioned %': round2(pct(leaves.notActioned, count)),
    'Customer dropout': leaves.dropout,
    'Drop out % - out of actioned': round2(pct(leaves.dropout, actioned)),
    'Pipeline files': leaves.pipeline,
    'Pipeline files % out of actioned': round2(pct(leaves.pipeline, actioned)),
    'BRE Rejected': leaves.bre,
    'BRE Rejected % out of actioned': round2(pct(leaves.bre, actioned)),
    'SNDB': leaves.sndb,
    'SNDB % - out of actioned': round2(pct(leaves.sndb, actioned)),
    'Disbursed': leaves.disbursed,
    'Disbursement % out of actioned': round2(pct(leaves.disbursed, actioned)),
    [baseKey]: round2(pct(leaves.disbursed, count)),
  };
}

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
    const cms = [...new Set(inState.map(b => b.cm))];
    cms.forEach(cm => {
      rows.push(misRow(sumLeaves(inState.filter(b => b.cm === cm), seg), segment,
        { 'Row Type': 'data', StateName: state, 'CM name': cm }));
    });
    rows.push(misRow(sumLeaves(inState, seg), segment,
      { 'Row Type': 'state_total', StateName: `${state} Total`, 'CM name': '' }));
  });
  rows.push(misRow(sumLeaves(branches, seg), segment,
    { 'Row Type': 'grand_total', StateName: 'Grand Total', 'CM name': '' }));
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

export function humanforce() {
  return ZONAL_HEADS.map(z => geoRow(z, BRANCHES.filter(b => b.zonalHead === z), 'coo'));
}

export function branchStats() {
  return BASE_BRANCHES.map(b => {
    const a = aggregate([b]);
    return {
      branch_id: b.branch_id, branch_name: b.branch_name, state: b.state,
      active: a.active, inactive: a.inactive, preapproved: a.preapproved, disbursed: a.preDisbursed,
    };
  });
}

export function workforceSummary() {
  return BASE_BRANCHES.map(b => {
    const a = aggregate([b]);
    return {
      branch_id: b.branch_id, branch_name: b.branch_name, state: b.state,
      path: [
        { role: 'Zonal COO', label: b.zonalHead },
        { role: 'State Head', label: b.stateHead },
        { role: 'Cluster Manager', label: b.cm },
      ],
      preapproved: a.preapproved, active_pre: a.pActive, inactive_pre: a.pInactive,
      disbursed: a.preDisbursed, active: a.active, inactive: a.inactive,
    };
  });
}

/* ── Month-on-month funnel (Preapproved Conversion tab) ─────────────────── */
// December = this cycle's MTD numbers (straight from the branch data above).
// Earlier months are mock completed cycles - [pool growth vs Dec, disbursed %,
// dropout %, pipeline %, BRE %, SNDB %].
const MONTH_PROFILE = [
  ['July',      0.80, 9.4, 6.9, 3.2, 1.1, 0.5],
  ['August',    0.85, 9.9, 7.1, 3.4, 1.2, 0.6],
  ['September', 0.89, 10.3, 7.4, 3.3, 1.2, 0.6],
  ['October',   0.93, 10.1, 7.2, 3.6, 1.3, 0.6],
  ['November',  0.97, 10.8, 7.6, 3.5, 1.2, 0.7],
];

function funnelStateRow(state, leaves) {
  const actioned = OUTCOMES.reduce((a, o) => a + leaves[o], 0);
  return {
    state,
    preapproved: actioned + leaves.notActioned,
    actioned,
    notActioned: leaves.notActioned,
    dropout: leaves.dropout,
    pipeline: leaves.pipeline,
    breRejected: leaves.bre,
    sndb: leaves.sndb,
    disbursed: leaves.disbursed,
  };
}

export function funnelMonths() {
  const december = BASE_STATE_NAMES.map(state => {
    const a = aggregate(BASE_BRANCHES.filter(b => b.state === state));
    const leaves = {};
    LEAVES.forEach(l => { leaves[l] = a.seg.pActive[l] + a.seg.pInactive[l]; });
    return funnelStateRow(state, leaves);
  });
  const past = MONTH_PROFILE.map(([month, growth, disb, drop, pipe, bre, sndb]) => ({
    month,
    states: december.map(d => {
      const k = key => jitter(`${month}|${d.state}|${key}`, 0.12);
      const pre = Math.round(d.preapproved * growth * k('pre'));
      const leaves = {
        disbursed: Math.round(pre * disb / 100 * k('disb')),
        dropout:   Math.round(pre * drop / 100 * k('drop')),
        pipeline:  Math.round(pre * pipe / 100 * k('pipe')),
        bre:       Math.round(pre * bre  / 100 * k('bre')),
        sndb:      Math.round(pre * sndb / 100 * k('sndb')),
      };
      leaves.notActioned = pre - OUTCOMES.reduce((a, o) => a + leaves[o], 0);
      return funnelStateRow(d.state, leaves);
    }),
  }));
  return { 2026: [...past, { month: 'December', states: december }] };
}
