import React, { useEffect, useState } from 'react';

export function Sparkline({ data = [], color = 'var(--accent)', height = 34, width = 120 }) {
  const safe = data.length >= 2 ? data : [0, ...data, 1];
  const max = Math.max(...safe, 1);
  const min = Math.min(...safe, 0);
  const span = max - min || 1;
  const pts = safe.map((v, i) => {
    const x = (i / (safe.length - 1)) * width;
    const y = height - 4 - ((v - min) / span) * (height - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const areaPts = `0,${height} ${pts.join(' ')} ${width},${height}`;
  const gradId = `sp-${Math.abs(color.split('').reduce((a, c) => a + c.charCodeAt(0), 0))}-${width}`;
  return (
    <svg width="100%" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" style={{ display: 'block', height, overflow: 'visible' }}>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={areaPts} fill={`url(#${gradId})`} />
      <polyline fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={pts.join(' ')} />
    </svg>
  );
}

export function AnimatedNumber({ value }) {
  const target = typeof value === 'number' ? value : null;
  const [display, setDisplay] = useState(target ?? value);

  useEffect(() => {
    if (target === null) {
      setDisplay(value);
      return;
    }
    let frame;
    const startVal = typeof display === 'number' ? display : 0;
    const diff = target - startVal;
    if (diff === 0) return;
    const startTime = performance.now();
    const dur = 380;
    const step = (now) => {
      const p = Math.min(1, (now - startTime) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(Math.round(startVal + diff * eased));
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, value]);

  return <>{typeof display === 'number' ? display.toLocaleString() : value}</>;
}
