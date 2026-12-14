// Mock mode: the dashboard answers every /api/* call from src/mock/ instead of
// the FastAPI backend. On by default; build/run with REACT_APP_USE_MOCK=false
// to talk to the real backend again (nothing else needs to change - every
// component still calls the same /api/* URLs).
export const USE_MOCK = process.env.REACT_APP_USE_MOCK !== 'false';

// "Data as of" stamp shown in the header while in mock mode.
export const MOCK_AS_OF = '09 Dec 2026, 04:43 pm';
export const MOCK_MONTH_LABEL = 'December 2026';
