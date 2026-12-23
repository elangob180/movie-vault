import { MOOD_PROFILES, scoreMoodItems, rankWithOptionalAI } from '../services/moodEngine.js';

export function registerMoodRoutes(app, { getDb }) {
  app.get('/api/mood/profiles', (req, res) => {
    res.json({ success: true, profiles: MOOD_PROFILES });
  });

  app.post('/api/mood/recommend', async (req, res) => {
    const db = getDb();
    const {
      mood = 'happy',
      timeAvailable = 'any',
      languages = [],
      company = 'alone',
      items = [],
      useAI = false,
      logHistory = true,
    } = req.body || {};

    try {
      const watchlistKeys = new Set();
      const historyTitles = new Set();
      const dismissedKeys = new Set();
      const userMetaMap = {};
      let aiKey = '';
      let aiProvider = 'gemini';

      if (db) {
        const [wl, wh, dis, meta, settingsRows] = await Promise.all([
          db.all('SELECT movie_key, title FROM watchlist'),
          db.all('SELECT title FROM watch_history ORDER BY created_at DESC LIMIT 100'),
          db.all('SELECT movie_key FROM mood_dismissed'),
          db.all('SELECT * FROM movie_user_meta'),
          db.all(`SELECT key, value FROM app_settings WHERE key IN ('ai_api_key', 'ai_provider')`),
        ]);
        wl.forEach(w => { if (w.movie_key) watchlistKeys.add(w.movie_key); if (w.title) watchlistKeys.add(w.title.toLowerCase()); });
        wh.forEach(h => { if (h.title) historyTitles.add(h.title.toLowerCase()); });
        dis.forEach(d => { if (d.movie_key) dismissedKeys.add(d.movie_key); });
        meta.forEach(m => { userMetaMap[m.movie_key] = m; });
        settingsRows.forEach(r => {
          try {
            const parsed = JSON.parse(r.value);
            if (r.key === 'ai_api_key') aiKey = String(parsed || '').trim();
            if (r.key === 'ai_provider') aiProvider = String(parsed || 'gemini');
          } catch {}
        });

        if (logHistory && mood) {
          await db.run(
            'INSERT INTO mood_history (mood, time_available, company) VALUES (?, ?, ?)',
            [mood, timeAvailable, company]
          );
        }
      }

      let picks = scoreMoodItems(items, { mood, timeAvailable, languages, company }, {
        watchlistKeys,
        historyTitles,
        dismissedKeys,
        userMetaMap,
      });

      let usedAI = false;
      let aiFallback = false;
      if (useAI && aiKey && picks.length > 0) {
        try {
          const moodInfo = MOOD_PROFILES.find(m => m.id === mood) || MOOD_PROFILES[0];
          const ranked = await rankWithOptionalAI(picks, moodInfo, aiKey, aiProvider);
          if (Array.isArray(ranked) && ranked.length > 0) {
            const reordered = [];
            const seen = new Set();
            ranked.forEach(entry => {
              const target = picks[entry.idx];
              if (target && !seen.has(entry.idx)) {
                seen.add(entry.idx);
                reordered.push({ ...target, whyPick: `✨ AI: ${entry.reason || target.whyPick}` });
              }
            });
            picks.forEach((p, i) => { if (!seen.has(i)) reordered.push(p); });
            picks = reordered;
            usedAI = true;
          } else {
            aiFallback = true;
          }
        } catch {
          aiFallback = true;
        }
      }

      res.json({ success: true, mood, picks, usedAI, aiFallback, hasAIKey: Boolean(aiKey) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/mood/dismiss', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    const { movieKey, title = '' } = req.body || {};
    if (!movieKey) return res.status(400).json({ error: 'movieKey required' });
    try {
      await db.run('INSERT OR REPLACE INTO mood_dismissed (movie_key, title) VALUES (?, ?)', [movieKey, title]);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/mood/history', async (req, res) => {
    const db = getDb();
    if (!db) return res.json({ success: true, weekly: [], recent: [], hasAIKey: false });
    try {
      const [weekly, recent, keyRow] = await Promise.all([
        db.all(`SELECT mood, COUNT(*) as count FROM mood_history WHERE created_at >= datetime('now', '-7 days') GROUP BY mood ORDER BY count DESC`),
        db.all(`SELECT * FROM mood_history ORDER BY created_at DESC LIMIT 20`),
        db.get(`SELECT value FROM app_settings WHERE key = 'ai_api_key'`),
      ]);
      let hasAIKey = false;
      try { hasAIKey = Boolean(JSON.parse(keyRow?.value || '""')); } catch {}
      res.json({ success: true, weekly, recent, hasAIKey });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
}
