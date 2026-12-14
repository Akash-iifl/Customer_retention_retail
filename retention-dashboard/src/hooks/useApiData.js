import { useState, useEffect, useRef } from 'react';
import { saveCache, loadCache } from '../localCache';
import { clearToken, authHeaders, refreshTokenIfNeeded } from '../auth';

async function apiFetch(url) {
  // Decision Tree status counts are regenerated server-side. Never reuse a
  // browser/proxy-cached JSON response here: a cached /api/data-version also
  // prevents the poller from noticing that the server has published fresh data.
  const r = await fetch(url, { headers: authHeaders(), cache: 'no-store' });
  return r;
}

function filterCacheKey(base, stateKey, branchId, zonalHead) {
  if (!stateKey && branchId === 'All Branches' && !zonalHead) return base;
  const s = (stateKey || '').toLowerCase().replace(/\s+/g, '_');
  const b = (branchId === 'All Branches' ? '' : branchId || '').toLowerCase().replace(/\s+/g, '_');
  const z = (zonalHead || '').toLowerCase().replace(/\s+/g, '_');
  return `${base}__s_${s}__b_${b}__z_${z}`;
}

export function useApiData(filters = {}, loggedIn = true) {
  const { state = [], branchId = 'All Branches', zonalHead = '' } = filters;

  const stateKey = Array.isArray(state) ? state.join(',') : (state === 'All States' ? '' : (state || ''));
  const isUnfiltered = !stateKey && branchId === 'All Branches' && !zonalHead;

  const dataKey = filterCacheKey('apiData', stateKey, branchId, zonalHead);
  const disbKey = filterCacheKey('rawDisb', stateKey, branchId, zonalHead);
  const prevMonthKey = filterCacheKey('prevMonthDisbursement', stateKey, branchId, zonalHead);
  const misDataKey = filterCacheKey('misData', '', 'All Branches', zonalHead);

  // Initialise immediately from localStorage (works for both unfiltered and filtered)
  const [data,       setData]       = useState(() => loadCache(dataKey));
  const [loading,    setLoading]    = useState(() => loadCache(dataKey) === null);
  const [filtering,  setFiltering]  = useState(false);
  const [error,      setError]      = useState(null);
  const [rawDisb,    setRawDisb]    = useState(() => loadCache(disbKey));
  const [rawRej,     setRawRej]     = useState(() => loadCache('rawRej'));
  const [misData,    setMisData]    = useState(() => loadCache(misDataKey));
  const [misLoading, setMisLoading] = useState(() => loadCache(misDataKey) === null);
  const [misError,   setMisError]   = useState(null);
  const [gnaniFunnel, setGnaniFunnel] = useState(() => loadCache('gnaniFunnel'));
  const [distaFunnel, setDistaFunnel] = useState(() => loadCache('distaFunnel'));
  const [prevMonthDisbursement, setPrevMonthDisbursement] = useState(() => loadCache(prevMonthKey));
  const [dataTimestamp, setDataTimestamp] = useState(() => loadCache('dataTimestamp'));

  // Track the data-version timestamp we last fetched so we know when fresh data arrives
  const lastVersionRef = useRef(null);
  // Track whether the effect has run at least once (skip filtering banner on initial mount)
  const isMountedRef = useRef(false);

  // Re-fetch summary + disbursement when state/branch filters change
  useEffect(() => {
    const cached = loadCache(dataKey);
    if (!cached && !isMountedRef.current) setLoading(true);  // full spinner only on initial load with no cache
    if (isMountedRef.current) setFiltering(true);  // banner on filter changes
    isMountedRef.current = true;
    setError(null);

    const params = new URLSearchParams();
    if (stateKey)                                params.set('state',      stateKey);
    if (branchId && branchId !== 'All Branches') params.set('branch_id',  branchId);
    if (zonalHead)                               params.set('zonal_head', zonalHead);
    const qs = params.toString() ? `?${params.toString()}` : '';

    let retryCount = 0;
    const MAX_RETRIES = 10;

    async function fetchAll() {
      try {
        const [summaryRes, disbRes, rejRes, prevMonthRes, versionRes] = await Promise.all([
          apiFetch(`/api/summary${qs}`),
          apiFetch(`/api/disbursement-stats${qs}`),
          apiFetch(`/api/rejection-reasons${qs}`),
          // Optional block, same as rej — a failure here must not abort the main
          // fetch, it just leaves the Previous Month card on its cached/null value.
          apiFetch(`/api/previous-month-disbursement${qs}`),
          apiFetch('/api/data-version'),
        ]);

        // Retry every 10s while server is still loading (up to MAX_RETRIES)
        if (summaryRes.status === 503 || disbRes.status === 503) {
          if (retryCount < MAX_RETRIES) {
            retryCount++;
            setFiltering(false);  // clear banner so UI shows stale data while retrying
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

        const summary = await summaryRes.json();
        const disb    = await disbRes.json();
        const rej     = rejRes.ok ? await rejRes.json() : {
          internalRejectedReasons: [],
          internalEligibleReasons: [],
          internalRejections: [],
          externalRejections: [],
        };

        const pa  = disb.pActive;
        const pi  = disb.pInactive;
        const npa = disb.npActive;
        const npi = disb.npInactive;

        const npInactiveCount = (summary.not_preapproved || 0) - (npa.count || 0);

        const fresh = {
          totalBase:    summary.total_customer_base,
          activeBase:   summary.active,
          inactiveBase: summary.inactive,
          preapproved:  summary.preapproved,
          pActive:   summary.active_preapproved,
          pInactive: summary.inactive_preapproved,
          npActive:  npa.count,
          npInactive: npInactiveCount,
          notPreapproved: summary.not_preapproved,

          pActiveDropout:     pa.dropout      ?? 0,
          pActivePipeline:    pa.pipeline     ?? 0,
          pActiveBRE:         pa.bre_rejected ?? 0,
          pActiveSNDB:        pa.sndb         ?? 0,
          pActiveDisbursed:   pa.disbursed    ?? 0,
          pActiveNotActioned: pa.not_actioned ?? 0,

          pInactiveDropout:     pi.dropout      ?? 0,
          pInactivePipeline:    pi.pipeline     ?? 0,
          pInactiveBRE:         pi.bre_rejected ?? 0,
          pInactiveSNDB:        pi.sndb         ?? 0,
          pInactiveDisbursed:   pi.disbursed    ?? 0,
          pInactiveNotActioned: pi.not_actioned ?? 0,

          npActiveDropout:     npa.dropout      ?? 0,
          npActivePipeline:    npa.pipeline     ?? 0,
          npActiveBRE:         npa.bre_rejected ?? 0,
          npActiveSNDB:        npa.sndb         ?? 0,
          npActiveDisbursed:   npa.disbursed    ?? 0,
          npActiveNotActioned: npa.not_actioned ?? 0,

          npInactiveDropout:     npi.dropout      ?? 0,
          npInactivePipeline:    npi.pipeline     ?? 0,
          npInactiveBRE:         npi.bre_rejected ?? 0,
          npInactiveSNDB:        npi.sndb         ?? 0,
          npInactiveDisbursed:   npi.disbursed    ?? 0,
          npInactiveNotActioned: Math.max(0, npInactiveCount - (npi.dropout ?? 0) - (npi.pipeline ?? 0) - (npi.bre_rejected ?? 0) - (npi.sndb ?? 0) - (npi.disbursed ?? 0)),

          // Deduped by the backend (not pa.disbursed + pi.disbursed): a ClientID
          // occasionally sits in both the Active and Dropout files, and summing the
          // two pools' own disbursed counts double-counted that overlap, pushing
          // Grand Total above the GDR table's own unique-client count.
          partOfPreapproved:    disb.part_of_preapproved    ?? 0,
          notPartOfPreapproved: disb.not_part_of_preapproved ?? 0,
          notPartOfPreapprovedInternalRejected: disb.np_internal_breakdown?.internal_rejected ?? 0,
          notPartOfPreapprovedInternalEligible: disb.np_internal_breakdown?.internal_eligible ?? 0,
          notPartOfPreapprovedUnspecified:      disb.np_internal_breakdown?.unspecified ?? 0,
          newCustomers:         disb.new_customers ?? 0,
          lostCustomers:        disb.lost_customers ?? 0,
          // Grand Total = unique disbursed customers in the GDR table (backend's total_disbursed).
          // Now always equal to Part of Preapproved + Not Part of Preapproved + Lost + New,
          // since the backend derives all four from the same deduped partition of gdr_ids.
          grandTotal:           disb.total_disbursed ?? 0,

          internalRejectedReasons: rej.internalRejectedReasons ?? rej.internalRejections ?? [],
          internalEligibleReasons: rej.internalEligibleReasons ?? rej.externalRejections ?? [],
          internalRejections: rej.internalRejectedReasons ?? rej.internalRejections ?? [],
          externalRejections: rej.internalEligibleReasons ?? rej.externalRejections ?? [],

          // Retention KPIs from summary
          kpiRetentionRate:         summary.kpis?.active_retention_rate   ?? null,
          kpiPortfolioAtRisk:       summary.kpis?.portfolio_at_risk_pct   ?? null,
          kpiRenewalConversion:     summary.kpis?.renewal_conversion_rate ?? null,
          kpiAvgLoanCycle:          summary.kpis?.avg_loan_cycle          ?? null,
          preapprovedCategories:          summary.preapproved_categories            ?? {},
          preapprovedCategoryEligibility: summary.preapproved_category_eligibility  ?? {},
          activeCategoryEligibility:      summary.active_category_eligibility        ?? {},
          inactiveCategoryEligibility:    summary.inactive_category_eligibility      ?? {},
          catEligBreakdown:               disb.cat_elig_breakdown                   ?? {},
          activeCatEligBreakdown:         disb.active_cat_elig_breakdown            ?? {},
          inactiveCatEligBreakdown:       disb.inactive_cat_elig_breakdown          ?? {},
        };

        const fetchedAt = new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        setData(fresh);
        setRawDisb(disb);
        setRawRej(rej);
        setDataTimestamp(fetchedAt);
        saveCache(dataKey, fresh);
        saveCache(disbKey, disb);
        saveCache('dataTimestamp', fetchedAt);
        if (isUnfiltered) saveCache('rawRej', rej);

        if (prevMonthRes.ok) {
          const prevMonth = await prevMonthRes.json().catch(() => null);
          setPrevMonthDisbursement(prevMonth);
          if (prevMonth) saveCache(prevMonthKey, prevMonth);
        }

        // Record which data version we fetched and capture the real last updated timestamp
        if (versionRes.ok) {
          const versionData = await versionRes.json();
          lastVersionRef.current = versionData.ts;
          if (versionData.last_updated) {
            setDataTimestamp(versionData.last_updated);
            saveCache('dataTimestamp', versionData.last_updated);
          }
        }
      } catch (err) {
        const cached = loadCache(dataKey);
        if (cached) {
          setData(cached);
          setRawDisb(loadCache(disbKey));
          setRawRej(loadCache('rawRej'));
        } else {
          setError(err.message);
        }
      } finally {
        setLoading(false);
        setFiltering(false);
      }
    }

    if (loggedIn) fetchAll();
  }, [stateKey, branchId, zonalHead, loggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll /api/data-version every 30s; when the server finishes loading fresh data
  // (version timestamp increases), re-fetch all APIs so the dashboard updates silently.
  useEffect(() => {
    if (!loggedIn) return;
    const interval = setInterval(async () => {
      try {
        await refreshTokenIfNeeded();
        const res = await apiFetch('/api/data-version');
        if (!res.ok) return;
        const { ts } = await res.json();
        // Any *change* counts, not just an increase: a server restart or a cleared
        // cache resets the version to 0, and the old `ts > last` test ignored that,
        // leaving the dashboard pinned to stale data indefinitely.
        if (ts && lastVersionRef.current !== null && ts !== lastVersionRef.current) {
          lastVersionRef.current = ts;
          // Polling deliberately continues. It used to clearInterval() here, so the
          // dashboard picked up exactly one refresh per page load and then went
          // permanently stale — every later reload of the day was missed.
          const params = new URLSearchParams();
          if (stateKey)                                params.set('state',      stateKey);
          if (branchId && branchId !== 'All Branches') params.set('branch_id',  branchId);
          if (zonalHead)                               params.set('zonal_head', zonalHead);
          const qs = params.toString() ? `?${params.toString()}` : '';

          const [summaryRes, disbRes, rejRes, gnaniRes, distaRes, prevMonthRes] = await Promise.all([
            apiFetch(`/api/summary${qs}`),
            apiFetch(`/api/disbursement-stats${qs}`),
            apiFetch(`/api/rejection-reasons${qs}`),
            // Optional blocks (Retention Strategies tab + previous-month card) —
            // previously fetched once at login and never again, so the backend
            // could recompute fresh Gnani/Dista/previous-month numbers on every
            // reload and the browser would never see them without a manual page
            // reload. Riding the same 30s data-version poll as everything else
            // fixes that. Failures here must not abort the whole refresh (that's
            // why they're not checked with summaryRes.ok/disbRes.ok below) — a
            // missing optional feed should never block the main dashboard update.
            apiFetch('/api/gnani-funnel'),
            apiFetch('/api/dista-funnel'),
            // Filtered the same way as summary/disbursement above — this card
            // respects state/branch/zonal_head, unlike Gnani/Dista.
            apiFetch(`/api/previous-month-disbursement${qs}`),
          ]);
          if (!summaryRes.ok || !disbRes.ok) return;

          if (gnaniRes.ok) {
            const freshGnani = await gnaniRes.json().catch(() => null);
            if (freshGnani) { setGnaniFunnel(freshGnani); saveCache('gnaniFunnel', freshGnani); }
          }
          if (distaRes.ok) {
            const freshDista = await distaRes.json().catch(() => null);
            if (freshDista) { setDistaFunnel(freshDista); saveCache('distaFunnel', freshDista); }
          }
          if (prevMonthRes.ok) {
            const freshPrevMonth = await prevMonthRes.json().catch(() => null);
            setPrevMonthDisbursement(freshPrevMonth);
            if (freshPrevMonth) saveCache(prevMonthKey, freshPrevMonth);
          }
          const summary = await summaryRes.json();
          const disb    = await disbRes.json();
          const rej     = rejRes.ok ? await rejRes.json() : {
            internalRejectedReasons: [],
            internalEligibleReasons: [],
            internalRejections: [],
            externalRejections: [],
          };

          const pa  = disb.pActive;
          const pi  = disb.pInactive;
          const npa = disb.npActive;
          const npi = disb.npInactive;

          const npInactiveCount = (summary.not_preapproved || 0) - (npa.count || 0);

          const fresh = {
            totalBase:    summary.total_customer_base,
            activeBase:   summary.active,
            inactiveBase: summary.inactive,
            preapproved:  summary.preapproved,
            pActive:   summary.active_preapproved,
            pInactive: summary.inactive_preapproved,
            npActive:  npa.count,
            npInactive: npInactiveCount,
            notPreapproved: summary.not_preapproved,
            pActiveDropout:     pa.dropout      ?? 0,
            pActivePipeline:    pa.pipeline     ?? 0,
            pActiveBRE:         pa.bre_rejected ?? 0,
            pActiveSNDB:        pa.sndb         ?? 0,
            pActiveDisbursed:   pa.disbursed    ?? 0,
            pActiveNotActioned: pa.not_actioned ?? 0,
            pInactiveDropout:     pi.dropout      ?? 0,
            pInactivePipeline:    pi.pipeline     ?? 0,
            pInactiveBRE:         pi.bre_rejected ?? 0,
            pInactiveSNDB:        pi.sndb         ?? 0,
            pInactiveDisbursed:   pi.disbursed    ?? 0,
            pInactiveNotActioned: pi.not_actioned ?? 0,
            npActiveDropout:     npa.dropout      ?? 0,
            npActivePipeline:    npa.pipeline     ?? 0,
            npActiveBRE:         npa.bre_rejected ?? 0,
            npActiveSNDB:        npa.sndb         ?? 0,
            npActiveDisbursed:   npa.disbursed    ?? 0,
            npActiveNotActioned: npa.not_actioned ?? 0,
            npInactiveDropout:     npi.dropout      ?? 0,
            npInactivePipeline:    npi.pipeline     ?? 0,
            npInactiveBRE:         npi.bre_rejected ?? 0,
            npInactiveSNDB:        npi.sndb         ?? 0,
            npInactiveDisbursed:   npi.disbursed    ?? 0,
            npInactiveNotActioned: Math.max(0, npInactiveCount - (npi.dropout ?? 0) - (npi.pipeline ?? 0) - (npi.bre_rejected ?? 0) - (npi.sndb ?? 0) - (npi.disbursed ?? 0)),
            // Deduped by the backend (not pa.disbursed + pi.disbursed) - see the
            // unfiltered branch above for why.
            partOfPreapproved:    disb.part_of_preapproved    ?? 0,
            notPartOfPreapproved: disb.not_part_of_preapproved ?? 0,
            notPartOfPreapprovedInternalRejected: disb.np_internal_breakdown?.internal_rejected ?? 0,
            notPartOfPreapprovedInternalEligible: disb.np_internal_breakdown?.internal_eligible ?? 0,
            notPartOfPreapprovedUnspecified:      disb.np_internal_breakdown?.unspecified ?? 0,
            newCustomers:         disb.new_customers ?? 0,
            lostCustomers:        disb.lost_customers ?? 0,
            // Grand Total = unique disbursed customers in the GDR table (backend's total_disbursed).
            grandTotal:           disb.total_disbursed ?? 0,
            internalRejectedReasons: rej.internalRejectedReasons ?? rej.internalRejections ?? [],
            internalEligibleReasons: rej.internalEligibleReasons ?? rej.externalRejections ?? [],
            internalRejections: rej.internalRejectedReasons ?? rej.internalRejections ?? [],
            externalRejections: rej.internalEligibleReasons ?? rej.externalRejections ?? [],
            kpiRetentionRate:         summary.kpis?.active_retention_rate   ?? null,
            kpiPortfolioAtRisk:       summary.kpis?.portfolio_at_risk_pct   ?? null,
            kpiRenewalConversion:     summary.kpis?.renewal_conversion_rate ?? null,
            kpiAvgLoanCycle:          summary.kpis?.avg_loan_cycle          ?? null,
            preapprovedCategories:          summary.preapproved_categories            ?? {},
            preapprovedCategoryEligibility: summary.preapproved_category_eligibility  ?? {},
            activeCategoryEligibility:      summary.active_category_eligibility        ?? {},
            inactiveCategoryEligibility:    summary.inactive_category_eligibility      ?? {},
            catEligBreakdown:               disb.cat_elig_breakdown                   ?? {},
            activeCatEligBreakdown:         disb.active_cat_elig_breakdown            ?? {},
            inactiveCatEligBreakdown:       disb.inactive_cat_elig_breakdown          ?? {},
          };

          const fetchedAt = new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
          setData(fresh);
          setRawDisb(disb);
          setRawRej(rej);
          setDataTimestamp(fetchedAt);
          saveCache(dataKey, fresh);
          saveCache(disbKey, disb);
          saveCache('dataTimestamp', fetchedAt);
          if (isUnfiltered) saveCache('rawRej', rej);
        }
      } catch (_) { /* silent — polling failure should never break the UI */ }
    }, 30000);
    return () => clearInterval(interval);
  }, [loggedIn, stateKey, branchId, zonalHead]); // eslint-disable-line react-hooks/exhaustive-deps

  // MIS report — state filtering is done client-side (see MisReport.js), but
  // zonal_head is a real server-side filter (CM rows narrowed + subtotals
  // recomputed — see compute_mis()), so this re-fetches on zonalHead changes
  // the same way the main summary/disbursement effect does.
  useEffect(() => {
    if (!loggedIn) return;

    const cached = loadCache(misDataKey);
    if (cached) {
      setMisData(cached);
      setMisLoading(false);
    } else {
      setMisLoading(true);
    }

    // This had no retry: a single failure left the MIS tab blank until the user
    // reloaded the page. Mirrors the summary/disbursement retry policy so a
    // transient 503 during a reload resolves itself.
    let cancelled = false;
    let misRetries = 0;
    const MIS_MAX_RETRIES = 10;

    const qs = zonalHead ? `?zonal_head=${encodeURIComponent(zonalHead)}` : '';

    async function fetchMis() {
      if (cancelled) return;
      try {
        const r = await apiFetch(`/api/mis-report${qs}`);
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
        saveCache(misDataKey, fresh);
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
  }, [loggedIn, zonalHead]); // eslint-disable-line react-hooks/exhaustive-deps

  // Gnani call funnel and Dista visit funnel — optional blocks on the Retention
  // Strategies tab. Both endpoints return null rather than 503 when their feed is
  // absent, and both cards fall back to their own static figures, so neither needs a
  // retry ladder and both must fail silently: a missing optional feed should never
  // surface as an error on an unrelated tab.
  useEffect(() => {
    if (!loggedIn) return;
    let cancelled = false;

    const loadOptional = async (path, set, cacheKey) => {
      try {
        const r = await apiFetch(path);
        if (cancelled || !r.ok) return;
        const fresh = await r.json();
        if (cancelled || !fresh) return;
        set(fresh);
        saveCache(cacheKey, fresh);
      } catch {
        /* optional block — the card keeps its fallback figures */
      }
    };

    loadOptional('/api/gnani-funnel', setGnaniFunnel, 'gnaniFunnel');
    loadOptional('/api/dista-funnel', setDistaFunnel, 'distaFunnel');
    // Previous Month Disbursement is NOT loaded here — it respects
    // state/branch/zonal_head, so the filter-aware effect above (which also
    // runs once on mount) is the only thing that should fetch it.
    return () => { cancelled = true; };
  }, [loggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  return { data, loading, filtering, error, rawDisb, rawRej, misData, misLoading, misError, dataTimestamp, gnaniFunnel, distaFunnel, prevMonthDisbursement };
}
