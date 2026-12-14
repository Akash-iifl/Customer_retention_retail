import React, { useState } from 'react';
import { fmt, pctOf } from '../utils';
import { authHeaders } from '../auth';
import './DisbursementSection.css';

// `total` is the Grand Total (unique customers in GDR), passed from the parent.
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

// Small popup shown when the "Not Part of Preapproved" card is clicked — splits that
// bucket by Internal_Preapproved status (Internal Rejected vs Internal Eligible), with
// a button to download the underlying customer list. `downloading`/`onDownload` are
// owned by the parent (not local state) so an in-progress download survives the modal
// being closed — see the kpi-hint indicator on the card itself for that case.
function NotPartOfPreapprovedModal({ data, downloading, onDownload, onClose }) {
  const d = data;
  const internalRejected = d.notPartOfPreapprovedInternalRejected ?? 0;
  const internalEligible = d.notPartOfPreapprovedInternalEligible ?? 0;
  const unspecified      = d.notPartOfPreapprovedUnspecified ?? 0;
  const bucketTotal      = internalRejected + internalEligible + unspecified;

  return (
    <div className="np-modal-backdrop" onClick={onClose}>
      <div className="np-modal-box" onClick={(e) => e.stopPropagation()}>
        <button className="np-modal-close" onClick={onClose}>×</button>
        <div className="np-modal-title">Not Part of Preapproved — Split</div>
        <div className="np-modal-grid">
          <div className="np-modal-card np-modal-card--blue">
            <div className="np-modal-label">Internal Rejected</div>
            <div className="np-modal-value">{fmt(internalRejected)}</div>
            <div className="np-modal-note">{pctOf(internalRejected, bucketTotal)} of Not Part of preapproved</div>
          </div>
          <div className="np-modal-card np-modal-card--purple">
            <div className="np-modal-label">Internal Eligible</div>
            <div className="np-modal-value">{fmt(internalEligible)}</div>
            <div className="np-modal-note">{pctOf(internalEligible, bucketTotal)} of Not Part of preapproved</div>
          </div>
        </div>
        {unspecified > 0 && (
          <div className="np-modal-total">
            <span>Unspecified</span>
            <span>{fmt(unspecified)}</span>
          </div>
        )}
        <div className="np-modal-total">
          <span>Not Part of Preapproved (Total)</span>
          <span>{fmt(d.notPartOfPreapproved)}</span>
        </div>
        <button className="np-modal-download-btn" onClick={onDownload} disabled={downloading}>
          {downloading ? 'Preparing...' : '⬇ Download List (CSV)'}
        </button>
        <div className="np-modal-download-hint">May take up to 30 seconds to prepare.</div>
      </div>
    </div>
  );
}

function DisbursementSection({ data, filters }) {
  const d = data;
  const [showNpModal, setShowNpModal] = useState(false);
  const [npDownloading, setNpDownloading] = useState(false);

  const handleNpDownload = async () => {
    if (npDownloading) return;
    setNpDownloading(true);
    try {
      const params = new URLSearchParams();
      const states = filters?.state;
      if (states && states.length > 0 && !states.includes('All States')) {
        params.set('state', states.join(','));
      }
      const branch = filters?.branchId;
      if (branch && branch !== 'All Branches') {
        params.set('branch_id', branch);
      }
      if (filters?.zonalHead) {
        params.set('zonal_head', filters.zonalHead);
      }
      const qs = params.toString();
      const url = `/api/export/not-preapproved-disbursed${qs ? `?${qs}` : ''}`;

      // No silent retry here. A network error does not mean the server gave up — the
      // first request is very likely still building the file — so re-firing it just put
      // a second full build alongside the first, doubling the memory and DB load that
      // caused the failure. The backend now streams, so it no longer leaves the
      // connection idle long enough for this to be the common case; if it still fails,
      // say so rather than quietly making it worse.
      let res;
      try {
        res = await fetch(url, { headers: authHeaders() });
      } catch (err) {
        alert(
          'Download failed: the connection dropped while the file was being prepared. ' +
          'This is most likely during the 10:00-11:30 data refresh — please wait a couple of minutes and try again.'
        );
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        alert(body?.detail || `Export failed (${res.status}). Please try again.`);
        return;
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `Not_Part_Of_Preapproved_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      alert(`Download failed: ${err.message || err}. Please try again.`);
    } finally {
      setNpDownloading(false);
    }
  };
  // Grand Total = unique disbursed customers in GDR (from the backend).
  // Every card's "% Share" is calculated against this total, not the sum of the cards.
  const grandTotal = d.grandTotal || 0;
  const donutData = [
    { label: 'Part of Pre-approved', value: d.partOfPreapproved, color: '#8b5cf6' },
    { label: 'Not Part of Preapproved', value: d.notPartOfPreapproved, color: '#10b981' },
    { label: 'New Customers', value: d.newCustomers, color: '#3b82f6' },
    { label: 'Lost Customers', value: d.lostCustomers, color: '#f59e0b' },
  ];
  const cards = [
    { label: 'Part of Pre-approved', value: fmt(d.partOfPreapproved), color: '#8b5cf6', sub: `${pctOf(d.partOfPreapproved, grandTotal)} Share` },
    {
      label: 'Not Part of Preapproved',
      value: fmt(d.notPartOfPreapproved),
      color: '#10b981',
      sub: `${pctOf(d.notPartOfPreapproved, grandTotal)} Share`,
      onClick: () => setShowNpModal(true),
      // Shows even after the modal is closed, since the download itself keeps
      // running in the background regardless of whether the modal is open.
      hint: npDownloading ? '⏳ Preparing download…' : 'View Internal Split ›',
      hintBusy: npDownloading,
    },
    { label: 'Lost Customers', value: fmt(d.lostCustomers), color: '#f59e0b', sub: `${pctOf(d.lostCustomers, grandTotal)} Share` },
    { label: 'New Customers', value: fmt(d.newCustomers), color: '#3b82f6', sub: `${pctOf(d.newCustomers, grandTotal)} Share` },
  ];

  return (
    <div className="disb-wrap">
      <div className="disb-donut">
        <DonutChart data={donutData} total={grandTotal} />
      </div>
      <div className="disb-cards">
        {cards.map((c, i) => (
          <div
            key={i}
            className={`kpi-card${c.onClick ? ' kpi-card--clickable' : ''}`}
            style={{ borderTopColor: c.color }}
            onClick={c.onClick}
          >
            <div className="kpi-label">{c.label}</div>
            <div className="kpi-value" style={{ color: c.color }}>{c.value}</div>
            <div className="kpi-subtitle" style={{ color: c.color }}>{c.sub}</div>
            {c.hint && <div className={`kpi-hint${c.hintBusy ? ' kpi-hint--busy' : ''}`}>{c.hint}</div>}
          </div>
        ))}
        {/* <div className="kpi-card kpi-card--full" style={{ borderTopColor: '#0ea5e9' }}>
          <div className="kpi-label">Grand Total</div>
          <div className="kpi-value" style={{ color: '#0ea5e9' }}>{fmt(d.grandTotal)}</div>
          <div className="kpi-subtitle" style={{ color: '#0ea5e9' }}>100% Share</div>
        </div> */}
      </div>
      {showNpModal && (
        <NotPartOfPreapprovedModal
          data={d}
          downloading={npDownloading}
          onDownload={handleNpDownload}
          onClose={() => setShowNpModal(false)}
        />
      )}
    </div>
  );
}

export default DisbursementSection;
