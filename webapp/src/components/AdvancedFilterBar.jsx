import React, { useState, useMemo, useEffect } from 'react';

export const GENRE_LIST = [
  'Action', 'Thriller', 'Comedy', 'Horror', 'Sci-Fi', 'Romance', 'Drama', 'Family',
  'Crime', 'Fantasy', 'Animation', 'Documentary', 'War', 'Biopic', 'Mystery', 'Musical',
];

export const LANGUAGE_LIST = [
  'Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Hindi', 'English', 'Japanese', 'Korean', 'Chinese', 'French', 'Spanish',
];

export const INDUSTRY_FILTER_LIST = [
  'Kollywood', 'Tollywood', 'Malayalam', 'Bollywood', 'Hollywood', 'Kannada', 'Anime', 'Web Series', 'Worldwide',
];

export const CONTENT_TYPES = ['Movie', 'Web Series', 'Anime', 'Documentary'];

export const QUALITY_MULTI = ['4K', '1080p', '720p', 'BluRay', 'HDRip', 'WebRip', 'DVDRip', 'HD', 'CAM'];

export const AUDIO_OPTIONS = ['Any', 'Single', 'Dual', 'Multi-Audio'];

export const EXTRA_SORTS = [
  { id: '', label: 'Default Sort' },
  { id: 'rating', label: '★ Rating' },
  { id: 'popularity', label: '🔥 Popularity' },
  { id: 'recent', label: '🕒 Recently Added' },
  { id: 'runtime', label: '⏱ Runtime' },
  { id: 'downloads', label: '⬇ Most Downloaded' },
  { id: 'random', label: '🎲 Random Shuffle' },
];

export const DEFAULT_ADV_FILTERS = {
  genres: [],
  genreMode: 'OR', // OR | AND
  yearFrom: 1980,
  yearTo: new Date().getFullYear(),
  useYearRange: false,
  minRating: 0,
  maxRuntime: 240,
  useRuntime: false,
  languages: [],
  industries: [],
  contentTypes: [],
  qualities: [],
  audio: 'Any',
  hasSubtitles: false,
  personal: {
    downloadState: 'any', // any | downloaded | not_downloaded
    watchState: 'any',    // any | watched | unwatched | in_progress
    inWatchlist: false,
    favourites: false,
    ratedByMe: false,
    hasNotes: false,
  },
  peopleQuery: '',
  extraSort: '',
  quickFilter: '', // '' | top_rated | new_month | dubbed | 4k | hidden_gems
};

function parseItemYear(item) {
  const m = String(item?.year || item?.releaseDate || item?.title || '').match(/\b(19\d{2}|20\d{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

function parseItemRating(item, userMeta) {
  if (userMeta?.rating > 0) return Number(userMeta.rating);
  if (typeof item?.rating === 'number') return item.rating;
  const m = String(item?.quality || item?.description || '').match(/★\s*([\d.]+)/);
  if (m) return parseFloat(m[1]);
  return 0;
}

function parseItemRuntime(item) {
  const m = String(item?.duration || item?.runtime || '').match(/(\d+)\s*min/i);
  return m ? parseInt(m[1], 10) : null;
}

export function applyAdvancedFilters(items = [], adv = DEFAULT_ADV_FILTERS, ctx = {}) {
  const {
    getKey = (x) => x.id || x.downloadUrl || x.path || x.title,
    downloadedSet = new Set(),
    watchlistSet = new Set(),
    watchedMap = {},
    watchProgressMap = {},
    userMetaMap = {},
    subtitleSet = new Set(),
    downloadCounts = {},
  } = ctx;

  const currentYear = new Date().getFullYear();
  const currentMonthName = new Date().toLocaleString('en-US', { month: 'long' }).toLowerCase();

  let out = items.filter((item) => {
    const key = getKey(item);
    const titleLower = String(item?.cleanTitle || item?.title || item?.name || '').toLowerCase();
    const blob = `${item?.title || ''} ${item?.cleanTitle || ''} ${item?.studio || ''} ${item?.cast || ''} ${item?.industry || ''} ${item?.language || ''} ${item?.quality || ''} ${item?.genre || ''} ${item?.mediaType || ''}`.toLowerCase();
    const meta = userMetaMap[key] || {};
    const yr = parseItemYear(item);
    const rating = parseItemRating(item, meta);
    const rt = parseItemRuntime(item);

    // Quick filters
    if (adv.quickFilter === 'top_rated' && rating < 7.0 && !blob.includes('4k') && !blob.includes('bluray')) return false;
    if (adv.quickFilter === 'new_month') {
      const rd = String(item?.releaseDate || '').toLowerCase();
      if (yr !== currentYear && !rd.includes(currentMonthName)) return false;
    }
    if (adv.quickFilter === 'dubbed' && !/\b(dubbed|dual|multi-audio|multi audio|isaidub)\b/i.test(blob)) return false;
    if (adv.quickFilter === '4k' && !/\b(4k|2160p|uhd)\b/i.test(blob)) return false;
    if (adv.quickFilter === 'hidden_gems' && (yr && yr >= currentYear) && rating < 6.5) return false;

    // Genres (AND / OR)
    if (adv.genres?.length > 0) {
      const check = (g) => blob.includes(g.toLowerCase()) || (meta.tags || '').toLowerCase().includes(g.toLowerCase());
      const pass = adv.genreMode === 'AND' ? adv.genres.every(check) : adv.genres.some(check);
      if (!pass) return false;
    }

    // Year range
    if (adv.useYearRange && yr) {
      if (yr < adv.yearFrom || yr > adv.yearTo) return false;
    }

    // Rating
    if (adv.minRating > 0 && rating < adv.minRating) return false;

    // Runtime
    if (adv.useRuntime && rt && rt > adv.maxRuntime) return false;

    // Languages
    if (adv.languages?.length > 0) {
      if (!adv.languages.some(l => blob.includes(l.toLowerCase()))) return false;
    }

    // Industries
    if (adv.industries?.length > 0) {
      if (!adv.industries.some(ind => blob.includes(ind.toLowerCase()))) return false;
    }

    // Content types
    if (adv.contentTypes?.length > 0) {
      const isAnime = blob.includes('anime') || item?.mediaType === 'anime';
      const isSeries = blob.includes('series') || blob.includes('season') || item?.mediaType === 'series';
      const isDoc = blob.includes('documentary');
      const isMovie = !isAnime && !isSeries && !isDoc;
      const matched = adv.contentTypes.some(ct =>
        (ct === 'Anime' && isAnime) ||
        (ct === 'Web Series' && isSeries) ||
        (ct === 'Documentary' && isDoc) ||
        (ct === 'Movie' && isMovie)
      );
      if (!matched) return false;
    }

    // Quality multi-select
    if (adv.qualities?.length > 0) {
      if (!adv.qualities.some(q => blob.includes(q.toLowerCase()))) return false;
    }

    // Audio
    if (adv.audio === 'Dual' && !/\b(dual|dubbed)\b/i.test(blob)) return false;
    if (adv.audio === 'Multi-Audio' && !/\b(multi|dubbed|dual)\b/i.test(blob)) return false;
    if (adv.audio === 'Single' && /\b(dual|multi-audio|multi audio)\b/i.test(blob)) return false;

    // Has Subtitles
    if (adv.hasSubtitles && !subtitleSet.has(key) && !blob.includes('sub') && !blob.includes('esub')) return false;

    // Personal state
    const isDl = downloadedSet.has(key) || (titleLower.length > 3 && Array.from(downloadedSet).some(d => d.includes(titleLower.slice(0, 12))));
    const isWatched = Boolean(watchedMap[key] || meta.watched);
    const prog = watchProgressMap[key] || watchProgressMap[item?.path];
    const isInProg = Boolean(prog && prog.time > 5 && prog.duration > 0 && prog.time / prog.duration < 0.95);
    const isWl = watchlistSet.has(key) || watchlistSet.has(titleLower);

    if (adv.personal?.downloadState === 'downloaded' && !isDl) return false;
    if (adv.personal?.downloadState === 'not_downloaded' && isDl) return false;
    if (adv.personal?.watchState === 'watched' && !isWatched) return false;
    if (adv.personal?.watchState === 'unwatched' && isWatched) return false;
    if (adv.personal?.watchState === 'in_progress' && !isInProg) return false;
    if (adv.personal?.inWatchlist && !isWl) return false;
    if (adv.personal?.favourites && !meta.favourite) return false;
    if (adv.personal?.ratedByMe && !(meta.rating > 0)) return false;
    if (adv.personal?.hasNotes && !(meta.notes && meta.notes.trim().length > 0)) return false;

    // People / Studio autocomplete search
    if (adv.peopleQuery?.trim()) {
      const pq = adv.peopleQuery.trim().toLowerCase();
      if (!`${item?.cast || ''} ${item?.studio || ''} ${item?.director || ''} ${item?.title || ''}`.toLowerCase().includes(pq)) return false;
    }

    return true;
  });

  // Extra sorts
  if (adv.extraSort === 'rating') {
    out = [...out].sort((a, b) => parseItemRating(b, userMetaMap[getKey(b)]) - parseItemRating(a, userMetaMap[getKey(a)]));
  } else if (adv.extraSort === 'popularity') {
    out = [...out].sort((a, b) => (b.hits || 0) - (a.hits || 0));
  } else if (adv.extraSort === 'recent') {
    out = [...out].sort((a, b) => (parseItemYear(b) || 0) - (parseItemYear(a) || 0));
  } else if (adv.extraSort === 'runtime') {
    out = [...out].sort((a, b) => (parseItemRuntime(b) || 0) - (parseItemRuntime(a) || 0));
  } else if (adv.extraSort === 'downloads') {
    out = [...out].sort((a, b) => (downloadCounts[getKey(b)] || 0) - (downloadCounts[getKey(a)] || 0));
  } else if (adv.extraSort === 'random') {
    out = [...out].sort(() => Math.random() - 0.5);
  }

  return out;
}

export function AdvancedFilterBar({
  tabId = 'discovery',
  items = [],
  filteredCount = 0,
  filters = DEFAULT_ADV_FILTERS,
  onChange,
  apiBase = 'http://127.0.0.1:3001',
  onToast,
}) {
  const [expanded, setExpanded] = useState(false);
  const [presets, setPresets] = useState(() => {
    try { return JSON.parse(localStorage.getItem('cinevault_filter_presets') || '[]'); } catch { return []; }
  });
  const [presetName, setPresetName] = useState('');
  const [editingPresetId, setEditingPresetId] = useState(null);
  const [editingPresetName, setEditingPresetName] = useState('');

  // Load presets from backend SQLite on mount
  useEffect(() => {
    fetch(`${apiBase}/api/filter-presets`)
      .then(r => r.json())
      .then(d => {
        if (d?.success && Array.isArray(d.presets) && d.presets.length > 0) {
          setPresets(d.presets);
          try { localStorage.setItem('cinevault_filter_presets', JSON.stringify(d.presets)); } catch {}
        }
      })
      .catch(() => {});
  }, [apiBase]);

  // Autocomplete suggestions for Cast / Director / Studio
  const peopleSuggestions = useMemo(() => {
    const set = new Set();
    items.slice(0, 200).forEach(m => {
      if (m?.studio && !/catalog/i.test(m.studio)) set.add(m.studio);
      if (m?.cast && !/catalog/i.test(m.cast)) {
        String(m.cast).split(',').slice(0, 3).forEach(p => {
          const t = p.trim();
          if (t.length > 2) set.add(t);
        });
      }
    });
    return Array.from(set).slice(0, 80);
  }, [items]);

  // Facet counts for genres & languages
  const facetCounts = useMemo(() => {
    const gCounts = {};
    const lCounts = {};
    items.forEach(m => {
      const blob = `${m?.title || ''} ${m?.studio || ''} ${m?.industry || ''} ${m?.language || ''} ${m?.genre || ''}`.toLowerCase();
      GENRE_LIST.forEach(g => { if (blob.includes(g.toLowerCase())) gCounts[g] = (gCounts[g] || 0) + 1; });
      LANGUAGE_LIST.forEach(l => { if (blob.includes(l.toLowerCase())) lCounts[l] = (lCounts[l] || 0) + 1; });
    });
    return { gCounts, lCounts };
  }, [items]);

  const toggleArr = (field, val) => {
    const cur = filters[field] || [];
    const next = cur.includes(val) ? cur.filter(x => x !== val) : [...cur, val];
    onChange({ ...filters, [field]: next });
  };

  const updatePersonal = (patch) => {
    onChange({ ...filters, personal: { ...(filters.personal || DEFAULT_ADV_FILTERS.personal), ...patch } });
  };

  const activeChips = useMemo(() => {
    const chips = [];
    if (filters.quickFilter) chips.push({ label: `⚡ ${filters.quickFilter.replace('_', ' ')}`, clear: () => onChange({ ...filters, quickFilter: '' }) });
    (filters.genres || []).forEach(g => chips.push({ label: `🎭 ${g}`, clear: () => toggleArr('genres', g) }));
    (filters.languages || []).forEach(l => chips.push({ label: `🌐 ${l}`, clear: () => toggleArr('languages', l) }));
    (filters.industries || []).forEach(ind => chips.push({ label: `🎬 ${ind}`, clear: () => toggleArr('industries', ind) }));
    (filters.contentTypes || []).forEach(ct => chips.push({ label: `📺 ${ct}`, clear: () => toggleArr('contentTypes', ct) }));
    (filters.qualities || []).forEach(q => chips.push({ label: `✨ ${q}`, clear: () => toggleArr('qualities', q) }));
    if (filters.useYearRange) chips.push({ label: `📅 ${filters.yearFrom}–${filters.yearTo}`, clear: () => onChange({ ...filters, useYearRange: false }) });
    if (filters.minRating > 0) chips.push({ label: `★ ≥ ${filters.minRating}`, clear: () => onChange({ ...filters, minRating: 0 }) });
    if (filters.useRuntime) chips.push({ label: `⏱ ≤ ${filters.maxRuntime}m`, clear: () => onChange({ ...filters, useRuntime: false }) });
    if (filters.audio !== 'Any') chips.push({ label: `🔊 ${filters.audio}`, clear: () => onChange({ ...filters, audio: 'Any' }) });
    if (filters.hasSubtitles) chips.push({ label: '💬 Has Subtitles', clear: () => onChange({ ...filters, hasSubtitles: false }) });
    if (filters.peopleQuery?.trim()) chips.push({ label: `👤 ${filters.peopleQuery}`, clear: () => onChange({ ...filters, peopleQuery: '' }) });
    if (filters.extraSort) chips.push({ label: `↕ ${filters.extraSort}`, clear: () => onChange({ ...filters, extraSort: '' }) });
    const p = filters.personal || {};
    if (p.downloadState && p.downloadState !== 'any') chips.push({ label: `⬇ ${p.downloadState}`, clear: () => updatePersonal({ downloadState: 'any' }) });
    if (p.watchState && p.watchState !== 'any') chips.push({ label: `👁 ${p.watchState}`, clear: () => updatePersonal({ watchState: 'any' }) });
    if (p.inWatchlist) chips.push({ label: '⭐ Watchlist', clear: () => updatePersonal({ inWatchlist: false }) });
    if (p.favourites) chips.push({ label: '❤️ Favourites', clear: () => updatePersonal({ favourites: false }) });
    if (p.ratedByMe) chips.push({ label: '★ Rated by me', clear: () => updatePersonal({ ratedByMe: false }) });
    if (p.hasNotes) chips.push({ label: '📝 Has notes', clear: () => updatePersonal({ hasNotes: false }) });
    return chips;
  }, [filters]);

  const handleSavePreset = async () => {
    const name = presetName.trim();
    if (!name) return;
    const localObj = { id: Date.now(), name, tab: tabId, filters };
    try {
      const r = await fetch(`${apiBase}/api/filter-presets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, tab: tabId, filters }),
      });
      const d = await r.json();
      const saved = d?.preset || localObj;
      const next = [saved, ...presets.filter(p => p.id !== saved.id)];
      setPresets(next);
      localStorage.setItem('cinevault_filter_presets', JSON.stringify(next));
      setPresetName('');
      onToast?.(`Saved filter preset "${name}"`, 'success');
    } catch {
      const next = [localObj, ...presets];
      setPresets(next);
      localStorage.setItem('cinevault_filter_presets', JSON.stringify(next));
      setPresetName('');
      onToast?.(`Saved preset "${name}" locally`, 'info');
    }
  };

  const handleRenamePreset = async (id) => {
    const nm = editingPresetName.trim();
    if (!nm) return;
    const next = presets.map(p => p.id === id ? { ...p, name: nm } : p);
    setPresets(next);
    localStorage.setItem('cinevault_filter_presets', JSON.stringify(next));
    setEditingPresetId(null);
    try {
      await fetch(`${apiBase}/api/filter-presets/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: nm }),
      });
    } catch {}
    onToast?.(`Renamed preset to "${nm}"`, 'success');
  };

  const handleDeletePreset = async (id) => {
    const next = presets.filter(p => p.id !== id);
    setPresets(next);
    localStorage.setItem('cinevault_filter_presets', JSON.stringify(next));
    try { await fetch(`${apiBase}/api/filter-presets/${id}`, { method: 'DELETE' }); } catch {}
    onToast?.('Deleted filter preset', 'info');
  };

  const datalistId = `cv-people-dl-${tabId}`;

  return (
    <div className="card" style={{ marginBottom: '1rem', padding: '0.9rem 1.05rem' }}>
      {/* Quick Filters Row + Expand Toggle */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
          <span style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--accent2)', textTransform: 'uppercase', letterSpacing: '0.08em', marginRight: '0.2rem' }}>
            ⚡ Quick Filters
          </span>
          {[
            ['top_rated', '★ Top Rated'],
            ['new_month', '🆕 New This Month'],
            ['dubbed', '🗣 Dubbed'],
            ['4k', '✨ 4K'],
            ['hidden_gems', '💎 Hidden Gems'],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`m3-pill ${filters.quickFilter === id ? 'active' : ''}`}
              style={{ padding: '0.26rem 0.7rem', fontSize: '0.72rem' }}
              onClick={() => onChange({ ...filters, quickFilter: filters.quickFilter === id ? '' : id })}
            >
              {label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
          <span className="badge badge-cyan">{filteredCount} / {items.length}</span>
          {activeChips.length > 0 && (
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              style={{ color: 'var(--red)' }}
              onClick={() => onChange({ ...DEFAULT_ADV_FILTERS })}
            >
              ✕ Reset All ({activeChips.length})
            </button>
          )}
          <button
            type="button"
            className={`btn btn-xs ${expanded ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setExpanded(v => !v)}
          >
            {expanded ? '▲ Hide Advanced' : '🎛 Advanced Filters & Presets'}
          </button>
        </div>
      </div>

      {/* Active Filter Chips */}
      {activeChips.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginTop: '0.6rem' }}>
          {activeChips.map((c, idx) => (
            <span key={idx} className="m3-pill active" style={{ padding: '0.2rem 0.6rem', fontSize: '0.7rem' }}>
              {c.label}
              <button type="button" onClick={c.clear} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', marginLeft: 4 }}>✕</button>
            </span>
          ))}
        </div>
      )}

      {/* Expanded Advanced Drawer */}
      {expanded && (
        <div style={{ marginTop: '0.9rem', paddingTop: '0.9rem', borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          {/* Genres + AND/OR */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
              <span style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--text2)', textTransform: 'uppercase' }}>🎭 Genres</span>
              <div style={{ display: 'flex', gap: '0.25rem' }}>
                {['OR', 'AND'].map(mode => (
                  <button
                    key={mode}
                    type="button"
                    className={`btn btn-xs ${filters.genreMode === mode ? 'btn-primary' : 'btn-ghost'}`}
                    onClick={() => onChange({ ...filters, genreMode: mode })}
                  >
                    Match {mode}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.32rem' }}>
              {GENRE_LIST.map(g => {
                const active = (filters.genres || []).includes(g);
                const cnt = facetCounts.gCounts[g] || 0;
                return (
                  <button
                    key={g}
                    type="button"
                    className={`m3-pill ${active ? 'active' : ''}`}
                    style={{ padding: '0.22rem 0.62rem', fontSize: '0.71rem' }}
                    onClick={() => toggleArr('genres', g)}
                  >
                    {g} {cnt > 0 && <span style={{ opacity: 0.65 }}>({cnt})</span>}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sliders: Year Range, Rating, Runtime */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.75rem' }}>
            <div style={{ padding: '0.6rem', borderRadius: 10, background: 'var(--surface2)', border: '1px solid var(--border)' }}>
              <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                <span><input type="checkbox" checked={filters.useYearRange} onChange={e => onChange({ ...filters, useYearRange: e.target.checked })} /> 📅 Year Range</span>
                <span style={{ color: 'var(--cyan)' }}>{filters.yearFrom} – {filters.yearTo}</span>
              </label>
              <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                <input type="range" min={1950} max={new Date().getFullYear()} value={filters.yearFrom} onChange={e => onChange({ ...filters, useYearRange: true, yearFrom: Math.min(+e.target.value, filters.yearTo) })} style={{ flex: 1 }} />
                <input type="range" min={1950} max={new Date().getFullYear()} value={filters.yearTo} onChange={e => onChange({ ...filters, useYearRange: true, yearTo: Math.max(+e.target.value, filters.yearFrom) })} style={{ flex: 1 }} />
              </div>
            </div>

            <div style={{ padding: '0.6rem', borderRadius: 10, background: 'var(--surface2)', border: '1px solid var(--border)' }}>
              <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                <span>★ Min Rating</span>
                <span style={{ color: 'var(--yellow)' }}>{filters.minRating > 0 ? `${filters.minRating.toFixed(1)}+` : 'Any'}</span>
              </label>
              <input type="range" min={0} max={9.5} step={0.5} value={filters.minRating} onChange={e => onChange({ ...filters, minRating: parseFloat(e.target.value) })} style={{ width: '100%' }} />
            </div>

            <div style={{ padding: '0.6rem', borderRadius: 10, background: 'var(--surface2)', border: '1px solid var(--border)' }}>
              <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', fontWeight: 700, marginBottom: '0.35rem' }}>
                <span><input type="checkbox" checked={filters.useRuntime} onChange={e => onChange({ ...filters, useRuntime: e.target.checked })} /> ⏱ Max Runtime</span>
                <span style={{ color: 'var(--green)' }}>{filters.maxRuntime} min</span>
              </label>
              <input type="range" min={30} max={240} step={10} value={filters.maxRuntime} onChange={e => onChange({ ...filters, useRuntime: true, maxRuntime: +e.target.value })} style={{ width: '100%' }} />
            </div>
          </div>

          {/* Languages & Industries */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '0.75rem' }}>
            <div>
              <div style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--text2)', textTransform: 'uppercase', marginBottom: '0.35rem' }}>🌐 Languages</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
                {LANGUAGE_LIST.map(l => (
                  <button key={l} type="button" className={`m3-pill ${(filters.languages || []).includes(l) ? 'active' : ''}`} style={{ padding: '0.2rem 0.55rem', fontSize: '0.7rem' }} onClick={() => toggleArr('languages', l)}>
                    {l} {facetCounts.lCounts[l] > 0 && <span style={{ opacity: 0.6 }}>({facetCounts.lCounts[l]})</span>}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--text2)', textTransform: 'uppercase', marginBottom: '0.35rem' }}>🎬 Industry &amp; Content Type</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', marginBottom: '0.4rem' }}>
                {INDUSTRY_FILTER_LIST.map(ind => (
                  <button key={ind} type="button" className={`m3-pill ${(filters.industries || []).includes(ind) ? 'active' : ''}`} style={{ padding: '0.2rem 0.55rem', fontSize: '0.7rem' }} onClick={() => toggleArr('industries', ind)}>
                    {ind}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
                {CONTENT_TYPES.map(ct => (
                  <button key={ct} type="button" className={`m3-pill ${(filters.contentTypes || []).includes(ct) ? 'active' : ''}`} style={{ padding: '0.2rem 0.55rem', fontSize: '0.7rem' }} onClick={() => toggleArr('contentTypes', ct)}>
                    {ct}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Quality Multi-Select, Audio, Subtitles */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem', alignItems: 'center' }}>
            <div>
              <div style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--text2)', textTransform: 'uppercase', marginBottom: '0.35rem' }}>📺 Quality Multi-Select</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.28rem' }}>
                {QUALITY_MULTI.map(q => (
                  <button key={q} type="button" className={`m3-pill ${(filters.qualities || []).includes(q) ? 'active' : ''}`} style={{ padding: '0.2rem 0.55rem', fontSize: '0.7rem' }} onClick={() => toggleArr('qualities', q)}>
                    {q}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--text2)', textTransform: 'uppercase', marginBottom: '0.35rem' }}>🔊 Audio &amp; Subs</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', alignItems: 'center' }}>
                {AUDIO_OPTIONS.map(a => (
                  <button key={a} type="button" className={`m3-pill ${filters.audio === a ? 'active' : ''}`} style={{ padding: '0.2rem 0.55rem', fontSize: '0.7rem' }} onClick={() => onChange({ ...filters, audio: a })}>
                    {a}
                  </button>
                ))}
                <button type="button" className={`m3-pill ${filters.hasSubtitles ? 'active' : ''}`} style={{ padding: '0.2rem 0.55rem', fontSize: '0.7rem' }} onClick={() => onChange({ ...filters, hasSubtitles: !filters.hasSubtitles })}>
                  💬 Has Subtitles
                </button>
              </div>
            </div>
          </div>

          {/* Personal State Filters */}
          <div>
            <div style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--text2)', textTransform: 'uppercase', marginBottom: '0.35rem' }}>👤 Personal State</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
              <select value={filters.personal?.downloadState || 'any'} onChange={e => updatePersonal({ downloadState: e.target.value })} style={{ padding: '0.3rem 0.6rem', borderRadius: 8, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: '0.74rem' }}>
                <option value="any">⬇ Download: Any</option>
                <option value="downloaded">⬇ Downloaded</option>
                <option value="not_downloaded">☁ Not Downloaded</option>
              </select>
              <select value={filters.personal?.watchState || 'any'} onChange={e => updatePersonal({ watchState: e.target.value })} style={{ padding: '0.3rem 0.6rem', borderRadius: 8, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: '0.74rem' }}>
                <option value="any">👁 Watch: Any</option>
                <option value="watched">✓ Watched</option>
                <option value="unwatched">○ Unwatched</option>
                <option value="in_progress">▶ In Progress</option>
              </select>
              <button type="button" className={`m3-pill ${filters.personal?.inWatchlist ? 'active' : ''}`} style={{ padding: '0.22rem 0.6rem', fontSize: '0.71rem' }} onClick={() => updatePersonal({ inWatchlist: !filters.personal?.inWatchlist })}>⭐ In Watchlist</button>
              <button type="button" className={`m3-pill ${filters.personal?.favourites ? 'active' : ''}`} style={{ padding: '0.22rem 0.6rem', fontSize: '0.71rem' }} onClick={() => updatePersonal({ favourites: !filters.personal?.favourites })}>❤️ Favourites</button>
              <button type="button" className={`m3-pill ${filters.personal?.ratedByMe ? 'active' : ''}`} style={{ padding: '0.22rem 0.6rem', fontSize: '0.71rem' }} onClick={() => updatePersonal({ ratedByMe: !filters.personal?.ratedByMe })}>★ Rated by me</button>
              <button type="button" className={`m3-pill ${filters.personal?.hasNotes ? 'active' : ''}`} style={{ padding: '0.22rem 0.6rem', fontSize: '0.71rem' }} onClick={() => updatePersonal({ hasNotes: !filters.personal?.hasNotes })}>📝 Has my notes</button>
            </div>
          </div>

          {/* Cast/Director/Studio Autocomplete + Extra Sort */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 220px' }}>
              <input
                list={datalistId}
                type="text"
                value={filters.peopleQuery || ''}
                onChange={e => onChange({ ...filters, peopleQuery: e.target.value })}
                placeholder="🎬 Cast / Director / Studio (autocomplete)…"
                style={{ width: '100%', padding: '0.45rem 0.8rem', borderRadius: 10, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: '0.78rem' }}
              />
              <datalist id={datalistId}>
                {peopleSuggestions.map(s => <option key={s} value={s} />)}
              </datalist>
            </div>
            <select
              value={filters.extraSort || ''}
              onChange={e => onChange({ ...filters, extraSort: e.target.value })}
              style={{ padding: '0.45rem 0.8rem', borderRadius: 10, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: '0.78rem' }}
            >
              {EXTRA_SORTS.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>

          {/* Saved Filter Presets */}
          <div style={{ padding: '0.65rem', borderRadius: 12, background: 'var(--surface2)', border: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center', marginBottom: presets.length ? '0.5rem' : 0 }}>
              <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--accent2)' }}>💾 Saved Filter Presets</span>
              <input
                type="text"
                value={presetName}
                onChange={e => setPresetName(e.target.value)}
                placeholder="Preset name (e.g. Tamil 4K Action)…"
                style={{ flex: '1 1 180px', padding: '0.32rem 0.65rem', borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: '0.75rem' }}
              />
              <button type="button" className="btn btn-xs btn-primary" onClick={handleSavePreset}>💾 Save Current</button>
            </div>
            {presets.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                {presets.map(p => (
                  <div key={p.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.28rem', padding: '0.22rem 0.55rem', borderRadius: 999, background: 'var(--surface)', border: '1px solid var(--border2)', fontSize: '0.72rem' }}>
                    {editingPresetId === p.id ? (
                      <>
                        <input value={editingPresetName} onChange={e => setEditingPresetName(e.target.value)} style={{ width: 100, fontSize: '0.7rem', background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)', borderRadius: 4, padding: '0.1rem 0.3rem' }} />
                        <button type="button" className="btn btn-xs btn-success" onClick={() => handleRenamePreset(p.id)}>✓</button>
                      </>
                    ) : (
                      <>
                        <button type="button" style={{ background: 'none', border: 'none', color: 'var(--text)', fontWeight: 700, cursor: 'pointer', fontSize: '0.72rem' }} onClick={() => { onChange({ ...DEFAULT_ADV_FILTERS, ...(p.filters || {}) }); onToast?.(`Applied preset "${p.name}"`, 'info'); }}>
                          ✨ {p.name}
                        </button>
                        <button type="button" style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: '0.68rem' }} onClick={() => { setEditingPresetId(p.id); setEditingPresetName(p.name); }} title="Rename">✏️</button>
                        <button type="button" style={{ background: 'none', border: 'none', color: 'var(--red)', cursor: 'pointer', fontSize: '0.68rem' }} onClick={() => handleDeletePreset(p.id)} title="Delete">✕</button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
