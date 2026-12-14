import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import './AISummaryButton.css';

const TAG_META = {
  RISK:        { color: '#dc2626', bg: '#fef2f2', icon: '🔴' },
  ALERT:       { color: '#d97706', bg: '#fffbeb', icon: '🟠' },
  ACTION:      { color: '#2563eb', bg: '#eff6ff', icon: '🔵' },
  POSITIVE:    { color: '#16a34a', bg: '#f0fdf4', icon: '🟢' },
  OPPORTUNITY: { color: '#7c3aed', bg: '#f5f3ff', icon: '🟣' },
  INFO:        { color: '#475569', bg: '#f8fafc', icon: '⚪' },
};

function TagBadge({ tag }) {
  const meta = TAG_META[tag] || TAG_META.INFO;
  return (
    <span className="ai-tag-badge" style={{ color: meta.color, background: meta.bg }}>
      {tag}
    </span>
  );
}

function StreamingText({ text, speed = 18 }) {
  const [displayed, setDisplayed] = useState('');
  useEffect(() => {
    setDisplayed('');
    if (!text) return;
    let i = 0;
    const id = setInterval(() => {
      i++;
      setDisplayed(text.slice(0, i));
      if (i >= text.length) clearInterval(id);
    }, speed);
    return () => clearInterval(id);
  }, [text, speed]);
  return <span>{displayed}<span className="ai-cursor" /></span>;
}

function FullScreenFlash({ onDone }) {
  useEffect(() => {
    const t = setTimeout(onDone, 300);
    return () => clearTimeout(t);
  }, [onDone]);

  return createPortal(
    <div className="ai-flash-overlay">
      <div className="ai-flash-ripple" />
      <div className="ai-flash-ripple ai-flash-ripple--2" />
      <div className="ai-flash-ripple ai-flash-ripple--3" />
      <div className="ai-flash-logo">
        <span className="ai-flash-star">✦</span>
        <span className="ai-flash-label">AI Insights</span>
      </div>
    </div>,
    document.body
  );
}

export default function AISummaryButton({ tab, data }) {
  const [flashing, setFlashing]   = useState(false);
  const [open, setOpen]           = useState(false);
  const [result, setResult]       = useState(null);
  const [loading, setLoading]     = useState(false);
  const [error, setError]         = useState(null);
  const [visible, setVisible]     = useState(false);
  const timerRef                  = useRef(null);
  const prevDataRef               = useRef(null);

  // Clear cached result whenever the data changes (filter changed)
  useEffect(() => {
    const serialized = JSON.stringify(data);
    if (prevDataRef.current !== null && prevDataRef.current !== serialized) {
      setResult(null);
      setError(null);
    }
    prevDataRef.current = serialized;
  }, [data]);

  async function handleClick() {
    if (open) {
      setVisible(false);
      timerRef.current = setTimeout(() => setOpen(false), 220);
      return;
    }
    // Trigger full-screen flash first, then open panel after
    setFlashing(true);
  }

  function handleFlashDone() {
    setFlashing(false);
    clearTimeout(timerRef.current);
    setOpen(true);
    requestAnimationFrame(() => requestAnimationFrame(() => setVisible(true)));
    if (result) return;
    setLoading(true);
    setError(null);
    fetch('/api/ai-summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tab, data }),
    })
      .then(async (res) => {
        if (!res.ok) {
          const err = await res.json();
          throw new Error(err.detail || `HTTP ${res.status}`);
        }
        return res.json();
      })
      .then((r) => setResult(r))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }

  function handleClose() {
    setVisible(false);
    timerRef.current = setTimeout(() => setOpen(false), 220);
  }

  return (
    <div className="ai-summary-wrap">
      {flashing && <FullScreenFlash onDone={handleFlashDone} />}

      <button
        className={`ai-summary-btn${open ? ' ai-summary-btn--active' : ''}`}
        onClick={handleClick}
      >
        <span className="ai-btn-star">✦</span> AI Summary
      </button>

      {open && (
        <div className={`ai-summary-panel${visible ? ' ai-panel--in' : ' ai-panel--out'}`}>
          <div className="ai-panel-header">
            <span className="ai-panel-title">
              <span className="ai-header-star">✦</span> AI Insights
            </span>
            <button className="ai-panel-close" onClick={handleClose}>✕</button>
          </div>

          {loading && (
            <div className="ai-panel-loading">
              <div className="ai-spinner" />
              <span className="ai-loading-text">Analysing data…</span>
            </div>
          )}

          {error && <div className="ai-panel-error">Error: {error}</div>}

          {!loading && !error && result && (
            <div className="ai-content">
              {result.headline && (
                <div className="ai-headline">
                  <StreamingText text={result.headline} speed={16} />
                </div>
              )}

              {result.metrics && result.metrics.length > 0 && (
                <div className="ai-metrics-row">
                  {result.metrics.map((m, i) => (
                    <div
                      key={i}
                      className="ai-metric-card"
                      style={{ animationDelay: `${i * 80}ms` }}
                    >
                      <div className="ai-metric-value">{m.value}</div>
                      <div className="ai-metric-label">{m.label}</div>
                    </div>
                  ))}
                </div>
              )}

              {result.bullets && result.bullets.length > 0 && (
                <ul className="ai-bullets-list">
                  {result.bullets.map((b, i) => {
                    const meta = TAG_META[b.tag] || TAG_META.INFO;
                    return (
                      <li
                        key={i}
                        className="ai-bullet-item"
                        style={{
                          borderLeftColor: meta.color,
                          animationDelay: `${120 + i * 60}ms`,
                        }}
                      >
                        <TagBadge tag={b.tag} />
                        <span className="ai-bullet-text">{b.text}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
