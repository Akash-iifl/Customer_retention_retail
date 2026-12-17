import { render, screen, fireEvent } from '@testing-library/react';
import DataUpload from './DataUpload';
import { adminRequest, uploadDataFile } from '../admin';

jest.mock('../admin', () => ({ adminRequest: jest.fn(), uploadDataFile: jest.fn() }));

test('the unconnected options take a file but never send or publish it', async () => {
  adminRequest.mockImplementation(() => Promise.resolve({ files: [], refresh: null }));
  render(<DataUpload token="t" onSessionExpired={() => {}} />);
  expect(await screen.findByText('Omni Login')).toBeTruthy();
  ['DIY Login', 'UBL Login', 'Perdix Login'].forEach((name) => expect(screen.getByText(name)).toBeTruthy());

  const file = new File(['a,b'], 'sample.csv', { type: 'text/csv' });
  fireEvent.change(screen.getByLabelText('DIY Login'), { target: { files: [file] } });
  expect(screen.getByText('sample.csv')).toBeTruthy();
  expect(uploadDataFile).not.toHaveBeenCalled();
  expect(screen.getByText('Publish and refresh data').disabled).toBe(true);

  fireEvent.click(screen.getByText('Remove'));
  expect(screen.queryByText('sample.csv')).toBeNull();
});
