import { render, screen, fireEvent } from '@testing-library/react';
import MisReport from './MisReport';
import { BRANCHES, SEGMENTS, aggregate, misReport, productSplit } from '../mock/mockData';
import { downloadFile } from '../download';

jest.mock('../download', () => ({ downloadFile: jest.fn(() => Promise.resolve()) }));

beforeAll(() => {
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});

const flat = agg => Object.fromEntries(SEGMENTS.flatMap(s => [
  [s, agg.seg[s].count], [`${s}Disbursed`, agg.seg[s].disbursed],
  [`${s}LoggedIn`, agg.seg[s].loggedIn], [`${s}NotLoggedIn`, agg.seg[s].notLoggedIn],
]));
const n = v => v.toLocaleString('en-IN');

test('Product dropdown switches the figures and the downloads', async () => {
  const all = aggregate(BRANCHES);
  const split = productSplit(BRANCHES);
  render(<MisReport data={misReport(BRANCHES)} summary={flat(all)} filters={{ state: [], branchId: 'All Branches' }} />);
  expect(screen.getByTitle('Active and inactive pre-approved customers').textContent).toContain(n(all.preapproved));
  let current = 'All';
  for (const p of ['UBL', 'SBL']) {
    fireEvent.click(screen.getByText(current));
    fireEvent.click(screen.getByText(p));
    current = p;
    expect(screen.getByTitle('Active and inactive pre-approved customers').textContent).toContain(n(split[p].preapproved));
    expect(screen.getByTitle('Active pre-approved customers').textContent).toContain(n(split[p].pActive));
  }
  // UBL has no inactive loans: a message instead of empty charts.
  expect(screen.getByTitle('Inactive pre-approved customers').textContent).toContain(n(split.SBL.pInactive));
  fireEvent.click(screen.getByText(current));
  fireEvent.click(screen.getByText('UBL'));
  expect(split.UBL.pInactive).toBe(0);
  expect(screen.getByText('No inactive pre-approved customers')).toBeTruthy();
  fireEvent.click(screen.getByText(/Branch-wise MIS Report/));
  expect(await screen.findByText(/Branch-wise MIS Report/)).toBeTruthy();
  expect(downloadFile).toHaveBeenCalledWith('/api/mis-report/download?product=UBL', expect.any(String));
});
