import React, { useState, useEffect } from 'react';
import { THEME_MODES, ACCENT_PRESETS } from './ThemeSystem.jsx';
import { RemoteAccessPanel } from './RemoteAccessPanel.jsx';

export function SettingsTab({ apiBase, themePrefs, onChangeTheme, onToast, onOpenShortcuts, onRefreshAll, remoteStatus, onRefreshRemote, onOpenWatchParty }) {
  const [downloadRoot, setDownloadRoot] = useState('');
  const [aiKeyInput, setAiKeyInput] = useState('');
  const [aiProvider, setAiProvider] = useState('gemini');
  const [hasAiKey, setHasAiKey] = useState(false);
  const [prefs, setPrefs] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('cinevault_app_settings') || '{}');
    } catch { return {}; }
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch(`${apiBase}/api/settings`)
      .then(r => r.json())
      .then(d => {
        if (d?.downloadRoot) setDownloadRoot(d.downloadRoot);
        if (d?.settings && Object.keys(d.settings).length > 0) {
          setPrefs(prev => ({ ...prev, ...d.settings }));
          if (d.settings.ai_provider) setAiProvider(d.settings.ai_provider);
          if (d.settings.ai_api_key) setHasAiKey(true);
        }
      })
      .catch(() => {});
  }, [apiBase]);

  const saveSettings = async (nextPrefs) => {
    setPrefs(nextPrefs);
    try { localStorage.setItem('cinevault_app_settings', JSON.stringify(nextPrefs)); } catch {}
    setSaving(true);
    try {
      await fetch(`${apiBase}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: nextPrefs }),
      });
      onToast?.('Settings saved', 'success');
    } catch {
      onToast?.('Saved locally', 'info');
    } finally {
      setSaving(false);
    }
  };

  const handleClearCache = async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
      localStorage.removeItem('cinevault_tab_filters');
      onToast?.('Browser cache & temporary filter cache cleared', 'success');
    } catch (e) {
      onToast?.('Failed to clear cache: ' + e.message, 'error');
    }
  };

  const handleExportBackup = async () => {
    try {
      const r = await fetch(`${apiBase}/api/backup/export`);
      const d = await r.json();
      const safeAppSettings = { ...prefs };
      delete safeAppSettings.ai_api_key;
      delete safeAppSettings.remote_pin;
      const payload = {
        ...d,
        local: {
          themePrefs,
          appSettings: safeAppSettings,
          watchedMap: JSON.parse(localStorage.getItem('cinevault_watched_movies') || '{}'),
          watchProgress: JSON.parse(localStorage.getItem('cinevault_watch_progress') || '{}'),
          urlQueue: JSON.parse(localStorage.getItem('cinevault_url_queue') || '[]'),
        },
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `cinevault-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      onToast?.('Backup JSON exported', 'success');
    } catch (e) {
      onToast?.('Export failed: ' + e.message, 'error');
    }
  };

  const handleImportBackup = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed.local?.themePrefs) onChangeTheme?.(parsed.local.themePrefs);
      if (parsed.local?.appSettings) setPrefs(parsed.local.appSettings);
      if (parsed.local?.watchedMap) localStorage.setItem('cinevault_watched_movies', JSON.stringify(parsed.local.watchedMap));
      if (parsed.local?.watchProgress) localStorage.setItem('cinevault_watch_progress', JSON.stringify(parsed.local.watchProgress));
      if (parsed.local?.urlQueue) localStorage.setItem('cinevault_url_queue', JSON.stringify(parsed.local.urlQueue));
      await fetch(`${apiBase}/api/backup/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed),
      });
      onRefreshAll?.();
      onToast?.('Backup imported successfully!', 'success');
    } catch (err) {
      onToast?.('Invalid backup file: ' + err.message, 'error');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Appearance */}
      <div className="m3-card">
        <div className="card-title">🎨 Appearance &amp; Theme</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
          <div>
            <div className="cv-popover-label">Theme Mode</div>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              {THEME_MODES.map(m => (
                <button key={m.id} className={`btn btn-sm ${themePrefs.mode === m.id ? 'btn-primary' : 'btn-ghost'}`} onClick={() => onChangeTheme({ ...themePrefs, mode: m.id })}>
                  {m.icon} {m.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="cv-popover-label">Accent Color</div>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              {ACCENT_PRESETS.map(a => (
                <button
                  key={a.id}
                  title={a.label}
                  onClick={() => onChangeTheme({ ...themePrefs, accentId: a.id })}
                  style={{
                    width: 28, height: 28, borderRadius: 8, cursor: 'pointer', background: a.accent,
                    border: themePrefs.accentId === a.id ? '2px solid #fff' : '1px solid rgba(255,255,255,0.2)',
                  }}
                />
              ))}
            </div>
          </div>
          <div>
            <div className="cv-popover-label">UI Density</div>
            <div style={{ display: 'flex', gap: '0.4rem' }}>
              {[['comfortable', 'Comfortable'], ['compact', 'Compact']].map(([val, lbl]) => (
                <button key={val} className={`btn btn-sm ${themePrefs.density === val ? 'btn-primary' : 'btn-ghost'}`} onClick={() => onChangeTheme({ ...themePrefs, density: val })}>
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Download & Language Defaults */}
      <div className="card">
        <div className="card-title">⚙️ Download &amp; Media Preferences</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
          <div className="form-group">
            <label>Download Folder (Server)</label>
            <input type="text" value={downloadRoot || 'server/downloads'} readOnly style={{ opacity: 0.8 }} />
          </div>
          <div className="form-group">
            <label>Default Quality</label>
            <select value={prefs.defaultQuality || '1080p'} onChange={e => saveSettings({ ...prefs, defaultQuality: e.target.value })}>
              <option value="4K">4K / UHD</option>
              <option value="1080p">1080p Full HD</option>
              <option value="720p">720p HD</option>
              <option value="480p">480p Compact</option>
            </select>
          </div>
          <div className="form-group">
            <label>Default Format</label>
            <select value={prefs.defaultFormat || 'mp4'} onChange={e => saveSettings({ ...prefs, defaultFormat: e.target.value })}>
              <option value="mp4">MP4 Video</option>
              <option value="mkv">MKV Video</option>
              <option value="mp3">MP3 Audio</option>
            </select>
          </div>
          <div className="form-group">
            <label>Preferred Language</label>
            <select value={prefs.preferredLanguage || 'Tamil'} onChange={e => saveSettings({ ...prefs, preferredLanguage: e.target.value })}>
              {['Tamil', 'English', 'Telugu', 'Malayalam', 'Hindi', 'Kannada', 'Japanese', 'Korean'].map(l => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
          </div>
        </div>
        {saving && <div style={{ fontSize: '0.75rem', color: 'var(--muted)', marginTop: '0.5rem' }}>Saving…</div>}
      </div>

      {/* Feature 1: Mood & Optional AI Key */}
      <div className="card">
        <div className="card-title">🎭 Mood Engine &amp; Optional AI Picks</div>
        <div className="card-subtitle" style={{ marginBottom: '0.75rem' }}>
          Built-in Mood Engine works 100% offline. Optionally add an AI API key (stored only in local SQLite, masked here, never exported in backups) to enable the "AI Picks" toggle.
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' }}>
          <select value={aiProvider} onChange={e => setAiProvider(e.target.value)} style={{ padding: '0.45rem 0.75rem', borderRadius: 8, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)' }}>
            <option value="gemini">Google Gemini</option>
            <option value="openai">OpenAI (GPT-4o-mini)</option>
          </select>
          <input
            type="password"
            value={aiKeyInput}
            onChange={e => setAiKeyInput(e.target.value)}
            placeholder={hasAiKey ? '•••••••••••• (key saved — enter new to replace)' : 'Optional AI API Key…'}
            style={{ flex: 1, minWidth: 220, padding: '0.45rem 0.75rem', borderRadius: 8, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)' }}
          />
          <button
            className="btn btn-primary btn-sm"
            onClick={async () => {
              await fetch(`${apiBase}/api/settings`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ settings: { ai_provider: aiProvider, ...(aiKeyInput.trim() ? { ai_api_key: aiKeyInput.trim() } : {}) } }),
              });
              if (aiKeyInput.trim()) setHasAiKey(true);
              setAiKeyInput('');
              onToast?.('Mood AI settings saved securely', 'success');
            }}
          >💾 Save Key</button>
          {hasAiKey && (
            <button
              className="btn btn-ghost btn-sm"
              style={{ color: 'var(--red)' }}
              onClick={async () => {
                await fetch(`${apiBase}/api/settings`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ settings: { ai_api_key: '' } }),
                });
                setHasAiKey(false);
                onToast?.('AI API key cleared', 'info');
              }}
            >🗑 Clear Key</button>
          )}
        </div>
      </div>

      {/* Feature 2: LAN Remote Streaming Panel */}
      <RemoteAccessPanel
        apiBase={apiBase}
        remoteStatus={remoteStatus}
        onRefreshRemote={onRefreshRemote}
        onToast={onToast}
      />

      {/* Feature 3: Watch Party Defaults */}
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title" style={{ marginBottom: 0 }}>🎉 Watch Party (LAN Sync)</div>
            <div className="card-subtitle">Host synced rooms over local Wi-Fi using WebSockets — guests join via Remote Player</div>
          </div>
          <button className="btn btn-primary btn-sm" onClick={onOpenWatchParty}>🎉 Open Watch Party</button>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem', color: 'var(--text2)', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={Boolean(prefs.partyAllowGuestsDefault)}
            onChange={e => saveSettings({ ...prefs, partyAllowGuestsDefault: e.target.checked })}
          />
          Allow guests to play/pause/seek by default when creating a room
        </label>
      </div>

      {/* Shortcuts, Cache & Backup */}
      <div className="card">
        <div className="card-title">☁️ Backend API Server URL (Cloud / Local)</div>
        <div className="card-subtitle" style={{ marginBottom: '0.6rem' }}>
          Point this frontend to your Render/Railway backend URL when hosted on GitHub Pages, or leave blank for local <code>http://127.0.0.1:3001</code>.
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <input
            type="url"
            defaultValue={localStorage.getItem('cinevault_api_url') || apiBase}
            id="cv-api-url-input"
            placeholder="https://cinevault-backend.onrender.com"
            style={{ flex: 1, minWidth: 240, padding: '0.45rem 0.75rem', borderRadius: 8, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)' }}
          />
          <button
            className="btn btn-primary btn-sm"
            onClick={() => {
              const val = (document.getElementById('cv-api-url-input')?.value || '').trim().replace(/\/+$/, '');
              if (val) localStorage.setItem('cinevault_api_url', val);
              else localStorage.removeItem('cinevault_api_url');
              onToast?.('Backend API URL saved — reloading…', 'success');
              setTimeout(() => window.location.reload(), 600);
            }}
          >💾 Save &amp; Reload</button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              localStorage.removeItem('cinevault_api_url');
              onToast?.('Reset to default API URL — reloading…', 'info');
              setTimeout(() => window.location.reload(), 600);
            }}
          >↩ Reset Default</button>
        </div>
      </div>

      <div className="card">
        <div className="card-title">💾 Backup, Cache &amp; Shortcuts</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.65rem', alignItems: 'center' }}>
          <button className="btn btn-primary btn-sm" onClick={handleExportBackup}>📥 Export Full Backup (JSON)</button>
          <label className="btn btn-ghost btn-sm" style={{ cursor: 'pointer', margin: 0 }}>
            📤 Import Backup (JSON)
            <input type="file" accept=".json" onChange={handleImportBackup} style={{ display: 'none' }} />
          </label>
          <button className="btn btn-ghost btn-sm" onClick={onOpenShortcuts}>⌨️ View Keyboard Shortcuts</button>
          <button className="btn btn-danger btn-sm" onClick={handleClearCache}>🧹 Clear Browser Cache</button>
        </div>
      </div>
    </div>
  );
}
