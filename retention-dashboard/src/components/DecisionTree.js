import React, { useState, useRef, useEffect } from 'react';
import { fmt, pctOf, pctOf2 } from '../utils';
import './DecisionTree.css';

function cleanReason(raw) {
  if (!raw) return 'Unknown';
  if (/passed all stages/i.test(raw)) return 'Passed All Stages';
  const flags = new Set();
  if (/NEW_DPD_POS_RULE/i.test(raw))               flags.add('DPD Delinquency');
  if (/CB_SCORE\s*<\s*550/i.test(raw))              flags.add('Credit Score < 550');
  if (/CB_SCORE\s*<\s*720/i.test(raw))              flags.add('Credit Score < 720');
  if (/loan_status_check/i.test(raw))                flags.add('Loan Status Check Failed');
  if (/Obligation\s*>\s*12000/i.test(raw))           flags.add('Obligation > ₹12,000');
  if (/Obligation\s*>\s*11500/i.test(raw))           flags.add('Obligation > ₹11,500');
  if (/Other_MFI_Balance\s*>\s*150000/i.test(raw))  flags.add('Other MFI Balance > ₹1.5L');
  if (/Other_MFI_Balance_TP\s*>\s*180000/i.test(raw)) flags.add('Other MFI Balance TP > ₹1.8L');
  if (/WRITEOFFAMOUNT_FINAL\s*>\s*4000/i.test(raw)) flags.add('Write-off Amount > ₹4,000');
  if (/Tenure\s*<\s*11/i.test(raw))                 flags.add('Tenure < 11 months');
  if (/spouse/i.test(raw))                           flags.add('Spouse Level Rejection');
  if (/MFI Retail Failed/i.test(raw))               flags.add('Retail MFI Check Failed');
  if (/Retail CB_SCORE/i.test(raw))                 flags.add('Retail Credit Score Failed');
  if (/Retail loan_status/i.test(raw))              flags.add('Retail Loan Status Failed');
  if (/Retail NEW_DPD/i.test(raw))                  flags.add('Retail DPD Check Failed');
  if (/Retail WRITEOFF/i.test(raw))                 flags.add('Retail Write-off Check Failed');
  if (flags.size === 0) {
    return raw.replace(/IGL\s+/gi,'').replace(/TOPUP\s+/gi,'').replace(/Retail\s+/gi,'')
      .replace(/Failed\s*:/gi,'·').replace(/Failed/gi,'').replace(/\|/g,'·')
      .replace(/\s{2,}/g,' ').replace(/_/g,' ').trim().slice(0, 80);
  }
  return [...flags].join(' · ');
}

function getRejectionGroups(data = {}) {
  return {
    internalRejectedReasons: data.internalRejectedReasons ?? data.internalRejections ?? [],
    internalEligibleReasons: data.internalEligibleReasons ?? data.externalRejections ?? [],
  };
}

function RejectionList({ items = [], color }) {
  const [expanded, setExpanded] = useState(false);
  if (!items.length) return <div style={{ padding: 12, fontSize: 13, color: '#94a3b8' }}>No rejection data available</div>;
  const maxCount = items[0]?.count || 1;
  const visible = expanded ? items : items.slice(0, 5);
  const toggleBtn = items.length > 5 && (
    <button onClick={() => setExpanded(e => !e)} style={{
      width: '100%', padding: '7px 0', marginBottom: 6,
      background: 'none', border: `1px dashed ${color}55`,
      borderRadius: 6, cursor: 'pointer',
      fontSize: 12, fontWeight: 600, color,
    }}>
      {expanded ? 'Show Less' : 'Show More'}
    </button>
  );
  return (
    <div>
      {toggleBtn}
      {visible.map((r, i) => (
        <div key={i} style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '10px 4px', borderBottom: '1px solid #f1f5f9',
          background: i % 2 === 0 ? '#fff' : '#fafbfc',
        }}>
          <span style={{ minWidth: 22, fontSize: 12, fontWeight: 700, color: '#cbd5e1', textAlign: 'center', flexShrink: 0 }}>
            {i + 1}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 500, color: '#1e293b', lineHeight: 1.45, marginBottom: 4 }}>
              {cleanReason(r.reason)}
            </div>
            <div style={{ height: 5, background: '#f1f5f9', borderRadius: 3, overflow: 'hidden' }}>
              <div style={{ width: `${(r.count / maxCount) * 100}%`, height: '100%', background: color, borderRadius: 3, opacity: 0.75 }} />
            </div>
          </div>
          <div style={{ flexShrink: 0, textAlign: 'right', minWidth: 90 }}>
            <div style={{ fontSize: 20, fontWeight: 800, color, fontVariantNumeric: 'tabular-nums', lineHeight: 1.15 }}>
              {r.pct.toFixed(1)}%
            </div>
            <div style={{ fontSize: 11, color: '#94a3b8', fontVariantNumeric: 'tabular-nums', marginTop: 1 }}>
              {r.count.toLocaleString()} cases
            </div>
          </div>
        </div>
      ))}
      {expanded && toggleBtn}
    </div>
  );
}

/* ── Connectors ───────────────────────────────────────────── */
function ForkConnector({ left = 30, right = 70, height = 50 }) {
  return (
    <svg className="connector-svg" style={{ height }} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none">
      <line x1="50" y1="0" x2={left} y2={height} stroke="#cbd5e1" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      <line x1="50" y1="0" x2={right} y2={height} stroke="#cbd5e1" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
function PentaConnector({ height = 40 }) {
  return (
    <svg className="connector-svg" style={{ height }} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none">
      {[10, 30, 50, 70, 90].map((x) => (
        <line key={x} x1="50" y1="0" x2={x} y2={height} stroke="#cbd5e1" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}

/* ── Tiles ────────────────────────────────────────────────── */
function TreeTile({ label, rawValue, pctValue, variant = '', onClick, showPct, onEnter, onLeave, title, toggleState }) {
  const primary   = showPct ? pctValue : rawValue;
  const secondary = showPct ? rawValue : pctValue;
  return (
    <div
      className={`tree-tile tree-tile--${variant}${onClick ? ' tree-tile--clickable' : ''}`}
      onClick={onClick}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      title={title}
    >
      <div className="tile-label">{label}</div>
      <div className="tile-value">{primary}</div>
      {secondary && <div className={`tile-sub${showPct ? '' : ' tile-pct'}`}>{secondary}</div>}
      {toggleState !== undefined && (
        <span className="tile-toggle" aria-hidden="true">{toggleState ? '▲' : '▼'}</span>
      )}
    </div>
  );
}

function LeafTile({ label, rawValue, pctValue, colorVariant, onClick, showPct, onEnter, onLeave }) {
  const primary   = showPct ? pctValue : rawValue;
  const secondary = showPct ? rawValue : pctValue;
  return (
    <div
      className={`leaf-tile leaf-tile--${colorVariant}`}
      onClick={onClick}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      style={onClick ? { cursor: 'pointer' } : {}}
    >
      <div className="leaf-label">{label}</div>
      <div className="leaf-value">{primary}</div>
      {secondary && <div className={`leaf-sub${showPct ? '' : ' leaf-pct'}`}>{secondary}</div>}
    </div>
  );
}

/* ── Leaf Row ─────────────────────────────────────────────── */
/* 5 leaves laid out as a 3-over-2 brick, in MIS report's own column order
   (Customer Dropout -> Pipeline -> BRE Rejected -> SNDB -> Disbursed):
   Dropout/Pipeline/BRE Rejection on top, SNDB/Disbursed offset below. */
function LeafRow({ prefix, data, parentOverride, showPct, onEnter, onLeave }) {
  const pipeline  = data[`${prefix}Pipeline`]  ?? 0;
  const bre       = data[`${prefix}BRE`]        ?? 0;
  const sndb      = data[`${prefix}SNDB`]       ?? 0;
  const dropout   = data[`${prefix}Dropout`]    ?? 0;
  const disbursed = data[`${prefix}Disbursed`]  ?? 0;
  const parent    = parentOverride !== undefined ? parentOverride : (data[prefix] ?? 0);
  return (
    <div className="leaf-tree">
      <div className="leaf-row-top">
        <LeafTile label="Dropout"       rawValue={fmt(dropout)}  pctValue={pctOf2(dropout,  parent)} colorVariant="purple" showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
        <LeafTile label="BRE Rejection" rawValue={fmt(bre)}      pctValue={pctOf2(bre,      parent)} colorVariant="red"    showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
        <LeafTile label="Disbursed"     rawValue={fmt(disbursed)} pctValue={pctOf2(disbursed, parent)} colorVariant="cyan"  showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
      </div>
      <MidRowConnector />
      <div className="leaf-row-bottom">
        <LeafTile label="Pipeline"  rawValue={fmt(pipeline)}  pctValue={pctOf2(pipeline,  parent)} colorVariant="amber" showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
        <LeafTile label="SNDB"      rawValue={fmt(sndb)}      pctValue={pctOf2(sndb,      parent)} colorVariant="amber" showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
      </div>
    </div>
  );
}

/* ── Actioned connector: H-shape from left-half (Actioned tile) to the 3 top
   leaf positions (Pipeline/SNDB/Dropout centers) plus 2 pass-through branch
   points (BRE Rejection/Disbursed seams) that continue via MidRowConnector ── */
function ActionedToLeavesConnector({ height = 32 }) {
  const from = 25;
  const mid  = height / 2;
  const topXs = [16.67, 50, 83.33];
  const passXs = [33.33, 66.67];
  return (
    <svg className="connector-svg" style={{ height }} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none">
      <line x1={from} y1="0"  x2={from}  y2={mid}    stroke="#cbd5e1" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      <line x1="16.67" y1={mid} x2="83.33" y2={mid}  stroke="#cbd5e1" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      {[...topXs, ...passXs].map(x => (
        <line key={x} x1={x} y1={mid} x2={x} y2={height} stroke="#cbd5e1" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}

/* Short connector bridging the top row's bottom edge to the offset bottom
   row's top edge, at the 2 seam x-positions (BRE Rejection / Disbursed). */
function MidRowConnector({ height = 16 }) {
  return (
    <svg className="connector-svg" style={{ height }} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none">
      {[33.33, 66.67].map(x => (
        <line key={x} x1={x} y1="0" x2={x} y2={height} stroke="#cbd5e1" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}

/* ── Actioned Section ─────────────────────────────────────── */
function ActionedSection({ prefix, data, innerRef, showPct, onEnter, onLeave }) {
  // The outcome breakdown (Dropout / BRE / Disbursed / Pipeline / SNDB) is
  // shown by default; clicking the Actioned tile collapses it.
  const [open, setOpen] = useState(true);
  const pipeline    = data[`${prefix}Pipeline`]  ?? 0;
  const bre         = data[`${prefix}BRE`]       ?? 0;
  const sndb        = data[`${prefix}SNDB`]      ?? 0;
  const dropout     = data[`${prefix}Dropout`]   ?? 0;
  const disbursed   = data[`${prefix}Disbursed`] ?? 0;
  const actioned    = pipeline + bre + sndb + dropout + disbursed;
  const customerCount = data[prefix] ?? 0;
  const notActioned = Math.max(0, customerCount - actioned);

  return (
    <div ref={innerRef} style={{ width: '100%' }}>
      <ForkConnector left={25} right={75} height={35} />
      <div className="actioned-row">
        <div className="actioned-half">
          <TreeTile
            label="Actioned"
            rawValue={fmt(actioned)}
            pctValue={pctOf(actioned, customerCount)}
            variant="blue"
            showPct={showPct}
            onClick={() => setOpen(o => !o)}
            toggleState={open}
            title={open ? 'Hide the outcome breakdown' : 'Show the outcome breakdown'}
            onEnter={onEnter}
            onLeave={onLeave}
          />
        </div>
        <div className="actioned-half">
          <TreeTile
            label="Not Actioned"
            rawValue={fmt(notActioned)}
            pctValue={pctOf(notActioned, customerCount)}
            variant="slate"
            showPct={showPct}
            onEnter={onEnter}
            onLeave={onLeave}
          />
        </div>
      </div>
      {open && (
        <>
          <ActionedToLeavesConnector height={32} />
          <LeafRow prefix={prefix} data={data} parentOverride={actioned} showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
        </>
      )}
    </div>
  );
}

/* ── Modals ───────────────────────────────────────────────── */
function RejectionModal({ onClose, data }) {
  const rejectionGroups = getRejectionGroups(data);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>x</button>
        <div className="modal-title">Rejection Analysis Top 10</div>
        <div className="modal-cols">
          <div className="modal-col">
            <div className="modal-col-title" style={{ color: '#3b82f6' }}>Internal Rejected</div>
            <RejectionList items={rejectionGroups.internalRejectedReasons} color="#2563eb" />
          </div>
          <div className="modal-divider" />
          <div className="modal-col">
            <div className="modal-col-title" style={{ color: '#8b5cf6' }}>Internal Eligible - External Checks Failed</div>
            <RejectionList items={rejectionGroups.internalEligibleReasons} color="#7c3aed" />
          </div>
        </div>
      </div>
    </div>
  );
}
function TotalBaseModal({ onClose, data }) {
  if (!data) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box modal-box--sm" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}>×</button>
        <div className="modal-title">🏢 Portfolio Base Breakdown</div>
        <div className="base-modal-grid">
          <div className="base-modal-card base-modal-card--green">
            <div className="base-modal-label">Active Base</div>
            <div className="base-modal-value">{fmt(data.activeBase)}</div>
            <div className="base-modal-note">Current Leads</div>
          </div>
          <div className="base-modal-card base-modal-card--red">
            <div className="base-modal-label">Inactive Base</div>
            <div className="base-modal-value">{fmt(data.inactiveBase)}</div>
            <div className="base-modal-note">Churned Customers</div>
          </div>
        </div>
        <div className="base-modal-total">
          <span>Total Combined Base</span>
          <span style={{ fontWeight: 800, fontSize: 16 }}>{fmt(data.totalBase)}</span>
        </div>
      </div>
    </div>
  );
}

/* ── Main Tree ────────────────────────────────────────────── */
function DecisionTree({ data, showPct = false }) {
  const [baseModal, setBaseModal] = useState(false);
  const [rejModal,  setRejModal]  = useState(false);
  const treeWrapperRef = useRef(null);
  const firstLeafRef   = useRef(null);
  const [solidH, setSolidH] = useState(0);
  const [totalH, setTotalH] = useState(0);
  const d = data;

  useEffect(() => {
    const wrapper = treeWrapperRef.current;
    const leaf    = firstLeafRef.current;
    if (!wrapper || !leaf) return;
    const measure = () => {
      const wRect = wrapper.getBoundingClientRect();
      const lRect = leaf.getBoundingClientRect();
      setSolidH(Math.max(0, lRect.top - wRect.top));
      setTotalH(wRect.height);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(wrapper);
    ro.observe(leaf);
    measure();
    return () => ro.disconnect();
  }, [d]);

  if (!d || !d.totalBase) {
    return (
      <div style={{ padding: '40px 20px', textAlign: 'center', color: '#64748b', background: '#f8fafc', borderRadius: 8, margin: '20px 0' }}>
        Loading Decision Tree metrics...
      </div>
    );
  }

  const onEnter = undefined;
  const onLeave = undefined;

  return (
    <>
      {baseModal && <TotalBaseModal  onClose={() => setBaseModal(false)} data={data} />}
      {rejModal  && <RejectionModal  onClose={() => setRejModal(false)}  data={data} />}

      <div className="bracket-wrapper">
        {/* Vertical bracket labels — heights driven by measured DOM */}
        <div className="bracket-labels" style={{ minHeight: totalH }}>
          <div className="bracket-solid" style={{ height: solidH }} />
          <div className="bracket-dashed" style={{ top: solidH, bottom: 0 }}>
            <div className="bracket-dashed-label">MTD</div>
          </div>
        </div>

        <div className="tree-wrapper" ref={treeWrapperRef}>
          {/* LEVEL 1 — Root */}
          <div className="tree-level">
            <div className="root-tile-wrap">
              <TreeTile
                label="Total Customer Base"
                rawValue={fmt(d.totalBase)}
                pctValue="100%"
                variant="root"
                showPct={showPct}
                onClick={() => setBaseModal(true)}
                onEnter={onEnter}
                onLeave={onLeave}
              />
            </div>
          </div>

          <ForkConnector left={30} right={70} height={50} />

          {/* LEVEL 2 — Two branches */}
          <div className="tree-branches">

            {/* LEFT: Preapproved */}
            <div className="tree-branch">
              <div className="mid-tile-wrap">
                <TreeTile
                  label="Preapproved"
                  rawValue={fmt(d.preapproved)}
                  pctValue={pctOf(d.preapproved, d.totalBase)}
                  variant="navy"
                  showPct={showPct}
                  onEnter={onEnter}
                  onLeave={onLeave}
                />
              </div>

              <ForkConnector left={30} right={70} height={45} />

              <div className="tree-col-pair">
                <div className="tree-col">
                  <div className="mid-tile-wrap">
                    <TreeTile
                      label="Active Customers"
                      rawValue={fmt(d.pActive)}
                      pctValue={pctOf(d.pActive, d.preapproved)}
                      variant="blue"
                      showPct={showPct}
                      onEnter={onEnter}
                      onLeave={onLeave}
                    />
                  </div>
                  <ActionedSection prefix="pActive" data={data} innerRef={firstLeafRef} showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
                </div>
                <div className="tree-col">
                  <div className="mid-tile-wrap">
                    <TreeTile
                      label="Inactive Customers"
                      rawValue={fmt(d.pInactive)}
                      pctValue={pctOf(d.pInactive, d.preapproved)}
                      variant="crimson"
                      showPct={showPct}
                      onEnter={onEnter}
                      onLeave={onLeave}
                    />
                  </div>
                  <ActionedSection prefix="pInactive" data={data} showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
                </div>
              </div>
            </div>

            {/* RIGHT: Not Preapproved */}
            <div className="tree-branch">
              <div className="np-tile-wrap" style={{ position: 'relative' }}>
                <TreeTile
                  label="Not Preapproved"
                  rawValue={fmt(d.notPreapproved)}
                  pctValue={pctOf(d.notPreapproved, d.totalBase)}
                  variant="amber"
                  showPct={showPct}
                  onEnter={onEnter}
                  onLeave={onLeave}
                />
                {/* Rejection Reasons side card — connected to the Not Preapproved tile */}
                <div className="rej-side-branch rej-side-branch--left">
                  <div className="rej-card" onClick={() => setRejModal(true)}>
                    <div className="rej-card-kicker">Analysis</div>
                    <div className="rej-card-title">Rejection Reasons</div>
                    <div className="rej-card-sub">Click to view Rejection reasons</div>
                  </div>
                  <div className="rej-connector-line" />
                </div>
              </div>

              <ForkConnector left={30} right={70} height={45} />

              <div className="tree-col-pair">
                <div className="tree-col">
                  <div className="mid-tile-wrap">
                    <TreeTile
                      label="Active Customers"
                      rawValue={fmt(d.npActive)}
                      pctValue={pctOf(d.npActive, d.notPreapproved)}
                      variant="blue"
                      showPct={showPct}
                      onEnter={onEnter}
                      onLeave={onLeave}
                    />
                  </div>
                  <ActionedSection prefix="npActive" data={data} showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
                </div>
                <div className="tree-col">
                  <div className="mid-tile-wrap">
                    <TreeTile
                      label="Inactive Customers"
                      rawValue={fmt(d.npInactive)}
                      pctValue={pctOf(d.npInactive, d.notPreapproved)}
                      variant="crimson"
                      showPct={showPct}
                      onEnter={onEnter}
                      onLeave={onLeave}
                    />
                  </div>
                  <ActionedSection prefix="npInactive" data={data} showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
                </div>
              </div>
            </div>

          </div>
        </div>
      </div>
    </>
  );
}

export default DecisionTree;
