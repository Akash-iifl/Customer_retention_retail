import React, { useState, useRef, useEffect } from 'react';
import { PRODUCTS } from '../mock/mockData';

// Single-select dropdown ({ key, label } options), shared by the MIS Report
// and Preapproved Conversion tabs.
export default function OptionDropdown({ options, selected, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    function handler(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const label = options.find(m => m.key === selected)?.label || 'Select';

  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          padding: '7px 12px', borderRadius: 6, border: '1px solid #dfe4ea', fontSize: 13,
          background: '#fff', color: '#0f172a', cursor: 'pointer', minWidth: 150,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
        }}
      >
        <span>{label}</span>
        <span style={{ color: '#94a3b8', fontSize: 11 }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 20, minWidth: 210,
          maxHeight: 280, overflowY: 'auto',
          background: '#fff', border: '1px solid #dfe4ea', borderRadius: 8,
          boxShadow: '0 4px 16px rgba(15,23,42,0.12)',
        }}>
          {options.map(m => (
            <div
              key={m.key}
              onClick={() => { onChange(m.key); setOpen(false); }}
              style={{ padding: '8px 14px', fontSize: 13, color: '#0f172a', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}
              onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc'; }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
            >
              <span style={{ width: 14, color: '#1d4ed8' }}>{selected === m.key ? '✓' : ''}</span>
              {m.label}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// '' is both products together.
const PRODUCT_OPTIONS = [
  { key: '', label: 'All' },
  ...PRODUCTS.map(p => ({ key: p, label: p })),
];

export function ProductDropdown({ selected, onChange }) {
  return <OptionDropdown options={PRODUCT_OPTIONS} selected={selected} onChange={onChange} />;
}
