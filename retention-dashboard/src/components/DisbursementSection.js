import React from 'react';
import { fmt, pctOf } from '../utils';
import './DisbursementSection.css';

// `total` is the Grand Total (unique disbursed customers), passed from the parent.
// Slices are drawn as a share of it, so they may not fill the full ring:
// the empty part of the ring = disbursed customers that match no card.
export function DonutChart({ data, total }) {
  let cumPct = 0;
  const segments = data.map((d) => {
    const pct = total > 0 ? (d.value / total) * 100 : 0;
    const start = cumPct;
    cumPct += pct;
    return { ...d, start, end: cumPct };
  });

  const toRad = (a) => (a * Math.PI) / 180;

  return (
    <div>
      <svg viewBox="0 0 200 200" width="200" height="200" style={{ display: 'block', margin: '0 auto' }}>
        {segments.map((s, i) => {
          const startAngle = (s.start / 100) * 360 - 90;
          const endAngle = (s.end / 100) * 360 - 90;
          const largeArc = s.end - s.start > 50 ? 1 : 0;
          const x1 = 100 + 80 * Math.cos(toRad(startAngle));
          const y1 = 100 + 80 * Math.sin(toRad(startAngle));
          const x2 = 100 + 80 * Math.cos(toRad(endAngle));
          const y2 = 100 + 80 * Math.sin(toRad(endAngle));
          const ix1 = 100 + 54 * Math.cos(toRad(startAngle));
          const iy1 = 100 + 54 * Math.sin(toRad(startAngle));
          const ix2 = 100 + 54 * Math.cos(toRad(endAngle));
          const iy2 = 100 + 54 * Math.sin(toRad(endAngle));
          if (s.value === 0) return null;
          return (
            <path
              key={i}
              d={`M ${ix1} ${iy1} L ${x1} ${y1} A 80 80 0 ${largeArc} 1 ${x2} ${y2} L ${ix2} ${iy2} A 54 54 0 ${largeArc} 0 ${ix1} ${iy1}`}
              fill={s.color}
            />
          );
        })}
        <text x="100" y="92" textAnchor="middle" style={{ font: '800 20px sans-serif', fill: '#0f172a' }}>
          {fmt(total)}
        </text>
        <text x="100" y="112" textAnchor="middle" style={{ font: '500 11px sans-serif', fill: '#94a3b8' }}>
          Grand Total
        </text>
      </svg>
      <div className="donut-legend">
        {data.map((d, i) => (
          <div key={i} className="donut-legend-item">
            <div className="donut-legend-dot" style={{ background: d.color }} />
            {d.label}
          </div>
        ))}
      </div>
    </div>
  );
}

function DisbursementSection({ data }) {
  const d = data;
  // Grand Total = unique disbursed customers in Daily_Disbursement.
  // Every card's "% Share" is calculated against this total.
  const grandTotal = d.grandTotal || 0;
  const donutData = [
    { label: 'Part of Pre-approved', value: d.partOfPreapproved, color: '#8b5cf6' },
    { label: 'Not Part of Preapproved', value: d.notPartOfPreapproved, color: '#10b981' },
    { label: 'New Customers', value: d.newCustomers, color: '#3b82f6' },
    { label: 'Lost Customers', value: d.lostCustomers, color: '#f59e0b' },
  ];
  const cards = [
    { key: 'part',    label: 'Part of Pre-approved',    value: d.partOfPreapproved,    color: '#8b5cf6' },
    { key: 'notPart', label: 'Not Part of Preapproved', value: d.notPartOfPreapproved, color: '#10b981' },
    { key: 'lost',    label: 'Lost Customers',          value: d.lostCustomers,        color: '#f59e0b' },
    { key: 'new',     label: 'New Customers',           value: d.newCustomers,         color: '#3b82f6' },
  ];

  return (
    <div className="disb-wrap">
      <div className="disb-donut">
        <DonutChart data={donutData} total={grandTotal} />
      </div>
      <div className="disb-cards">
        {cards.map(c => (
          <div
            key={c.key}
            className="kpi-card"
            style={{ borderTopColor: c.color }}
          >
            <div className="kpi-label">{c.label}</div>
            <div className="kpi-value" style={{ color: c.color }}>{fmt(c.value)}</div>
            <div className="kpi-subtitle" style={{ color: c.color }}>{pctOf(c.value, grandTotal)} Share</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default DisbursementSection;
