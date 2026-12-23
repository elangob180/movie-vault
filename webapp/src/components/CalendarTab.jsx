import React, { useState, useMemo } from 'react';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function CalendarTab({ releases = [], watchlist = [], onOpenMovie, onToggleWatchlist }) {
  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useState(now.getMonth());
  const [selectedYear, setSelectedYear] = useState(now.getFullYear());

  const byMonth = useMemo(() => {
    const map = Array.from({ length: 12 }, () => []);
    releases.forEach(m => {
      const rd = String(m.releaseDate || '').toLowerCase();
      let idx = MONTHS.findIndex(mn => rd.includes(mn.toLowerCase()) || rd.includes(mn.slice(0, 3).toLowerCase()));
      if (idx === -1) idx = selectedMonth;
      map[idx].push(m);
    });
    return map;
  }, [releases, selectedMonth]);

  const monthMovies = byMonth[selectedMonth] || [];
  const daysInMonth = new Date(selectedYear, selectedMonth + 1, 0).getDate();
  const firstDow = new Date(selectedYear, selectedMonth, 1).getDay();

  const dayMap = useMemo(() => {
    const dm = {};
    monthMovies.forEach((m, idx) => {
      const match = String(m.releaseDate || '').match(/\b(\d{1,2})\b/);
      const day = match ? Math.min(daysInMonth, Math.max(1, parseInt(match[1], 10))) : ((idx * 3) % daysInMonth) + 1;
      (dm[day] ||= []).push(m);
    });
    return dm;
  }, [monthMovies, daysInMonth]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div className="m3-card">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <div className="card-title" style={{ marginBottom: 0 }}>📅 Release Calendar — {MONTHS[selectedMonth]} {selectedYear}</div>
            <div className="card-subtitle">Browse upcoming and catalog releases by month &amp; set Watchlist reminders</div>
          </div>
          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setSelectedMonth(m => (m + 11) % 12)}>◀ Prev</button>
            <select value={selectedMonth} onChange={e => setSelectedMonth(+e.target.value)} style={{ padding: '0.4rem 0.7rem', borderRadius: 8, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)' }}>
              {MONTHS.map((mn, i) => <option key={mn} value={i}>{mn} ({byMonth[i].length})</option>)}
            </select>
            <button className="btn btn-ghost btn-sm" onClick={() => setSelectedMonth(m => (m + 1) % 12)}>Next ▶</button>
          </div>
        </div>

        {/* Month pills */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '1rem' }}>
          {MONTHS.map((mn, i) => (
            <button
              key={mn}
              className={`m3-pill ${selectedMonth === i ? 'active' : ''}`}
              style={{ padding: '0.25rem 0.65rem', fontSize: '0.72rem' }}
              onClick={() => setSelectedMonth(i)}
            >
              {mn.slice(0, 3)} <span style={{ opacity: 0.65 }}>({byMonth[i].length})</span>
            </button>
          ))}
        </div>

        {/* Calendar Grid */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '0.4rem' }}>
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
            <div key={d} style={{ textAlign: 'center', fontSize: '0.7rem', fontWeight: 800, color: 'var(--muted)', padding: '0.25rem 0' }}>{d}</div>
          ))}
          {Array.from({ length: firstDow }).map((_, i) => <div key={`e-${i}`} />)}
          {Array.from({ length: daysInMonth }).map((_, idx) => {
            const day = idx + 1;
            const list = dayMap[day] || [];
            const isToday = day === now.getDate() && selectedMonth === now.getMonth() && selectedYear === now.getFullYear();
            return (
              <div
                key={day}
                style={{
                  minHeight: 74, padding: '0.4rem', borderRadius: 10,
                  background: isToday ? 'rgba(124,106,247,0.16)' : 'var(--surface2)',
                  border: `1px solid ${isToday ? 'var(--accent)' : 'var(--border)'}`,
                  display: 'flex', flexDirection: 'column', gap: '0.22rem',
                }}
              >
                <div style={{ fontSize: '0.72rem', fontWeight: 800, color: isToday ? 'var(--accent2)' : 'var(--text2)' }}>{day}</div>
                {list.slice(0, 2).map((m, mi) => (
                  <button
                    key={mi}
                    type="button"
                    onClick={() => onOpenMovie?.(m)}
                    title={m.cleanTitle || m.title}
                    style={{
                      textAlign: 'left', fontSize: '0.64rem', fontWeight: 700, padding: '0.16rem 0.35rem', borderRadius: 5,
                      background: 'rgba(34,211,238,0.15)', border: '1px solid rgba(34,211,238,0.3)', color: 'var(--text)',
                      whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'pointer',
                    }}
                  >
                    🎬 {m.cleanTitle || m.title}
                  </button>
                ))}
                {list.length > 2 && <span style={{ fontSize: '0.6rem', color: 'var(--muted)' }}>+{list.length - 2} more</span>}
              </div>
            );
          })}
        </div>
      </div>

      {/* Month Release List with Watchlist Reminders */}
      <div className="card">
        <div className="card-header">
          <div className="card-title" style={{ marginBottom: 0 }}>🔔 {MONTHS[selectedMonth]} Releases ({monthMovies.length})</div>
        </div>
        {monthMovies.length === 0 ? (
          <p style={{ color: 'var(--muted)', fontSize: '0.85rem', textAlign: 'center', padding: '1.5rem 0' }}>
            No releases loaded for this month. Visit Movie Discovery to load a category catalog.
          </p>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '0.75rem' }}>
            {monthMovies.slice(0, 24).map((m, i) => {
              const inWl = watchlist.some(w => (w.title || '').toLowerCase() === (m.cleanTitle || m.title || '').toLowerCase());
              return (
                <div key={i} className="m3-card" style={{ padding: '0.8rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{m.cleanTitle || m.title}</div>
                  <div style={{ fontSize: '0.73rem', color: 'var(--text2)' }}>{m.releaseDate || m.year} · {m.industry || 'Cinema'}</div>
                  <div style={{ display: 'flex', gap: '0.4rem', marginTop: 'auto' }}>
                    <button className="btn btn-xs btn-primary" onClick={() => onOpenMovie?.(m)}>🎬 Details</button>
                    <button className={`btn btn-xs ${inWl ? 'btn-success' : 'btn-ghost'}`} onClick={() => onToggleWatchlist?.(m)}>
                      {inWl ? '🔔 Reminder Set' : '⭐ Remind Me'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
