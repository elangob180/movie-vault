import React, { useState, useEffect } from 'react';

export function SmartCollectionsPanel({ apiBase, watchlist = [], onRefreshWatchlist, onToast, onDownloadUrl }) {
  const [collections, setCollections] = useState([]);
  const [newColName, setNewColName] = useState('');
  const [newColColor, setNewColColor] = useState('#7c6af7');
  const [selectedColId, setSelectedColId] = useState(null);
  const [dragKey, setDragKey] = useState(null);
  const [editingKey, setEditingKey] = useState(null);
  const [editDraft, setEditDraft] = useState({ rating: 0, notes: '', tags: '', priority: 'medium' });

  const loadCollections = async () => {
    try {
      const r = await fetch(`${apiBase}/api/collections`);
      const d = await r.json();
      if (d?.success) setCollections(d.collections || []);
    } catch {}
  };

  useEffect(() => { loadCollections(); }, [apiBase]);

  const createCollection = async (e) => {
    e.preventDefault();
    if (!newColName.trim()) return;
    await fetch(`${apiBase}/api/collections`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newColName.trim(), color: newColColor }),
    });
    setNewColName('');
    loadCollections();
    onToast?.(`Created collection "${newColName.trim()}"`, 'success');
  };

  const deleteCollection = async (id) => {
    await fetch(`${apiBase}/api/collections/${id}`, { method: 'DELETE' });
    if (selectedColId === id) setSelectedColId(null);
    loadCollections();
    onToast?.('Collection deleted', 'info');
  };

  const addWatchlistItemToCol = async (colId, item) => {
    await fetch(`${apiBase}/api/collections/${colId}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        movieKey: item.movie_key,
        title: item.title,
        year: item.year || '',
        poster: item.poster || '',
        pageUrl: item.page_url || '',
      }),
    });
    loadCollections();
    onToast?.(`Added "${item.title}" to collection`, 'success');
  };

  const removeFromCol = async (colId, movieKey) => {
    await fetch(`${apiBase}/api/collections/${colId}/items/${encodeURIComponent(movieKey)}`, { method: 'DELETE' });
    loadCollections();
  };

  const handleDropReorder = async (col, targetKey) => {
    if (!dragKey || dragKey === targetKey) return;
    const keys = (col.items || []).map(i => i.movie_key);
    const from = keys.indexOf(dragKey);
    const to = keys.indexOf(targetKey);
    if (from < 0 || to < 0) return;
    keys.splice(to, 0, keys.splice(from, 1)[0]);
    await fetch(`${apiBase}/api/collections/${col.id}/reorder`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderedKeys: keys }),
    });
    setDragKey(null);
    loadCollections();
  };

  const saveWatchlistMeta = async (movieKey) => {
    await fetch(`${apiBase}/api/watchlist/update`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ movieKey, ...editDraft }),
    });
    await fetch(`${apiBase}/api/movie-meta`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ movieKey, ...editDraft }),
    });
    setEditingKey(null);
    onRefreshWatchlist?.();
    onToast?.('Saved rating, notes & priority', 'success');
  };

  const activeCol = collections.find(c => c.id === selectedColId) || collections[0] || null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Custom Collections Manager */}
      <div className="m3-card">
        <div className="card-header">
          <div>
            <div className="card-title" style={{ marginBottom: 0 }}>🗂 Custom Collections</div>
            <div className="card-subtitle">Organize movies into lists (e.g. Weekend Movies, Classics) with drag-and-drop ordering</div>
          </div>
          <span className="badge badge-cyan">{collections.length} lists</span>
        </div>

        <form onSubmit={createCollection} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
          <input
            type="text"
            value={newColName}
            onChange={e => setNewColName(e.target.value)}
            placeholder="New collection name (e.g. Weekend Movies)…"
            style={{ flex: 1, minWidth: 200, padding: '0.45rem 0.8rem', borderRadius: 10, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)' }}
          />
          <input type="color" value={newColColor} onChange={e => setNewColColor(e.target.value)} style={{ width: 38, height: 38, borderRadius: 8, border: 'none', background: 'transparent', cursor: 'pointer' }} />
          <button type="submit" className="btn btn-primary btn-sm">➕ Create List</button>
        </form>

        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginBottom: activeCol ? '0.85rem' : 0 }}>
          {collections.map(c => (
            <div key={c.id} className={`m3-pill ${activeCol?.id === c.id ? 'active' : ''}`} style={{ borderColor: c.color }}>
              <button type="button" onClick={() => setSelectedColId(c.id)} style={{ background: 'none', border: 'none', color: 'inherit', fontWeight: 700, cursor: 'pointer' }}>
                📁 {c.name} ({c.items?.length || 0})
              </button>
              <button type="button" onClick={() => deleteCollection(c.id)} style={{ background: 'none', border: 'none', color: 'var(--red)', cursor: 'pointer', marginLeft: 4 }}>✕</button>
            </div>
          ))}
        </div>

        {activeCol && (
          <div style={{ padding: '0.75rem', borderRadius: 12, background: 'var(--surface2)', border: '1px solid var(--border)' }}>
            <div style={{ fontSize: '0.78rem', fontWeight: 700, marginBottom: '0.5rem' }}>
              {activeCol.name} — Drag items to reorder
            </div>
            {(activeCol.items || []).length === 0 ? (
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>No items yet. Use "Add to List" on any Watchlist item below.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                {activeCol.items.map((it, idx) => (
                  <div
                    key={it.movie_key}
                    draggable
                    onDragStart={() => setDragKey(it.movie_key)}
                    onDragOver={e => e.preventDefault()}
                    onDrop={() => handleDropReorder(activeCol, it.movie_key)}
                    style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.45rem 0.65rem', borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--border)', cursor: 'grab' }}
                  >
                    <span style={{ color: 'var(--muted)', fontSize: '0.75rem' }}>⠿ #{idx + 1}</span>
                    <span style={{ flex: 1, fontWeight: 600, fontSize: '0.82rem' }}>{it.title} {it.year && `(${it.year})`}</span>
                    {it.page_url && <button className="btn btn-xs btn-primary" onClick={() => onDownloadUrl?.(it.page_url)}>⬇</button>}
                    <button className="btn btn-xs btn-ghost" style={{ color: 'var(--red)' }} onClick={() => removeFromCol(activeCol.id, it.movie_key)}>✕</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Personal Ratings, Notes, Tags & Priority Editor for Watchlist */}
      {watchlist.length > 0 && (
        <div className="card">
          <div className="card-title">📝 Ratings, Notes, Tags &amp; Priority</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {watchlist.map(w => {
              const isEditing = editingKey === w.movie_key;
              return (
                <div key={w.movie_key} style={{ padding: '0.65rem', borderRadius: 12, background: 'var(--surface2)', border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div>
                      <span style={{ fontWeight: 700, fontSize: '0.86rem' }}>{w.title}</span>
                      <span className="badge badge-purple" style={{ marginLeft: 8 }}>{w.priority || 'medium'}</span>
                      {w.rating > 0 && <span className="badge badge-yellow" style={{ marginLeft: 6 }}>★ {w.rating}</span>}
                    </div>
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                      {activeCol && (
                        <button className="btn btn-xs btn-ghost" onClick={() => addWatchlistItemToCol(activeCol.id, w)}>➕ Add to "{activeCol.name}"</button>
                      )}
                      <button
                        className="btn btn-xs btn-primary"
                        onClick={() => {
                          if (isEditing) setEditingKey(null);
                          else {
                            setEditingKey(w.movie_key);
                            setEditDraft({ rating: w.rating || 0, notes: w.notes || '', tags: w.tags || '', priority: w.priority || 'medium' });
                          }
                        }}
                      >
                        {isEditing ? 'Close' : '✏️ Rate / Notes'}
                      </button>
                    </div>
                  </div>
                  {w.notes && !isEditing && <div style={{ fontSize: '0.75rem', color: 'var(--text2)', marginTop: '0.35rem' }}>📝 {w.notes}</div>}
                  {w.tags && !isEditing && <div style={{ fontSize: '0.72rem', color: 'var(--accent2)', marginTop: '0.2rem' }}>🏷 {w.tags}</div>}
                  {isEditing && (
                    <div style={{ marginTop: '0.6rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.5rem' }}>
                      <select value={editDraft.priority} onChange={e => setEditDraft({ ...editDraft, priority: e.target.value })} style={{ padding: '0.35rem', borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }}>
                        <option value="high">🔴 High Priority</option>
                        <option value="medium">🟡 Medium Priority</option>
                        <option value="low">🟢 Low Priority</option>
                      </select>
                      <input type="number" min={0} max={10} step={0.5} value={editDraft.rating} onChange={e => setEditDraft({ ...editDraft, rating: parseFloat(e.target.value) || 0 })} placeholder="Rating (0–10)" style={{ padding: '0.35rem 0.6rem', borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                      <input type="text" value={editDraft.tags} onChange={e => setEditDraft({ ...editDraft, tags: e.target.value })} placeholder="Tags (comma separated)" style={{ padding: '0.35rem 0.6rem', borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                      <input type="text" value={editDraft.notes} onChange={e => setEditDraft({ ...editDraft, notes: e.target.value })} placeholder="Personal notes…" style={{ padding: '0.35rem 0.6rem', borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }} />
                      <button className="btn btn-xs btn-success" onClick={() => saveWatchlistMeta(w.movie_key)}>💾 Save</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
