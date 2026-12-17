import React, { useState } from 'react';
import { fmt, pctOf } from '../utils';
import './AmountSection.css';

// Rupees in business units: crore, or lakh below one crore.
export function inr(v) {
  const n = v || 0;
  return Math.abs(n) >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : `₹${(n / 1e5).toFixed(1)} L`;
}

const NET = 'var(--c-active)';
const TOTAL = '#a7c4e6';

function Tooltip({ title, rows }) {
  return (
    <div className="amt-tip" role="tooltip">
      <div className="amt-tip-title">{title}</div>
      {rows.map(([label, value]) => (
        <div key={label} className="amt-tip-row"><span>{label}</span><strong>{value}</strong></div>
      ))}
    </div>
  );
}

// One labelled bar; `segments` are { left, width } in % of the track.
function BarRow({ label, value, sub, segments, tip }) {
  const [hover, setHover] = useState(false);
  return (
    <div className="amt-row" tabIndex={0}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)} onBlur={() => setHover(false)}>
      <div className="amt-label">{label}</div>
      <div className="amt-track">
        {segments.map((s, i) => (
          <div key={i} className="amt-seg" style={{ left: `${s.left}%`, width: `${s.width}%`, background: s.color }} />
        ))}
      </div>
      <div className="amt-value">{value}{sub && <span className="amt-value-sub">{sub}</span>}</div>
      {hover && tip}
    </div>
  );
}

const amountTip = (title, a) => (
  <Tooltip title={title} rows={[
    ['Loans', fmt(a.loans)],
    ['Total disbursement', `₹${fmt(Math.round(a.total))}`],
    ['Net payable', `₹${fmt(Math.round(a.net))}`],
    ['Net % of total', pctOf(a.net, a.total)],
  ]} />
);

function TotalCard({ a }) {
  return (
    <div className="amt-card">
      <div className="amt-title">Overall</div>
      <div className="amt-headline">
        <strong>{pctOf(a.net, a.total)}</strong> of the total disbursement is net payable
      </div>
      <BarRow label="Total disbursement" value={inr(a.total)} tip={amountTip('Overall', a)}
        segments={[{ left: 0, width: 100, color: TOTAL }]} />
      <BarRow label="Net payable" value={inr(a.net)} tip={amountTip('Overall', a)}
        segments={[{ left: 0, width: (a.net / a.total) * 100, color: NET }]} />
      <div className="amt-note">{fmt(a.loans)} loans disbursed this month.</div>
    </div>
  );
}

// Full bar = total disbursement, dark part = net payable within it.
function StateCard({ states }) {
  const max = Math.max(...states.map(s => s.total), 1);
  return (
    <div className="amt-card">
      <div className="amt-title">By state</div>
      <div className="amt-legend">
        <span><i style={{ background: TOTAL }} />Total disbursement</span>
        <span><i style={{ background: NET }} />Net payable</span>
      </div>
      {states.map(s => (
        <BarRow key={s.state} label={s.state} value={inr(s.total)} sub={`net ${inr(s.net)}`}
          tip={amountTip(s.state, s)}
          segments={[
            { left: 0, width: (s.total / max) * 100, color: TOTAL },
            { left: 0, width: (s.net / max) * 100, color: NET },
          ]} />
      ))}
    </div>
  );
}

export default function AmountSection({ amounts }) {
  if (!amounts || !amounts.total) {
    return <div className="amt-card amt-empty">No disbursements for this selection.</div>;
  }
  return (
    <div className="amt-grid">
      <TotalCard a={amounts} />
      <StateCard states={amounts.states} />
    </div>
  );
}
