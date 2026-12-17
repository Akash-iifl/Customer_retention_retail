// Consistency checks: every dashboard figure must reconcile with the real base
// in mockBase.json (which build_mock_base.py reconciles against Preapproved.xlsx,
// Daily_Disbursement and loan_pipeline_1). Each pool splits into Disbursed /
// Logged In / Not Logged In, which never overlap and add up to the pool.
import BASE from './mockBase.json';
import { stateSummaryRows } from './mockApi';
import {
  BRANCHES, STATE_NAMES, SEGMENTS, MIS_KEYS, aggregate, filterBranches, categoryData,
  misReport, geography, branchStats, funnelMonths, setBase, productSplit, PRODUCTS, disbursementAmounts,
} from './mockData';

const add = (a, b) => a + b;
const POOL = { pActive: 'pa', pInactive: 'pi', npActive: 'npa', npInactive: 'npi' };
const LEAVES = ['disbursed', 'loggedIn', 'notLoggedIn'];

// Expected totals straight from the JSON: [customers, disbursed, logged in].
const cellTotal = c => (Array.isArray(c) ? c : Object.values(c).reduce(
  (a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0]));
const real = { newC: 0, lost: 0 };
SEGMENTS.forEach(s => { real[s] = [0, 0, 0]; });
BASE.branches.forEach(b => {
  real.newC += b.new; real.lost += b.lost;
  if (!b.base) return;
  SEGMENTS.forEach(s => cellTotal(b.cells[POOL[s]]).forEach((v, i) => { real[s][i] += v; }));
});
const realBase = SEGMENTS.map(s => real[s][0]).reduce(add, 0);
const realPre = real.pActive[0] + real.pInactive[0];
const realDisbAll = SEGMENTS.map(s => real[s][1]).reduce(add, 0) + real.newC + real.lost;
const all = aggregate(BRANCHES);
const baseBranchIds = new Set(BASE.branches.filter(b => b.base).map(b => b.id));
const totalDisbursed = a => a.preDisbursed + a.npDisbursed + a.newCustomers + a.lostCustomers;

test('base, Final Remarks split, disbursed and logged in match the real data', () => {
  expect(BASE.meta.totals.preapproved_logged_in).toBeGreaterThan(0);
  expect(all.clients).toBe(realBase);
  expect(all.preapproved).toBe(realPre);
  expect(all.notPreapproved).toBe(real.npActive[0] + real.npInactive[0]);
  expect(all.active).toBe(real.pActive[0] + real.npActive[0]);
  SEGMENTS.forEach(s => {
    expect(all.seg[s].count).toBe(real[s][0]);
    expect(all.seg[s].disbursed).toBe(real[s][1]);
    expect(all.seg[s].loggedIn).toBe(real[s][2]);
  });
  expect(all.preLoggedIn).toBe(BASE.meta.totals.preapproved_logged_in);
  expect(all.npLoggedIn).toBe(BASE.meta.totals.not_preapproved_logged_in);
  expect(all.newCustomers).toBe(real.newC);
  expect(all.lostCustomers).toBe(real.lost);
  expect(totalDisbursed(all)).toBe(realDisbAll);
});

test('every branch pool: three leaves, none negative, adding up to the pool', () => {
  BRANCHES.forEach(b => SEGMENTS.forEach(s => {
    const l = b.seg[s];
    LEAVES.forEach(k => expect(l[k]).toBeGreaterThanOrEqual(0));
  }));
  BASE.branches.filter(b => b.base).forEach(src => {
    const a = aggregate(filterBranches({ branchId: src.id }).filter(b => b.product === src.product));
    SEGMENTS.forEach(s => {
      const [n, d, li] = cellTotal(src.cells[POOL[s]]);
      expect(a.seg[s].count).toBe(n);
      expect(a.seg[s].disbursed).toBe(d);
      expect(a.seg[s].loggedIn).toBe(li);
      expect(a.seg[s].notLoggedIn).toBe(n - d - li);
    });
  });
});

test('state filter partitions the totals', () => {
  const byState = STATE_NAMES.map(s => aggregate(filterBranches({ states: [s] })));
  expect(byState.map(a => a.clients).reduce(add, 0)).toBe(realBase);
  expect(byState.map(totalDisbursed).reduce(add, 0)).toBe(realDisbAll);
  expect(byState.map(a => a.seg.pActive.loggedIn).reduce(add, 0)).toBe(all.seg.pActive.loggedIn);
});

test('MIS: branch rows sum to state totals, state totals to grand total = tree', () => {
  const m = misReport(BRANCHES);
  const counts = [MIS_KEYS.pool, MIS_KEYS.disbursed, MIS_KEYS.loggedIn, MIS_KEYS.notLoggedIn];
  [['active', all.seg.pActive], ['inactive', all.seg.pInactive]].forEach(([blk, seg]) => {
    const rows = m[blk];
    const grand = rows.find(r => r['Row Type'] === 'grand_total');
    expect(grand[MIS_KEYS.pool]).toBe(seg.count);
    expect(grand[MIS_KEYS.disbursed]).toBe(seg.disbursed);
    expect(grand[MIS_KEYS.loggedIn]).toBe(seg.loggedIn);
    expect(grand[MIS_KEYS.notLoggedIn]).toBe(seg.notLoggedIn);
    rows.forEach(r => expect(r[MIS_KEYS.disbursed] + r[MIS_KEYS.loggedIn] + r[MIS_KEYS.notLoggedIn])
      .toBe(r[MIS_KEYS.pool]));
    const st = rows.filter(r => r['Row Type'] === 'state_total');
    counts.forEach(col => expect(st.map(r => r[col]).reduce(add, 0)).toBe(grand[col]));
    // Each state_total row must equal the branch rows above it, for every count.
    const running = Object.fromEntries(counts.map(c => [c, 0]));
    const pairs = [];
    rows.forEach(r => {
      if (r['Row Type'] === 'data') counts.forEach(c => { running[c] += r[c]; });
      if (r['Row Type'] === 'state_total') {
        counts.forEach(c => { pairs.push([running[c], r[c]]); running[c] = 0; });
      }
    });
    expect(pairs.length).toBeGreaterThan(0);
    pairs.forEach(([sum, total]) => expect(sum).toBe(total));
    // One data row per branch in the file, each labelled with its branch.
    const data = rows.filter(r => r['Row Type'] === 'data');
    expect(data.length).toBe(baseBranchIds.size);
    data.forEach(r => expect(r[MIS_KEYS.branch]).toBeTruthy());
  });
});

test('branch, geography and trend views agree', () => {
  expect(branchStats().length).toBe(baseBranchIds.size);
  expect(branchStats().map(b => b.preapproved).reduce(add, 0)).toBe(realPre);
  expect(branchStats().map(b => b.active + b.inactive).reduce(add, 0)).toBe(realBase);
  const geo = geography();
  expect(geo.map(r => r.total_clients).reduce(add, 0)).toBe(realBase);
  expect(geo.map(r => r.total_disbursed).reduce(add, 0)).toBe(realDisbAll);
  // Only the current cycle - there is no real earlier month.
  const byYear = funnelMonths();
  expect(Object.keys(byYear)).toHaveLength(1);
  const months = Object.values(byYear)[0];
  expect(months).toHaveLength(1);
  const dec = months[0].states;
  expect(dec.map(r => r.preapproved).reduce(add, 0)).toBe(realPre);
  expect(dec.map(r => r.disbursed).reduce(add, 0)).toBe(all.preDisbursed);
  expect(dec.map(r => r.loggedIn).reduce(add, 0)).toBe(all.preLoggedIn);
  months.forEach(m => m.states.forEach(r => {
    LEAVES.forEach(k => expect(r[k]).toBeGreaterThanOrEqual(0));
    expect(r.disbursed + r.loggedIn + r.notLoggedIn).toBe(r.preapproved);
  }));
});

test('category tree: real counts per rule, fields sum to the segment', () => {
  const c = categoryData(all);
  expect(Object.values(c.categories).reduce(add, 0)).toBe(realPre);
  [['activeBreakdown', all.seg.pActive], ['inactiveBreakdown', all.seg.pInactive]].forEach(([k, seg]) => {
    const cells = Object.values(c[k]).flatMap(el => Object.values(el));
    cells.forEach(x => {
      expect(x.not_logged_in).toBeGreaterThanOrEqual(0);
      expect(x.disbursed + x.logged_in + x.not_logged_in).toBe(x.count);
    });
    expect(cells.map(x => x.count).reduce(add, 0)).toBe(seg.count);
    expect(cells.map(x => x.disbursed).reduce(add, 0)).toBe(seg.disbursed);
    expect(cells.map(x => x.logged_in).reduce(add, 0)).toBe(seg.loggedIn);
    expect(cells.map(x => x.not_logged_in).reduce(add, 0)).toBe(seg.notLoggedIn);
  });
});

test('setBase swaps in a live base and every view follows it', () => {
  const live = JSON.parse(JSON.stringify(BASE));
  // A live payload where 1 logged-in pre-approved loan gets disbursed.
  const br = live.branches.find(b => b.base && Object.values(b.cells.pa).some(([, , li]) => li >= 1));
  const rule = Object.keys(br.cells.pa).find(r => br.cells.pa[r][2] >= 1);
  br.cells.pa[rule][1] += 1;
  br.cells.pa[rule][2] -= 1;
  live.meta = { ...live.meta, built_at: '2026-12-14T15:00:00' };
  setBase(live);
  try {
    const a = aggregate(BRANCHES);
    expect(a.preDisbursed).toBe(all.preDisbursed + 1);
    expect(a.preLoggedIn).toBe(all.preLoggedIn - 1);
    expect(a.clients).toBe(all.clients);
    expect(a.seg.pActive.notLoggedIn).toBe(all.seg.pActive.notLoggedIn);
    const g = geography();
    expect(g.map(r => r.total_disbursed).reduce(add, 0)).toBe(realDisbAll + 1);
    const grand = misReport(BRANCHES).active.find(r => r['Row Type'] === 'grand_total');
    expect(grand[MIS_KEYS.disbursed]).toBe(a.seg.pActive.disbursed);
  } finally {
    setBase(BASE);
  }
  expect(aggregate(BRANCHES).preDisbursed).toBe(all.preDisbursed);
});

test('UBL and SBL each reconcile with the source and add up to the total', () => {
  const split = productSplit(BRANCHES);
  const t = BASE.meta.totals;
  PRODUCTS.forEach(p => {
    const a = split[p];
    const k = p.toLowerCase();
    expect(a.clients).toBe(t[`${k}_loans`]);
    expect(a.preapproved).toBe(t[`${k}_preapproved`]);
    expect(a.preDisbursed + a.npDisbursed).toBe(t[`${k}_disbursed`]);
    expect(a.preLoggedIn + a.npLoggedIn).toBe(t[`${k}_logged_in`]);
  });
  expect(split.UBL.clients + split.SBL.clients).toBe(all.clients);
  expect(split.UBL.preapproved + split.SBL.preapproved).toBe(all.preapproved);
  expect(split.UBL.preLoggedIn + split.SBL.preLoggedIn).toBe(all.preLoggedIn);
  expect(split.UBL.clients).toBeGreaterThan(0);
});

test('amounts: states add up to the total, which matches the source', () => {
  const t = BASE.meta.totals;
  const a = disbursementAmounts();
  expect(a.loans).toBe(t.disbursement_rows);
  expect(Math.abs(a.total - t.total_amt)).toBeLessThan(1);
  expect(Math.abs(a.net - t.net_amt)).toBeLessThan(1);
  ['loans', 'total', 'net'].forEach(k =>
    expect(Math.abs(a.states.map(s => s[k]).reduce(add, 0) - a[k])).toBeLessThan(1));
  a.states.forEach(s => expect(s.net).toBeLessThanOrEqual(s.total + 1));
  const first = a.states[0];
  expect(disbursementAmounts({ states: [first.state] }).net).toBeCloseTo(first.net, 2);
});

test('trend tab: UBL and SBL add up to All in every state', () => {
  const states = p => Object.values(funnelMonths(p))[0][0].states;
  const [both, ubl, sbl] = [states(''), states('UBL'), states('SBL')];
  both.forEach((r, i) => ['preapproved', 'disbursed', 'loggedIn', 'notLoggedIn'].forEach(k =>
    expect(ubl[i][k] + sbl[i][k]).toBe(r[k])));
  expect(ubl.map(r => r.preapproved).reduce(add, 0)).toBe(BASE.meta.totals.ubl_preapproved);
  expect(sbl.map(r => r.preapproved).reduce(add, 0)).toBe(BASE.meta.totals.sbl_preapproved);
});

test('state report: plain state names, then one Grand Total', () => {
  const rows = stateSummaryRows(misReport(BRANCHES).active);
  const names = rows.map(r => r.State);
  expect(names.pop()).toBe('Grand Total');
  expect(names).toContain('Karnataka');
  names.forEach(n => expect(n).not.toMatch(/Total/));
  const pool = rows.map(r => r[MIS_KEYS.pool]);
  expect(pool.slice(0, -1).reduce(add, 0)).toBe(pool[pool.length - 1]);
});
