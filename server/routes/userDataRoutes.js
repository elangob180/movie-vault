// Modular User Data Routes: Filter Presets, Collections, Movie Meta, Watchlist Update, Settings, Backup, Source Health

export function registerUserDataRoutes(app, { getDb, getWebsiteConfig, rootDir }) {
  // Filter Presets
  app.get('/api/filter-presets', async (req, res) => {
    const db = getDb();
    if (!db) return res.json({ success: true, presets: [] });
    try {
      const rows = await db.all('SELECT * FROM filter_presets ORDER BY created_at DESC');
      const presets = rows.map(r => ({
        id: r.id,
        name: r.name,
        tab: r.tab,
        filters: (() => { try { return JSON.parse(r.filters_json); } catch { return {}; } })(),
        created_at: r.created_at,
      }));
      res.json({ success: true, presets });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/filter-presets', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    const { name, tab = 'discovery', filters = {} } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Preset name required' });
    try {
      const r = await db.run(
        'INSERT INTO filter_presets (name, tab, filters_json) VALUES (?, ?, ?)',
        [name.trim(), tab, JSON.stringify(filters)]
      );
      res.json({ success: true, preset: { id: r.lastID, name: name.trim(), tab, filters } });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.put('/api/filter-presets/:id', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    const { name, filters } = req.body;
    try {
      if (name?.trim()) await db.run('UPDATE filter_presets SET name = ? WHERE id = ?', [name.trim(), req.params.id]);
      if (filters) await db.run('UPDATE filter_presets SET filters_json = ? WHERE id = ?', [JSON.stringify(filters), req.params.id]);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/filter-presets/:id', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    try {
      await db.run('DELETE FROM filter_presets WHERE id = ?', [req.params.id]);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Custom Collections
  app.get('/api/collections', async (req, res) => {
    const db = getDb();
    if (!db) return res.json({ success: true, collections: [] });
    try {
      const cols = await db.all('SELECT * FROM collections ORDER BY created_at DESC');
      const items = await db.all('SELECT * FROM collection_items ORDER BY position ASC, created_at DESC');
      const byCol = {};
      items.forEach(it => { (byCol[it.collection_id] ||= []).push(it); });
      res.json({ success: true, collections: cols.map(c => ({ ...c, items: byCol[c.id] || [] })) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/collections', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    const { name, description = '', color = '#7c6af7' } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Collection name required' });
    try {
      const r = await db.run('INSERT OR IGNORE INTO collections (name, description, color) VALUES (?, ?, ?)', [name.trim(), description, color]);
      res.json({ success: true, id: r.lastID });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/collections/:id', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    try {
      await db.run('DELETE FROM collection_items WHERE collection_id = ?', [req.params.id]);
      await db.run('DELETE FROM collections WHERE id = ?', [req.params.id]);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/collections/:id/items', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    const { movieKey, title, year = '', poster = '', pageUrl = '' } = req.body;
    if (!movieKey || !title) return res.status(400).json({ error: 'movieKey and title required' });
    try {
      await db.run(
        'INSERT OR REPLACE INTO collection_items (collection_id, movie_key, title, year, poster, page_url) VALUES (?, ?, ?, ?, ?, ?)',
        [req.params.id, movieKey, title, year, poster, pageUrl]
      );
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/collections/:id/items/:movieKey', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    try {
      await db.run('DELETE FROM collection_items WHERE collection_id = ? AND movie_key = ?', [req.params.id, decodeURIComponent(req.params.movieKey)]);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.put('/api/collections/:id/reorder', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    const { orderedKeys = [] } = req.body;
    try {
      for (let i = 0; i < orderedKeys.length; i++) {
        await db.run('UPDATE collection_items SET position = ? WHERE collection_id = ? AND movie_key = ?', [i, req.params.id, orderedKeys[i]]);
      }
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Personal Movie Metadata
  app.get('/api/movie-meta', async (req, res) => {
    const db = getDb();
    if (!db) return res.json({ success: true, meta: {} });
    try {
      const rows = await db.all('SELECT * FROM movie_user_meta');
      const map = {};
      rows.forEach(r => { map[r.movie_key] = r; });
      res.json({ success: true, meta: map });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/movie-meta', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    const { movieKey, title = '', rating = 0, notes = '', tags = '', watched = 0, favourite = 0, priority = 'medium' } = req.body;
    if (!movieKey) return res.status(400).json({ error: 'movieKey required' });
    try {
      await db.run(
        `INSERT INTO movie_user_meta (movie_key, title, rating, notes, tags, watched, favourite, priority, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(movie_key) DO UPDATE SET
           title=excluded.title, rating=excluded.rating, notes=excluded.notes, tags=excluded.tags,
           watched=excluded.watched, favourite=excluded.favourite, priority=excluded.priority, updated_at=CURRENT_TIMESTAMP`,
        [movieKey, title, Number(rating) || 0, notes, tags, watched ? 1 : 0, favourite ? 1 : 0, priority]
      );
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.put('/api/watchlist/update', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    const { movieKey, priority, rating, notes, tags, position } = req.body;
    if (!movieKey) return res.status(400).json({ error: 'movieKey required' });
    try {
      await db.run(
        `UPDATE watchlist SET
           priority = COALESCE(?, priority),
           rating = COALESCE(?, rating),
           notes = COALESCE(?, notes),
           tags = COALESCE(?, tags),
           position = COALESCE(?, position)
         WHERE movie_key = ?`,
        [priority ?? null, rating ?? null, notes ?? null, tags ?? null, position ?? null, movieKey]
      );
      const items = await db.all('SELECT * FROM watchlist ORDER BY position ASC, created_at DESC');
      res.json({ success: true, items });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Settings & JSON Backup Export/Import
  app.get('/api/settings', async (req, res) => {
    const db = getDb();
    if (!db) return res.json({ success: true, settings: {}, downloadRoot: rootDir });
    try {
      const rows = await db.all('SELECT * FROM app_settings');
      const settings = {};
      rows.forEach(r => { try { settings[r.key] = JSON.parse(r.value); } catch { settings[r.key] = r.value; } });
      res.json({ success: true, settings, downloadRoot: rootDir });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/settings', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    const { settings = {} } = req.body;
    try {
      for (const [k, v] of Object.entries(settings)) {
        await db.run(
          `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
           ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP`,
          [k, JSON.stringify(v)]
        );
      }
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/backup/export', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    try {
      const [watchlist, history, presets, collections, collectionItems, movieMeta, rawSettings] = await Promise.all([
        db.all('SELECT * FROM watchlist'),
        db.all('SELECT * FROM video_links'),
        db.all('SELECT * FROM filter_presets'),
        db.all('SELECT * FROM collections'),
        db.all('SELECT * FROM collection_items'),
        db.all('SELECT * FROM movie_user_meta'),
        db.all('SELECT * FROM app_settings'),
      ]);
      // Security: never export sensitive secrets (AI API key or Remote PIN) in plain text
      const settings = rawSettings.filter(s => !['ai_api_key', 'remote_pin'].includes(s.key));
      res.json({
        success: true,
        exportedAt: new Date().toISOString(),
        version: 2,
        data: { watchlist, history, presets, collections, collectionItems, movieMeta, settings },
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/backup/import', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    const data = req.body?.data || req.body || {};
    try {
      for (const w of (data.watchlist || [])) {
        await db.run(
          `INSERT OR IGNORE INTO watchlist (movie_key, title, year, language, industry, poster, source, page_url, wiki_url, status, priority, rating, notes, tags)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [w.movie_key, w.title, w.year || '', w.language || '', w.industry || '', w.poster || '', w.source || '', w.page_url || '', w.wiki_url || '', w.status || 'planned', w.priority || 'medium', w.rating || 0, w.notes || '', w.tags || '']
        );
      }
      for (const p of (data.presets || [])) {
        await db.run('INSERT INTO filter_presets (name, tab, filters_json) VALUES (?, ?, ?)', [p.name, p.tab || 'discovery', p.filters_json || JSON.stringify(p.filters || {})]);
      }
      for (const m of (data.movieMeta || [])) {
        await db.run(
          `INSERT OR REPLACE INTO movie_user_meta (movie_key, title, rating, notes, tags, watched, favourite, priority) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [m.movie_key, m.title || '', m.rating || 0, m.notes || '', m.tags || '', m.watched || 0, m.favourite || 0, m.priority || 'medium']
        );
      }
      for (const s of (data.settings || [])) {
        await db.run(`INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)`, [s.key, typeof s.value === 'string' ? s.value : JSON.stringify(s.value)]);
      }
      res.json({ success: true, message: 'Backup imported safely.' });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Source Health Summary
  app.get('/api/source-health', (req, res) => {
    const cfg = getWebsiteConfig();
    const sources = cfg.sources || [];
    const online = sources.filter(s => s.status === 'online').length;
    res.json({ success: true, online, total: sources.length, sources });
  });
}
