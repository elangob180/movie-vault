import { partyRooms, createPartyRoom, closePartyRoom } from '../services/watchPartyService.js';
import { getLanIp, isLocalRequest } from '../services/remoteService.js';

export function registerWatchPartyRoutes(app, { port }) {
  app.get('/api/party/rooms', (req, res) => {
    const rooms = Array.from(partyRooms.values()).map(r => ({
      code: r.code,
      title: r.title,
      filePath: r.filePath,
      participants: r.clients.size,
      isPlaying: r.isPlaying,
      allowGuestControl: r.allowGuestControl,
      createdAt: r.createdAt,
    }));
    res.json({ success: true, rooms });
  });

  app.post('/api/party/create', (req, res) => {
    if (!isLocalRequest(req)) return res.status(403).json({ error: 'Only the host can create Watch Party rooms.' });
    const { filePath, title, allowGuestControl = false } = req.body || {};
    if (!filePath) return res.status(400).json({ error: 'filePath is required' });
    const room = createPartyRoom({ filePath, title, allowGuestControl });
    const lanIp = getLanIp();
    res.json({
      success: true,
      code: room.code,
      title: room.title,
      joinUrl: `http://${lanIp}:${port}/remote?room=${room.code}`,
    });
  });

  app.post('/api/party/close', (req, res) => {
    if (!isLocalRequest(req)) return res.status(403).json({ error: 'Only the host can close Watch Party rooms.' });
    const { code } = req.body || {};
    const ok = closePartyRoom(String(code || '').toUpperCase());
    res.json({ success: ok });
  });
}
