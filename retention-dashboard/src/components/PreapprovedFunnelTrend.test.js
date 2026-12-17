import { render, screen, fireEvent } from '@testing-library/react';
import PreapprovedFunnelTrend from './PreapprovedFunnelTrend';

beforeAll(() => {
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});

test('one Product dropdown drives both sections', () => {
  render(<PreapprovedFunnelTrend />);
  expect(screen.getAllByText('Product')).toHaveLength(1);
  // All: a UBL and an SBL chart next to each other, in both sections.
  expect(screen.getAllByText('UBL')).toHaveLength(2);
  expect(screen.getAllByText('SBL')).toHaveLength(2);
  fireEvent.click(screen.getByText('All'));
  fireEvent.click(screen.getAllByText('UBL')[0]);      // the dropdown option comes first
  expect(screen.queryByText('SBL')).toBeNull();
  expect(screen.getByText(/^UBL: Pre-approved vs Disbursed/)).toBeTruthy();
  expect(screen.getByText('UBL: State-wise Monthly Trend')).toBeTruthy();
  expect(screen.getByText(/^Andhra Pradesh — UBL: /)).toBeTruthy();
  // Bihar has no UBL loans: a message instead of an empty chart.
  fireEvent.click(screen.getByText('Andhra Pradesh'));
  fireEvent.click(screen.getByText('Bihar'));
  expect(screen.getByText('No UBL loans in this state')).toBeTruthy();
});
