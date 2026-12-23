import {
  remoteState,
  generatePin,
  getLanIp,
  isLocalRequest,
  extractRemoteToken,
  validateRemoteToken,
  verifyPinAndCreateSession,
} from '../services/remoteService.js';

function renderRemoteHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>CineVault Remote Player &amp; Watch Party</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#070711;color:#f1f0ff;min-height:100vh;padding:16px}
    .wrap{max-width:960px;margin:0 auto;display:flex;flex-direction:column;gap:14px}
    .card{background:#111122;border:1px solid rgba(255,255,255,.1);border-radius:16px;padding:16px}
    h1{font-size:1.35rem;background:linear-gradient(90deg,#a78bfa,#22d3ee);-webkit-background-clip:text;-webkit-text-fill-color:transparent}
    .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
    input,select,button{font:inherit;border-radius:10px;border:1px solid rgba(255,255,255,.14);padding:9px 12px}
    input,select{background:#1a1a32;color:#fff;flex:1;min-width:140px}
    button{background:#7c6af7;color:#fff;font-weight:700;cursor:pointer;border:none}
    button.ghost{background:#1e1e38;border:1px solid rgba(255,255,255,.14)}
    .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px}
    .item{background:#181830;border:1px solid rgba(255,255,255,.08);border-radius:12px;padding:10px;cursor:pointer}
    .item:hover{border-color:#7c6af7}
    .title{font-weight:700;font-size:.86rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .sub{font-size:.72rem;color:#9c97c4;margin-top:4px}
    video{width:100%;max-height:58vh;background:#000;border-radius:12px}
    .hidden{display:none}
    .badge{font-size:.7rem;padding:2px 8px;border-radius:999px;background:rgba(52,211,153,.18);color:#34d399;font-weight:700}
    .chat{max-height:160px;overflow-y:auto;background:#0b0b18;border-radius:10px;padding:8px;font-size:.8rem;display:flex;flex-direction:column;gap:4px}
    .float-wrap{position:relative}
    .emoji-pop{position:absolute;right:18px;bottom:56px;font-size:2rem;animation:popUp 1.6s ease forwards;pointer-events:none}
    @keyframes popUp{0%{opacity:1;transform:translateY(0) scale(1)}100%{opacity:0;transform:translateY(-90px) scale(1.5)}}
  </style>
</head>
<body>
<div class="wrap">
  <div class="card row" style="justify-content:space-between">
    <div>
      <h1>🎬 CineVault Remote</h1>
      <div class="sub">Read-Only LAN Player &amp; Watch Party Guest</div>
    </div>
    <span id="statusBadge" class="badge">Locked</span>
  </div>

  <div id="pinCard" class="card">
    <div style="font-weight:700;margin-bottom:8px">🔒 Enter 6-Digit Host PIN</div>
    <div class="row">
      <input id="pinInput" type="password" inputmode="numeric" maxlength="6" placeholder="6-digit PIN" />
      <input id="devInput" type="text" placeholder="Your name (e.g. Phone / TV)" />
      <button onclick="unlock()">Unlock</button>
    </div>
    <div id="pinErr" class="sub" style="color:#f87171;margin-top:6px"></div>
  </div>

  <div id="appArea" class="hidden" style="display:flex;flex-direction:column;gap:14px">
    <div id="playerCard" class="card hidden">
      <div class="row" style="justify-content:space-between;margin-bottom:8px">
        <div id="nowPlaying" style="font-weight:700">Playing</div>
        <div class="row">
          <button class="ghost" onclick="copyStreamUrl()">📋 Copy Direct URL</button>
          <button class="ghost" onclick="closePlayer()">✕ Close</button>
        </div>
      </div>
      <div class="float-wrap" id="videoWrap">
        <video id="vid" controls playsinline></video>
      </div>
      <div class="row" style="margin-top:8px">
        <select id="speedSel" onchange="document.getElementById('vid').playbackRate=parseFloat(this.value)">
          <option value="0.75">0.75x</option><option value="1" selected>1.0x</option><option value="1.25">1.25x</option><option value="1.5">1.5x</option><option value="2">2.0x</option>
        </select>
        <select id="audioSel" onchange="switchAudio(this.value)"><option value="">Default Audio</option></select>
        <button id="syncBtn" class="ghost hidden" onclick="requestSync()">🔄 Sync Me</button>
      </div>
    </div>

    <div class="card">
      <div style="font-weight:700;margin-bottom:8px">🎉 Join Watch Party Room</div>
      <div class="row">
        <input id="roomInput" placeholder="Room Code (e.g. CV4821)" />
        <button onclick="joinParty()">Join Room</button>
        <button id="readyBtn" class="ghost hidden" onclick="toggleReady()">✅ Ready</button>
      </div>
      <div id="partyBox" class="hidden" style="margin-top:10px;display:flex;flex-direction:column;gap:8px">
        <div class="row">
          <span id="partyInfo" class="sub"></span>
          <div class="row" style="margin-left:auto">
            <button class="ghost" onclick="sendEmoji('😂')">😂</button>
            <button class="ghost" onclick="sendEmoji('🔥')">🔥</button>
            <button class="ghost" onclick="sendEmoji('🤯')">🤯</button>
            <button class="ghost" onclick="sendEmoji('❤️')">❤️</button>
          </div>
        </div>
        <div id="chatLog" class="chat"></div>
        <div class="row">
          <input id="chatMsg" placeholder="Send chat message…" onkeydown="if(event.key==='Enter')sendChat()" />
          <button onclick="sendChat()">Send</button>
        </div>
      </div>
    </div>

    <div id="continueCard" class="card hidden">
      <div style="font-weight:700;margin-bottom:8px">▶ Continue Watching (Synced)</div>
      <div id="continueGrid" class="grid"></div>
    </div>

    <div class="card">
      <div class="row" style="margin-bottom:10px">
        <input id="searchBox" placeholder="🔍 Search library files…" oninput="renderLibrary()" />
        <button class="ghost" onclick="loadLibrary()">🔄 Refresh</button>
      </div>
      <div id="libGrid" class="grid"></div>
    </div>
  </div>
</div>
<script>
  let TOKEN = localStorage.getItem('cv_remote_token') || '';
  let ALL_FILES = [];
  let CURRENT_FILE = null;
  let WS = null;
  let ROOM_CODE = new URLSearchParams(location.search).get('room') || '';
  let IS_SYNCING = false;
  let READY = false;

  if (ROOM_CODE) document.getElementById('roomInput').value = ROOM_CODE;

  function api(url, opts={}) {
    const h = Object.assign({'X-CineVault-Remote-Token': TOKEN}, opts.headers||{});
    return fetch(url, Object.assign({}, opts, {headers: h}));
  }

  async function unlock() {
    const pin = document.getElementById('pinInput').value.trim();
    const deviceName = document.getElementById('devInput').value.trim();
    const r = await fetch('/api/remote/auth', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin, deviceName})});
    const d = await r.json();
    if (!r.ok) { document.getElementById('pinErr').textContent = d.error || 'Failed'; return; }
    TOKEN = d.token;
    localStorage.setItem('cv_remote_token', TOKEN);
    enterApp();
  }

  async function enterApp() {
    document.getElementById('pinCard').classList.add('hidden');
    document.getElementById('appArea').classList.remove('hidden');
    document.getElementById('statusBadge').textContent = 'Connected (Watch-Only)';
    await loadLibrary();
    await loadContinue();
    if (ROOM_CODE) joinParty();
  }

  function flatten(nodes, out=[]) {
    for (const n of nodes||[]) {
      if (n.type==='file' && /\\.(mp4|mkv|webm|avi|mov)$/i.test(n.name)) out.push(n);
      else if (n.children) flatten(n.children, out);
    }
    return out;
  }

  async function loadLibrary() {
    const r = await api('/api/files');
    if (r.status===401) { localStorage.removeItem('cv_remote_token'); location.reload(); return; }
    const d = await r.json();
    ALL_FILES = flatten(d.files || []);
    renderLibrary();
  }

  function renderLibrary() {
    const q = (document.getElementById('searchBox').value||'').toLowerCase();
    const list = ALL_FILES.filter(f => !q || f.name.toLowerCase().includes(q));
    document.getElementById('libGrid').innerHTML = list.map(f =>
      '<div class="item" onclick="playFile('+JSON.stringify(f.path)+','+JSON.stringify(f.name)+')"><div class="title">🎬 '+f.name+'</div><div class="sub">'+(f.size?(f.size/1048576).toFixed(1)+' MB':'')+'</div></div>'
    ).join('') || '<div class="sub">No videos found.</div>';
  }

  async function loadContinue() {
    const r = await api('/api/remote/progress');
    const d = await r.json();
    const items = (d.items||[]).filter(x => x.position > 5 && x.duration > 0 && x.position/x.duration < 0.95);
    if (!items.length) return;
    document.getElementById('continueCard').classList.remove('hidden');
    document.getElementById('continueGrid').innerHTML = items.slice(0,6).map(x =>
      '<div class="item" onclick="playFile('+JSON.stringify(x.file_key)+','+JSON.stringify(x.file_key.split(/[\\\\/]/).pop())+','+x.position+')"><div class="title">▶ '+x.file_key.split(/[\\\\/]/).pop()+'</div><div class="sub">'+Math.round((x.position/x.duration)*100)+'% watched</div></div>'
    ).join('');
  }

  function relPath(p){ return p.replace(/.*downloads[\\\\/]/,'').replace(/\\\\/g,'/'); }

  async function playFile(filePath, name, startAt=0) {
    CURRENT_FILE = filePath;
    document.getElementById('playerCard').classList.remove('hidden');
    document.getElementById('nowPlaying').textContent = name || filePath;
    const vid = document.getElementById('vid');
    vid.src = '/stream/' + encodeURIComponent(relPath(filePath)).replace(/%2F/g,'/') + '?rtoken=' + encodeURIComponent(TOKEN);
    vid.onloadedmetadata = () => { if (startAt > 5) vid.currentTime = startAt; };
    let lastSave = 0;
    vid.ontimeupdate = () => {
      if (Date.now() - lastSave > 4000 && vid.duration > 0) {
        lastSave = Date.now();
        api('/api/remote/progress', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fileKey:filePath,position:vid.currentTime,duration:vid.duration,deviceName:'Remote'})});
      }
    };
    vid.play().catch(()=>{});
    try {
      const ar = await api('/api/audio-tracks?file=' + encodeURIComponent(filePath));
      const ad = await ar.json();
      const sel = document.getElementById('audioSel');
      sel.innerHTML = '<option value="">Default Audio</option>' + (ad.tracks||[]).map(t => '<option value="'+t.index+'">'+(t.title||t.language)+'</option>').join('');
    } catch {}
  }

  function switchAudio(track) {
    if (!CURRENT_FILE) return;
    const vid = document.getElementById('vid');
    const t = vid.currentTime || 0;
    vid.src = track === ''
      ? '/stream/' + encodeURIComponent(relPath(CURRENT_FILE)).replace(/%2F/g,'/') + '?rtoken=' + encodeURIComponent(TOKEN)
      : '/api/stream-with-audio?file=' + encodeURIComponent(CURRENT_FILE) + '&track=' + track + '&rtoken=' + encodeURIComponent(TOKEN);
    vid.onloadedmetadata = () => { vid.currentTime = t; };
    vid.play().catch(()=>{});
  }

  function copyStreamUrl() {
    if (!CURRENT_FILE) return;
    const full = location.origin + '/stream/' + encodeURIComponent(relPath(CURRENT_FILE)).replace(/%2F/g,'/') + '?rtoken=' + encodeURIComponent(TOKEN);
    navigator.clipboard?.writeText(full);
    alert('Cast-friendly direct stream URL copied!');
  }

  function closePlayer() {
    const vid = document.getElementById('vid'); vid.pause(); vid.src='';
    document.getElementById('playerCard').classList.add('hidden');
  }

  function joinParty() {
    const code = (document.getElementById('roomInput').value||'').trim().toUpperCase();
    if (!code) return;
    ROOM_CODE = code;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    WS = new WebSocket(proto + '//' + location.host + '/ws/party?room=' + encodeURIComponent(code) + '&rtoken=' + encodeURIComponent(TOKEN) + '&name=' + encodeURIComponent(document.getElementById('devInput').value || 'Guest'));
    WS.onopen = () => {
      document.getElementById('partyBox').classList.remove('hidden');
      document.getElementById('syncBtn').classList.remove('hidden');
      document.getElementById('readyBtn').classList.remove('hidden');
    };
    WS.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      const vid = document.getElementById('vid');
      if (msg.type === 'room_state') {
        document.getElementById('partyInfo').textContent = 'Room ' + msg.room.code + ' · ' + msg.room.participants.length + ' watching';
        if (msg.room.filePath && CURRENT_FILE !== msg.room.filePath) {
          playFile(msg.room.filePath, msg.room.title, msg.room.currentTime || 0);
        }
        if (vid.src && Math.abs((vid.currentTime||0) - (msg.room.currentTime||0)) > 1.2) {
          IS_SYNCING = true; vid.currentTime = msg.room.currentTime || 0; setTimeout(()=>{IS_SYNCING=false;}, 400);
        }
        if (msg.room.isPlaying && vid.paused) vid.play().catch(()=>{});
        if (!msg.room.isPlaying && !vid.paused) vid.pause();
      } else if (msg.type === 'sync') {
        IS_SYNCING = true;
        if (Math.abs((vid.currentTime||0) - (msg.currentTime||0)) > 0.8) vid.currentTime = msg.currentTime || 0;
        if (msg.isPlaying) vid.play().catch(()=>{}); else vid.pause();
        setTimeout(()=>{IS_SYNCING=false;}, 400);
      } else if (msg.type === 'chat') {
        const el = document.getElementById('chatLog');
        el.innerHTML += '<div><strong>'+msg.sender+':</strong> '+msg.text+'</div>';
        el.scrollTop = el.scrollHeight;
      } else if (msg.type === 'emoji') {
        const pop = document.createElement('div'); pop.className='emoji-pop'; pop.textContent=msg.emoji;
        document.getElementById('videoWrap').appendChild(pop);
        setTimeout(()=>pop.remove(), 1700);
      } else if (msg.type === 'kicked' || msg.type === 'room_closed') {
        alert(msg.message || 'Disconnected from room.');
        WS.close();
      }
    };
  }
  function requestSync(){ WS?.send(JSON.stringify({type:'request_sync'})); }
  function toggleReady(){ READY=!READY; WS?.send(JSON.stringify({type:'ready',ready:READY})); document.getElementById('readyBtn').textContent=READY?'✅ Ready!':'⬜ Not Ready'; }
  function sendChat(){ const i=document.getElementById('chatMsg'); if(!i.value.trim())return; WS?.send(JSON.stringify({type:'chat',text:i.value.trim()})); i.value=''; }
  function sendEmoji(e){ WS?.send(JSON.stringify({type:'emoji',emoji:e})); }

  (async ()=>{
    if (TOKEN) {
      const r = await api('/api/remote/status');
      const d = await r.json();
      if (d.authenticated) enterApp();
    }
  })();
</script>
</body>
</html>`;
}

export function registerRemoteRoutes(app, { getDb, port }) {
  // Mobile-friendly Remote Player & Watch Party Guest UI
  app.get('/remote', (req, res) => {
    res.type('html').send(renderRemoteHtml());
  });

  app.get('/api/remote/status', (req, res) => {
    const local = isLocalRequest(req);
    const lanIp = getLanIp();
    const remoteUrl = `http://${lanIp}:${port}/remote`;
    if (local) {
      return res.json({
        success: true,
        enabled: remoteState.enabled,
        pin: remoteState.pin,
        lanIp,
        port,
        remoteUrl,
        devices: Array.from(remoteState.sessions.values()).map(s => ({
          token: s.token.slice(0, 8),
          fullToken: s.token,
          ip: s.ip,
          deviceName: s.deviceName,
          connectedAt: s.connectedAt,
          lastSeen: s.lastSeen,
        })),
      });
    }
    const token = extractRemoteToken(req);
    const valid = Boolean(validateRemoteToken(token));
    res.json({ success: true, enabled: remoteState.enabled, authenticated: valid });
  });

  app.post('/api/remote/config', async (req, res) => {
    if (!isLocalRequest(req)) return res.status(403).json({ error: 'Host only' });
    const { enabled, pin, regeneratePin } = req.body || {};
    if (typeof enabled === 'boolean') remoteState.enabled = enabled;
    if (regeneratePin) remoteState.pin = generatePin();
    else if (pin && /^\d{6}$/.test(String(pin).trim())) remoteState.pin = String(pin).trim();

    const db = getDb();
    if (db) {
      try {
        await db.run(
          `INSERT INTO app_settings (key, value, updated_at) VALUES ('remote_lan_enabled', ?, CURRENT_TIMESTAMP)
           ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP`,
          [JSON.stringify(remoteState.enabled)]
        );
      } catch {}
    }
    res.json({
      success: true,
      enabled: remoteState.enabled,
      pin: remoteState.pin,
      lanIp: getLanIp(),
      remoteUrl: `http://${getLanIp()}:${port}/remote`,
    });
  });

  app.post('/api/remote/auth', (req, res) => {
    if (!remoteState.enabled && !isLocalRequest(req)) {
      return res.status(403).json({ error: 'LAN Remote Access is disabled.' });
    }
    const { pin, deviceName } = req.body || {};
    const result = verifyPinAndCreateSession(req, pin, deviceName);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    res.json({ success: true, token: result.session.token, deviceName: result.session.deviceName });
  });

  app.post('/api/remote/kick', (req, res) => {
    if (!isLocalRequest(req)) return res.status(403).json({ error: 'Host only' });
    const { token } = req.body || {};
    if (token) remoteState.sessions.delete(token);
    res.json({ success: true });
  });

  // Cross-Device Resume Progress Sync
  app.get('/api/remote/progress', async (req, res) => {
    const db = getDb();
    if (!db) return res.json({ success: true, items: [] });
    try {
      const items = await db.all('SELECT * FROM remote_progress ORDER BY updated_at DESC LIMIT 40');
      res.json({ success: true, items });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/remote/progress', async (req, res) => {
    const db = getDb();
    if (!db) return res.status(500).json({ error: 'DB not ready' });
    const { fileKey, position = 0, duration = 0, deviceName = 'Host' } = req.body || {};
    if (!fileKey) return res.status(400).json({ error: 'fileKey required' });
    try {
      await db.run(
        `INSERT INTO remote_progress (file_key, position, duration, device_name, updated_at)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(file_key) DO UPDATE SET position=excluded.position, duration=excluded.duration, device_name=excluded.device_name, updated_at=CURRENT_TIMESTAMP`,
        [fileKey, Number(position) || 0, Number(duration) || 0, deviceName]
      );
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
}
