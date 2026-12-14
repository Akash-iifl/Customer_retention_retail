import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import IndiaMap from '@svg-maps/india';
import './GeographicalView.css';
import { saveCache, loadCache } from '../localCache';

const authHeaders = () => {
  const token = localStorage.getItem('auth_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

/* ── State SVG path data for India map ─────────────────────────────── */
// We now use @svg-maps/india which provides a highly accurate map


/* ── Helpers ──────────────────────────────────────────────────── */
function statusColor(s) {
  if (s === 'green')  return '#16a34a';
  if (s === 'orange') return '#f59e0b';
  return '#ef4444';
}
function statusBg(s) {
  if (s === 'green')  return '#dcfce7';
  if (s === 'orange') return '#fef9c3';
  return '#fee2e2';
}
function statusLabel(s) {
  if (s === 'green')  return 'Healthy';
  if (s === 'orange') return 'Attention';
  return 'Critical';
}

/* ── Heatmap Color Generator ──────────────────────────────────── */
// Returns a color from Blue (low) -> Purple -> Red (high)
function getHeatmapColor(intensity) {
  if (intensity === 0) return '#f8fafc'; // empty

  // Power scale to distribute colors better if data is skewed
  const scaled = Math.pow(intensity, 0.7);

  const stops = [
    { pos: 0.0,  r: 239, g: 68,  b: 68 },  // Red (low volume/worse)
    { pos: 0.33, r: 249, g: 115, b: 22 },  // Orange
    { pos: 0.66, r: 234, g: 179, b: 8 },   // Yellow
    { pos: 1.0,  r: 34,  g: 197, b: 94 }   // Green (high volume/good)
  ];

  let lower = stops[0];
  let upper = stops[stops.length - 1];

  for (let i = 0; i < stops.length - 1; i++) {
    if (scaled >= stops[i].pos && scaled <= stops[i+1].pos) {
      lower = stops[i];
      upper = stops[i+1];
      break;
    }
  }

  const range = upper.pos - lower.pos;
  const fraction = range === 0 ? 0 : (scaled - lower.pos) / range;

  const r = Math.round(lower.r + (upper.r - lower.r) * fraction);
  const g = Math.round(lower.g + (upper.g - lower.g) * fraction);
  const b = Math.round(lower.b + (upper.b - lower.b) * fraction);
  
  return `rgb(${r}, ${g}, ${b})`;
}

/* ── Custom Dark Tooltip ──────────────────────────────────────── */
const CustomTooltip = ({ active, payload, label }) => {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className="geo-chart-tooltip">
        <div className="geo-tt-title">{label}</div>
        <div className="geo-tt-row"><span>Total Branches:</span> <strong>{data.branches}</strong></div>
        <div className="geo-tt-row"><span>Pre-approved:</span> <strong style={{color:'#818cf8'}}>{data.pre.toLocaleString()}</strong></div>
        <div className="geo-tt-row"><span>Conversion (Act):</span> <strong style={{color:'#34d399'}}>{data.conv}%</strong></div>
      </div>
    );
  }
  return null;
};

/* ── Component ────────────────────────────────────────────────── */
export default function GeographicalView() {
  const [branches, setBranches] = useState(() => loadCache('mapSummary') || []);
  const [loading,  setLoading]  = useState(() => loadCache('mapSummary') === null);
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    fetch('/api/v1/map-summary', { headers: authHeaders() })
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (Array.isArray(data) && data.length) {
          setBranches(data);
          saveCache('mapSummary', data);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  /* Aggregate per-state */
  const stateData = useMemo(() => {
    const agg = {};
    branches.forEach(b => {
      if (!agg[b.state]) agg[b.state] = { state: b.state, branches: [], green: 0, orange: 0, red: 0, pre: 0, disb: 0, active: 0, na: 0, sndb: 0, bre: 0 };
      agg[b.state].branches.push(b);
      agg[b.state][b.performanceStatus] += 1;
      agg[b.state].pre    += b.preapproved    || 0;
      agg[b.state].disb   += b.disbursed      || 0;
      agg[b.state].active += b.activeCustomers || 0;
      agg[b.state].na     += b.notActioned    || 0;
      agg[b.state].sndb   += b.sndb           || 0;
      agg[b.state].bre    += b.breRejected    || 0;
    });
    return agg;
  }, [branches]);

  // Find max preapproved for heatmap scale
  const maxPre = useMemo(() => {
    return Math.max(1, ...Object.values(stateData).map(s => s.pre));
  }, [stateData]);

  const getStateFill = useCallback((stateName) => {
    const s = stateData[stateName];
    if (!s || !s.pre) return '#f1f5f9'; // No data
    return getHeatmapColor(s.pre / maxPre);
  }, [stateData, maxPre]);

  const selectedBranches = selected ? (stateData[selected]?.branches || []) : [];

  /* KPI summaries */
  const totals = useMemo(() => {
    const vals = Object.values(stateData);
    return {
      states: vals.length,
      branches: branches.length,
      pre:    vals.reduce((a, v) => a + v.pre, 0),
      disb:   vals.reduce((a, v) => a + v.disb, 0),
      active: vals.reduce((a, v) => a + v.active, 0),
    };
  }, [stateData, branches.length]);

  if (loading) return <div className="geo-empty">Loading map data…</div>;
  if (!branches.length) return <div className="geo-empty">No geographical data available</div>;

  return (
    <div className="geo-wrap">
      {/* Summary pills */}
      <div className="geo-pills">
        <span className="geo-pill geo-pill--total">{totals.states} States · {totals.branches} Branches</span>
        <span className="geo-pill" style={{background:'#e0e7ff', color:'#3730a3'}}>● {totals.pre.toLocaleString()} Preapproved</span>
        <span className="geo-pill" style={{background:'#dcfce7', color:'#166534'}}>● {totals.disb.toLocaleString()} Disbursed</span>
        <span className="geo-pill" style={{background:'#ecfeff', color:'#0e7490'}}>● {totals.active.toLocaleString()} Active</span>
      </div>

      <div className="geo-layout">
        {/* ── SVG Map ────────────────────────────────── */}
        <div className="geo-map-container">
          <svg viewBox={IndiaMap.viewBox} className="geo-map-svg">
            {IndiaMap.locations.map((loc) => {
              const name = loc.name;
              const fill = getStateFill(name);
              const isSelected = selected === name;
              const hasData = !!stateData[name];
              return (
                <g 
                  key={loc.id} 
                  onClick={() => hasData && setSelected(isSelected ? null : name)} 
                  className={`geo-state-group ${!hasData ? 'geo-state-empty' : ''}`}
                >
                  <path
                    d={loc.path}
                    fill={fill}
                    stroke={isSelected ? '#1e40af' : '#cbd5e1'}
                    strokeWidth={isSelected ? 2 : 0.8}
                    className="geo-state-path"
                  />
                  <title>{name}: {stateData[name]?.pre?.toLocaleString() || 0} Preapproved</title>
                </g>
              );
            })}
          </svg>

          {/* Legend for Heatmap */}
          <div className="geo-legend">
            <div className="geo-legend-title">Preapproved Volume Heatmap</div>
            <div className="geo-heatmap-scale">
              <span className="geo-scale-label">0</span>
              <div className="geo-scale-gradient" />
              <span className="geo-scale-label">{maxPre.toLocaleString()}</span>
            </div>
            <div style={{marginTop: '4px', fontSize: '11px', color: '#64748b'}}>
              Darker colors indicate higher preapproved counts
            </div>
          </div>
        </div>

        {/* ── State List (always visible) ────────────── */}
        <div className="geo-state-list">
          <div className="geo-state-list-title">
            {selected ? `${selected} — ${selectedBranches.length} Branches` : 'Click a state on the map to drill down'}
          </div>

          {!selected && (
            <div className="geo-all-states">
              {Object.values(stateData)
                .sort((a, b) => b.pre - a.pre)
                .map(s => {
                  return (
                    <div
                      key={s.state}
                      className="geo-state-row"
                      onClick={() => setSelected(s.state)}
                    >
                      <div className="geo-state-name">{s.state}</div>
                      <div className="geo-state-badges">
                        <span className="geo-badge" style={{background:'#e0e7ff', color:'#3730a3'}} title="Preapproved">Pre {s.pre.toLocaleString()}</span>
                        <span className="geo-badge" style={{background:'#dcfce7', color:'#166534'}} title="Disbursed">Disb {s.disb.toLocaleString()}</span>
                        <span className="geo-badge" style={{background:'#ecfeff', color:'#0e7490'}} title="Active">Act {s.active.toLocaleString()}</span>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}

          {selected && (
            <div className="geo-branch-list">
              <button className="geo-back-btn" onClick={() => setSelected(null)}>← Back to all states</button>
              <div className="geo-branch-header">
                <span>Branch</span><span>Pre</span><span>Disb</span><span>Active</span><span>Not Actioned</span><span>SNDB</span><span>BRE Rej</span><span>Status</span>
              </div>
              {selectedBranches
                .sort((a, b) => b.preapproved - a.preapproved)
                .map(b => (
                  <div
                    key={b.branch_id}
                    className="geo-branch-row"
                    style={{ background: statusBg(b.performanceStatus) }}
                  >
                    <span className="geo-branch-id">{b.branch_name || b.branch_id}</span>
                    <span className="geo-branch-metric">{(b.preapproved || 0).toLocaleString()}</span>
                    <span className="geo-branch-metric">{(b.disbursed || 0).toLocaleString()}</span>
                    <span className="geo-branch-metric">{(b.activeCustomers || 0).toLocaleString()}</span>
                    <span className="geo-branch-metric">{(b.notActioned || 0).toLocaleString()}</span>
                    <span className="geo-branch-metric">{(b.sndb || 0).toLocaleString()}</span>
                    <span className="geo-branch-metric">{(b.breRejected || 0).toLocaleString()}</span>
                    <span className="geo-branch-status" style={{ color: statusColor(b.performanceStatus) }}>
                      {statusLabel(b.performanceStatus)}
                    </span>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
