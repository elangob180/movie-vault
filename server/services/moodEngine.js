import axios from 'axios';

export const MOOD_PROFILES = [
  { id: 'happy', label: 'Happy', icon: '😊', color: '#fbbf24', genres: ['comedy', 'family', 'musical', 'adventure', 'animation'], keywords: ['feel good', 'joy', 'fun', 'love', 'friend', 'holiday', 'wedding', 'bright'], maxRuntime: 145 },
  { id: 'sad', label: 'Sad', icon: '🥺', color: '#60a5fa', genres: ['drama', 'romance', 'biopic'], keywords: ['emotional', 'heart', 'loss', 'life', 'memory', 'tear', 'soul', 'farewell'], maxRuntime: 170 },
  { id: 'romantic', label: 'Romantic', icon: '💖', color: '#f472b6', genres: ['romance', 'drama', 'musical'], keywords: ['love', 'heart', 'date', 'couple', 'kiss', 'wedding', 'kaadhal', 'premam', 'romance'], maxRuntime: 160 },
  { id: 'thrilled', label: 'Thrilled', icon: '⚡', color: '#a78bfa', genres: ['thriller', 'mystery', 'crime'], keywords: ['twist', 'detective', 'murder', 'heist', 'spy', 'chase', 'secret', 'hunt', 'vikram'], maxRuntime: 160 },
  { id: 'scared', label: 'Scared', icon: '👻', color: '#ef4444', genres: ['horror', 'mystery', 'thriller'], keywords: ['ghost', 'demon', 'haunted', 'nightmare', 'zombie', 'blood', 'curse', 'evil', 'dark', 'conjuring'], maxRuntime: 130 },
  { id: 'motivated', label: 'Motivated', icon: '🔥', color: '#f97316', genres: ['biopic', 'drama', 'sport', 'war'], keywords: ['champion', 'rise', 'dream', 'hero', 'win', 'fight', 'legend', 'king', 'soorarai', 'amaran'], maxRuntime: 175 },
  { id: 'relaxed', label: 'Relaxed', icon: '🌿', color: '#34d399', genres: ['family', 'drama', 'documentary', 'animation'], keywords: ['journey', 'village', 'nature', 'music', 'slice', 'calm', 'peace', 'home', 'meiyazhagan'], maxRuntime: 140 },
  { id: 'nostalgic', label: 'Nostalgic', icon: '📼', color: '#eab308', genres: ['drama', 'romance', 'comedy', 'musical'], keywords: ['classic', '90s', 'retro', 'school', 'childhood', 'memories', 'old', 'trilogy', 'collection'], maxRuntime: 180, preferOlder: true },
  { id: 'family', label: 'Family Time', icon: '👨‍👩‍👧‍👦', color: '#10b981', genres: ['family', 'animation', 'adventure', 'comedy'], keywords: ['kids', 'family', 'magic', 'home', 'disney', 'pixar', 'animal', 'superhero'], maxRuntime: 140 },
  { id: 'mind_bending', label: 'Mind-Bending', icon: '🌀', color: '#06b6d4', genres: ['sci-fi', 'mystery', 'thriller', 'fantasy'], keywords: ['time', 'matrix', 'inception', 'interstellar', 'quantum', 'dimension', 'dream', 'paradox', 'space'], maxRuntime: 175 },
  { id: 'action_rush', label: 'Action Rush', icon: '💥', color: '#f43f5e', genres: ['action', 'adventure', 'crime', 'war'], keywords: ['war', 'fury', 'fighter', 'mission', 'avengers', 'batman', 'spider', 'gladiator', 'john wick', 'jailer', 'leo'], maxRuntime: 170 },
  { id: 'laugh_out_loud', label: 'Laugh Out Loud', icon: '😂', color: '#ec4899', genres: ['comedy', 'family', 'animation'], keywords: ['comedy', 'funny', 'laugh', 'hilarious', 'crazy', 'party', 'parody', 'fun'], maxRuntime: 135 },
];

export function scoreMoodItems(items = [], options = {}, userContext = {}) {
  const {
    mood = 'happy',
    timeAvailable = 'any', // any | under90 | two_hours | binge
    languages = [],
    company = 'alone', // alone | partner | family | friends
  } = options;

  const {
    watchlistKeys = new Set(),
    historyTitles = new Set(),
    dismissedKeys = new Set(),
    userMetaMap = {},
  } = userContext;

  const profile = MOOD_PROFILES.find(m => m.id === mood) || MOOD_PROFILES[0];
  const currentYr = new Date().getFullYear();

  const scored = items.map((item) => {
    const key = item.id || item.downloadUrl || item.pageUrl || item.path || `${item.cleanTitle || item.title}-${item.year || ''}`;
    const title = item.cleanTitle || item.title || item.name || 'Untitled';
    const blob = `${title} ${item.studio || ''} ${item.cast || ''} ${item.industry || ''} ${item.language || ''} ${item.quality || ''} ${item.genre || ''} ${item.mediaType || ''}`.toLowerCase();
    const yrMatch = String(item.year || item.releaseDate || title).match(/\b(19\d{2}|20\d{2})\b/);
    const yr = yrMatch ? parseInt(yrMatch[1], 10) : null;
    const rtMatch = String(item.duration || item.runtime || '').match(/(\d+)\s*min/i);
    const runtime = rtMatch ? parseInt(rtMatch[1], 10) : null;
    const meta = userMetaMap[key] || {};
    const ratingMatch = String(item.quality || '').match(/★\s*([\d.]+)/);
    const rating = meta.rating > 0 ? Number(meta.rating) : (typeof item.rating === 'number' ? item.rating : (ratingMatch ? parseFloat(ratingMatch[1]) : 0));

    let score = 20;
    const reasons = [];

    // Language filter
    if (languages.length > 0) {
      const langHit = languages.some(l => blob.includes(l.toLowerCase()));
      if (!langHit) return null;
      score += 12;
      reasons.push(`Matches ${languages.join('/')}`);
    }

    // Time available
    const isSeries = blob.includes('series') || blob.includes('season') || item.mediaType === 'series' || item.mediaType === 'anime';
    if (timeAvailable === 'binge') {
      if (isSeries) { score += 28; reasons.push('Great for binge-watching'); }
      else score -= 12;
    } else if (timeAvailable === 'under90') {
      if (runtime && runtime <= 95) { score += 24; reasons.push(`Crisp ${runtime}m runtime`); }
      else if (isSeries) { score += 10; reasons.push('Quick episode length'); }
      else if (runtime && runtime > 140) score -= 18;
    } else if (timeAvailable === 'two_hours') {
      if (!isSeries) { score += 12; reasons.push('Fits a ~2 hr watch'); }
    }

    // Genre & keyword matches
    const matchedGenres = profile.genres.filter(g => blob.includes(g));
    const matchedKeywords = profile.keywords.filter(k => blob.includes(k));
    if (matchedGenres.length > 0) {
      score += matchedGenres.length * 18;
      reasons.push(`Fits ${profile.label} (${matchedGenres.slice(0, 2).join(', ')})`);
    }
    if (matchedKeywords.length > 0) {
      score += matchedKeywords.length * 12;
      if (!matchedGenres.length) reasons.push(`Matches "${matchedKeywords[0]}" vibe`);
    }

    // Company adjustments
    if (company === 'family' && /\b(horror|18\+|adult|slasher|gore)\b/i.test(blob)) score -= 35;
    if (company === 'family' && /\b(family|animation|comedy|adventure)\b/i.test(blob)) { score += 15; reasons.push('Family-friendly'); }
    if (company === 'partner' && /\b(romance|love|drama|thriller)\b/i.test(blob)) { score += 14; reasons.push('Great to watch together'); }
    if (company === 'friends' && /\b(action|comedy|horror|thriller|sci-fi)\b/i.test(blob)) { score += 14; reasons.push('Crowd-pleaser for friends'); }

    // Nostalgic vs fresh year boost
    if (profile.preferOlder && yr && yr <= 2016) {
      score += 22;
      reasons.push(`Classic ${yr} throw-back`);
    } else if (!profile.preferOlder && yr && yr >= currentYr - 1) {
      score += 10;
      reasons.push(`Fresh ${yr} release`);
    }

    // Rating, Watchlist, History, Personal Star Ratings
    if (rating >= 7) { score += Math.round(rating * 2); reasons.push(`Rated ★ ${rating.toFixed(1)}`); }
    if (watchlistKeys.has(key) || watchlistKeys.has(title.toLowerCase())) { score += 16; reasons.push('On your Watchlist'); }
    if (historyTitles.has(title.toLowerCase())) score -= 8; // slightly prefer fresh picks
    if (meta.favourite) { score += 14; reasons.push('In your Favourites'); }
    if (dismissedKeys.has(key)) score -= 60;

    // Deterministic tie-breaker so every catalog always returns diverse picks
    const hash = [...title].reduce((a, c) => a + c.charCodeAt(0), 0) % 9;
    score += hash;

    return {
      ...item,
      _moodKey: key,
      moodScore: score,
      whyPick: reasons.slice(0, 2).join(' · ') || `Picked for your ${profile.label} mood`,
    };
  }).filter(Boolean);

  scored.sort((a, b) => b.moodScore - a.moodScore);
  return scored.slice(0, 24);
}

export async function rankWithOptionalAI(candidates = [], moodInfo, apiKey, provider = 'gemini') {
  if (!apiKey || !candidates.length) return null;
  // Send ONLY titles & genres (no personal files, paths, or private data)
  const slim = candidates.slice(0, 20).map((c, idx) => ({
    idx,
    title: c.cleanTitle || c.title || 'Untitled',
    genre: c.genre || c.industry || c.mediaType || 'Movie',
    year: c.year || '',
  }));

  const prompt = `Pick the top 10 titles from this list for someone feeling "${moodInfo.label}". Return ONLY valid JSON array: [{"idx":0,"reason":"short 6-word reason"}]. List: ${JSON.stringify(slim)}`;

  if (provider === 'openai') {
    const r = await axios.post(
      'https://api.openai.com/v1/chat/completions',
      { model: 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }], temperature: 0.4 },
      { headers: { Authorization: `Bearer ${apiKey}` }, timeout: 9000 }
    );
    const txt = r.data?.choices?.[0]?.message?.content || '';
    const match = txt.match(/\[[\s\S]*\]/);
    if (!match) return null;
    return JSON.parse(match[0]);
  }

  // Default: Google Gemini REST API
  const r = await axios.post(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    { contents: [{ parts: [{ text: prompt }] }] },
    { timeout: 9000 }
  );
  const txt = r.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const match = txt.match(/\[[\s\S]*\]/);
  if (!match) return null;
  return JSON.parse(match[0]);
}
