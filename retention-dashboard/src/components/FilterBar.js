import React, { useState, useEffect, useRef } from 'react';
import './FilterBar.css';
import { saveCache, loadCache } from '../localCache';
import { clearToken, authHeaders } from '../auth';

async function apiFetch(url) {
  const r = await fetch(url, { headers: authHeaders() });
  if (r.status === 401) { clearToken(); window.location.reload(); }
  return r;
}

function MultiSelect({ items, selected, onChange, disabled, allLabel, noun }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    function handler(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const toggle = (s) =>
    onChange(selected.includes(s) ? selected.filter(x => x !== s) : [...selected, s]);

  const label =
    selected.length === 0 ? allLabel :
    selected.length === 1 ? selected[0] :
    `${selected.length} ${noun}`;

  return (
    <div className="fb-ms-wrap" ref={ref}>
      <button
        type="button"
        className={`fb-ms-trigger${open ? ' open' : ''}`}
        onClick={() => !disabled && setOpen(o => !o)}
        disabled={disabled}
      >
        <span className="fb-ms-label">{label}</span>
        <span className="fb-ms-arrow">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="fb-ms-dropdown">
          {items.map(s => (
            <div
              key={s}
              className={`fb-ms-option${selected.includes(s) ? ' checked' : ''}`}
              onClick={() => toggle(s)}
            >
              <span className="fb-ms-check">{selected.includes(s) ? '✓' : ''}</span>
              {s}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function FilterBar({ filters, setFilters }) {
  const [states, setStates]               = useState(() => loadCache('filterStates') || []);
  const [zonalHeads, setZonalHeads]        = useState(() => loadCache('filterZonalHeads') || []);
  const [allBranchesMap, setAllBranchesMap] = useState(() => loadCache('filterBranchMap') || {});
  // Branches under a given zonal head, ignoring state — {zonalHead: [branchId, ...]}.
  // Fetched lazily (only once a zonal head is actually picked) and intersected with
  // allBranchesMap client-side, rather than pre-fetched for every state x zonal-head
  // combination like the plain state map is.
  const [zhBranchesMap, setZhBranchesMap] = useState(() => loadCache('filterBranchMapZh') || {});
  const [loading, setLoading]             = useState(() => loadCache('filterStates') === null);

  const [pendingStates, setPendingStates] = useState(() =>
    Array.isArray(filters.state) ? filters.state : []
  );
  const [pendingBranch, setPendingBranch] = useState(filters.branchId || 'All Branches');
  const [pendingZonalHeads, setPendingZonalHeads] = useState(() =>
    filters.zonalHead ? filters.zonalHead.split(',').map(z => z.trim()).filter(Boolean) : []
  );

  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      apiFetch('/api/filters')
        .then(r => {
          if (r.status === 503) throw new Error('not ready');
          if (!r.ok) return null;
          return r.json();
        })
        .then(d => {
          if (cancelled || !d) return;
          const fresh = d.states || [];
          const freshZh = d.zonalHeads || [];
          setStates(fresh);
          setZonalHeads(freshZh);
          saveCache('filterStates', fresh);
          saveCache('filterZonalHeads', freshZh);
          setLoading(false);
        })
        .catch(() => { if (!cancelled) setTimeout(poll, 3000); });
    };
    poll();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!states.length) return;
    // If all states are already in the cached map, skip re-fetching. A cached
    // empty list doesn't count as "have it" - every state here has at least
    // some branches, so an empty result is a leftover failed fetch (the
    // retry ladder below only covers ~15s, well short of a slow reload), not
    // real data - and this self-heals it on the next selection.
    const cached = loadCache('filterBranchMap') || {};
    if (states.every(s => s in cached && cached[s].length)) {
      setAllBranchesMap(cached);
      return;
    }
    // Only fetch states that are missing from the cache, with retry on 503
    const missing = states.filter(s => !(s in cached) || !cached[s].length);
    const fetchWithRetry = (s, attempts = 0) =>
      apiFetch(`/api/filters?state=${encodeURIComponent(s)}`)
        .then(r => {
          if (r.status === 503) {
            if (attempts < 5) return new Promise(res => setTimeout(() => res(fetchWithRetry(s, attempts + 1)), 3000));
            return { state: s, branches: [] };
          }
          return r.json().then(d => ({ state: s, branches: d.branches || [] }));
        })
        .catch(() => ({ state: s, branches: [] }));

    Promise.all(missing.map(s => fetchWithRetry(s))).then(results => {
      const map = { ...cached };
      results.forEach(({ state: s, branches }) => { map[s] = branches; });
      setAllBranchesMap(map);
      saveCache('filterBranchMap', map);
    });
  }, [states]);

  // Narrow the branch list to the selected zonal head(s). Fetched once per
  // zonal head (not per state) since the backend already intersects across
  // all states when `state` is omitted — cached in localStorage the same way
  // as the per-state map so re-selecting a zonal head later is instant.
  useEffect(() => {
    if (!pendingZonalHeads.length) return;
    const cached = loadCache('filterBranchMapZh') || {};
    // An empty cached list is never a real answer (every zonal head manages
    // hundreds of branches) - see BranchAnalysis.js's useZhBranchIds for the
    // full reasoning (same pattern, kept in sync). Retrying it here makes any
    // stale entry self-heal instead of requiring a manual localStorage clear.
    const missing = pendingZonalHeads.filter(z => !(z in cached) || !cached[z].length);
    if (!missing.length) {
      setZhBranchesMap(cached);
      return;
    }
    Promise.all(missing.map(z =>
      apiFetch(`/api/filters?zonal_head=${encodeURIComponent(z)}`)
        .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then(d => ({ z, branches: (d && d.branches) || [], ok: true }))
        // A failed fetch (503 mid-reload, network error) must NOT be cached as
        // "this zonal head has zero branches" - see BranchAnalysis.js's
        // useZhBranchIds for the full reasoning (same pattern, kept in sync).
        .catch(() => ({ z, ok: false }))
    )).then(results => {
      const map = { ...cached };
      results.forEach(({ z, branches, ok }) => { if (ok) map[z] = branches; });
      setZhBranchesMap(map);
      saveCache('filterBranchMapZh', map);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingZonalHeads.join(',')]);

  const availBranches = (() => {
    const src = pendingStates.length
      ? pendingStates
      : Object.keys(allBranchesMap);
    const set = new Set();
    src.forEach(s => (allBranchesMap[s] || []).forEach(b => set.add(b)));
    let result = [...set];
    if (pendingZonalHeads.length) {
      const zhSet = new Set();
      pendingZonalHeads.forEach(z => (zhBranchesMap[z] || []).forEach(b => zhSet.add(b)));
      result = result.filter(b => zhSet.has(b));
    }
    return result.sort((a, b) =>
      !isNaN(a) && !isNaN(b) ? Number(a) - Number(b) : a.localeCompare(b)
    );
  })();

  useEffect(() => {
    if (pendingBranch !== 'All Branches' && availBranches.length && !availBranches.includes(pendingBranch)) {
      setPendingBranch('All Branches');
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingStates.join(','), pendingZonalHeads.join(',')]);

  const currentZonalHeads = filters.zonalHead
    ? filters.zonalHead.split(',').map(z => z.trim()).filter(Boolean)
    : [];

  const hasChanges =
    JSON.stringify(pendingStates.slice().sort()) !==
    JSON.stringify((Array.isArray(filters.state) ? filters.state : []).slice().sort()) ||
    pendingBranch !== (filters.branchId || 'All Branches') ||
    JSON.stringify(pendingZonalHeads.slice().sort()) !== JSON.stringify(currentZonalHeads.slice().sort());

  const handleApply = () => setFilters(f => ({
    ...f, state: pendingStates, branchId: pendingBranch,
    zonalHead: pendingZonalHeads.join(','),
  }));
  const handleReset = () => {
    setPendingStates([]);
    setPendingBranch('All Branches');
    setPendingZonalHeads([]);
    setFilters(f => ({ ...f, state: [], branchId: 'All Branches', zonalHead: '' }));
  };

  const activeChips = [
    ...pendingStates.map(s => ({
      key: `s-${s}`,
      label: s,
      remove: () => setPendingStates(pendingStates.filter(x => x !== s)),
    })),
    ...(pendingBranch !== 'All Branches'
      ? [{ key: 'b', label: `Branch: ${pendingBranch}`, remove: () => setPendingBranch('All Branches') }]
      : []),
    ...pendingZonalHeads.map(z => ({
      key: `zh-${z}`,
      label: `Zonal Head: ${z}`,
      remove: () => setPendingZonalHeads(pendingZonalHeads.filter(x => x !== z)),
    })),
  ];

  return (
    <div className="filter-bar">
      <div className="filter-bar-inner">
        {/* State */}
        <div className="fb-group">
          <MultiSelect
            items={states}
            selected={pendingStates}
            onChange={(newStates) => {
              setPendingStates(newStates);
              if (newStates.length > 0) setPendingZonalHeads([]);
            }}
            disabled={loading}
            allLabel="All States"
            noun="states"
          />
        </div>

        {/* Branch */}
        <div className="fb-group">
          <select
            className="fb-select"
            value={pendingBranch}
            onChange={e => setPendingBranch(e.target.value)}
            disabled={loading}
          >
            <option value="All Branches">All Branches</option>
            {availBranches.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
        </div>

        {/* Zonal Head filter hidden from the UI - pendingZonalHeads/zonalHeads
            plumbing below is left in place (dormant, harmless) so this can be
            restored by un-commenting rather than rebuilding it. */}
        {/* <div className="fb-group">
          <span className="fb-label">ZONAL HEAD</span>
          <MultiSelect
            items={zonalHeads}
            selected={pendingZonalHeads}
            onChange={(newZH) => {
              setPendingZonalHeads(newZH);
              if (newZH.length > 0) setPendingStates([]);
            }}
            disabled={loading}
            allLabel="All Zonal Heads"
            noun="zonal heads"
          />
        </div> */}

        {/* Actions */}
        <div className="fb-actions">
          <button
            className="fb-apply"
            onClick={handleApply}
            disabled={!hasChanges}
          >
            Apply
          </button>
          <button className="fb-reset" onClick={handleReset}>
            Reset
          </button>
        </div>

        {/* Active chips */}
        {activeChips.length > 0 && (
          <div className="fb-chips">
            {activeChips.map(c => (
              <span key={c.key} className="fb-chip">
                {c.label}
                <button className="fb-chip-x" onClick={() => { c.remove(); }}>×</button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
