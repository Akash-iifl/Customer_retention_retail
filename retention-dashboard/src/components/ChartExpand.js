import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import './ChartExpand.css';

export default function ChartExpand({ title, subtitle, children, onClose }) {
  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handler);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  return createPortal(
    <div className="ce-overlay" onClick={onClose}>
      <div className="ce-panel" onClick={e => e.stopPropagation()}>
        <div className="ce-header">
          <div>
            <div className="ce-title">{title}</div>
            {subtitle && <div className="ce-subtitle">{subtitle}</div>}
          </div>
          <button className="ce-close" onClick={onClose}>✕</button>
        </div>
        <div className="ce-body">{children}</div>
      </div>
    </div>,
    document.body
  );
}

export function ExpandableCard({ title, subtitle, className = '', style = {}, children }) {
  const [expanded, setExpanded] = React.useState(false);
  return (
    <>
      <div
        className={`${className} ce-card-wrap`}
        style={style}
        onClick={() => setExpanded(true)}
        title="Click to expand"
      >
        <div className="ce-expand-hint">⤢</div>
        {children}
      </div>
      {expanded && (
        <ChartExpand title={title} subtitle={subtitle} onClose={() => setExpanded(false)}>
          {children}
        </ChartExpand>
      )}
    </>
  );
}
