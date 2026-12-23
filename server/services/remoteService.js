import os from 'os';
import crypto from 'crypto';

export function generatePin() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export function getLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return '127.0.0.1';
}

export function getClientIp(req) {
  return String(req.socket?.remoteAddress || req.ip || '').replace(/^::ffff:/, '');
}

export function isLocalRequest(req) {
  const ip = getClientIp(req);
  return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
}

export const remoteState = {
  enabled: false, // OFF by default for security
  pin: generatePin(),
  sessions: new Map(), // token -> { token, ip, deviceName, userAgent, connectedAt, lastSeen }
  pinAttempts: new Map(), // ip -> { count, blockedUntil }
};

export function extractRemoteToken(req) {
  return String(req.headers['x-cinevault-remote-token'] || req.query?.rtoken || '').trim();
}

export function validateRemoteToken(token) {
  if (!token) return null;
  const sess = remoteState.sessions.get(token);
  if (!sess) return null;
  sess.lastSeen = Date.now();
  return sess;
}

const REMOTE_BLOCKED_PREFIXES = [
  '/api/delete',
  '/api/rename',
  '/api/files/move',
  '/api/editor/',
  '/api/settings',
  '/api/website-sources',
  '/api/auto-discover-domains',
  '/api/auto-heal-sources',
  '/api/backup/',
  '/api/remote/config',
  '/api/remote/kick',
  '/api/download-media',
  '/api/download-stop',
  '/api/download-resume',
  '/api/download-cancel',
  '/api/download-settings',
  '/api/download-schedule',
  '/api/download-retry',
];

export function remoteGuardMiddleware(req, res, next) {
  if (process.env.CLOUD_MODE === 'true' || isLocalRequest(req)) return next();

  const p = req.path || '';
  if (!remoteState.enabled) {
    return res.status(403).json({ error: 'LAN Remote Access is disabled on the host.' });
  }

  // Public remote auth & landing page endpoints
  if (p === '/remote' || p === '/api/remote/auth' || p === '/api/remote/status') {
    return next();
  }

  // Require valid PIN-issued session token for all other remote requests
  const token = extractRemoteToken(req);
  const sess = validateRemoteToken(token);
  if (!sess) {
    return res.status(401).json({ error: 'Remote PIN authentication required.' });
  }

  // Enforce strict read-only / watch-only mode on remote devices
  if (REMOTE_BLOCKED_PREFIXES.some(prefix => p.startsWith(prefix))) {
    return res.status(403).json({ error: 'Read-only mode: remote devices cannot modify host files or settings.' });
  }
  if (req.method === 'DELETE' && !p.startsWith('/api/watchlist')) {
    return res.status(403).json({ error: 'Read-only mode: remote devices cannot delete host resources.' });
  }

  req.remoteSession = sess;
  return next();
}

export function verifyPinAndCreateSession(req, pinInput, deviceName = '') {
  const ip = getClientIp(req);
  const now = Date.now();
  const attempt = remoteState.pinAttempts.get(ip) || { count: 0, blockedUntil: 0 };

  if (attempt.blockedUntil > now) {
    const secs = Math.ceil((attempt.blockedUntil - now) / 1000);
    return { ok: false, status: 429, error: `Too many wrong PIN attempts. Try again in ${secs}s.` };
  }

  if (String(pinInput || '').trim() !== remoteState.pin) {
    attempt.count += 1;
    if (attempt.count >= 5) {
      attempt.blockedUntil = now + 5 * 60 * 1000;
      attempt.count = 0;
    }
    remoteState.pinAttempts.set(ip, attempt);
    return { ok: false, status: 401, error: 'Invalid 6-digit PIN.' };
  }

  remoteState.pinAttempts.delete(ip);
  const token = crypto.randomBytes(24).toString('hex');
  const ua = String(req.headers['user-agent'] || 'Unknown Device');
  const guessedName = deviceName?.trim() || (/iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android Device' : /smart-tv|tizen|webos/i.test(ua) ? 'Smart TV' : 'LAN Device');
  const session = {
    token,
    ip,
    deviceName: guessedName,
    userAgent: ua.slice(0, 120),
    connectedAt: now,
    lastSeen: now,
  };
  remoteState.sessions.set(token, session);
  return { ok: true, session };
}
