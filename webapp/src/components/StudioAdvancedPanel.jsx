import React, { useState } from 'react';

export function StudioAdvancedPanel({ apiBase, studioFile, allFiles = [], studioAction, onToast }) {
  const [mergeList, setMergeList] = useState([]);
  const [crop, setCrop] = useState({ width: 1280, height: 720, x: 0, y: 0 });
  const [rotateAngle, setRotateAngle] = useState(90);
  const [flipMode, setFlipMode] = useState('none');
  const [targetMb, setTargetMb] = useState(25);
  const [gifCfg, setGifCfg] = useState({ startSec: 0, durationSec: 5, fps: 12, width: 480 });
  const [watermark, setWatermark] = useState({ text: 'CineVault', position: 'bottom-right' });
  const [srtPath, setSrtPath] = useState('');

  const videoFiles = allFiles.filter(f => f.type === 'file' && /\.(mp4|mkv|webm|avi|mov)$/i.test(f.name));

  const toggleMergeFile = (p) => {
    setMergeList(prev => prev.includes(p) ? prev.filter(x => x !== p) : [...prev, p]);
  };
  const moveMerge = (idx, delta) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= mergeList.length) return;
    const copy = [...mergeList];
    [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
    setMergeList(copy);
  };
  const runMerge = async () => {
    if (mergeList.length < 2) { onToast?.('Select at least 2 videos to merge', 'error'); return; }
    const r = await fetch(`${apiBase}/api/editor/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePaths: mergeList }),
    });
    const d = await r.json();
    onToast?.(d.message || d.error || 'Merge started', r.ok ? 'success' : 'error');
  };

  return (
    <div style={{ marginTop: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Merge Videos Card (wires existing POST /api/editor/merge) */}
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title" style={{ marginBottom: 0 }}>🔗 Merge Videos (Multi-File Picker &amp; Reorder)</div>
            <div className="card-subtitle">Pick 2 or more videos from your library, reorder them, and merge into one MP4</div>
          </div>
          <span className="badge badge-purple">{mergeList.length} selected</span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', maxHeight: 140, overflowY: 'auto', marginBottom: '0.75rem' }}>
          {videoFiles.slice(0, 30).map(f => {
            const active = mergeList.includes(f.path);
            return (
              <button
                key={f.path}
                type="button"
                className={`m3-pill ${active ? 'active' : ''}`}
                style={{ fontSize: '0.72rem', padding: '0.25rem 0.65rem' }}
                onClick={() => toggleMergeFile(f.path)}
              >
                {active ? '✓ ' : '+ '}{f.name}
              </button>
            );
          })}
        </div>

        {mergeList.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', marginBottom: '0.75rem' }}>
            {mergeList.map((p, idx) => (
              <div key={p} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.35rem 0.6rem', borderRadius: 8, background: 'var(--surface2)', fontSize: '0.78rem' }}>
                <span style={{ color: 'var(--accent2)', fontWeight: 700 }}>#{idx + 1}</span>
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.split(/[\\/]/).pop()}</span>
                <button className="btn btn-xs btn-ghost" onClick={() => moveMerge(idx, -1)}>▲</button>
                <button className="btn btn-xs btn-ghost" onClick={() => moveMerge(idx, 1)}>▼</button>
                <button className="btn btn-xs btn-ghost" style={{ color: 'var(--red)' }} onClick={() => toggleMergeFile(p)}>✕</button>
              </div>
            ))}
          </div>
        )}
        <button className="btn btn-primary btn-sm" onClick={runMerge} disabled={mergeList.length < 2}>
          🔗 Merge {mergeList.length} Videos
        </button>
      </div>

      {/* Advanced FFmpeg Tools Grid */}
      <div className="tools-grid">
        <div className="tool-card">
          <div className="tool-header"><div className="tool-icon purple">📐</div><div><div className="tool-name">Crop Video</div><div className="tool-desc">Crop width, height, and offset</div></div></div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.45rem', marginBottom: '0.75rem' }}>
            <input type="number" value={crop.width} onChange={e => setCrop({ ...crop, width: +e.target.value })} placeholder="Width" />
            <input type="number" value={crop.height} onChange={e => setCrop({ ...crop, height: +e.target.value })} placeholder="Height" />
            <input type="number" value={crop.x} onChange={e => setCrop({ ...crop, x: +e.target.value })} placeholder="X offset" />
            <input type="number" value={crop.y} onChange={e => setCrop({ ...crop, y: +e.target.value })} placeholder="Y offset" />
          </div>
          <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => studioAction('api/editor/crop', crop)}>📐 Apply Crop</button>
        </div>

        <div className="tool-card">
          <div className="tool-header"><div className="tool-icon cyan">🔄</div><div><div className="tool-name">Rotate &amp; Flip</div><div className="tool-desc">Rotate 90°/180°/270° or mirror</div></div></div>
          <div className="form-group" style={{ marginBottom: '0.5rem' }}>
            <select value={rotateAngle} onChange={e => setRotateAngle(+e.target.value)}>
              <option value={0}>0° (No Rotation)</option>
              <option value={90}>90° Clockwise</option>
              <option value={180}>180° Upside Down</option>
              <option value={270}>270° Counter-Clockwise</option>
            </select>
          </div>
          <div className="form-group" style={{ marginBottom: '0.75rem' }}>
            <select value={flipMode} onChange={e => setFlipMode(e.target.value)}>
              <option value="none">No Flip</option>
              <option value="hflip">Horizontal Flip</option>
              <option value="vflip">Vertical Flip</option>
            </select>
          </div>
          <button className="btn btn-cyan" style={{ width: '100%' }} onClick={() => studioAction('api/editor/rotate', { angle: rotateAngle, flip: flipMode })}>🔄 Rotate / Flip</button>
        </div>

        <div className="tool-card">
          <div className="tool-header"><div className="tool-icon green">🗜</div><div><div className="tool-name">Compress to Size</div><div className="tool-desc">Target output size in MB</div></div></div>
          <div className="form-group" style={{ marginBottom: '0.75rem' }}>
            <label>Target Size (MB)</label>
            <input type="number" min={2} max={2000} value={targetMb} onChange={e => setTargetMb(+e.target.value)} />
          </div>
          <button className="btn btn-success" style={{ width: '100%' }} onClick={() => studioAction('api/editor/compress', { targetMb })}>🗜 Compress Video</button>
        </div>

        <div className="tool-card">
          <div className="tool-header"><div className="tool-icon yellow">🎞</div><div><div className="tool-name">GIF Maker</div><div className="tool-desc">Animated clip with FPS &amp; width</div></div></div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.45rem', marginBottom: '0.75rem' }}>
            <input type="number" value={gifCfg.startSec} onChange={e => setGifCfg({ ...gifCfg, startSec: +e.target.value })} placeholder="Start (s)" />
            <input type="number" value={gifCfg.durationSec} onChange={e => setGifCfg({ ...gifCfg, durationSec: +e.target.value })} placeholder="Duration (s)" />
            <input type="number" value={gifCfg.fps} onChange={e => setGifCfg({ ...gifCfg, fps: +e.target.value })} placeholder="FPS" />
            <input type="number" value={gifCfg.width} onChange={e => setGifCfg({ ...gifCfg, width: +e.target.value })} placeholder="Width px" />
          </div>
          <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => studioAction('api/editor/gif', gifCfg)}>🎞 Create GIF</button>
        </div>

        <div className="tool-card">
          <div className="tool-header"><div className="tool-icon pink">💧</div><div><div className="tool-name">Text Watermark</div><div className="tool-desc">Burn custom text overlay</div></div></div>
          <div className="form-group" style={{ marginBottom: '0.5rem' }}>
            <input type="text" value={watermark.text} onChange={e => setWatermark({ ...watermark, text: e.target.value })} placeholder="Watermark text…" />
          </div>
          <div className="form-group" style={{ marginBottom: '0.75rem' }}>
            <select value={watermark.position} onChange={e => setWatermark({ ...watermark, position: e.target.value })}>
              <option value="bottom-right">Bottom Right</option>
              <option value="bottom-left">Bottom Left</option>
              <option value="top-right">Top Right</option>
              <option value="top-left">Top Left</option>
              <option value="center">Center</option>
            </select>
          </div>
          <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => studioAction('api/editor/watermark', watermark)}>💧 Add Watermark</button>
        </div>

        <div className="tool-card">
          <div className="tool-header"><div className="tool-icon purple">💬</div><div><div className="tool-name">Burn-in Subtitles</div><div className="tool-desc">Hardcode an .srt / .vtt file</div></div></div>
          <div className="form-group" style={{ marginBottom: '0.75rem' }}>
            <label>Subtitle File Path (.srt / .vtt)</label>
            <input type="text" value={srtPath} onChange={e => setSrtPath(e.target.value)} placeholder="D:\CODEX\movie\server\downloads\subs.srt" />
          </div>
          <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => studioAction('api/editor/burn-subtitles', { srtPath })}>💬 Burn Subtitles</button>
        </div>
      </div>
    </div>
  );
}
