import { WebSocketServer } from 'ws';
import crypto from 'crypto';
import { isLocalRequest, remoteState, validateRemoteToken } from './remoteService.js';

export const partyRooms = new Map(); // code -> room

function generateRoomCode() {
  return 'CV' + String(Math.floor(1000 + Math.random() * 9000));
}

function serializeRoom(room) {
  return {
    code: room.code,
    filePath: room.filePath,
    title: room.title,
    isPlaying: room.isPlaying,
    currentTime: room.currentTime,
    allowGuestControl: room.allowGuestControl,
    hostClientId: room.hostClientId,
    participants: Array.from(room.clients.values()).map(c => ({
      id: c.id,
      name: c.name,
      isHost: c.id === room.hostClientId,
      ready: c.ready,
    })),
  };
}

function broadcastRoom(room, payload, excludeId = null) {
  const raw = JSON.stringify(payload);
  room.clients.forEach((client) => {
    if (excludeId && client.id === excludeId) return;
    if (client.ws.readyState === 1) {
      try { client.ws.send(raw); } catch {}
    }
  });
}

export function createPartyRoom({ filePath, title, allowGuestControl = false }) {
  const code = generateRoomCode();
  const room = {
    code,
    filePath,
    title: title || filePath.split(/[\\/]/).pop() || 'Video',
    isPlaying: false,
    currentTime: 0,
    allowGuestControl: Boolean(allowGuestControl),
    hostClientId: null,
    clients: new Map(),
    createdAt: Date.now(),
  };
  partyRooms.set(code, room);
  return room;
}

export function closePartyRoom(code) {
  const room = partyRooms.get(code);
  if (!room) return false;
  broadcastRoom(room, { type: 'room_closed', message: 'Host closed the Watch Party room.' });
  room.clients.forEach(c => { try { c.ws.close(); } catch {} });
  partyRooms.delete(code);
  return true;
}

export function attachWatchPartyWebSocket(httpServer) {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname !== '/ws/party') return;

    const local = isLocalRequest(req);
    if (!local) {
      if (!remoteState.enabled) { socket.destroy(); return; }
      const rtoken = u.searchParams.get('rtoken') || '';
      if (!validateRemoteToken(rtoken)) { socket.destroy(); return; }
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, u, local);
    });
  });

  wss.on('connection', (ws, req, u, local) => {
    const code = (u.searchParams.get('room') || '').toUpperCase();
    const room = partyRooms.get(code);
    if (!room) {
      ws.send(JSON.stringify({ type: 'room_closed', message: 'Room not found.' }));
      ws.close();
      return;
    }

    const clientId = crypto.randomBytes(6).toString('hex');
    const name = (u.searchParams.get('name') || (local ? 'Host' : 'Guest')).slice(0, 32);
    const isFirstHost = local && !room.hostClientId;
    if (isFirstHost) room.hostClientId = clientId;

    const client = { id: clientId, name, ws, ready: isFirstHost, isLocal: local };
    room.clients.set(clientId, client);

    // Send initial room state to late joiner
    ws.send(JSON.stringify({ type: 'welcome', clientId, room: serializeRoom(room) }));
    broadcastRoom(room, { type: 'room_state', room: serializeRoom(room) });

    ws.on('message', (buf) => {
      let msg;
      try { msg = JSON.parse(String(buf)); } catch { return; }

      const isHost = clientId === room.hostClientId;

      if (msg.type === 'sync') {
        if (!isHost && !room.allowGuestControl) return;
        if (typeof msg.currentTime === 'number') room.currentTime = msg.currentTime;
        if (typeof msg.isPlaying === 'boolean') room.isPlaying = msg.isPlaying;
        broadcastRoom(room, { type: 'sync', currentTime: room.currentTime, isPlaying: room.isPlaying, by: client.name }, clientId);
      } else if (msg.type === 'request_sync') {
        ws.send(JSON.stringify({ type: 'sync', currentTime: room.currentTime, isPlaying: room.isPlaying }));
      } else if (msg.type === 'chat' && msg.text) {
        broadcastRoom(room, { type: 'chat', sender: client.name, text: String(msg.text).slice(0, 300), ts: Date.now() });
      } else if (msg.type === 'emoji' && msg.emoji) {
        broadcastRoom(room, { type: 'emoji', sender: client.name, emoji: String(msg.emoji).slice(0, 8) });
      } else if (msg.type === 'ready') {
        client.ready = Boolean(msg.ready);
        broadcastRoom(room, { type: 'room_state', room: serializeRoom(room) });
      } else if (msg.type === 'set_guest_control' && isHost) {
        room.allowGuestControl = Boolean(msg.allowGuestControl);
        broadcastRoom(room, { type: 'room_state', room: serializeRoom(room) });
      } else if (msg.type === 'kick' && isHost && msg.targetId) {
        const target = room.clients.get(msg.targetId);
        if (target && target.id !== clientId) {
          try { target.ws.send(JSON.stringify({ type: 'kicked', message: 'You were removed by the host.' })); } catch {}
          try { target.ws.close(); } catch {}
          room.clients.delete(msg.targetId);
          broadcastRoom(room, { type: 'room_state', room: serializeRoom(room) });
        }
      }
    });

    ws.on('close', () => {
      room.clients.delete(clientId);
      if (room.clients.size === 0) {
        partyRooms.delete(code);
        return;
      }
      // Host disconnect handling: promote next participant cleanly
      if (room.hostClientId === clientId) {
        const nextHost = Array.from(room.clients.values())[0];
        room.hostClientId = nextHost?.id || null;
        if (nextHost) {
          broadcastRoom(room, { type: 'chat', sender: 'System', text: `👑 ${nextHost.name} is now the room host.` });
        }
      }
      broadcastRoom(room, { type: 'room_state', room: serializeRoom(room) });
    });
  });

  return wss;
}
