import React, { useState, useEffect, useRef } from 'react';
import { QrCodeSvg } from '../components/QrCodeSvg.jsx';

function relPath(p = '') {
  return p.replace(/.*downloads[\\/]/, '').replace(/\\/g, '/');
}

export function WatchPartyPage({ apiBase, videoFiles = [], remoteStatus, onEnableRemote, onToast }) {
  const [selectedFile, setSelectedFile] = useState('');
  const [allowGuestControl, setAllowGuestControl] = useState(false);
  const [roomCode, setRoomCode] = useState('');
  const [joinUrl, setJoinUrl] = useState('');
  const [roomState, setRoomState] = useState(null);
  const [myClientId, setMyClientId] = useState('');
  const [chatLog, setChatLog] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [floatingEmojis, setFloatingEmojis] = useState([]);
  const [ready, setReady] = useState(true);
  const wsRef = useRef(null);
  const videoRef = useRef(null);
  const suppressSyncRef = useRef(false);

  useEffect(() => {
    return () => {
      try { wsRef.current?.close(); } catch {}
    };
  }, []);

  const connectRoomWs = (code) => {
    try { wsRef.current?.close(); } catch {}
    const wsUrl = apiBase.replace(/^http/i, 'ws') + `/ws/party?room=${encodeURIComponent(code)}&name=Host`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      const vid = videoRef.current;
      if (msg.type === 'welcome') {
        setMyClientId(msg.clientId);
        setRoomState(msg.room);
      } else if (msg.type === 'room_state') {
        setRoomState(msg.room);
      } else if (msg.type === 'sync' && vid) {
        suppressSyncRef.current = true;
        if (Math.abs((vid.currentTime || 0) - (msg.currentTime || 0)) > 0.8) {
          vid.currentTime = msg.currentTime || 0;
        }
        if (msg.isPlaying && vid.paused) vid.play().catch(() => {});
        if (!msg.isPlaying && !vid.paused) vid.pause();
        setTimeout(() => { suppressSyncRef.current = false; }, 350);
      } else if (msg.type === 'chat') {
        setChatLog(prev => [...prev.slice(-100), msg]);
      } else if (msg.type === 'emoji') {
        const id = `${Date.now()}-${Math.random()}`;
        setFloatingEmojis(prev => [...prev, { id, emoji: msg.emoji }]);
        setTimeout(() => setFloatingEmojis(prev => prev.filter(x => x.id !== id)), 1700);
      } else if (msg.type === 'room_closed') {
        onToast?.(msg.message || 'Watch Party closed', 'info');
        setRoomCode('');
        setRoomState(null);
      }
    };
  };

  const handleCreateRoom = async () => {
    if (!selectedFile) { onToast?.('Select a library video first', 'error'); return; }
    const fileObj = videoFiles.find(f => f.path === selectedFile);
    try {
      const r = await fetch(`${apiBase}/api/party/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: selectedFile, title: fileObj?.name || '', allowGuestControl }),
      });
      const d = await r.json();
      if (!r.ok) { onToast?.(d.error || 'Could not create room', 'error'); return; }
      setRoomCode(d.code);
      setJoinUrl(d.joinUrl);
      setChatLog([]);
      connectRoomWs(d.code);
      onToast?.(`🎉 Watch Party room ${d.code} created!`, 'success');
    } catch (e) {
      onToast?.(e.message, 'error');
    }
  };

  const handleCloseRoom = async () => {
    if (!roomCode) return;
    await fetch(`${apiBase}/api/party/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: roomCode }),
    });
    try { wsRef.current?.close(); } catch {}
    setRoomCode('');
    setJoinUrl('');
    setRoomState(null);
    onToast?.('Watch Party room closed', 'info');
  };

  const sendSync = () => {
    if (suppressSyncRef.current || !wsRef.current || !videoRef.current) return;
    wsRef.current.send(JSON.stringify({
      type: 'sync',
      currentTime: videoRef.current.currentTime || 0,
      isPlaying: !videoRef.current.paused,
    }));
  };

  const sendChat = (e) => {
    e?.preventDefault?.();
    if (!chatInput.trim() || !wsRef.current) return;
    wsRef.current.send(JSON.stringify({ type: 'chat', text: chatInput.trim() }));
    setChatInput('');
  };

  const sendEmoji = (emoji) => {
    wsRef.current?.send(JSON.stringify({ type: 'emoji', emoji }));
  };

  const toggleReady = () => {
    const next = !ready;
    setReady(next);
    wsRef.current?.send(JSON.stringify({ type: 'ready', ready: next }));
  };

  const toggleGuestControl = (next) => {
    setAllowGuestControl(next);
    wsRef.current?.send(JSON.stringify({ type: 'set_guest_control', allowGuestControl: next }));
  };

  const kickParticipant = (targetId) => {
    wsRef.current?.send(JSON.stringify({ type: 'kick', targetId }));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {!remoteStatus?.enabled && (
        <div className="card" style={{ borderColor: 'rgba(251,191,36,0.35)', background: 'rgba(251,191,36,0.06)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>📡 LAN Remote Access is currently OFF</div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text2)' }}>Enable LAN Access so friends on your Wi-Fi can join your Watch Party room with the 6-digit PIN.</div>
            </div>
            <button className="btn btn-primary btn-sm" onClick={onEnableRemote}>🔓 Enable LAN Access</button>
          </div>
        </div>
      )}

      {!roomCode ? (
        <div className="m3-card">
          <div className="card-header">
            <div>
              <div className="card-title" style={{ marginBottom: 0 }}>🎉 Start a LAN Watch Party</div>
              <div className="card-subtitle">Watch any local library video in sync with friends on your Wi-Fi — zero uploads required</div>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center' }}>
            <select
              value={selectedFile}
              onChange={e => setSelectedFile(e.target.value)}
              style={{ flex: 1, minWidth: 240, padding: '0.6rem 0.85rem', borderRadius: 10, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)' }}
            >
              <option value="">Select a video from Media Library…</option>
              {videoFiles.map(f => (
                <option key={f.path} value={f.path}>{f.name}</option>
              ))}
            </select>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', color: 'var(--text2)', cursor: 'pointer' }}>
              <input type="checkbox" checked={allowGuestControl} onChange={e => setAllowGuestControl(e.target.checked)} />
              Let guests play/pause/seek
            </label>
            <button className="btn btn-primary" onClick={handleCreateRoom}>🎬 Create Room</button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(260px, 1fr)', gap: '1rem', alignItems: 'start' }}>
          {/* Left: Synced Video Player + Floating Emojis */}
          <div className="card" style={{ position: 'relative' }}>
            <div className="card-header" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <div>
                <div className="card-title" style={{ marginBottom: 0 }}>🎬 Room {roomCode} — {roomState?.title || 'Watch Party'}</div>
                <div className="card-subtitle">LAN Sync · {roomState?.participants?.length || 1} watching</div>
              </div>
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                <button className="btn btn-xs btn-ghost" onClick={() => wsRef.current?.send(JSON.stringify({ type: 'request_sync' }))}>🔄 Sync Me</button>
                <button className="btn btn-xs btn-ghost" onClick={toggleReady}>{ready ? '✅ Ready' : '⬜ Not Ready'}</button>
                <button className="btn btn-xs btn-danger" onClick={handleCloseRoom}>✕ End Room</button>
              </div>
            </div>

            <div style={{ position: 'relative', borderRadius: 12, overflow: 'hidden', background: '#000' }}>
              <video
                ref={videoRef}
                controls
                onPlay={sendSync}
                onPause={sendSync}
                onSeeked={sendSync}
                style={{ width: '100%', maxHeight: '55vh', display: 'block' }}
                src={roomState?.filePath ? `${apiBase}/stream/${encodeURIComponent(relPath(roomState.filePath)).replace(/%2F/g, '/')}` : undefined}
              />
              {floatingEmojis.map(fe => (
                <div key={fe.id} style={{ position: 'absolute', right: 20, bottom: 56, fontSize: '2rem', pointerEvents: 'none', animation: 'cvToastIn 0.3s ease' }}>
                  {fe.emoji}
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.65rem', flexWrap: 'wrap', gap: '0.5rem' }}>
              <div style={{ display: 'flex', gap: '0.35rem' }}>
                {['😂', '🔥', '🤯', '❤️', '👏', '👻'].map(e => (
                  <button key={e} className="btn btn-xs btn-ghost" onClick={() => sendEmoji(e)} style={{ fontSize: '1rem' }}>{e}</button>
                ))}
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.75rem', color: 'var(--text2)', cursor: 'pointer' }}>
                <input type="checkbox" checked={Boolean(roomState?.allowGuestControl)} onChange={e => toggleGuestControl(e.target.checked)} />
                Allow guest controls
              </label>
            </div>
          </div>

          {/* Right: QR Invite, Participants & Live Chat */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div className="m3-card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.6rem', textAlign: 'center' }}>
              <div style={{ fontWeight: 800, fontSize: '0.9rem' }}>📱 Invite on Wi-Fi</div>
              <div className="badge badge-purple" style={{ fontSize: '0.95rem', padding: '0.3rem 0.9rem' }}>Code: {roomCode}</div>
              {remoteStatus?.pin && (
                <div style={{ fontSize: '0.76rem', color: 'var(--yellow)', fontWeight: 700 }}>Host PIN: {remoteStatus.pin}</div>
              )}
              {joinUrl && <QrCodeSvg value={joinUrl} size={140} />}
              <div style={{ fontSize: '0.7rem', color: 'var(--text2)', wordBreak: 'break-all' }}>{joinUrl}</div>
              <button className="btn btn-xs btn-primary" onClick={() => { navigator.clipboard?.writeText(joinUrl); onToast?.('Join link copied!', 'success'); }}>📋 Copy Join Link</button>
            </div>

            <div className="card" style={{ padding: '0.85rem' }}>
              <div style={{ fontWeight: 800, fontSize: '0.82rem', marginBottom: '0.45rem' }}>👥 Participants ({roomState?.participants?.length || 1})</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                {(roomState?.participants || []).map(p => (
                  <div key={p.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.78rem', padding: '0.3rem 0.5rem', borderRadius: 8, background: 'var(--surface2)' }}>
                    <span>{p.isHost ? '👑 ' : '👤 '}{p.name} {p.ready ? '✅' : '⏳'}</span>
                    {!p.isHost && myClientId === roomState?.hostClientId && (
                      <button className="btn btn-xs btn-ghost" style={{ color: 'var(--red)' }} onClick={() => kickParticipant(p.id)}>Kick</button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="card" style={{ padding: '0.85rem' }}>
              <div style={{ fontWeight: 800, fontSize: '0.82rem', marginBottom: '0.45rem' }}>💬 Live Chat</div>
              <div style={{ height: 150, overflowY: 'auto', background: 'var(--surface2)', borderRadius: 8, padding: '0.5rem', fontSize: '0.76rem', display: 'flex', flexDirection: 'column', gap: '0.3rem', marginBottom: '0.5rem' }}>
                {chatLog.length === 0 ? <span style={{ color: 'var(--muted)' }}>Say hi to your watch party!</span> : chatLog.map((c, i) => (
                  <div key={i}><strong style={{ color: 'var(--accent2)' }}>{c.sender}:</strong> {c.text}</div>
                ))}
              </div>
              <form onSubmit={sendChat} style={{ display: 'flex', gap: '0.35rem' }}>
                <input type="text" value={chatInput} onChange={e => setChatInput(e.target.value)} placeholder="Type message…" style={{ flex: 1, padding: '0.35rem 0.6rem', borderRadius: 8, background: 'var(--surface2)', border: '1px solid var(--border)', color: 'var(--text)', fontSize: '0.78rem' }} />
                <button type="submit" className="btn btn-xs btn-primary">Send</button>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
