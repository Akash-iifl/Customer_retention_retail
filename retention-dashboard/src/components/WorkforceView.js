import React, { useState, useEffect, useMemo } from 'react';
import './WorkforceView.css';
import { saveCache, loadCache } from '../localCache';

const authHeaders = () => {
  const token = localStorage.getItem('auth_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

/* ── Build tree from dynamic per-branch paths ───────────────────────
   Each row has: { path: [{label, role, eid, email}, ...], preapproved,
                   disbursed, active, notActioned, branch_id, branch_name, state }
   Levels that were empty in the SOP are simply absent from path, so no
   '-' placeholder nodes appear in the tree.
   Node keys are "Role::Name" to avoid collisions (same name, different role).
──────────────────────────────────────────────────────────────────── */
function buildTree(flat) {
  const root = { label: 'Organization', role: 'root', key: '__root__', children: {}, pre: 0, disb: 0, active: 0, na: 0, branches: [] };

  flat.forEach(row => {
    const path = row.path || [];

    let node = root;
    path.forEach(step => {
      const nodeKey = `${step.role}::${step.label}`;
      if (!node.children[nodeKey]) {
        node.children[nodeKey] = {
          key:      nodeKey,
          label:    step.label,
          role:     step.role,
          eid:      step.eid  || '',
          email:    step.email || '',
          children: {},
          pre: 0, disb: 0, active: 0, na: 0,
          branches: [],
        };
      }
      const child = node.children[nodeKey];
      if (!child.email && step.email) child.email = step.email;
      child.pre    += row.preapproved  || 0;
      child.disb   += row.disbursed    || 0;
      child.active += row.active       || 0;
      child.na     += row.notActioned  || 0;
      node = child;
    });

    // Leaf node gets the actual branch record
    node.branches.push({
      branch_id:   row.branch_id,
      branch_name: row.branch_name || row.branch_id,
      state:       row.state || '',
      pre:         row.preapproved || 0,
      disb:        row.disbursed   || 0,
      active:      row.active      || 0,
      na:          row.notActioned || 0,
    });

    root.pre    += row.preapproved || 0;
    root.disb   += row.disbursed   || 0;
    root.active += row.active      || 0;
    root.na     += row.notActioned || 0;
  });

  return root;
}

const ROLE_ICONS = {
  'Zonal COO':        '🏢',
  'Sr. State Head':   '⭐',
  'State Head':       '🗺️',
  'Regional Manager': '📍',
  'Cluster Manager':  '🏙️',
  'Branch Manager':   '👤',
};

/* ── Component ──────────────────────────────────────────────────── */
function loadValidCache() {
  const cached = loadCache('workforceSummary');
  // Discard old flat-format cache (pre-path migration) — check for 'path' field
  if (Array.isArray(cached) && cached.length && cached[0].path) return cached;
  return [];
}

export default function WorkforceView() {
  const [flatData, setFlatData] = useState(() => loadValidCache());
  const [loading,  setLoading]  = useState(true);

  // selectedPath: array of node keys (role::name) drilled into so far
  const [selectedPath, setSelectedPath] = useState([]);

  useEffect(() => {
    fetch('/api/v1/workforce-summary', { headers: authHeaders() })
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(data => {
        if (!Array.isArray(data) || !data.length) return;
        // Validate new format — each row must have a 'path' array
        if (!Object.prototype.hasOwnProperty.call(data[0], 'path')) {
          console.warn('[WorkforceView] old API format detected — restart the backend');
          return;
        }
        setFlatData(data);
        saveCache('workforceSummary', data);
      })
      .catch(err => console.error('[WorkforceView] fetch failed:', err))
      .finally(() => setLoading(false));
  }, []);

  const tree = useMemo(() => buildTree(flatData), [flatData]);

  if (loading) return <div className="wf-empty">Loading workforce data…</div>;
  if (!flatData.length) return <div className="wf-empty">No workforce data — restart the backend and reload</div>;

  const topLevelCount = Object.keys(tree.children).length;
  if (topLevelCount === 0) return <div className="wf-empty">Workforce hierarchy is empty — backend may need a restart</div>;

  /* Traverse the tree following selectedPath keys */
  const getNode = (pathKeys) => {
    let node = tree;
    for (const k of pathKeys) {
      if (!node.children[k]) return null;
      node = node.children[k];
    }
    return node;
  };

  /* Render one horizontal row of cards (children of the node at pathKeys) */
  const renderLevel = (pathKeys) => {
    const parent = getNode(pathKeys);
    if (!parent) return null;
    const children = Object.values(parent.children).sort((a, b) => b.pre - a.pre);
    if (children.length === 0) return null;

    const roleSet  = new Set(children.map(c => c.role));
    const roleLabel = roleSet.size === 1 ? [...roleSet][0] : 'Direct Reports';
    const icon      = roleSet.size === 1 ? (ROLE_ICONS[roleLabel] || '👥') : '👥';
    // Build a readable plural label
    const titleLabel = roleSet.size === 1
      ? `${icon} ${roleLabel}s`
      : `${icon} ${[...roleSet].join(' / ')}`;

    return (
      <div className="wf-level-section" key={pathKeys.join('|')}>
        <div className="wf-level-title">
          {titleLabel}
          {pathKeys.length > 0 && (
            <span className="wf-breadcrumb"> under {parent.label}</span>
          )}
        </div>
        <div className="wf-card-grid">
          {children.map(child => {
            const isSelected = selectedPath[pathKeys.length] === child.key;
            return (
              <div
                key={child.key}
                className={`wf-card ${isSelected ? 'wf-card--selected' : ''}`}
                onClick={() => {
                  const base = [...pathKeys, child.key];
                  if (isSelected) {
                    // deselect — collapse back to this level
                    setSelectedPath(pathKeys);
                  } else {
                    setSelectedPath(base);
                  }
                }}
              >
                <div className="wf-card-header">
                  <div className="wf-card-icon">{ROLE_ICONS[child.role] || '👥'}</div>
                  <div className="wf-card-info">
                    <div className="wf-card-name">{child.label}</div>
                    {child.eid  && <div className="wf-card-id">EID: {child.eid}</div>}
                    {child.email && <div className="wf-card-email">{child.email}</div>}
                  </div>
                </div>
                <div className="wf-card-metrics">
                  <div><span style={{color:'#4f46e5'}}>{child.pre.toLocaleString()}</span> Pre</div>
                  <div><span style={{color:'#16a34a'}}>{child.disb.toLocaleString()}</span> Disb</div>
                  <div><span style={{color:'#0891b2'}}>{child.active.toLocaleString()}</span> Active</div>
                  <div><span style={{color:'#dc2626'}}>{child.na.toLocaleString()}</span> Not Act</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  /* Render branch leaf cards when the deepest selected node has no children */
  const renderBranches = (pathKeys) => {
    const node = getNode(pathKeys);
    if (!node || !node.branches.length) return null;
    return (
      <div className="wf-level-section wf-branches-bg" key="branches">
        <div className="wf-level-title">
          🏠 Branches under {node.label}
        </div>
        <div className="wf-card-grid">
          {[...node.branches].sort((a, b) => b.pre - a.pre).map(b => (
            <div key={b.branch_id} className="wf-card wf-card-branch">
              <div className="wf-card-header">
                <div className="wf-card-icon">🏠</div>
                <div className="wf-card-info">
                  <div className="wf-card-name">{b.branch_name}</div>
                  <div className="wf-card-id">ID: {b.branch_id} · {b.state}</div>
                </div>
              </div>
              <div className="wf-card-metrics">
                <div><span style={{color:'#4f46e5'}}>{b.pre.toLocaleString()}</span> Pre</div>
                <div><span style={{color:'#16a34a'}}>{b.disb.toLocaleString()}</span> Disb</div>
                <div><span style={{color:'#0891b2'}}>{b.active.toLocaleString()}</span> Active</div>
                <div><span style={{color:'#dc2626'}}>{b.na.toLocaleString()}</span> Not Act</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  /* Build the list of level sections to render based on selectedPath */
  const sections = [];
  // Always show top level (COOs)
  sections.push(renderLevel([]));
  // For each step in selectedPath, show the children at that depth
  for (let depth = 1; depth <= selectedPath.length; depth++) {
    const pathSoFar = selectedPath.slice(0, depth);
    const node = getNode(pathSoFar);
    if (!node) break;
    const hasChildren = Object.keys(node.children).length > 0;
    if (hasChildren) {
      sections.push(renderLevel(pathSoFar));
    } else {
      // Leaf: show branches
      sections.push(renderBranches(pathSoFar));
    }
  }

  return (
    <div className="wf-wrap">
      <div className="wf-summary-pills">
        <span className="wf-pill wf-pill--total">Organisation Totals</span>
        <span className="wf-pill" style={{background:'#e0e7ff', color:'#3730a3'}}>● {tree.pre.toLocaleString()} Preapproved</span>
        <span className="wf-pill" style={{background:'#dcfce7', color:'#166534'}}>● {tree.disb.toLocaleString()} Disbursed</span>
        <span className="wf-pill" style={{background:'#ecfeff', color:'#0e7490'}}>● {tree.active.toLocaleString()} Active</span>
        <span className="wf-pill" style={{background:'#fee2e2', color:'#991b1b'}}>● {tree.na.toLocaleString()} Not Actioned</span>
      </div>

      {selectedPath.length > 0 && (
        <button className="wf-reset-btn" onClick={() => setSelectedPath([])}>
          ← Reset to Zonal COOs
        </button>
      )}

      <div className="wf-hierarchy-container">
        {sections}
      </div>
    </div>
  );
}
