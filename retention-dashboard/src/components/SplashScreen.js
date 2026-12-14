import React, { useEffect, useState } from 'react';
import './SplashScreen.css';

const WORDS = ['Customer', 'Retention', 'Dashboard'];

export default function SplashScreen({ onDone }) {
  const [fading, setFading] = useState(false);

  useEffect(() => {
    const fadeTimer = setTimeout(() => setFading(true), 3600);
    const doneTimer = setTimeout(() => onDone(), 4200);
    return () => { clearTimeout(fadeTimer); clearTimeout(doneTimer); };
  }, [onDone]);

  return (
    <div className={`splash-shell ${fading ? 'splash-out' : ''}`}>
      <div className="splash-content">
        <div className="splash-brand">IIFL Samasta</div>
        <div className="splash-presents">presents</div>

        <div className="splash-title">
          {WORDS.map((word, i) => (
            <span
              key={word}
              className="splash-word"
              style={{ animationDelay: `${0.5 + i * 0.22}s` }}
            >
              {word}
            </span>
          ))}
        </div>

        <div className="splash-tagline">Pre-Approved Customer Intelligence Portal</div>

        <div className="splash-bar-track">
          <div className="splash-bar-fill" />
        </div>
      </div>
    </div>
  );
}
