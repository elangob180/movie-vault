import React, { useState } from 'react';

export function LibraryToolsPanel({ apiBase, flatFiles = [], fmtSize, onRefresh, onOpenStudio, onPlay, onToast }) {
  const [selectedPaths, setSelectedPaths] = useState([]);
  const [moveFolder, setMoveFolder] = useState('Organized');
  const [duplicates, setDuplicates] = useState(null);
  const [checkingDupes, setCheckingDupes] = useState(false);

  const toggleSelect = (p) => {
    setSelectedPaths(prev => prev.includes(p) ? prev.filter(x => x !== p) : [...prev, p]);
  };

  const handleBulkDelete = async () => {
    if (!selectedPaths.length || !window.confirm(`Delete ${selectedPaths.length} selected files permanently?`)) return;
    for (const filePath of selectedPaths) {
      await fetch(`${apiBase}/api/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filePath }) });
    }
    setSelectedPaths([]);
    onRefresh?.();
    onToast?.(`Deleted ${selectedPaths.length} files`, 'success');
  };

  const handleBulkMove = async () => {
    if (!selectedPaths.length || !moveFolder.trim()) return;
    for (const filePath of selectedPaths) {
      await fetch(`${apiBase}/api/files/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath, targetFolder: moveFolder.trim() }),
      });
    }
    setSelectedPaths([]);
    onRefresh?.();
    onToast?.(`Moved files to "${moveFolder.trim()}"`, 'success');
  };

  const checkDuplicates = async () => {
    setCheckingDupes(true);
    try {
      const r = await fetch(`${apiBase}/api/files/duplicates`);
      const d = await r.json();
      setDuplicates(d.groups || []);
      onToast?.(`Found ${(d.groups || []).length} duplicate size group(s)`, 'info');
    } catch {
      setDuplicates([]);
    } finally {
      setCheckingDupes(false);
    }
  };

  return (
    <div className="card" style={{ marginBottom: '1rem', padding: '0.85rem 1rem' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--accent2)' }}>🧰 Library Tools</span>
          <button className="btn btn-xs btn-ghost" onClick={checkDuplicates} disabled={checkingDupes}>
            {checkingDupes ? '⟳ Scanning…' : '🔍 Detect Duplicates'}
          </button>
          <span className="badge badge-purple">{selectedPaths.length} selected</span>
          {selectedPaths.length > 0 && (
            <>
              <input
                type="text"
                value={moveFolder}
                onChange={e => setMoveFolder(e.target.value)}
                placeholder="Subfolder name"
                style={{ width: 130, padding: '0.25rem 0.5rem', borderRadius: 6, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: '0.72rem' }}
              />
              <button className="btn btn-xs btn-primary" onClick={handleBulkMove}>📁 Move</button>
              <button className="btn btn-xs btn-ghost" onClick={() => onOpenStudio?.(selectedPaths[0])}>✂️ Send to Studio</button>
              <button className="btn btn-xs btn-danger" onClick={handleBulkDelete}>🗑 Delete ({selectedPaths.length})</button>
              <button className="btn btn-xs btn-ghost" onClick={() => setSelectedPaths([])}>✕ Clear</button>
            </>
          )}
        </div>
        <button
          className="btn btn-xs btn-ghost"
          onClick={() => setSelectedPaths(selectedPaths.length ? [] : flatFiles.slice(0, 25).map(f => f.path))}
        >
          {selectedPaths.length ? 'Deselect All' : '☑ Select Visible'}
        </button>
      </div>

      {/* Multi-select quick strip when selecting */}
      {selectedPaths.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', marginTop: '0.6rem', maxHeight: 80, overflowY: 'auto' }}>
          {selectedPaths.map(p => (
            <span key={p} className="m3-pill active" style={{ fontSize: '0.68rem', padding: '0.16rem 0.5rem' }}>
              {p.split(/[\\/]/).pop()}
              <button type="button" onClick={() => toggleSelect(p)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', marginLeft: 4 }}>✕</button>
            </span>
          ))}
        </div>
      )}

      {/* Duplicate Detection Results */}
      {duplicates !== null && (
        <div style={{ marginTop: '0.7rem', paddingTop: '0.65rem', borderTop: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
            <span style={{ fontSize: '0.76rem', fontWeight: 700 }}>
              {duplicates.length === 0 ? '✅ No duplicate files (>1 MB) found.' : `⚠️ ${duplicates.length} duplicate group(s) detected:`}
            </span>
            <button className="btn btn-xs btn-ghost" onClick={() => setDuplicates(null)}>✕ Hide</button>
          </div>
          {duplicates.map((grp, idx) => (
            <div key={idx} style={{ padding: '0.45rem 0.6rem', borderRadius: 8, background: 'var(--surface2)', marginBottom: '0.35rem', fontSize: '0.74rem' }}>
              <div style={{ fontWeight: 700, color: 'var(--yellow)', marginBottom: 4 }}>Group #{idx + 1} · {fmtSize(grp[0]?.size)} each ({grp.length} copies)</div>
              {grp.map(f => (
                <div key={f.path} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', padding: '0.18rem 0' }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
                  <div style={{ display: 'flex', gap: '0.3rem' }}>
                    <button className="btn btn-xs btn-ghost" onClick={() => onPlay?.(f.path)}>▶</button>
                    <button className="btn btn-xs btn-ghost" onClick={() => toggleSelect(f.path)}>{selectedPaths.includes(f.path) ? '✓' : 'Select'}</button>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
