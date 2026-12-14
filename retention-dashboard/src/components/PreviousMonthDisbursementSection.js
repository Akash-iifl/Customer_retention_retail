import React, { useState } from 'react';
import { fmt, pctOf } from '../utils';
import { authHeaders } from '../auth';
import { DonutChart } from './DisbursementSection';
import './DisbursementSection.css';

// Generic version of DisbursementSection's NotPartOfPreapprovedModal: same
// Internal Rejected / Internal Eligible split and download button, but usable
// for either of this card's two boxes (title/breakdown/total/bucket passed in)
// instead of being hardcoded to "Not Part of Preapproved".
function SplitModal({ title, breakdown, total, downloading, onDownload, onClose }) {
  const internalRejected = breakdown?.internal_rejected ?? 0;
  const internalEligible = breakdown?.internal_eligible ?? 0;
  const unspecified       = breakdown?.unspecified ?? 0;
  const bucketTotal       = internalRejected + internalEligible + unspecified;

  return (
    <div className="np-modal-backdrop" onClick={onClose}>
      <div className="np-modal-box" onClick={(e) => e.stopPropagation()}>
        <button className="np-modal-close" onClick={onClose}>×</button>
        <div className="np-modal-title">{title} — Split</div>
        <div className="np-modal-grid">
          <div className="np-modal-card np-modal-card--blue">
            <div className="np-modal-label">Internal Rejected</div>
            <div className="np-modal-value">{fmt(internalRejected)}</div>
            <div className="np-modal-note">{pctOf(internalRejected, bucketTotal)} of {title}</div>
          </div>
          <div className="np-modal-card np-modal-card--purple">
            <div className="np-modal-label">Internal Eligible</div>
            <div className="np-modal-value">{fmt(internalEligible)}</div>
            <div className="np-modal-note">{pctOf(internalEligible, bucketTotal)} of {title}</div>
          </div>
        </div>
        {unspecified > 0 && (
          <div className="np-modal-total">
            <span>Unspecified</span>
            <span>{fmt(unspecified)}</span>
          </div>
        )}
        <div className="np-modal-total">
          <span>{title} (Total)</span>
          <span>{fmt(total)}</span>
        </div>
        <button className="np-modal-download-btn" onClick={onDownload} disabled={downloading}>
          {downloading ? 'Preparing...' : '⬇ Download List (CSV)'}
        </button>
        <div className="np-modal-download-hint">May take up to 30 seconds to prepare.</div>
      </div>
    </div>
  );
}

// Second "MFI Disbursement Status" card: of the customers who disbursed WITHOUT
// being on THIS month's preapproved list (the same population the first card's
// "Not Part of Preapproved" box counts), how many of them were on LAST month's
// preapproved list instead (a static file that doesn't rotate with the current
// cycle's Preapproved list — see PREAPPROVED_PREVIOUS_MONTH_PATH)?
//
// "Part of Pre-approved" = recently dropped off the list (on July's, not on
// August's). "Not Part of Preapproved" = never on any list. Both boxes get the
// same click-to-expand Internal Rejected/Eligible split + CSV download the main
// card's Not Part of Preapproved box has, via the shared
// /api/export/prev-month-disbursement?bucket=... route. No Lost/New Customers
// boxes: those come from GDR's IsExistingClient and Active/Dropout membership,
// not Preapproved membership, so they don't apply here.
function PreviousMonthDisbursementSection({ data }) {
  const [openBucket, setOpenBucket]   = useState(null); // 'part_of' | 'not_part_of' | null
  const [downloading, setDownloading] = useState(null); // same, or null when idle

  if (!data) return null;

  const grandTotal = data.grandTotal || 0;

  const handleDownload = async (bucket) => {
    if (downloading) return;
    setDownloading(bucket);
    try {
      const url = `/api/export/prev-month-disbursement?bucket=${bucket}`;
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
      const label = bucket === 'part_of' ? 'Part_Of_Preapproved' : 'Not_Part_Of_Preapproved';
      a.download = `Previous_Month_${label}_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      alert(`Download failed: ${err.message || err}. Please try again.`);
    } finally {
      setDownloading(null);
    }
  };

  const donutData = [
    { label: 'Part of Pre-approved', value: data.partOfPreapproved, color: '#8b5cf6' },
    { label: 'Not Part of Preapproved', value: data.notPartOfPreapproved, color: '#10b981' },
  ];
  const cards = [
    {
      bucket: 'part_of',
      label: 'Part of Pre-approved', value: fmt(data.partOfPreapproved), color: '#8b5cf6',
      sub: `${pctOf(data.partOfPreapproved, grandTotal)} Share`,
      breakdown: data.partOfInternalBreakdown, total: data.partOfPreapproved,
    },
    {
      bucket: 'not_part_of',
      label: 'Not Part of Preapproved', value: fmt(data.notPartOfPreapproved), color: '#10b981',
      sub: `${pctOf(data.notPartOfPreapproved, grandTotal)} Share`,
      breakdown: data.notPartOfInternalBreakdown, total: data.notPartOfPreapproved,
    },
  ];
  const openCard = cards.find((c) => c.bucket === openBucket);

  return (
    // align-items overridden to center (the shared .disb-wrap default is
    // flex-start): with only two cards instead of four, a single card row is
    // much shorter than the donut+legend, so top-aligning left it floating at
    // the top with a lot of empty space beside it.
    <div className="disb-wrap" style={{ alignItems: 'center' }}>
      <div className="disb-donut">
        <DonutChart data={donutData} total={grandTotal} />
      </div>
      <div className="disb-cards">
        {cards.map((c) => (
          <div
            key={c.bucket}
            className="kpi-card kpi-card--clickable"
            style={{ borderTopColor: c.color }}
            onClick={() => setOpenBucket(c.bucket)}
          >
            <div className="kpi-label">{c.label}</div>
            <div className="kpi-value" style={{ color: c.color }}>{c.value}</div>
            <div className="kpi-subtitle" style={{ color: c.color }}>{c.sub}</div>
            {/* Shows even after the modal is closed, since the download itself keeps
                running in the background regardless of whether the modal is open. */}
            <div className={`kpi-hint${downloading === c.bucket ? ' kpi-hint--busy' : ''}`}>
              {downloading === c.bucket ? '⏳ Preparing download…' : 'View Internal Split ›'}
            </div>
          </div>
        ))}
      </div>
      {openCard && (
        <SplitModal
          title={openCard.label}
          breakdown={openCard.breakdown}
          total={openCard.total}
          downloading={downloading === openCard.bucket}
          onDownload={() => handleDownload(openCard.bucket)}
          onClose={() => setOpenBucket(null)}
        />
      )}
    </div>
  );
}

export default PreviousMonthDisbursementSection;
