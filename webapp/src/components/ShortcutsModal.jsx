import React from 'react';

const SHORTCUT_GROUPS = [
  {
    title: 'Global Navigation',
    items: [
      ['Ctrl + K', 'Open Command Palette / Focus Search'],
      ['?', 'Toggle Keyboard Shortcuts Help'],
      ['Esc', 'Close Active Modal / Palette'],
      ['Alt + 1..9', 'Jump to Sidebar Tab'],
    ],
  },
  {
    title: 'Video Player',
    items: [
      ['Space', 'Play / Pause'],
      ['← / →', 'Seek -5s / +5s'],
      ['↑ / ↓', 'Volume Up / Down'],
      ['M', 'Mute / Unmute'],
      ['F', 'Toggle Fullscreen'],
      ['B', 'Add Bookmark / Chapter Marker'],
      ['1 / 2 / 3 / 4', 'Playback Speed 0.5x / 1x / 1.5x / 2x'],
    ],
  },
];

export function ShortcutsModal({ open, onClose }) {
  if (!open) return null;
  return (
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 1200 }}>
      <div
        className="modal-content"
        onClick={e => e.stopPropagation()}
        style={{ maxWidth: 560, width: '92%', padding: '1.5rem' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <div>
            <div style={{ fontSize: '1.15rem', fontWeight: 800 }}>⌨️ Keyboard Shortcuts</div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text2)' }}>Navigate CineVault faster without lifting your hands</div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>✕</button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
          {SHORTCUT_GROUPS.map(g => (
            <div key={g.title}>
              <div style={{ fontSize: '0.72rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--accent2)', marginBottom: '0.5rem' }}>
                {g.title}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                {g.items.map(([key, desc]) => (
                  <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.45rem 0.65rem', borderRadius: 10, background: 'var(--surface2)', border: '1px solid var(--border)' }}>
                    <span style={{ fontSize: '0.82rem', color: 'var(--text)' }}>{desc}</span>
                    <kbd className="cv-kbd">{key}</kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
