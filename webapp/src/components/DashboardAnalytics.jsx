import React, { useMemo } from 'react';
import { Sparkline } from './Sparkline.jsx';

export function DashboardAnalytics({
  files = [],
  history = [],
  watchlist = [],
  watchProgressMap = {},
  watchedMap = {},
  releases = [],
  fmtSize,
  onOpenMovie,
}) {
  const stats = useMemo(() => {
    const flat = [];
    const walk = (nodes) => {
      for (const n of nodes) {
        if (n.type === 'file') flat.push(n);
        else if (n.children) walk(n.children);
      }
    };
    walk(files);

    let videoBytes = 0, audioBytes = 0, otherBytes = 0;
    flat.forEach(f => {
      const sz = f.size || 0;
      if (/\.(mp4|mkv|webm|avi|mov)$/i.test(f.name || '')) videoBytes += sz;
      else if (/\.(mp3|m4a|flac|wav|aac|ogg)$/i.test(f.name || '')) audioBytes += sz;
      else otherBytes += sz;
    });
    const totalBytes = Math.max(1, videoBytes + audioBytes + otherBytes);

    const totalWatchSec = Object.values(watchProgressMap || {}).reduce((s, v) => s + (v?.time || 0), 0);
    const watchedCount = Object.keys(watchedMap || {}).length;

    // Language / Industry breakdown from watchlist + releases
    const langCounts = {};
    [...watchlist, ...releases.slice(0, 60)].forEach(m => {
      const key = m?.industry || m?.language || 'Global';
      langCounts[key] = (langCounts[key] || 0) + 1;
    });
    const topLangs = Object.entries(langCounts).sort((a, b) => b[1] - a[1]).slice(0, 5);

    // Download history by date (last 10 buckets)
    const byDate = {};
    history.forEach(h => {
      const d = (h.created_at || '').slice(0, 10) || 'Recent';
      byDate[d] = (byDate[d] || 0) + 1;
    });
    const histSeries = Object.values(byDate).slice(-10);

    return { videoBytes, audioBytes, otherBytes, totalBytes, totalWatchSec, watchedCount, topLangs, histSeries };
  }, [files, history, watchlist, watchProgressMap, watchedMap, releases]);

  const lastWatchedEntry = useMemo(() => {
    const entries = Object.values(watchedMap || {}).sort((a, b) => (b.watchedAt || 0) - (a.watchedAt || 0));
    return entries[0] || null;
  }, [watchedMap]);

  const becauseYouWatched = useMemo(() => {
    if (!releases.length) return [];
    return releases.slice(0, 6);
  }, [releases]);

  const hrs = Math.floor(stats.totalWatchSec / 3600);
  const mins = Math.floor((stats.totalWatchSec % 3600) / 60);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', marginBottom: '1.5rem' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem' }}>
        {/* Watch Time & Activity */}
        <div className="m3-card">
          <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--accent2)', textTransform: 'uppercase', marginBottom: '0.35rem' }}>⏱ Watch Time &amp; Activity</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 800, marginBottom: '0.25rem' }}>{hrs}h {mins}m</div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text2)', marginBottom: '0.5rem' }}>
            {stats.watchedCount} marked watched · {Object.keys(watchProgressMap || {}).length} tracked
          </div>
          <Sparkline data={stats.histSeries.length >= 2 ? stats.histSeries : [1, 2, 3, 2, 4]} color="var(--accent)" height={30} />
        </div>

        {/* Storage Usage Breakdown */}
        <div className="m3-card">
          <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--cyan)', textTransform: 'uppercase', marginBottom: '0.45rem' }}>💾 Storage Breakdown</div>
          {[
            ['🎬 Video', stats.videoBytes, 'var(--accent)'],
            ['🎵 Audio', stats.audioBytes, 'var(--green)'],
            ['📄 Other', stats.otherBytes, 'var(--yellow)'],
          ].map(([lbl, bytes, col]) => {
            const pct = Math.round((bytes / stats.totalBytes) * 100);
            return (
              <div key={lbl} style={{ marginBottom: '0.4rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.73rem', marginBottom: 2 }}>
                  <span>{lbl}</span>
                  <span style={{ color: 'var(--text2)' }}>{fmtSize(bytes)} ({pct}%)</span>
                </div>
                <div style={{ height: 6, borderRadius: 999, background: 'var(--surface3)', overflow: 'hidden' }}>
                  <div style={{ width: `${pct}%`, height: '100%', background: col, borderRadius: 999 }} />
                </div>
              </div>
            );
          })}
        </div>

        {/* Industry / Language Breakdown */}
        <div className="m3-card">
          <div style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--pink)', textTransform: 'uppercase', marginBottom: '0.45rem' }}>🌐 Top Languages &amp; Industries</div>
          {stats.topLangs.length === 0 ? (
            <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>Browse Discovery to populate breakdown.</div>
          ) : stats.topLangs.map(([name, count]) => (
            <div key={name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', padding: '0.2rem 0', borderBottom: '1px solid var(--border)' }}>
              <span>{name}</span>
              <span className="badge badge-purple">{count}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Because you watched... */}
      {lastWatchedEntry && becauseYouWatched.length > 0 && (
        <div className="m3-card">
          <div className="card-header" style={{ marginBottom: '0.7rem' }}>
            <div>
              <div className="card-title" style={{ marginBottom: 0 }}>🎯 Because you watched "{lastWatchedEntry.title}"</div>
              <div className="card-subtitle">Similar picks from your active catalog</div>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '0.7rem' }}>
            {becauseYouWatched.map((m, idx) => (
              <div key={idx} className="m3-card" style={{ padding: '0.7rem', cursor: 'pointer' }} onClick={() => onOpenMovie?.(m)}>
                <div style={{ fontWeight: 700, fontSize: '0.82rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.cleanTitle || m.title}</div>
                <div style={{ fontSize: '0.7rem', color: 'var(--text2)', marginTop: 2 }}>{m.year} · {m.industry || 'Cinema'}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
