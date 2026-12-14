import React, { useState, useCallback, useRef, useLayoutEffect } from 'react';
import DecisionTree from './DecisionTree';
import DisbursementSection from './DisbursementSection';
import PreviousMonthDisbursementSection from './PreviousMonthDisbursementSection';
import AISummaryButton from './AISummaryButton';
import { fmt, pctOf } from '../utils';
import './Tab1.css';
import { authHeaders } from '../auth';

function DownloadMasterButton({ filters = {} }) {
  const [busy, setBusy] = useState(false);

  const handleDownload = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const params = new URLSearchParams();
      const states = filters.state;
      if (states && states.length > 0 && !states.includes('All States')) {
        params.set('state', states.join(','));
      }
      const branch = filters.branchId;
      if (branch && branch !== 'All Branches') {
        params.set('branch_id', branch);
      }
      if (filters.zonalHead) {
        params.set('zonal_head', filters.zonalHead);
      }
      const qs = params.toString();
      const endpoint = `/api/export/decision-tree${qs ? `?${qs}` : ''}`;
      const res = await fetch(endpoint, { headers: authHeaders() });
      if (!res.ok) { alert(`Export failed (${res.status})`); return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Decision_Tree_Summary_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setBusy(false);
    }
  }, [busy, filters]);

  return (
    <button
      onClick={handleDownload}
      disabled={busy}
      className="t1-btn"
    >
      {busy ? 'Preparing...' : '⬇ Download Summary'}
    </button>
  );
}

function DownloadPreapprovedListButton() {
  const [busy, setBusy] = useState(false);

  const handleDownload = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch('/api/export/preapproved-list', { headers: authHeaders() });
      if (!res.ok) { alert(`Export failed (${res.status})`); return; }
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="?([^";]+)"?/);
      const filename = match ? match[1] : `Preapproved_List_${new Date().toISOString().slice(0, 10)}.csv`;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setBusy(false);
    }
  }, [busy]);

  return (
    <button
      onClick={handleDownload}
      disabled={busy}
      className="t1-btn"
    >
      {busy ? 'Preparing...' : '⬇ Download Preapproved List'}
    </button>
  );
}

function SectionHeader({ title, subtitle }) {
  return (
    <div className="section-header">
      <div className="section-title">{title}</div>
      {subtitle && <div className="section-sub">{subtitle}</div>}
    </div>
  );
}

function SplitBarCard({ title, total, totalLabel, parts }) {
  const sum = parts.reduce((a, p) => a + p.value, 0) || 1;
  return (
    <div className="split-card">
      <div className="split-card-title">{title}</div>
      <div className="split-card-total">{fmt(total)}</div>
      <div className="split-card-total-label">{totalLabel}</div>
      <div className="split-bar" role="img" aria-label={parts.map(p => `${p.label} ${fmt(p.value)}`).join(', ')}>
        {parts.map(p => (
          <div key={p.label} className="split-bar-seg" style={{ width: `${(p.value / sum) * 100}%`, background: p.color }} />
        ))}
      </div>
      <div className="split-legend">
        {parts.map(p => (
          <div key={p.label} className="split-legend-row">
            <span className="split-dot" style={{ background: p.color }} />
            <span className="split-legend-label">{p.label}</span>
            <span className="split-legend-value">{fmt(p.value)}</span>
            <span className="split-legend-pct">{pctOf(p.value, total)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ActionFunnel({ data }) {
  if (!data) return null;
  const notActioned = (data.pActiveNotActioned || 0) + (data.pInactiveNotActioned || 0);
  const actioned    = (data.preapproved || 0) - notActioned;
  return (
    <SplitBarCard
      title="Preapproved Action Funnel"
      total={data.preapproved || 0}
      totalLabel="Pre-approved"
      parts={[
        { label: 'Actioned',     value: actioned,    color: 'var(--c-active)' },
        { label: 'Not Actioned', value: notActioned, color: '#334155' },
      ]}
    />
  );
}

function PortfolioFunnel({ data }) {
  if (!data) return null;
  return (
    <SplitBarCard
      title="Preapproved Active and Inactive Funnel"
      total={data.preapproved || 0}
      totalLabel="Pre-approved Pool"
      parts={[
        { label: 'Active Preapproved',   value: data.pActive || 0,   color: 'var(--c-active)' },
        { label: 'Inactive Preapproved', value: data.pInactive || 0, color: '#a7c4e6' },
      ]}
    />
  );
}

function CustomerBaseDeepDive({ data }) {
  const d = data;
  return (
    <div className="acb-wrap">
      <div className="acb-hero">
        <div className="acb-kicker">Total Customer Base</div>
        <div className="acb-big-num">{fmt(d.totalBase)}</div>
        <div className="acb-sub">
          This figure represents the complete audited portfolio base, consisting of{' '}
          <strong>{fmt(d.activeBase)}</strong> Active leads and{' '}
          <strong>{fmt(d.inactiveBase)}</strong> Inactive leads.
        </div>
      </div>
      <div className="acb-right">
        <div className="acb-mini-grid">
          <div className="acb-mini">
            <div className="acb-mini-label">Active Portfolio</div>
            <div className="acb-mini-value" style={{ color: 'var(--c-active)' }}>{fmt(d.activeBase)}</div>
          </div>
          <div className="acb-mini">
            <div className="acb-mini-label">Inactive Portfolio</div>
            <div className="acb-mini-value" style={{ color: '#ef6b6b' }}>{fmt(d.inactiveBase)}</div>
          </div>
        </div>
        <p className="acb-caption">
          Note: Closed customer base stands at {fmt(d.pInactive + d.npInactive)}
        </p>
      </div>
    </div>
  );
}

// function RetentionKPIStrip({ data }) {
//   const na = 'N/A';
//   const kpis = [
//     {
//       label: 'Active Retention Rate',
//       value: data?.kpiRetentionRate != null ? `${data.kpiRetentionRate}%` : na,
//       sub:   'LoanCycle > 1 / Total Clients',
//       color: '#10b981',
//       icon:  '',
//     },
//     {
//       label: 'Portfolio at Risk (PAR)',
//       value: data?.kpiPortfolioAtRisk != null ? `${data.kpiPortfolioAtRisk}%` : na,
//       sub:   'DPD > 30 / Total Outstanding',
//       color: '#ef4444',
//       icon:  '',
//     },
//     {
//       label: 'Renewal Conversion Rate',
//       value: data?.kpiRenewalConversion != null ? `${data.kpiRenewalConversion}%` : na,
//       sub:   'Final Pre-approved / Eligible',
//       color: '#4f46e5',
//       icon:  '',
//     },
//     {
//       label: 'Avg Loan Cycle',
//       value: data?.kpiAvgLoanCycle != null ? data.kpiAvgLoanCycle : na,
//       sub:   'Mean LoanCycle across Active',
//       color: '#f59e0b',
//       icon:  '',
//     },
//   ];

//   return (
//     <div style={{
//       display: 'grid',
//       gridTemplateColumns: 'repeat(4, 1fr)',
//       gap: 16,
//       margin: '16px 0',
//     }}>
//       {kpis.map((k, i) => (
//         <div key={i} style={{
//           background: '#fff',
//           borderRadius: 12,
//           padding: '16px 20px',
//           boxShadow: '0 1px 4px rgba(0,0,0,0.07)',
//           borderTop: `4px solid ${k.color}`,
//           display: 'flex',
//           flexDirection: 'column',
//           gap: 4,
//         }}>
//           <div style={{ fontSize: 11, fontWeight: 600, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
//             {k.label}
//           </div>
//           <div style={{ fontSize: 28, fontWeight: 800, color: k.color, lineHeight: 1.1 }}>
//             {k.icon} {k.value}
//           </div>
//           <div style={{ fontSize: 11, color: '#94a3b8' }}>{k.sub}</div>
//         </div>
//       ))}
//     </div>
//   );
// }

// ── Pre-approved Horizontal Decision Tree ─────────────────────────────────

// For sub-type names like "Elite-IGL_Renewal" → "IGL Renewal"
function cleanLabel(raw) {
  return raw.replace(/^Elite-/i, '').replace(/_/g, ' ').trim();
}
// For category names like "Elite-Preapproved" → "Elite Preapproved"
function cleanCatLabel(raw) {
  return raw.replace(/-/g, ' ').replace(/_/g, ' ').trim();
}

const HTREE_ACTIONS = [
  { key: 'disbursed',    label: 'Disbursed',    cls: 'cyan'  },
  { key: 'bre_rejected', label: 'BRE Rejected', cls: 'red'   },
  { key: 'sndb',         label: 'SNDB',         cls: 'amber' },
  { key: 'not_actioned', label: 'Not Actioned', cls: 'slate' },
];

function HLeafCard({ nodeKey, label, value, total, cls, setRef, showPct, onEnter, onLeave }) {
  const pct = total ? ((value / total) * 100).toFixed(2) : '0.00';
  const primary   = showPct ? `${pct}%` : fmt(value);
  const secondary = showPct ? fmt(value) : `${pct}%`;
  return (
    <div
      ref={setRef(nodeKey)}
      className={`leaf-tile leaf-tile--${cls}`}
      style={{ width: 118, textAlign: 'center' }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <div className="leaf-label">{label}</div>
      <div className="leaf-value">{primary}</div>
      <div className={`leaf-sub${showPct ? '' : ' leaf-pct'}`}>{secondary}</div>
    </div>
  );
}

function HSubTypeCard({ nodeKey, label, count, catCount, actionData, isExpanded, onToggle, setRef, showPct, onEnter, onLeave }) {
  const hasActions = actionData && 'disbursed' in actionData;
  const actualCount = actionData?.count ?? count;
  const pct = catCount ? ((actualCount / catCount) * 100).toFixed(1) : '0.0';
  return (
    <div style={{ display: 'flex', alignItems: 'center' }}>
      <div
        ref={setRef(nodeKey)}
        onClick={hasActions ? () => onToggle(nodeKey) : undefined}
        className="tree-tile"
        style={{ width: 128, flexShrink: 0, cursor: hasActions ? 'pointer' : 'default' }}
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
      >
        <div className="tile-label">{label}</div>
        <div className="tile-value" style={{ fontSize: 16 }}>{showPct ? `${pct}%` : fmt(actualCount)}</div>
        <div className={`tile-sub${showPct ? '' : ' tile-pct'}`} style={{ fontSize: 11 }}>{showPct ? fmt(actualCount) : `${pct}%`}</div>
        <div style={{
          marginTop: 6, display: 'inline-block',
          fontSize: 9, fontWeight: 700, letterSpacing: '0.04em',
          background: !hasActions ? '#f8fafc' : isExpanded ? 'var(--brand-light)' : '#f1f5f9',
          color: !hasActions ? '#cbd5e1' : isExpanded ? 'var(--brand)' : '#64748b',
          borderRadius: 4, padding: '2px 7px',
        }}>
          {hasActions ? (isExpanded ? '▲ Collapse' : '▼ Expand') : 'DB loading…'}
        </div>
      </div>
      {isExpanded && hasActions && (
        <>
          <div style={{ width: 44, flexShrink: 0 }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {HTREE_ACTIONS.map(({ key, label: al, cls }) => (
              <HLeafCard
                key={key}
                nodeKey={`${nodeKey}-leaf-${key}`}
                label={al}
                value={actionData[key] || 0}
                total={actualCount}
                cls={cls}
                setRef={setRef}
                showPct={showPct}
                onEnter={onEnter}
                onLeave={onLeave}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function HCategoryGroup({ catKey, catLabel, catCount, catVariant, eligs, actionData, expanded, onToggle, setRef, showPct, onEnter, onLeave, segCount }) {
  const eligEntries   = Object.entries(eligs).sort((a, b) => b[1] - a[1]);
  const isCatExpanded = !!expanded[catKey];
  const pct = segCount ? ((catCount / segCount) * 100).toFixed(1) : '0.0';
  return (
    <div style={{ display: 'flex', alignItems: 'center' }}>
      <div
        ref={setRef(catKey)}
        onClick={() => onToggle(catKey)}
        className={`tree-tile tree-tile--${catVariant}`}
        style={{ width: 150, flexShrink: 0, cursor: 'pointer' }}
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
      >
        <div className="tile-label">{cleanCatLabel(catLabel)}</div>
        <div className="tile-value" style={{ fontSize: 18 }}>{showPct ? `${pct}%` : fmt(catCount)}</div>
        <div className={`tile-sub${showPct ? '' : ' tile-pct'}`} style={{ fontSize: 11 }}>{showPct ? fmt(catCount) : `${pct}%`}</div>
        <div style={{
          marginTop: 6, display: 'inline-block',
          fontSize: 9, fontWeight: 700, letterSpacing: '0.04em',
          background: isCatExpanded ? 'var(--brand-light)' : '#f1f5f9',
          color: isCatExpanded ? 'var(--brand)' : '#64748b',
          borderRadius: 4, padding: '2px 7px',
        }}>
          {isCatExpanded ? '▲ Collapse' : '▼ Expand'}
        </div>
      </div>

      {isCatExpanded && (
        <>
          <div style={{ width: 48, flexShrink: 0 }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
            {eligEntries.map(([elig, count]) => {
              const subKey = `${catKey}-sub-${elig}`;
              return (
                <HSubTypeCard
                  key={elig}
                  nodeKey={subKey}
                  label={cleanLabel(elig)}
                  count={count}
                  catCount={catCount}
                  actionData={actionData?.[elig]}
                  isExpanded={!!expanded[subKey]}
                  onToggle={onToggle}
                  setRef={setRef}
                  showPct={showPct}
                  onEnter={onEnter}
                  onLeave={onLeave}
                />
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function HSegmentGroup({ segKey, segLabel, segCount, totalPool, catData, catActionData, catVariants, expanded, onToggle, setRef, showPct, onEnter, onLeave }) {
  const tileVariant = segKey === 'act' ? 'blue' : 'crimson';
  const pct = totalPool ? ((segCount / totalPool) * 100).toFixed(1) : '0.0';
  const catEntries  = Object.entries(catData || {}).sort((a, b) => {
    const sumV = o => Object.values(o).reduce((s, v) => s + (typeof v === 'number' ? v : 0), 0);
    return sumV(b[1]) - sumV(a[1]);
  });
  return (
    <div style={{ display: 'flex', alignItems: 'center' }}>
      <div
        ref={setRef(`seg-${segKey}`)}
        className={`tree-tile tree-tile--${tileVariant}`}
        style={{ width: 150, flexShrink: 0 }}
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
      >
        <div className="tile-label">{cleanCatLabel(segLabel)}</div>
        <div className="tile-value" style={{ fontSize: 22 }}>{showPct ? `${pct}%` : fmt(segCount)}</div>
        <div className={`tile-sub${showPct ? '' : ' tile-pct'}`}>{showPct ? fmt(segCount) : `${pct}% of pool`}</div>
      </div>
      <div style={{ width: 48, flexShrink: 0 }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20, alignItems: 'flex-start' }}>
        {catEntries.map(([cat, eligs], i) => {
          const catKey   = `${segKey}-cat-${cat}`;
          const catTotal = Object.values(eligs).reduce((s, v) => s + (typeof v === 'number' ? v : 0), 0);
          return (
            <HCategoryGroup
              key={cat}
              catKey={catKey}
              catLabel={cat}
              catCount={catTotal}
              segCount={segCount}
              catVariant={catVariants[i % catVariants.length]}
              eligs={eligs}
              actionData={catActionData?.[cat]}
              expanded={expanded}
              onToggle={onToggle}
              setRef={setRef}
              showPct={showPct}
              onEnter={onEnter}
              onLeave={onLeave}
            />
          );
        })}
      </div>
    </div>
  );
}

function PreapprovedHTree({ preapproved, pActive, pInactive, activeCategoryEligibility, inactiveCategoryEligibility, activeCatEligBreakdown, inactiveCatEligBreakdown, showPct = false }) {
  const [expanded, setExpanded] = useState({});
  const containerRef = useRef(null);
  const contentRef   = useRef(null);
  const svgRef       = useRef(null);
  const nodeRefs     = useRef({});

  const setNodeRef = useCallback((key) => (el) => {
    if (el) nodeRefs.current[key] = el;
  }, []);

  // Accordion: only one category open at a time per segment; one sub-type per category
  const toggle = useCallback((key) => setExpanded(prev => {
    const next = { ...prev };
    const opening = !prev[key];
    if (opening) {
      if (key.includes('-sub-')) {
        // Close siblings under the same category
        const catPrefix = key.slice(0, key.indexOf('-sub-'));
        Object.keys(next).forEach(k => {
          if (k.startsWith(catPrefix + '-sub-') && k !== key) next[k] = false;
        });
      } else if (key.startsWith('act-cat-')) {
        // Close other active categories
        Object.keys(next).forEach(k => {
          if (k.startsWith('act-cat-') && !k.includes('-sub-') && k !== key) next[k] = false;
        });
      } else if (key.startsWith('inact-cat-')) {
        // Close other inactive categories
        Object.keys(next).forEach(k => {
          if (k.startsWith('inact-cat-') && !k.includes('-sub-') && k !== key) next[k] = false;
        });
      }
    }
    next[key] = opening;
    return next;
  }), []);

  // Imperatively draw SVG connector paths — size SVG to content div to avoid phantom scroll
  const drawLines = useCallback(() => {
    const container = containerRef.current;
    const content   = contentRef.current;
    const svg       = svgRef.current;
    if (!container || !content || !svg) return;

    // Size SVG to match actual content (same as what creates the scroll area — no extra scroll)
    svg.setAttribute('width',  content.offsetWidth);
    svg.setAttribute('height', content.offsetHeight);
    svg.style.left = content.offsetLeft + 'px';
    svg.style.top  = content.offsetTop  + 'px';

    // Positions are relative to the content div top-left (scroll-cancels in getBCR diff)
    const cr = content.getBoundingClientRect();
    const get = (key) => {
      const el = nodeRefs.current[key];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        cy: r.top    - cr.top,
        l:  r.left   - cr.left,
        r:  r.right  - cr.left,
      };
    };

    const NS = 'http://www.w3.org/2000/svg';
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const addPath = (d, color) => {
      const el = document.createElementNS(NS, 'path');
      el.setAttribute('d',               d);
      el.setAttribute('fill',            'none');
      el.setAttribute('stroke',          color);
      el.setAttribute('stroke-width',    '2');
      el.setAttribute('stroke-opacity',  '0.65');
      el.setAttribute('stroke-linecap',  'round');
      svg.appendChild(el);
    };

    // Smooth Bezier curve from parent right-centre → child left-centre
    const bezier = (x1, y1, x2, y2) => {
      const mx = (x1 + x2) / 2;
      return `M ${x1} ${y1} C ${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`;
    };

    const line = (fk, tk, color) => {
      const f = get(fk), t = get(tk);
      if (f && t) addPath(bezier(f.r, f.cy, t.l, t.cy), color);
    };

    line('pool', 'seg-act',   '#6b9bd1');
    line('pool', 'seg-inact', '#6b9bd1');

    Object.keys(activeCategoryEligibility   || {}).forEach(cat => line('seg-act',   `act-cat-${cat}`,   '#6b9bd1'));
    Object.keys(inactiveCategoryEligibility || {}).forEach(cat => line('seg-inact', `inact-cat-${cat}`, '#e5677a'));

    Object.entries(activeCategoryEligibility || {}).forEach(([cat, eligs]) => {
      const catKey = `act-cat-${cat}`;
      if (!expanded[catKey]) return;
      Object.keys(eligs).forEach(e => line(catKey, `${catKey}-sub-${e}`, '#94a3b8'));
    });
    Object.entries(inactiveCategoryEligibility || {}).forEach(([cat, eligs]) => {
      const catKey = `inact-cat-${cat}`;
      if (!expanded[catKey]) return;
      Object.keys(eligs).forEach(e => line(catKey, `${catKey}-sub-${e}`, '#94a3b8'));
    });

    const drawLeafLines = (catKey, elig, ad) => {
      const sk = `${catKey}-sub-${elig}`;
      if (!expanded[sk] || !ad || !('disbursed' in ad)) return;
      HTREE_ACTIONS.forEach(({ key }) => line(sk, `${sk}-leaf-${key}`, '#cbd5e1'));
    };
    Object.entries(activeCategoryEligibility || {}).forEach(([cat, eligs]) => {
      if (!expanded[`act-cat-${cat}`]) return;
      Object.keys(eligs).forEach(e => drawLeafLines(`act-cat-${cat}`, e, activeCatEligBreakdown?.[cat]?.[e]));
    });
    Object.entries(inactiveCategoryEligibility || {}).forEach(([cat, eligs]) => {
      if (!expanded[`inact-cat-${cat}`]) return;
      Object.keys(eligs).forEach(e => drawLeafLines(`inact-cat-${cat}`, e, inactiveCatEligBreakdown?.[cat]?.[e]));
    });
  }, [expanded, activeCategoryEligibility, inactiveCategoryEligibility, activeCatEligBreakdown, inactiveCatEligBreakdown]);

  useLayoutEffect(() => {
    drawLines();
    const container = containerRef.current;
    if (!container) return;
    container.addEventListener('scroll', drawLines);

    // Redraw when container size changes (resize / zoom).
    // Wrap in rAF to prevent "ResizeObserver loop" errors — the SVG dimension
    // update in drawLines can itself trigger a resize notification synchronously.
    let rafId;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(drawLines);
    });
    ro.observe(container);

    return () => {
      container.removeEventListener('scroll', drawLines);
      ro.disconnect();
      cancelAnimationFrame(rafId);
    };
  }, [drawLines]);

  const hasActive   = Object.keys(activeCategoryEligibility   || {}).length > 0;
  const hasInactive = Object.keys(inactiveCategoryEligibility || {}).length > 0;
  if (!hasActive && !hasInactive) return null;

  return (
    <div style={{ marginTop: 20, background: '#fff', borderRadius: 14, padding: '28px 24px', border: '1px solid var(--border)', boxShadow: '0 1px 4px rgba(15,23,42,0.06)' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
        <div>
          <div className="tile-label">Pre-approved</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#0f172a' }}>Category Breakdown</div>
        </div>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 26, fontWeight: 800, color: '#0f172a', lineHeight: 1 }}>{fmt(preapproved || 0)}</div>
          <div style={{ fontSize: 10, color: '#64748b', fontWeight: 600, marginTop: 2 }}>Total Pre-approved</div>
        </div>
      </div>

      {/* Tree — SVG overlaid imperatively, no state */}
      <div ref={containerRef} style={{ position: 'relative', overflowX: 'auto', display: 'flex', justifyContent: 'center' }}>
        <svg ref={svgRef} style={{ position: 'absolute', pointerEvents: 'none' }} />

        <div ref={contentRef} style={{ display: 'inline-flex', alignItems: 'center', padding: '20px 20px', gap: 0 }}>
          {/* Level 1 — Pool */}
          <div
            ref={setNodeRef('pool')}
            className="tree-tile tree-tile--root"
            style={{ width: 160, flexShrink: 0 }}
          >
            <div className="tile-label">Pre-approved</div>
            <div className="tile-value">{fmt(preapproved || 0)}</div>
          </div>

          <div style={{ width: 58, flexShrink: 0 }} />

          {/* Level 2 — Active + Inactive stacked */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 52, alignItems: 'flex-start' }}>
            <HSegmentGroup
              segKey="act"
              segLabel="Active Preapproved"
              segCount={pActive || 0}
              totalPool={preapproved || 0}
              catData={activeCategoryEligibility}
              catActionData={activeCatEligBreakdown}
              catVariants={['navy', 'amber']}
              expanded={expanded}
              onToggle={toggle}
              setRef={setNodeRef}
              showPct={showPct}
            />
            <HSegmentGroup
              segKey="inact"
              segLabel="Inactive Preapproved"
              segCount={pInactive || 0}
              totalPool={preapproved || 0}
              catData={inactiveCategoryEligibility}
              catActionData={inactiveCatEligBreakdown}
              catVariants={['crimson', 'amber']}
              expanded={expanded}
              onToggle={toggle}
              setRef={setNodeRef}
              showPct={showPct}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

const SPOTLIGHT_KEY = 'crd_spotlight_pct_toggle_seen';

function Tab1({ data, loading, error, filters = {}, prevMonthDisbursement }) {
  const [showPct, setShowPct] = useState(false);
  const [spotlightDone, setSpotlightDone] = useState(
    () => !!localStorage.getItem(SPOTLIGHT_KEY)
  );

  function dismissSpotlight() {
    localStorage.setItem(SPOTLIGHT_KEY, '1');
    setSpotlightDone(true);
  }

  if (loading && !data) {
    return <div style={{ padding: 40, textAlign: 'center', color: '#64748b' }}>Loading data...</div>;
  }
  if (error && !data) {
    return <div style={{ padding: 40, textAlign: 'center', color: '#dc2626' }}>Error: {error}</div>;
  }

  return (
    <div style={{ position: 'relative', opacity: loading ? 0.5 : 1, pointerEvents: loading ? 'none' : 'auto', transition: 'opacity 0.2s' }}>
      {error && (
        <div style={{ padding: '8px 16px', background: '#fef2f2', color: '#dc2626', borderRadius: 8, marginBottom: 16, fontSize: 13 }}>
          API unavailable — showing fallback data. ({error})
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 8 }}>
        <SectionHeader
          title="Retail Portfolio Churn Tracking"
          subtitle="Strategy Overview: Retail"
        />
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <DownloadMasterButton filters={filters} />
          <DownloadPreapprovedListButton />
          {/* Toggle: # / % with first-time spotlight */}
          <div style={{ position: 'relative' }}>
            {/* Spotlight popover — shown only on first visit */}
            {!spotlightDone && (
              <div style={{
                position: 'absolute', top: 'calc(100% + 12px)', right: 0,
                width: 230, background: '#fff', color: '#1e293b',
                borderRadius: 12, padding: '14px 16px',
                boxShadow: '0 8px 24px rgba(47,111,181,0.18), 0 2px 8px rgba(0,0,0,0.08)',
                border: '1px solid rgba(47,111,181,0.25)',
                zIndex: 999,
                animation: 'fadeInDown 0.25s ease',
              }}>
                {/* Arrow pointing up */}
                <div style={{
                  position: 'absolute', top: -7, right: 18,
                  width: 14, height: 14,
                  background: '#fff',
                  border: '1px solid rgba(47,111,181,0.25)',
                  borderBottom: 'none', borderRight: 'none',
                  transform: 'rotate(45deg)',
                  borderRadius: 2,
                }} />
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6, color: 'var(--brand)' }}>
                  <span>💡</span> Switch view
                </div>
                <div style={{ fontSize: 12, color: '#64748b', lineHeight: 1.6, marginBottom: 12 }}>
                  Toggle between <strong style={{ color: '#0f172a' }}>counts (#)</strong> and <strong style={{ color: '#0f172a' }}>percentages (%)</strong> across the entire decision tree.
                </div>
                <button
                  onClick={dismissSpotlight}
                  style={{
                    width: '100%', padding: '6px 0', fontSize: 12, fontWeight: 600,
                    background: 'var(--brand)', color: '#fff', border: 'none',
                    borderRadius: 7, cursor: 'pointer',
                  }}
                >
                  Got it
                </button>
              </div>
            )}

            <div style={{
              display: 'flex', alignItems: 'center',
              background: '#fff', borderRadius: 20,
              padding: '3px 4px', gap: 2,
              border: spotlightDone ? '1px solid #d5dde8' : '2px solid var(--brand)',
              boxShadow: spotlightDone ? 'none' : '0 0 0 3px rgba(47,111,181,0.15)',
              transition: 'all 0.3s',
            }}>
              <button
                onClick={() => setShowPct(false)}
                style={{
                  padding: '4px 12px', fontSize: 12, fontWeight: 600,
                  borderRadius: 16, border: 'none', cursor: 'pointer',
                  background: !showPct ? 'var(--brand)' : 'transparent',
                  color: !showPct ? '#fff' : '#64748b',
                  transition: 'all 0.15s',
                }}
              >#</button>
              <button
                onClick={() => { setShowPct(true); dismissSpotlight(); }}
                style={{
                  padding: '4px 12px', fontSize: 12, fontWeight: 600,
                  borderRadius: 16, border: 'none', cursor: 'pointer',
                  background: showPct ? 'var(--brand)' : 'transparent',
                  color: showPct ? '#fff' : '#64748b',
                  transition: 'all 0.15s',
                }}
              >%</button>
            </div>
          </div>
          <AISummaryButton tab="overview" data={data} />
        </div>
      </div>

      <DecisionTree data={data} showPct={showPct} />

      <hr className="divider" />

      <SectionHeader title="Preapproved" subtitle="Disbursement action breakdown and portfolio preapproval depth" />
      <div className="split-card-grid">
        <PortfolioFunnel data={data} />
        <ActionFunnel data={data} />
      </div>
      <PreapprovedHTree
        preapproved={data?.preapproved}
        pActive={data?.pActive}
        pInactive={data?.pInactive}
        activeCategoryEligibility={data?.activeCategoryEligibility}
        inactiveCategoryEligibility={data?.inactiveCategoryEligibility}
        activeCatEligBreakdown={data?.activeCatEligBreakdown}
        inactiveCatEligBreakdown={data?.inactiveCatEligBreakdown}
        showPct={showPct}
      />

      <hr className="divider" />

      <SectionHeader title="Retail Disbursement Status" subtitle="Breakdown of disbursed customers by source classification" />
      <DisbursementSection data={data} filters={filters} />

      {prevMonthDisbursement && (
        <>
          <div style={{ marginTop: 32 }} />
          <SectionHeader title="Retail Disbursement Status (Previous Month Pre-approved)" subtitle="Not Part of Preapproved customers, reclassified against last month's preapproved list" />
          <PreviousMonthDisbursementSection data={prevMonthDisbursement} />
        </>
      )}

      <hr className="divider" />

      <SectionHeader title="Customer Base Segmentation Breakdown" />
      <CustomerBaseDeepDive data={data} />

    </div>
  );
}

export default Tab1;
