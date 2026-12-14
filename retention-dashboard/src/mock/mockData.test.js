// Consistency checks: every mock figure must reconcile with the real base in
// mockBase.json (which build_mock_base.py reconciles against Preapproved.xlsx
// and Daily_Disbursement), and mock tracker statuses must never push any total
// past a real one.
import BASE from './mockBase.json';
import {
  BRANCHES, STATE_NAMES, ZONAL_HEADS, SEGMENTS, OUTCOMES, aggregate, filterBranches, categoryData,
  rejectionReasons, previousMonthDisbursement, misReport, geography, humanforce, branchStats,
  workforceSummary, funnelMonths, setBase,
} from './mockData';

const add = (a, b) => a + b;
const POOL = { pActive: 'pa', pInactive: 'pi', npActive: 'npa', npInactive: 'npi' };

// Expected totals straight from the JSON.
const real = { pActive: [0, 0], pInactive: [0, 0], npActive: [0, 0], npInactive: [0, 0], newC: 0, lost: 0 };
BASE.branches.forEach(b => {
  real.newC += b.new; real.lost += b.lost;
  if (!b.base) return;
  SEGMENTS.forEach(s => {
    const c = b.cells[POOL[s]];
    const [n, d] = Array.isArray(c) ? c : Object.values(c).reduce((a, v) => [a[0] + v[0], a[1] + v[1]], [0, 0]);
    real[s][0] += n; real[s][1] += d;
  });
});
const realBase = SEGMENTS.map(s => real[s][0]).reduce(add, 0);
const realPre = real.pActive[0] + real.pInactive[0];
const realDisbAll = SEGMENTS.map(s => real[s][1]).reduce(add, 0) + real.newC + real.lost;
const all = aggregate(BRANCHES);
const totalDisbursed = a => a.preDisbursed + a.npDisbursed + a.newCustomers + a.lostCustomers;

test('base, Final Remarks split and disbursed match the real data', () => {
  expect(all.clients).toBe(realBase);
  expect(all.preapproved).toBe(realPre);
  expect(all.notPreapproved).toBe(real.npActive[0] + real.npInactive[0]);
  expect(all.active).toBe(real.pActive[0] + real.npActive[0]);
  SEGMENTS.forEach(s => {
    expect(all.seg[s].count).toBe(real[s][0]);
    expect(all.seg[s].disbursed).toBe(real[s][1]);
  });
  expect(all.newCustomers).toBe(real.newC);
  expect(all.lostCustomers).toBe(real.lost);
  expect(totalDisbursed(all)).toBe(realDisbAll);
});

test('every branch segment adds up, nothing negative', () => {
  BRANCHES.forEach(b => SEGMENTS.forEach(s => {
    const l = b.seg[s];
    [...OUTCOMES, 'notActioned'].forEach(k => expect(l[k]).toBeGreaterThanOrEqual(0));
  }));
  BASE.branches.filter(b => b.base).forEach(src => {
    const a = aggregate(filterBranches({ branchId: src.id }));
    expect(a.seg.npActive.count).toBe(src.cells.npa[0]);
    expect(a.seg.npActive.disbursed).toBe(src.cells.npa[1]);
  });
});

test('state and zonal-head filters partition the totals', () => {
  const byState = STATE_NAMES.map(s => aggregate(filterBranches({ states: [s] })));
  expect(byState.map(a => a.clients).reduce(add, 0)).toBe(realBase);
  expect(byState.map(totalDisbursed).reduce(add, 0)).toBe(realDisbAll);
  expect(byState.map(a => a.seg.pActive.pipeline).reduce(add, 0)).toBe(all.seg.pActive.pipeline);
  const byZh = ZONAL_HEADS.map(z => aggregate(filterBranches({ zonalHeads: [z] })));
  expect(byZh.map(totalDisbursed).reduce(add, 0)).toBe(realDisbAll);
  expect(byZh.map(a => a.preapproved).reduce(add, 0)).toBe(realPre);
});

test('MIS: CM rows sum to state totals, state totals to grand total = tree', () => {
  const m = misReport(BRANCHES);
  [['active', all.seg.pActive], ['inactive', all.seg.pInactive]].forEach(([blk, seg]) => {
    const rows = m[blk];
    const grand = rows.find(r => r['Row Type'] === 'grand_total');
    expect(grand['Active Pre approved Total']).toBe(seg.count);
    expect(grand.Disbursed).toBe(seg.disbursed);
    expect(grand['Not actioned']).toBe(seg.notActioned);
    const st = rows.filter(r => r['Row Type'] === 'state_total');
    ['Active Pre approved Total', 'Disbursed', 'BRE Rejected', 'SNDB'].forEach(col =>
      expect(st.map(r => r[col]).reduce(add, 0)).toBe(grand[col]));
    // Each state_total row must equal the CM rows above it.
    let cmSum = 0;
    const pairs = [];
    rows.forEach(r => {
      if (r['Row Type'] === 'data') cmSum += r['Active Pre approved Total'];
      if (r['Row Type'] === 'state_total') { pairs.push([cmSum, r['Active Pre approved Total']]); cmSum = 0; }
    });
    expect(pairs.length).toBeGreaterThan(0);
    pairs.forEach(([sum, total]) => expect(sum).toBe(total));
  });
});

test('branch, workforce, geography, humanforce and trend views agree', () => {
  expect(branchStats().length).toBe(BASE.branches.filter(b => b.base).length);
  expect(branchStats().map(b => b.preapproved).reduce(add, 0)).toBe(realPre);
  expect(workforceSummary().map(b => b.active + b.inactive).reduce(add, 0)).toBe(realBase);
  const geo = geography();
  expect(geo.map(r => r.total_clients).reduce(add, 0)).toBe(realBase);
  expect(geo.map(r => r.total_disbursed).reduce(add, 0)).toBe(realDisbAll);
  expect(humanforce().map(r => r.total_disbursed).reduce(add, 0)).toBe(realDisbAll);
  const dec = funnelMonths()[2026].find(m => m.month === 'December').states;
  expect(dec.map(r => r.preapproved).reduce(add, 0)).toBe(realPre);
  expect(dec.map(r => r.disbursed).reduce(add, 0)).toBe(all.preDisbursed);
});

test('category tree: real counts per rule, fields sum to the segment', () => {
  const c = categoryData(all);
  expect(Object.values(c.categories).reduce(add, 0)).toBe(realPre);
  [['activeBreakdown', all.seg.pActive], ['inactiveBreakdown', all.seg.pInactive]].forEach(([k, seg]) => {
    const cells = Object.values(c[k]).flatMap(el => Object.values(el));
    cells.forEach(x => expect(x.not_actioned).toBeGreaterThanOrEqual(0));
    expect(cells.map(x => x.count).reduce(add, 0)).toBe(seg.count);
    expect(cells.map(x => x.disbursed).reduce(add, 0)).toBe(seg.disbursed);
    expect(cells.map(x => x.bre_rejected).reduce(add, 0)).toBe(seg.bre);
    expect(cells.map(x => x.sndb).reduce(add, 0)).toBe(seg.sndb);
    expect(cells.map(x => x.not_actioned).reduce(add, 0)).toBe(seg.notActioned);
  });
});

test('mock reasons and previous month stay tied to the selection', () => {
  const r = rejectionReasons(all);
  const bre = SEGMENTS.map(s => all.seg[s].bre).reduce(add, 0);
  expect(r.internalRejectedReasons.map(x => x.count).reduce(add, 0)).toBe(bre);
  expect(r.internalEligibleReasons.map(x => x.count).reduce(add, 0)).toBe(all.notPreapproved);
  const pm = previousMonthDisbursement(all);
  expect(pm.grandTotal).toBe(pm.partOfPreapproved + pm.notPartOfPreapproved);
});

test('setBase swaps in a live base and every view follows it', () => {
  // A live payload with 3 more pre-approved disbursals in one branch.
  const live = JSON.parse(JSON.stringify(BASE));
  const br = live.branches.find(b => b.base && Object.values(b.cells.pa).some(([n, d]) => n - d >= 3));
  const rule = Object.keys(br.cells.pa).find(r => br.cells.pa[r][0] - br.cells.pa[r][1] >= 3);
  br.cells.pa[rule][1] += 3;
  live.meta = { ...live.meta, built_at: '2026-12-14T15:00:00' };
  setBase(live);
  try {
    const a = aggregate(BRANCHES);
    expect(a.preDisbursed).toBe(all.preDisbursed + 3);
    expect(a.clients).toBe(all.clients);
    expect(a.seg.pActive.notActioned).toBeGreaterThanOrEqual(0);
    const g = geography();
    expect(g.map(r => r.total_disbursed).reduce(add, 0)).toBe(realDisbAll + 3);
    const grand = misReport(BRANCHES).active.find(r => r['Row Type'] === 'grand_total');
    expect(grand.Disbursed).toBe(a.seg.pActive.disbursed);
  } finally {
    setBase(BASE);
  }
  expect(aggregate(BRANCHES).preDisbursed).toBe(all.preDisbursed);
});
