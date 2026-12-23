import React, { useState, useMemo, useEffect, useRef } from 'react';
import { THEME_MODES } from './ThemeSystem.jsx';

export function CommandPalette({
  open,
  onClose,
  navItems = [],
  movies = [],
  onSelectTab,
  onSelectMovie,
  onChangeTheme,
  themePrefs,
  onOpenShortcuts,
  onRandomPick,
  onEnableRemote,
}) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const commands = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = [];

    // Tabs
    navItems.forEach(n => {
      if (!q || n.label.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)) {
        list.push({
          id: `tab-${n.id}`,
          group: 'Navigation',
          icon: n.icon,
          label: `Go to ${n.label}`,
          run: () => { onSelectTab(n.id); onClose(); },
        });
      }
    });

    // Actions
    const actions = [
      { id: 'act-mood', icon: '🎭', label: 'Open Mood Picks', run: () => { onSelectTab('mood'); onClose(); } },
      { id: 'act-remote', icon: '📡', label: 'Enable Remote Access', run: () => { onEnableRemote?.(); onClose(); } },
      { id: 'act-party', icon: '🎉', label: 'Start Watch Party', run: () => { onSelectTab('party'); onClose(); } },
      { id: 'act-random', icon: '🎲', label: 'Surprise Me — Pick a Random Movie', run: () => { onRandomPick?.(); onClose(); } },
      { id: 'act-shortcuts', icon: '⌨️', label: 'Show Keyboard Shortcuts (?)', run: () => { onOpenShortcuts?.(); onClose(); } },
      ...THEME_MODES.map(m => ({
        id: `act-theme-${m.id}`,
        icon: m.icon,
        label: `Switch Theme to ${m.label}`,
        run: () => { onChangeTheme?.({ ...themePrefs, mode: m.id }); onClose(); },
      })),
      {
        id: 'act-density',
        icon: '📐',
        label: `Toggle Layout Density (${themePrefs?.density === 'compact' ? 'Comfortable' : 'Compact'})`,
        run: () => { onChangeTheme?.({ ...themePrefs, density: themePrefs?.density === 'compact' ? 'comfortable' : 'compact' }); onClose(); },
      },
    ];
    actions.forEach(a => {
      if (!q || a.label.toLowerCase().includes(q)) list.push({ ...a, group: 'Actions' });
    });

    // Movies
    if (movies.length > 0) {
      const matched = movies
        .filter(m => !q || `${m.cleanTitle || m.title || ''} ${m.year || ''} ${m.industry || ''}`.toLowerCase().includes(q))
        .slice(0, q ? 10 : 5);
      matched.forEach((m, i) => {
        list.push({
          id: `mov-${i}-${m.title}`,
          group: 'Movies & Shows',
          icon: '🎬',
          label: `${m.cleanTitle || m.title}${m.year ? ` (${m.year})` : ''}`,
          sub: m.industry || m.studio || '',
          run: () => { onSelectMovie?.(m); onClose(); },
        });
      });
    }

    return list.slice(0, 22);
  }, [query, navItems, movies, onSelectTab, onSelectMovie, onChangeTheme, themePrefs, onOpenShortcuts, onRandomPick, onClose]);

  if (!open) return null;

  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIdx(i => (i + 1) % Math.max(1, commands.length)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIdx(i => (i - 1 + Math.max(1, commands.length)) % Math.max(1, commands.length)); }
    else if (e.key === 'Enter' && commands[activeIdx]) { e.preventDefault(); commands[activeIdx].run(); }
  };

  return (
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 1300, alignItems: 'flex-start', paddingTop: '10vh' }}>
      <div
        className="modal-content"
        onClick={e => e.stopPropagation()}
        style={{ maxWidth: 600, width: '92%', padding: '0.85rem', borderRadius: 18 }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', paddingBottom: '0.65rem', borderBottom: '1px solid var(--border)' }}>
          <span style={{ fontSize: '1.1rem' }}>⌘</span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => { setQuery(e.target.value); setActiveIdx(0); }}
            onKeyDown={onKeyDown}
            placeholder="Search movies, jump to tabs, or run actions…"
            style={{ flex: 1, background: 'transparent', border: 'none', color: 'var(--text)', fontSize: '0.95rem', outline: 'none', fontFamily: 'inherit' }}
          />
          <kbd className="cv-kbd">ESC</kbd>
        </div>

        <div style={{ maxHeight: 380, overflowY: 'auto', marginTop: '0.55rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
          {commands.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--muted)', fontSize: '0.84rem' }}>No matching commands or movies.</div>
          ) : commands.map((cmd, idx) => (
            <button
              key={cmd.id}
              type="button"
              onClick={cmd.run}
              onMouseEnter={() => setActiveIdx(idx)}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.65rem',
                padding: '0.55rem 0.75rem', borderRadius: 10, border: 'none', cursor: 'pointer', textAlign: 'left',
                background: idx === activeIdx ? 'rgba(124,106,247,0.2)' : 'transparent',
                color: 'var(--text)', fontFamily: 'inherit', fontSize: '0.84rem',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', minWidth: 0 }}>
                <span>{cmd.icon}</span>
                <span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cmd.label}</span>
                {cmd.sub && <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>· {cmd.sub}</span>}
              </span>
              <span style={{ fontSize: '0.66rem', color: 'var(--accent2)', fontWeight: 700, textTransform: 'uppercase' }}>{cmd.group}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
