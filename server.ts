import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { Server as SocketIOServer } from 'socket.io';
import { createServer as createViteServer } from 'vite';
import { GameManager } from './server/gameEngine.js';
import { revokeDevToken, validateDevToken, verifyDevPin } from './server/devAuth.js';
import {
  getLeaderboard,
  getPlayerProfile,
  getRecentMatches,
  searchPlayers,
} from './server/db.js';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: true,
      credentials: true,
    },
    pingInterval: 15000,
    pingTimeout: 25000,
  });

  const gameManager = new GameManager(io);

  function extractClientKey(req: express.Request): string {
    // req.ip respects "trust proxy" and can't be spoofed via a raw header
    return (req.ip || req.socket.remoteAddress || 'unknown').trim();
  }

  function extractBearerToken(req: express.Request): string | null {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) return null;
    return auth.slice(7).trim();
  }

  // --- Developer Panel Server-Verified Auth & APIs ---
  app.post('/api/dev/login', (req, res) => {
    const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
    const clientKey = extractClientKey(req);
    const result = verifyDevPin(clientKey, pin);
    if (!result.ok) {
      res.status(result.lockedSeconds ? 429 : 401).json(result);
      return;
    }
    res.json({
      ok: true,
      token: result.token,
      expiresAt: result.expiresAt,
    });
  });

  app.post('/api/dev/logout', (req, res) => {
    const token = extractBearerToken(req);
    revokeDevToken(token);
    res.json({ ok: true });
  });

  app.get('/api/dev/rooms', (req, res) => {
    const token = extractBearerToken(req);
    const session = validateDevToken(token);
    if (!session) {
      res.status(401).json({ ok: false, error: 'انتهت جلسة المطوّر أو الرمز غير صالح.' });
      return;
    }
    res.json({
      ok: true,
      expiresAt: session.expiresAt,
      rooms: gameManager.getDevRoomsSnapshot(),
    });
  });

  app.post('/api/dev/rooms/:roomId/close', (req, res) => {
    const session = validateDevToken(extractBearerToken(req));
    if (!session) {
      res.status(401).json({ ok: false, error: 'غير مصرح.' });
      return;
    }
    const result = gameManager.devCloseRoom(req.params.roomId);
    res.status(result.ok ? 200 : 404).json(result);
  });

  app.post('/api/dev/rooms/:roomId/kick', (req, res) => {
    const session = validateDevToken(extractBearerToken(req));
    if (!session) {
      res.status(401).json({ ok: false, error: 'غير مصرح.' });
      return;
    }
    const playerId = typeof req.body?.playerId === 'string' ? req.body.playerId : '';
    const result = gameManager.devKickPlayer(req.params.roomId, playerId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/dev/rooms/:roomId/settings', (req, res) => {
    const session = validateDevToken(extractBearerToken(req));
    if (!session) {
      res.status(401).json({ ok: false, error: 'غير مصرح.' });
      return;
    }
    const result = gameManager.devUpdateRoomSettings(req.params.roomId, req.body?.settings || {});
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/dev/rooms/:roomId/assign-role', (req, res) => {
    const session = validateDevToken(extractBearerToken(req));
    if (!session) {
      res.status(401).json({ ok: false, error: 'غير مصرح.' });
      return;
    }
    const playerId = typeof req.body?.playerId === 'string' ? req.body.playerId : '';
    const role = typeof req.body?.role === 'string' && req.body.role ? req.body.role : null;
    const result = gameManager.devAssignRole(req.params.roomId, playerId, role);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/dev/rooms/:roomId/bots', (req, res) => {
    const session = validateDevToken(extractBearerToken(req));
    if (!session) {
      res.status(401).json({ ok: false, error: 'غير مصرح.' });
      return;
    }
    const result = gameManager.devAddBots(req.params.roomId, {
      count: typeof req.body?.count === 'number' ? req.body.count : undefined,
      fillTo: typeof req.body?.fillTo === 'number' ? req.body.fillTo : undefined,
    });
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/dev/rooms/:roomId/bots/remove', (req, res) => {
    const session = validateDevToken(extractBearerToken(req));
    if (!session) {
      res.status(401).json({ ok: false, error: 'غير مصرح.' });
      return;
    }
    const result = gameManager.devRemoveBots(req.params.roomId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/dev/rooms/:roomId/end', (req, res) => {
    const session = validateDevToken(extractBearerToken(req));
    if (!session) {
      res.status(401).json({ ok: false, error: 'غير مصرح.' });
      return;
    }
    const result = gameManager.devEndGame(req.params.roomId);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/leaderboard', (req, res) => {
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
    res.json({
      ok: true,
      leaderboard: getLeaderboard(limit),
      recentMatches: getRecentMatches(12),
    });
  });

  app.get('/api/players/search', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({
      ok: true,
      results: searchPlayers(q),
    });
  });

  app.get('/api/players/:name', (req, res) => {
    const rawName = typeof req.params.name === 'string' ? req.params.name : '';
    const profile = getPlayerProfile(rawName);
    if (!profile) {
      res.status(404).json({
        ok: false,
        error: 'هذا اللاعب ما مسجل مباريات مكتملة لحد هسة.',
      });
      return;
    }
    res.json({
      ok: true,
      profile,
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // --- Socket.IO Real-time Handlers ---
  io.on('connection', (socket) => {
    socket.emit('rooms:list', gameManager.getPublicRooms());

    socket.on('rooms:get', (cb?: (rooms: ReturnType<GameManager['getPublicRooms']>) => void) => {
      if (typeof cb === 'function') cb(gameManager.getPublicRooms());
    });

    socket.on('room:create', (payload, cb) => {
      const res = gameManager.createRoom(socket, payload || {});
      if (typeof cb === 'function') cb(res);
    });

    socket.on('room:join', (payload, cb) => {
      const res = gameManager.joinRoom(socket, payload || {});
      if (typeof cb === 'function') cb(res);
    });

    socket.on('room:reconnect', (payload, cb) => {
      const res = gameManager.reconnectPlayer(socket, payload || {});
      if (typeof cb === 'function') cb(res);
    });

    socket.on('room:leave', () => {
      gameManager.leaveRoom(socket);
    });

    socket.on('room:updateSettings', (settings, cb) => {
      const res = gameManager.updateSettings(socket, settings || {});
      if (typeof cb === 'function') cb(res);
    });

    socket.on('room:start', (cb) => {
      const res = gameManager.startGame(socket);
      if (typeof cb === 'function') cb(res);
    });

    socket.on('room:assignRole', (payload, cb) => {
      const res = gameManager.assignManualRole(socket, payload || {});
      if (typeof cb === 'function') cb(res);
    });

    socket.on('room:restartLobby', (cb) => {
      const res = gameManager.restartToLobby(socket);
      if (typeof cb === 'function') cb(res);
    });

    socket.on('night:action', (payload, cb) => {
      const res = gameManager.submitNightAction(socket, payload || {});
      if (typeof cb === 'function') cb(res);
    });

    socket.on('day:chat', (text, cb) => {
      const res = gameManager.sendDayChat(socket, text);
      if (typeof cb === 'function') cb(res);
    });

    socket.on('day:readyVote', (cb) => {
      const res = gameManager.toggleReadyToVote(socket);
      if (typeof cb === 'function') cb(res);
    });

    socket.on('day:finishTurn', (cb) => {
      const res = gameManager.finishTurn(socket);
      if (typeof cb === 'function') cb(res);
    });

    socket.on('day:revealMayor', (cb) => {
      const res = gameManager.revealMayor(socket);
      if (typeof cb === 'function') cb(res);
    });

    socket.on('day:vote', (targetId, cb) => {
      const res = gameManager.submitDayVote(socket, targetId);
      if (typeof cb === 'function') cb(res);
    });

    socket.on('dev:subscribe', (token: string, cb) => {
      const session = validateDevToken(token);
      if (!session) {
        if (typeof cb === 'function') cb({ ok: false, error: 'الجلسة غير صالحة.' });
        return;
      }
      socket.join('__dev_panel__');
      socket.emit('dev:rooms', gameManager.getDevRoomsSnapshot());
      if (typeof cb === 'function') cb({ ok: true, expiresAt: session.expiresAt });
    });

    socket.on('dev:unsubscribe', () => {
      socket.leave('__dev_panel__');
    });

    socket.on('disconnect', () => {
      gameManager.handleDisconnect(socket);
    });
  });

  const isProd =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' &&
      fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html')));

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Mafia Al-Karaksha server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
