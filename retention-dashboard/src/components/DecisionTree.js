import React, { useState, useRef, useEffect } from 'react';
import { fmt, pctOf, pctOf2 } from '../utils';
import './DecisionTree.css';

function ForkConnector({ left = 30, right = 70, height = 50 }) {
  return (
    <svg className="connector-svg" style={{ height }} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none">
      <line x1="50" y1="0" x2={left} y2={height} stroke="#cbd5e1" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      <line x1="50" y1="0" x2={right} y2={height} stroke="#cbd5e1" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
/* One parent fanning out to three children at 1/6, 1/2 and 5/6 of the width. */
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

/* ── Outcome leaves ───────────────────────────────────────── */
/* Under each Preapproved / Not Preapproved tile:
     Actioned      = Disbursed + Logged In
       Disbursed   - loan account in the disbursement table's Old Loan AccountID (wins)
       Logged In   - loan account in the loan pipeline's account_number
     Not Actioned  = Not Logged In (the rest)
   The buckets never overlap and add up to the tile. Each % is of its parent. */
function OutcomeLeaves({ pool = {}, innerRef, showPct, onEnter, onLeave }) {
  const total       = pool.count ?? 0;
  const disbursed   = pool.disbursed ?? 0;
  const loggedIn    = pool.logged_in ?? 0;
  const notLoggedIn = pool.not_logged_in ?? 0;
  const actioned    = disbursed + loggedIn;
  const leaf = (label, value, parent, colorVariant) => (
    <LeafTile label={label} rawValue={fmt(value)} pctValue={pctOf2(value, parent)}
      colorVariant={colorVariant} showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
  );
  const mid = (label, value, variant) => (
    <div className="mid-tile-wrap mid-tile-wrap--action">
      <TreeTile label={label} rawValue={fmt(value)} pctValue={pctOf2(value, total)}
        variant={variant} showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
    </div>
  );
  return (
    <div ref={innerRef} style={{ width: '100%' }}>
      {/* Actioned sits over two leaves, Not Actioned over one: centres at 1/3 and 5/6 */}
      <ForkConnector left={33.33} right={83.33} height={30} />
      <div className="tree-col-pair tree-col-pair--action">
        <div className="tree-col" style={{ flex: 2 }}>
          {mid('Actioned', actioned, 'green')}
          <ForkConnector left={25} right={75} height={26} />
          <div className="leaf-tree">
            <div className="leaf-row-top">
              {leaf('Disbursed', disbursed, actioned, 'cyan')}
              {leaf('Logged In', loggedIn, actioned, 'amber')}
            </div>
          </div>
        </div>
        <div className="tree-col" style={{ flex: 1 }}>
          {mid('Not Actioned', notLoggedIn, 'slate')}
          <ForkConnector left={50} right={50} height={26} />
          <div className="leaf-tree">
            <div className="leaf-row-top">
              {leaf('Not Logged In', notLoggedIn, notLoggedIn, 'slate')}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── One product: UBL / SBL → Preapproved / Not Preapproved → leaves ── */
function ProductBranch({ name, product = {}, totalBase, innerRef, showPct, onEnter, onLeave }) {
  const pre = product.preapproved || {};
  const np  = product.not_preapproved || {};
  const tile = (label, value, base, variant) => (
    <div className="mid-tile-wrap">
      <TreeTile label={label} rawValue={fmt(value ?? 0)} pctValue={pctOf(value ?? 0, base)}
        variant={variant} showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
    </div>
  );
  // A product with no Not Preapproved loans (UBL: its whole file is the
  // pre-approved list) shows only the Preapproved column.
  const hasNp = (np.count ?? 0) > 0;
  return (
    <div className="tree-branch">
      {tile(name, product.count, totalBase, 'root-sub')}
      <ForkConnector left={hasNp ? 25 : 50} right={hasNp ? 75 : 50} height={40} />
      <div className="tree-col-pair">
        <div className="tree-col">
          {tile('Preapproved', pre.count, product.count, 'navy')}
          <OutcomeLeaves pool={pre} innerRef={innerRef} showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
        </div>
        {hasNp && (
          <div className="tree-col">
            {tile('Not Preapproved', np.count, product.count, 'amber')}
            <OutcomeLeaves pool={np} showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Main Tree ────────────────────────────────────────────── */
function DecisionTree({ data, showPct = false }) {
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
                onEnter={onEnter}
                onLeave={onLeave}
              />
            </div>
          </div>

          <ForkConnector left={30} right={70} height={50} />

          {/* LEVEL 2 — products, each with Preapproved / Not Preapproved */}
          <div className="tree-branches">
            <ProductBranch name="UBL" product={d.products?.UBL} totalBase={d.totalBase}
              innerRef={firstLeafRef} showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
            <ProductBranch name="SBL" product={d.products?.SBL} totalBase={d.totalBase}
              showPct={showPct} onEnter={onEnter} onLeave={onLeave} />
          </div>
        </div>
      </div>
    </>
  );
}

export default DecisionTree;
