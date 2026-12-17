import { useState, useEffect, useRef } from 'react';
import { saveCache, loadCache } from '../localCache';
import { authHeaders, refreshTokenIfNeeded } from '../auth';

async function apiFetch(url) {
  // Never reuse a browser/proxy-cached JSON response: a cached /api/data-version
  // would stop the poller from noticing that fresh data was published.
  return fetch(url, { headers: authHeaders(), cache: 'no-store' });
}

// One pool's three Decision Tree leaves (Disbursed / Logged In / Not Logged
// In - they never overlap and add up to the pool), keyed `${prefix}Disbursed`
// and so on, the way DecisionTree / MisReport read them.
function segFields(prefix, s = {}) {
  return {
    [`${prefix}Disbursed`]:   s.disbursed     ?? 0,
    [`${prefix}LoggedIn`]:    s.logged_in     ?? 0,
    [`${prefix}NotLoggedIn`]: s.not_logged_in ?? 0,
  };
}

// /api/summary + /api/disbursement-stats -> the flat object every tab reads.
function toDashboardData(summary, disb) {
  return {
    totalBase:      summary.total_customer_base,
    activeBase:     summary.active,
    inactiveBase:   summary.inactive,
    preapproved:    summary.preapproved,
    pActive:        summary.active_preapproved,
    pInactive:      summary.inactive_preapproved,
    npActive:       disb.npActive.count,
    npInactive:     disb.npInactive.count,
    notPreapproved: summary.not_preapproved,

    ...segFields('pActive', disb.pActive),
    ...segFields('pInactive', disb.pInactive),
    ...segFields('npActive', disb.npActive),
    ...segFields('npInactive', disb.npInactive),

    // UBL / SBL level of the decision tree: { count, preapproved, not_preapproved },
    // each pool { count, disbursed, logged_in, not_logged_in }.
    products: disb.products ?? {},

    partOfPreapproved:    disb.part_of_preapproved     ?? 0,
    notPartOfPreapproved: disb.not_part_of_preapproved ?? 0,
    newCustomers:         disb.new_customers           ?? 0,
    lostCustomers:        disb.lost_customers          ?? 0,
    // Unique disbursed customers = Part + Not Part + New + Lost.
    grandTotal:           disb.total_disbursed         ?? 0,

    // Rupees: { loans, total, net, states: [same per state] }.
    amounts:              disb.amounts               ?? null,

    kpiRetentionRate:     summary.kpis?.active_retention_rate   ?? null,
    kpiRenewalConversion: summary.kpis?.renewal_conversion_rate ?? null,
    preapprovedCategories:          summary.preapproved_categories           ?? {},
    preapprovedCategoryEligibility: summary.preapproved_category_eligibility ?? {},
    activeCategoryEligibility:      summary.active_category_eligibility      ?? {},
    inactiveCategoryEligibility:    summary.inactive_category_eligibility    ?? {},
    catEligBreakdown:               disb.cat_elig_breakdown                  ?? {},
    activeCatEligBreakdown:         disb.active_cat_elig_breakdown           ?? {},
    inactiveCatEligBreakdown:       disb.inactive_cat_elig_breakdown         ?? {},
  };
}

function filterCacheKey(base, stateKey, branchId) {
  if (!stateKey && branchId === 'All Branches') return base;
  const s = (stateKey || '').toLowerCase().replace(/\s+/g, '_');
  const b = (branchId === 'All Branches' ? '' : branchId || '').toLowerCase().replace(/\s+/g, '_');
  return `${base}__s_${s}__b_${b}`;
}

export function useApiData(filters = {}, loggedIn = true) {
  const { state = [], branchId = 'All Branches' } = filters;
  const stateKey = Array.isArray(state) ? state.join(',') : (state === 'All States' ? '' : (state || ''));

  const dataKey = filterCacheKey('apiData', stateKey, branchId);
  const disbKey = filterCacheKey('rawDisb', stateKey, branchId);

  // Initialise immediately from localStorage (works for both unfiltered and filtered)
  const [data,       setData]       = useState(() => loadCache(dataKey));
  const [loading,    setLoading]    = useState(() => loadCache(dataKey) === null);
  const [filtering,  setFiltering]  = useState(false);
  const [error,      setError]      = useState(null);
  const [rawDisb,    setRawDisb]    = useState(() => loadCache(disbKey));
  const [misData,    setMisData]    = useState(() => loadCache('misData'));
  const [misLoading, setMisLoading] = useState(() => loadCache('misData') === null);
  const [misError,   setMisError]   = useState(null);
  const [dataTimestamp, setDataTimestamp] = useState(() => loadCache('dataTimestamp'));

  // The data-version we last fetched, so the poller knows when fresh data arrives.
  const lastVersionRef = useRef(null);
  // Skip the filtering banner on the initial mount.
  const isMountedRef = useRef(false);

  const queryString = () => {
    const params = new URLSearchParams();
    if (stateKey)                                params.set('state',     stateKey);
    if (branchId && branchId !== 'All Branches') params.set('branch_id', branchId);
    return params.toString() ? `?${params.toString()}` : '';
  };

  const publish = (summary, disb) => {
    const fresh = toDashboardData(summary, disb);
    setData(fresh);
    setRawDisb(disb);
    saveCache(dataKey, fresh);
    saveCache(disbKey, disb);
  };

  const recordVersion = async (versionRes) => {
    if (!versionRes.ok) return;
    const v = await versionRes.json();
    lastVersionRef.current = v.ts;
    if (v.last_updated) {
      setDataTimestamp(v.last_updated);
      saveCache('dataTimestamp', v.last_updated);
    }
  };

  // Re-fetch summary + disbursement when the state/branch filter changes.
  useEffect(() => {
    if (!loadCache(dataKey) && !isMountedRef.current) setLoading(true);
    if (isMountedRef.current) setFiltering(true);
    isMountedRef.current = true;
    setError(null);

    const qs = queryString();
    let retryCount = 0;
    const MAX_RETRIES = 10;

    async function fetchAll() {
      try {
        const [summaryRes, disbRes, versionRes] = await Promise.all([
          apiFetch(`/api/summary${qs}`),
          apiFetch(`/api/disbursement-stats${qs}`),
          apiFetch('/api/data-version'),
        ]);

        // Retry every 10s while the server is still building (up to MAX_RETRIES).
        if (summaryRes.status === 503 || disbRes.status === 503) {
          if (retryCount < MAX_RETRIES) {
            retryCount++;
            setFiltering(false);
            setTimeout(() => { if (loggedIn) fetchAll(); }, 10000);
          } else {
            setError('Server is taking longer than expected. Please reload the page.');
            setLoading(false);
            setFiltering(false);
          }
          return;
        }
        if (!summaryRes.ok) throw new Error(`Summary API error: ${summaryRes.status} - ${await summaryRes.text()}`);
        if (!disbRes.ok)    throw new Error(`Disbursement API error: ${disbRes.status} - ${await disbRes.text()}`);

        publish(await summaryRes.json(), await disbRes.json());
        await recordVersion(versionRes);
      } catch (err) {
        const cached = loadCache(dataKey);
        if (cached) {
          setData(cached);
          setRawDisb(loadCache(disbKey));
        } else {
          setError(err.message);
        }
      } finally {
        setLoading(false);
        setFiltering(false);
      }
    }

    if (loggedIn) fetchAll();
  }, [stateKey, branchId, loggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll /api/data-version every 30s; when the live base changes, re-fetch
  // everything so the dashboard updates silently. Any *change* counts, not
  // just an increase, and polling continues after a refresh.
  useEffect(() => {
    if (!loggedIn) return;
    const interval = setInterval(async () => {
      try {
        await refreshTokenIfNeeded();
        const versionRes = await apiFetch('/api/data-version');
        if (!versionRes.ok) return;
        const v = await versionRes.json();
        if (!v.ts || lastVersionRef.current === null || v.ts === lastVersionRef.current) return;
        lastVersionRef.current = v.ts;
        if (v.last_updated) {
          setDataTimestamp(v.last_updated);
          saveCache('dataTimestamp', v.last_updated);
        }
        const qs = queryString();
        const [summaryRes, disbRes, misRes] = await Promise.all([
          apiFetch(`/api/summary${qs}`),
          apiFetch(`/api/disbursement-stats${qs}`),
          apiFetch('/api/mis-report'),
        ]);
        if (summaryRes.ok && disbRes.ok) publish(await summaryRes.json(), await disbRes.json());
        if (misRes.ok) {
          const mis = await misRes.json();
          setMisData(mis);
          saveCache('misData', mis);
        }
      } catch (_) { /* silent - a polling failure should never break the UI */ }
    }, 30000);
    return () => clearInterval(interval);
  }, [loggedIn, stateKey, branchId]); // eslint-disable-line react-hooks/exhaustive-deps

  // MIS report: all branches; state filtering is done client-side (MisReport.js).
  useEffect(() => {
    if (!loggedIn) return;

    const cached = loadCache('misData');
    if (cached) {
      setMisData(cached);
      setMisLoading(false);
    } else {
      setMisLoading(true);
    }

    let cancelled = false;
    let misRetries = 0;
    const MIS_MAX_RETRIES = 10;

    async function fetchMis() {
      if (cancelled) return;
      try {
        const r = await apiFetch('/api/mis-report');
        if (cancelled) return;
        if (r.status === 503) {
          if (misRetries < MIS_MAX_RETRIES) {
            misRetries++;
            setTimeout(fetchMis, 10000);
          } else if (!cached) {
            setMisError('Server is taking longer than expected. Please reload the page.');
          }
          setMisLoading(false);
          return;
        }
        if (!r.ok) throw new Error(`MIS API error ${r.status}`);
        const fresh = await r.json();
        if (cancelled) return;
        setMisData(fresh);
        setMisError(null);
        saveCache('misData', fresh);
      } catch (e) {
        if (cancelled) return;
        if (misRetries < MIS_MAX_RETRIES) {
          misRetries++;
          setTimeout(fetchMis, 10000);
          return;
        }
        if (!cached) setMisError(e.message);
      } finally {
        if (!cancelled) setMisLoading(false);
      }
    }

    fetchMis();
    return () => { cancelled = true; };
  }, [loggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  return { data, loading, filtering, error, rawDisb, misData, misLoading, misError, dataTimestamp };
}
