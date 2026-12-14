import { render, screen } from '@testing-library/react';
import App from './App';

test('renders the dashboard shell with the four retail tabs', () => {
  render(<App />);
  expect(screen.getByText('Customer Retention')).toBeInTheDocument();
  ['Strategic Overview', 'MIS Report', 'Branch-wise Analysis', 'Preapproved Conversion'].forEach(tab =>
    expect(screen.getByRole('button', { name: tab })).toBeInTheDocument());
});
