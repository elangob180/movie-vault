import React, { useState } from 'react';
import { QrCodeSvg } from './QrCodeSvg.jsx';

export function RemoteAccessPanel({ apiBase, remoteStatus, onRefreshRemote, onToast }) {
  const [customPin, setCustomPin] = useState('');
  const [saving, setSaving] = useState(false);

  const updateConfig = async (payload) => {
    setSaving(true);
    try {
      const r = await fetch(`${apiBase}/api/remote/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await r.json();
      if (d?.success) {
        onRefreshRemote?.();
        onToast?.(payload.enabled === true ? '📡 LAN Remote Access enabled (PIN required)' : payload.enabled === false ? '🔒 LAN Remote Access disabled' : '🔑 Remote PIN updated', 'success');
      }
    } catch (e) {
      onToast?.('Error updating Remote Access: ' + e.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const kickDevice = async (fullToken) => {
    await fetch(`${apiBase}/api/remote/kick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: fullToken }),
    });
    onRefreshRemote?.();
    onToast?.('Device disconnected', 'info');
  };

  return (
    <div className="m3-card">
      <div className="card-header" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <div className="card-title" style={{ marginBottom: 0 }}>📡 LAN Remote Streaming (Same Wi-Fi Only)</div>
          <div className="card-subtitle">Watch your library on phone, tablet, or Smart TV. Read-only mode + 6-digit PIN + rate limiting. Never exposed to the internet.</div>
        </div>
        <button
          className={`btn btn-sm ${remoteStatus?.enabled ? 'btn-danger' : 'btn-success'}`}
          disabled={saving}
          onClick={() => updateConfig({ enabled: !remoteStatus?.enabled })}
        >
          {remoteStatus?.enabled ? '🔒 Disable LAN Access' : '🔓 Enable LAN Access'}
        </button>
      </div>

      {remoteStatus?.enabled ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '1.25rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <QrCodeSvg value={remoteStatus.remoteUrl} size={148} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            <div style={{ fontSize: '0.84rem' }}>
              <strong>Open on Phone / TV:</strong>{' '}
              <code style={{ color: 'var(--cyan)' }}>{remoteStatus.remoteUrl}</code>
              <button
                className="btn btn-xs btn-ghost"
                style={{ marginLeft: 8 }}
                onClick={() => { navigator.clipboard?.writeText(remoteStatus.remoteUrl); onToast?.('LAN URL copied!', 'success'); }}
              >📋 Copy Link</button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.84rem' }}><strong>6-Digit PIN:</strong></span>
              <span className="badge badge-yellow" style={{ fontSize: '0.95rem', letterSpacing: '0.15em', padding: '0.25rem 0.7rem' }}>{remoteStatus.pin}</span>
              <button className="btn btn-xs btn-ghost" onClick={() => updateConfig({ regeneratePin: true })}>🔄 Regenerate</button>
              <input
                type="text"
                maxLength={6}
                value={customPin}
                onChange={e => setCustomPin(e.target.value.replace(/\D/g, ''))}
                placeholder="Custom 6 digits"
                style={{ width: 120, padding: '0.25rem 0.5rem', borderRadius: 6, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: '0.76rem' }}
              />
              {customPin.length === 6 && (
                <button className="btn btn-xs btn-primary" onClick={() => { updateConfig({ pin: customPin }); setCustomPin(''); }}>Set PIN</button>
              )}
            </div>

            {/* Connected Devices */}
            <div style={{ marginTop: '0.25rem' }}>
              <div style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--text2)', marginBottom: '0.35rem' }}>
                📱 Connected LAN Devices ({remoteStatus.devices?.length || 0})
              </div>
              {(remoteStatus.devices || []).length === 0 ? (
                <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>No remote devices connected yet.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                  {remoteStatus.devices.map(d => (
                    <div key={d.fullToken} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.35rem 0.6rem', borderRadius: 8, background: 'var(--surface2)', fontSize: '0.76rem' }}>
                      <span>📱 {d.deviceName} ({d.ip})</span>
                      <button className="btn btn-xs btn-danger" onClick={() => kickDevice(d.fullToken)}>Kick</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
          LAN Access is currently <strong>OFF</strong> (localhost only). Turn it ON to show your Wi-Fi URL, QR code, and 6-digit PIN.
        </div>
      )}
    </div>
  );
}
