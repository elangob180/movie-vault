import React, { useState, useRef, useEffect } from 'react';

export const THEME_MODES = [
  { id: 'dark', label: 'Dark', icon: '🌙' },
  { id: 'amoled', label: 'AMOLED', icon: '🖤' },
  { id: 'light', label: 'Light', icon: '☀️' },
];

export const ACCENT_PRESETS = [
  { id: 'violet',  label: 'Violet',  accent: '#7c6af7', accent2: '#a78bfa', accent3: '#c4b5fd' },
  { id: 'cyan',    label: 'Cyan',    accent: '#06b6d4', accent2: '#22d3ee', accent3: '#67e8f9' },
  { id: 'emerald', label: 'Emerald', accent: '#10b981', accent2: '#34d399', accent3: '#6ee7b7' },
  { id: 'rose',    label: 'Rose',    accent: '#f43f5e', accent2: '#fb7185', accent3: '#fda4af' },
  { id: 'amber',   label: 'Amber',   accent: '#f59e0b', accent2: '#fbbf24', accent3: '#fde68a' },
  { id: 'indigo',  label: 'Indigo',  accent: '#6366f1', accent2: '#818cf8', accent3: '#a5b4fc' },
  { id: 'fuchsia', label: 'Fuchsia', accent: '#d946ef', accent2: '#e879f9', accent3: '#f0abfc' },
  { id: 'crimson', label: 'Crimson', accent: '#ef4444', accent2: '#f87171', accent3: '#fca5a5' },
];

export const DEFAULT_THEME_PREFS = {
  mode: 'dark',
  accentId: 'violet',
  density: 'comfortable', // comfortable | compact
};

export function loadThemePrefs() {
  try {
    const parsed = JSON.parse(localStorage.getItem('cinevault_theme_prefs') || '{}');
    return {
      mode: THEME_MODES.some(m => m.id === parsed.mode) ? parsed.mode : 'dark',
      accentId: ACCENT_PRESETS.some(a => a.id === parsed.accentId) ? parsed.accentId : 'violet',
      density: parsed.density === 'compact' ? 'compact' : 'comfortable',
    };
  } catch {
    return { ...DEFAULT_THEME_PREFS };
  }
}

export function applyThemePrefs(prefs) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-theme', prefs.mode || 'dark');
  root.setAttribute('data-density', prefs.density || 'comfortable');
  const preset = ACCENT_PRESETS.find(a => a.id === prefs.accentId) || ACCENT_PRESETS[0];
  root.style.setProperty('--accent', preset.accent);
  root.style.setProperty('--accent2', preset.accent2);
  root.style.setProperty('--accent3', preset.accent3);
  root.style.setProperty('--glow', `0 0 30px ${preset.accent}38`);
  try {
    localStorage.setItem('cinevault_theme_prefs', JSON.stringify(prefs));
  } catch {}
}

export function ThemeSwitcher({ prefs, onChange }) {
  const [open, setOpen] = useState(false);
  const popRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e) => {
      if (popRef.current && !popRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const currentAccent = ACCENT_PRESETS.find(a => a.id === prefs.accentId) || ACCENT_PRESETS[0];
  const currentMode = THEME_MODES.find(m => m.id === prefs.mode) || THEME_MODES[0];

  return (
    <div ref={popRef} style={{ position: 'relative' }}>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => setOpen(v => !v)}
        title="Theme, Accent & Density"
        style={{ height: 32, padding: '0.2rem 0.65rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
      >
        <span>{currentMode.icon}</span>
        <span style={{ width: 10, height: 10, borderRadius: '50%', background: currentAccent.accent, boxShadow: `0 0 8px ${currentAccent.accent}` }} />
        <span className="hide-mobile">Theme</span>
      </button>

      {open && (
        <div className="cv-popover">
          <div className="cv-popover-label">Appearance</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.35rem', marginBottom: '0.85rem' }}>
            {THEME_MODES.map(m => (
              <button
                key={m.id}
                type="button"
                className={`btn btn-xs ${prefs.mode === m.id ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => onChange({ ...prefs, mode: m.id })}
              >
                {m.icon} {m.label}
              </button>
            ))}
          </div>

          <div className="cv-popover-label">Accent Color</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.4rem', marginBottom: '0.85rem' }}>
            {ACCENT_PRESETS.map(a => {
              const active = prefs.accentId === a.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  title={a.label}
                  onClick={() => onChange({ ...prefs, accentId: a.id })}
                  style={{
                    height: 28, borderRadius: 8, cursor: 'pointer',
                    background: a.accent,
                    border: active ? '2px solid #fff' : '1px solid rgba(255,255,255,0.2)',
                    boxShadow: active ? `0 0 12px ${a.accent}` : 'none',
                    transform: active ? 'scale(1.06)' : 'none',
                    transition: 'all 0.15s',
                  }}
                />
              );
            })}
          </div>

          <div className="cv-popover-label">Layout Density</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.35rem' }}>
            {[['comfortable', 'Comfortable'], ['compact', 'Compact']].map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                className={`btn btn-xs ${prefs.density === val ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => onChange({ ...prefs, density: val })}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
