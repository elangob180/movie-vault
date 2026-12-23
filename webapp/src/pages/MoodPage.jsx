import React, { useState, useEffect, useMemo } from 'react';

const MOODS = [
  { id: 'happy', label: 'Happy', icon: '😊', grad: 'linear-gradient(135deg,#fbbf2433,#f59e0b18)', color: '#fbbf24' },
  { id: 'sad', label: 'Sad', icon: '🥺', grad: 'linear-gradient(135deg,#60a5fa33,#3b82f618)', color: '#60a5fa' },
  { id: 'romantic', label: 'Romantic', icon: '💖', grad: 'linear-gradient(135deg,#f472b633,#ec489918)', color: '#f472b6' },
  { id: 'thrilled', label: 'Thrilled', icon: '⚡', grad: 'linear-gradient(135deg,#a78bfa33,#7c6af718)', color: '#a78bfa' },
  { id: 'scared', label: 'Scared', icon: '👻', grad: 'linear-gradient(135deg,#ef444433,#b91c1c18)', color: '#ef4444' },
  { id: 'motivated', label: 'Motivated', icon: '🔥', grad: 'linear-gradient(135deg,#f9731633,#ea580c18)', color: '#f97316' },
  { id: 'relaxed', label: 'Relaxed', icon: '🌿', grad: 'linear-gradient(135deg,#34d39933,#10b98118)', color: '#34d399' },
  { id: 'nostalgic', label: 'Nostalgic', icon: '📼', grad: 'linear-gradient(135deg,#eab30833,#ca8a0418)', color: '#eab308' },
  { id: 'family', label: 'Family Time', icon: '👨‍👩‍👧‍👦', grad: 'linear-gradient(135deg,#10b98133,#05966918)', color: '#10b981' },
  { id: 'mind_bending', label: 'Mind-Bending', icon: '🌀', grad: 'linear-gradient(135deg,#06b6d433,#0891b218)', color: '#06b6d4' },
  { id: 'action_rush', label: 'Action Rush', icon: '💥', grad: 'linear-gradient(135deg,#f43f5e33,#e11d4818)', color: '#f43f5e' },
  { id: 'laugh_out_loud', label: 'Laugh Out Loud', icon: '😂', grad: 'linear-gradient(135deg,#ec489933,#db277718)', color: '#ec4899' },
];

const LANGS = ['Tamil', 'English', 'Telugu', 'Malayalam', 'Hindi', 'Kannada', 'Japanese', 'Korean'];

function getSourceBadgeMeta(item) {
  if (item.path || item.industry === 'Library' || item._isLocal) {
    return { label: 'LOCAL LIBRARY', bg: 'rgba(16,185,129,0.9)', icon: '📂' };
  }
  const src = `${item.source || ''} ${item.studio || ''} ${item.downloadUrl || ''}`.toLowerCase();
  if (src.includes('anilist')) return { label: 'ANILIST LIVE', bg: 'rgba(245,158,11,0.92)', icon: '⛩️' };
  if (src.includes('yts')) return { label: 'YTS WORLDWIDE', bg: 'rgba(34,211,238,0.9)', icon: '🌍' };
  if (src.includes('archive')) return { label: 'ARCHIVE.ORG', bg: 'rgba(99,102,241,0.9)', icon: '🎞' };
  if (src.includes('isaidub')) return { label: 'ISAIDUB LIVE', bg: 'rgba(245,158,11,0.9)', icon: '🟡' };
  if (src.includes('moviesdada')) return { label: 'MOVIESDADA LIVE', bg: 'rgba(16,185,129,0.9)', icon: '🟢' };
  return { label: 'LIVE CATALOG', bg: 'rgba(124,106,247,0.92)', icon: '✨' };
}

function MoodPickCard({ item, moodColor, apiBase, onOpenMovie, onPlayLocal, onGetDownload, onQueueMovie, onTrailer, onWatchlist, onDismiss }) {
  const [poster, setPoster] = useState(item.posterUrl || item.poster || '');
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    const initial = item.posterUrl || item.poster || '';
    setPoster(initial);
    setImgFailed(false);
    if (!initial && (item.cleanTitle || item.title) && !item.path) {
      let cancelled = false;
      fetch(`${apiBase}/api/movie-poster?title=${encodeURIComponent(item.cleanTitle || item.title)}&year=${encodeURIComponent(item.year || '')}&industry=${encodeURIComponent(item.industry || '')}`)
        .then(r => r.json())
        .then(d => { if (!cancelled && d?.posterUrl) setPoster(d.posterUrl); })
        .catch(() => {});
      return () => { cancelled = true; };
    }
  }, [item.posterUrl, item.poster, item.cleanTitle, item.title, item.year, item.industry, item.path, apiBase]);

  const srcMeta = getSourceBadgeMeta(item);
  const isLocal = Boolean(item.path || item.industry === 'Library');
  const title = item.cleanTitle || item.title || 'Untitled';
  const hue = [...title].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  const matchPct = Math.min(99, Math.max(68, Math.round(55 + (item.moodScore || 20) * 0.6)));

  return (
    <div
      className="movie-card"
      style={{
        display: 'flex', flexDirection: 'column', overflow: 'hidden', borderRadius: 16,
        border: `1px solid ${moodColor}33`, background: 'var(--surface)', cursor: 'pointer',
      }}
      onClick={() => isLocal ? onPlayLocal?.(item.path) : onOpenMovie?.(item)}
    >
      {/* 2:3 Poster Area */}
      <div style={{
        position: 'relative', aspectRatio: '2 / 3', overflow: 'hidden',
        background: `linear-gradient(155deg, hsl(${hue}, 48%, 14%) 0%, hsl(${(hue + 50) % 360}, 52%, 9%) 100%)`,
      }}>
        {poster && !imgFailed ? (
          <img
            src={poster}
            alt={title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', transition: 'transform 0.35s ease' }}
          />
        ) : (
          <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '1rem', textAlign: 'center', gap: '0.5rem' }}>
            <div style={{ fontSize: '2.5rem', opacity: 0.45 }}>{isLocal ? '📂' : '🎬'}</div>
            <div style={{ fontFamily: 'Outfit, sans-serif', fontWeight: 800, fontSize: '0.95rem', color: '#fff', lineHeight: 1.25 }}>{title}</div>
          </div>
        )}

        {/* Top gradient & Source + Match Badges */}
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(7,7,17,0.55) 0%, transparent 32%, transparent 55%, rgba(7,7,17,0.95) 100%)', pointerEvents: 'none' }} />

        <div style={{ position: 'absolute', top: 8, left: 8, right: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
          <span style={{
            fontSize: '0.6rem', fontWeight: 800, letterSpacing: '0.04em', padding: '0.2rem 0.5rem', borderRadius: 999,
            background: srcMeta.bg, color: '#fff', maxWidth: '68%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            boxShadow: '0 4px 12px rgba(0,0,0,0.45)',
          }}>
            {srcMeta.icon} {srcMeta.label}
          </span>
          <span style={{
            fontSize: '0.62rem', fontWeight: 800, padding: '0.18rem 0.45rem', borderRadius: 999,
            background: 'rgba(15,15,30,0.82)', border: `1px solid ${moodColor}77`, color: moodColor, flexShrink: 0,
          }}>
            {matchPct}%
          </span>
        </div>

        {/* Bottom Info Over Poster */}
        <div style={{ position: 'absolute', bottom: 8, left: 8, right: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ fontWeight: 800, fontSize: '0.88rem', color: '#fff', lineHeight: 1.2, textShadow: '0 2px 6px rgba(0,0,0,0.9)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {title}
          </div>
          <div style={{ display: 'flex', gap: 6, fontSize: '0.68rem', color: 'rgba(255,255,255,0.8)', flexWrap: 'wrap' }}>
            {item.year && <span>📅 {item.year}</span>}
            {item.quality && <span>· {item.quality}</span>}
            {item.language && <span>· {item.language}</span>}
          </div>
        </div>
      </div>

      {/* Why This Pick + Actions */}
      <div style={{ padding: '0.65rem 0.7rem', display: 'flex', flexDirection: 'column', gap: '0.5rem', flex: 1 }}>
        <div style={{
          fontSize: '0.7rem', fontWeight: 600, color: 'var(--cyan)',
          background: 'rgba(34,211,238,0.08)', border: '1px solid rgba(34,211,238,0.2)',
          borderRadius: 8, padding: '0.28rem 0.5rem', lineHeight: 1.3,
        }}>
          💡 {item.whyPick}
        </div>
        <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap', marginTop: 'auto' }} onClick={e => e.stopPropagation()}>
          {isLocal ? (
            <button className="btn btn-xs btn-success" onClick={() => onPlayLocal?.(item.path)}>▶ Play Local</button>
          ) : (
            <>
              {item.downloadUrl && <button className="btn btn-xs btn-success" onClick={() => onGetDownload?.(item.downloadUrl)}>⬇ Get</button>}
              {item.downloadUrl && <button className="btn btn-xs btn-ghost" onClick={() => onQueueMovie?.(item)}>➕ Queue</button>}
            </>
          )}
          <button className="btn btn-xs btn-ghost" onClick={() => onTrailer?.(title)} title="Watch Trailer">▶</button>
          <button className="btn btn-xs btn-ghost" onClick={() => onWatchlist?.(item)} title="Add to Watchlist">⭐</button>
          <button className="btn btn-xs btn-ghost" style={{ color: 'var(--red)', marginLeft: 'auto' }} title="Not Interested" onClick={() => onDismiss?.(item)}>👎</button>
        </div>
      </div>
    </div>
  );
}

export function MoodPage({
  apiBase,
  catalogItems = [],
  onOpenMovie,
  onPlayLocal,
  onGetDownload,
  onQueueMovie,
  onTrailer,
  onWatchlist,
  onToast,
}) {
  const [selectedMood, setSelectedMood] = useState('happy');
  const [timeAvailable, setTimeAvailable] = useState('any');
  const [company, setCompany] = useState('alone');
  const [languages, setLanguages] = useState([]);
  const [sourceScope, setSourceScope] = useState('both'); // both | live | library
  const [useAI, setUseAI] = useState(false);
  const [hasAIKey, setHasAIKey] = useState(false);
  const [picks, setPicks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [liveCatalog, setLiveCatalog] = useState([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [weeklyHistory, setWeeklyHistory] = useState([]);

  const fetchHistory = async () => {
    try {
      const r = await fetch(`${apiBase}/api/mood/history`);
      const d = await r.json();
      if (d?.success) {
        setWeeklyHistory(d.weekly || []);
        setHasAIKey(Boolean(d.hasAIKey));
      }
    } catch {}
  };

  // Auto-fetch LIVE catalogs (Worldwide + Regional) so Mood Picks ALWAYS show live movies/series/anime alongside local files!
  const fetchLiveCatalogs = async () => {
    setLiveLoading(true);
    try {
      const yr = new Date().getFullYear();
      const [wwRes, regRes, dubRes] = await Promise.allSettled([
        fetch(`${apiBase}/api/worldwide-search?q=&type=all&language=all&year=all&page=1`).then(r => r.json()),
        fetch(`${apiBase}/api/upcoming-releases?lang=kollywood&years=${yr}`).then(r => r.json()),
        fetch(`${apiBase}/api/upcoming-releases?lang=tamildubd&years=All`).then(r => r.json()),
      ]);
      const combined = [];
      if (wwRes.status === 'fulfilled' && Array.isArray(wwRes.value?.results)) combined.push(...wwRes.value.results);
      if (regRes.status === 'fulfilled' && Array.isArray(regRes.value?.movies)) combined.push(...regRes.value.movies.slice(0, 60));
      if (dubRes.status === 'fulfilled' && Array.isArray(dubRes.value?.movies)) combined.push(...dubRes.value.movies.slice(0, 48));
      setLiveCatalog(combined);
    } catch {}
    setLiveLoading(false);
  };

  useEffect(() => {
    fetchHistory();
    fetchLiveCatalogs();
  }, [apiBase]);

  // Merge Live + App catalogs + Local Library based on sourceScope
  const mergedPool = useMemo(() => {
    const localItems = catalogItems.filter(x => Boolean(x.path || x.industry === 'Library'));
    const appLiveItems = catalogItems.filter(x => !x.path && x.industry !== 'Library');
    const allLive = [...liveCatalog, ...appLiveItems];

    const dedupe = (arr) => {
      const seen = new Set();
      return arr.filter(x => {
        const k = String(x.cleanTitle || x.title || x.name || '').toLowerCase().trim();
        if (!k || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    };

    if (sourceScope === 'live') return dedupe(allLive);
    if (sourceScope === 'library') return dedupe(localItems);
    // 'both': interleave live + local so live posters show prominently alongside downloaded files
    return dedupe([...allLive, ...localItems]);
  }, [liveCatalog, catalogItems, sourceScope]);

  const runMoodSearch = async (moodId = selectedMood, logHistory = true) => {
    if (!mergedPool.length) return;
    setLoading(true);
    try {
      const r = await fetch(`${apiBase}/api/mood/recommend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mood: moodId,
          timeAvailable,
          languages,
          company,
          useAI,
          logHistory,
          items: mergedPool.slice(0, 300),
        }),
      });
      const d = await r.json();
      if (d?.success) {
        setPicks(d.picks || []);
        setHasAIKey(Boolean(d.hasAIKey));
        if (d.aiFallback) onToast?.('AI Picks unavailable — switched to built-in Mood Engine', 'info');
        if (logHistory) fetchHistory();
      }
    } catch {
      onToast?.('Could not fetch mood picks', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (mergedPool.length > 0) runMoodSearch(selectedMood, false);
  }, [selectedMood, timeAvailable, company, languages.join(','), useAI, sourceScope, mergedPool.length]);

  const toggleLang = (l) => setLanguages(prev => prev.includes(l) ? prev.filter(x => x !== l) : [...prev, l]);

  const handleNotInterested = async (item) => {
    const key = item._moodKey || item.id || item.downloadUrl || item.title;
    setPicks(prev => prev.filter(p => (p._moodKey || p.id || p.title) !== key));
    try {
      await fetch(`${apiBase}/api/mood/dismiss`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ movieKey: key, title: item.cleanTitle || item.title }),
      });
      onToast?.(`Hidden "${item.cleanTitle || item.title}" from future mood picks`, 'info');
    } catch {}
  };

  const handleSurpriseMe = () => {
    const randMood = MOODS[Math.floor(Math.random() * MOODS.length)];
    setSelectedMood(randMood.id);
    runMoodSearch(randMood.id, true);
    onToast?.(`🎲 Surprise Mood: ${randMood.icon} ${randMood.label}`, 'info');
  };

  const activeMoodObj = MOODS.find(m => m.id === selectedMood) || MOODS[0];
  const maxWeekly = useMemo(() => Math.max(1, ...weeklyHistory.map(w => w.count || 0)), [weeklyHistory]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Mood Picker Hero */}
      <div className="m3-card">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <div className="card-title" style={{ marginBottom: 0 }}>🎭 How Are You Feeling Today?</div>
            <div className="card-subtitle">Scores live movies, web series &amp; anime (YTS, AniList, IsaiDub, MoviesDada, Archive.org) plus your local Library</div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            {hasAIKey && (
              <label className="m3-pill" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={useAI} onChange={e => setUseAI(e.target.checked)} />
                ✨ AI Picks
              </label>
            )}
            <button className="btn btn-ghost btn-sm" onClick={fetchLiveCatalogs} disabled={liveLoading}>
              {liveLoading ? '⟳ Loading Live…' : '🌐 Refresh Live'}
            </button>
            <button className="btn btn-primary btn-sm" onClick={handleSurpriseMe}>🎲 Surprise Me</button>
          </div>
        </div>

        {/* 12 Animated Mood Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '0.65rem', marginBottom: '1rem' }}>
          {MOODS.map(m => {
            const active = selectedMood === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => { setSelectedMood(m.id); runMoodSearch(m.id, true); }}
                style={{
                  padding: '0.85rem 0.65rem', borderRadius: 14, cursor: 'pointer', fontFamily: 'inherit',
                  background: m.grad,
                  border: `1.5px solid ${active ? m.color : 'var(--border)'}`,
                  boxShadow: active ? `0 0 20px ${m.color}44` : 'none',
                  transform: active ? 'translateY(-3px) scale(1.02)' : 'none',
                  transition: 'all 0.2s cubic-bezier(0.22,1,0.36,1)',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.35rem', color: 'var(--text)',
                }}
              >
                <span style={{ fontSize: '1.8rem' }}>{m.icon}</span>
                <span style={{ fontWeight: 800, fontSize: '0.8rem', color: active ? m.color : 'var(--text)' }}>{m.label}</span>
              </button>
            );
          })}
        </div>

        {/* Extra Controls: Source Scope, Time, Company, Languages */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem', paddingTop: '0.85rem', borderTop: '1px solid var(--border)' }}>
          <div>
            <div className="cv-popover-label">📡 Source Scope</div>
            <div style={{ display: 'flex', gap: '0.32rem', flexWrap: 'wrap' }}>
              {[['both', '✨ Live + Library'], ['live', '🌐 Live Only'], ['library', '📂 Library Only']].map(([v, l]) => (
                <button key={v} className={`m3-pill ${sourceScope === v ? 'active' : ''}`} style={{ padding: '0.24rem 0.62rem', fontSize: '0.72rem' }} onClick={() => setSourceScope(v)}>{l}</button>
              ))}
            </div>
          </div>

          <div>
            <div className="cv-popover-label">⏱ Time Available</div>
            <div style={{ display: 'flex', gap: '0.32rem', flexWrap: 'wrap' }}>
              {[['any', 'Any'], ['under90', '< 90 min'], ['two_hours', '~2 hrs'], ['binge', 'Binge Series']].map(([v, l]) => (
                <button key={v} className={`m3-pill ${timeAvailable === v ? 'active' : ''}`} style={{ padding: '0.24rem 0.62rem', fontSize: '0.72rem' }} onClick={() => setTimeAvailable(v)}>{l}</button>
              ))}
            </div>
          </div>

          <div>
            <div className="cv-popover-label">👥 Who Is Watching</div>
            <div style={{ display: 'flex', gap: '0.32rem', flexWrap: 'wrap' }}>
              {[['alone', '🧍 Alone'], ['partner', '💑 Partner'], ['family', '👨‍👩‍👧 Family'], ['friends', '🎉 Friends']].map(([v, l]) => (
                <button key={v} className={`m3-pill ${company === v ? 'active' : ''}`} style={{ padding: '0.24rem 0.62rem', fontSize: '0.72rem' }} onClick={() => setCompany(v)}>{l}</button>
              ))}
            </div>
          </div>

          <div>
            <div className="cv-popover-label">🌐 Languages</div>
            <div style={{ display: 'flex', gap: '0.28rem', flexWrap: 'wrap' }}>
              {LANGS.map(l => (
                <button key={l} className={`m3-pill ${languages.includes(l) ? 'active' : ''}`} style={{ padding: '0.22rem 0.55rem', fontSize: '0.7rem' }} onClick={() => toggleLang(l)}>{l}</button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Your Mood This Week Mini Chart */}
      {weeklyHistory.length > 0 && (
        <div className="card">
          <div className="card-title" style={{ marginBottom: '0.65rem' }}>📊 Your Mood This Week</div>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', height: 90, paddingTop: '0.5rem', overflowX: 'auto' }}>
            {weeklyHistory.map(w => {
              const m = MOODS.find(x => x.id === w.mood) || { icon: '🎬', label: w.mood, color: 'var(--accent)' };
              const pct = Math.max(18, Math.round((w.count / maxWeekly) * 100));
              return (
                <div key={w.mood} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 64 }}>
                  <span style={{ fontSize: '0.7rem', fontWeight: 800, color: m.color }}>{w.count}</span>
                  <div style={{ width: 28, height: `${pct * 0.55}px`, borderRadius: '8px 8px 3px 3px', background: m.color, opacity: 0.85 }} />
                  <span style={{ fontSize: '0.68rem', color: 'var(--text2)' }}>{m.icon} {m.label.split(' ')[0]}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Results Poster Grid */}
      <div className="card">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div className="card-title" style={{ marginBottom: 0 }}>
            ✨ {activeMoodObj.icon} {activeMoodObj.label} Picks ({picks.length})
          </div>
          <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
            <span className="badge badge-cyan">{liveCatalog.length} Live Loaded</span>
            {(loading || liveLoading) && <span className="badge badge-yellow">Loading…</span>}
          </div>
        </div>

        {picks.length === 0 ? (
          <p style={{ color: 'var(--muted)', textAlign: 'center', padding: '2rem 0', fontSize: '0.85rem' }}>
            {liveLoading ? 'Fetching live movies, web series & anime…' : 'No matching picks for this filter. Try clearing your language filter or switching Source Scope.'}
          </p>
        ) : (
          <div className="movie-grid">
            {picks.map((m, idx) => (
              <MoodPickCard
                key={m._moodKey || m.id || idx}
                item={m}
                moodColor={activeMoodObj.color}
                apiBase={apiBase}
                onOpenMovie={onOpenMovie}
                onPlayLocal={onPlayLocal}
                onGetDownload={onGetDownload}
                onQueueMovie={onQueueMovie}
                onTrailer={onTrailer}
                onWatchlist={onWatchlist}
                onDismiss={handleNotInterested}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
