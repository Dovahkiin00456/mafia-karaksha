import crypto from 'crypto';
import type { Server, Socket } from 'socket.io';
import type {
  ClientRoomState,
  DeathAnnouncement,
  DevRoomSnapshot,
  NightPromptView,
  NightStepType,
  Player,
  PublicPlayerView,
  PublicRoomListing,
  RoleConfig,
  RoleId,
  Room,
  RoomSettings,
  SpeakerView,
  SpeechQueueItem,
} from './types.js';
import { recordCompletedMatch } from './db.js';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const AVATAR_COUNT = 16;

const DEFAULT_SETTINGS: RoomSettings = {
  roles: {
    mafia_boss: 1,
    mafia_silencer: 0,
    mafia_normal: 0,
    doctor: 1,
    sniper: 1,
    mayor: 0,
    good_boy: 0,
    detective: 1,
  },
  timers: {
    nightActionTime: 25,
    discussionTime: 45,
    votingTime: 45,
    defenseTime: 30,
  },
  revealRoleOnDeath: true,
};

export function isMafiaRole(role: RoleId | null): boolean {
  return role === 'mafia_boss' || role === 'mafia_normal' || role === 'mafia_silencer';
}

export function validateTwoWordName(
  raw: string
): { ok: true; name: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'لازم تكتب اسمك الثنائي.' };
  }
  const cleaned = raw.replace(/[<>]/g, '').trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return { ok: false, error: 'لازم تكتب اسمك الثنائي قبل ما تدخل.' };
  }
  if (cleaned.length > 32) {
    return { ok: false, error: 'الاسم طويل هواي، لازم ما يتجاوز 32 حرف.' };
  }
  const words = cleaned.split(' ').filter(Boolean);
  if (words.length < 2) {
    return {
      ok: false,
      error: 'لازم تكتب اسمك الثنائي من كلمتين (مثلاً: علي حسن)، ما نقبل اسم من كلمة وحدة.',
    };
  }
  if (words.length > 2) {
    return {
      ok: false,
      error: 'اكتب اسمك الثنائي من كلمتين فقط (مثلاً: علي حسن).',
    };
  }
  if (words.some((w) => w.length < 2)) {
    return {
      ok: false,
      error: 'كل كلمة بالاسم لازم تكون من حرفين على الأقل.',
    };
  }
  return { ok: true, name: cleaned };
}

function generateRoomCode(existingCodes: Set<string>): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += ROOM_CODE_ALPHABET[crypto.randomInt(ROOM_CODE_ALPHABET.length)];
    }
    if (!existingCodes.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function clamp(num: number, min: number, max: number, fallback: number): number {
  if (typeof num !== 'number' || Number.isNaN(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export class GameManager {
  private io: Server;
  private rooms = new Map<string, Room>();

  constructor(io: Server) {
    this.io = io;
  }

  public getPublicRooms(): PublicRoomListing[] {
    const list: PublicRoomListing[] = [];
    for (const room of this.rooms.values()) {
      if (!room.isPublic) continue;
      if (room.phase === 'game_over' && room.players.every((p) => !p.connected)) {
        continue;
      }
      const host = room.players.find((p) => p.isHost) || room.players[0];
      list.push({
        id: room.id,
        code: room.code,
        name: room.name,
        hostName: host ? host.name : 'مجهول',
        playerCount: room.players.length,
        phase: room.phase,
      });
    }
    return list.sort((a, b) => b.playerCount - a.playerCount);
  }

  public getDevRoomsSnapshot(): DevRoomSnapshot[] {
    const list: DevRoomSnapshot[] = [];
    for (const room of this.rooms.values()) {
      list.push({
        id: room.id,
        code: room.code,
        name: room.name,
        isPublic: room.isPublic,
        phase: room.phase,
        round: room.round,
        settings: JSON.parse(JSON.stringify(room.settings)),
        players: room.players.map((p) => ({
          id: p.id,
          name: p.name,
          avatarId: p.avatarId,
          connected: p.connected,
          isHost: p.isHost,
          alive: p.alive,
          role: p.role,
          deathReason: p.deathReason,
          mayorRevealed: p.mayorRevealed,
          sniperBullets: p.sniperBullets,
          isSilenced: room.silencedPlayerId === p.id,
        })),
      });
    }
    return list;
  }

  private broadcastPublicRooms(): void {
    this.io.emit('rooms:list', this.getPublicRooms());
  }

  private broadcastDevSnapshot(): void {
    this.io.to('__dev_panel__').emit('dev:rooms', this.getDevRoomsSnapshot());
  }

  private clearRoomTimer(room: Room): void {
    if (room.timerHandle) {
      clearTimeout(room.timerHandle);
      room.timerHandle = null;
    }
  }

  private broadcastRoomState(room: Room): void {
    for (const player of room.players) {
      if (player.socketId) {
        const sock = this.io.sockets.sockets.get(player.socketId);
        if (sock) {
          sock.emit('room:state', this.buildClientState(room, player));
        }
      }
    }
    this.broadcastPublicRooms();
    this.broadcastDevSnapshot();
  }

  private buildClientState(room: Room, viewer: Player): ClientRoomState {
    const isGameOver = room.phase === 'game_over';
    const playersView: PublicPlayerView[] = room.players.map((p) => {
      let revealedRole: RoleId | null = null;
      if (isGameOver && p.role) {
        revealedRole = p.role;
      } else if (p.mayorRevealed && p.role === 'mayor') {
        revealedRole = 'mayor';
      } else if (!p.alive && room.settings.revealRoleOnDeath && p.role) {
        revealedRole = p.role;
      }

      return {
        id: p.id,
        name: p.name,
        avatarId: p.avatarId,
        connected: p.connected,
        isHost: p.isHost,
        alive: p.alive,
        revealedRole,
        mayorRevealed: p.mayorRevealed,
        isSilenced: room.silencedPlayerId === p.id,
        hasVoted: room.phase === 'day_voting' ? Boolean(room.dayVotes[p.id]) : false,
        isReadyToVote: false,
      };
    });

    const mafiaAllies =
      viewer.role && isMafiaRole(viewer.role)
        ? room.players
            .filter((p) => p.id !== viewer.id && isMafiaRole(p.role))
            .map((p) => ({ id: p.id, name: p.name }))
        : [];

    const nightPrompt =
      room.phase === 'night' && viewer.alive
        ? this.buildNightPromptForPlayer(room, viewer)
        : null;

    const livingCount = room.players.filter((p) => p.alive).length;
    const votedCount =
      room.phase === 'day_voting'
        ? room.players.filter((p) => p.alive && Boolean(room.dayVotes[p.id])).length
        : 0;

    const sp = room.speech;
    let speaker: SpeakerView | null = null;
    let speechQueue: SpeechQueueItem[] = [];
    if (sp) {
      speechQueue = sp.queue.map((id, i) => ({
        id,
        name: room.players.find((p) => p.id === id)?.name || '؟',
        done: i < sp.index,
        current: i === sp.index,
      }));
      const cur = room.players.find((p) => p.id === sp.queue[sp.index]);
      if (cur) {
        speaker = {
          id: cur.id,
          name: cur.name,
          avatarId: cur.avatarId,
          kind: sp.kind,
          position: sp.index + 1,
          total: sp.queue.length,
        };
      }
    }

    return {
      roomId: room.id,
      code: room.code,
      name: room.name,
      isPublic: room.isPublic,
      phase: room.phase,
      round: room.round,
      // Do NOT expose step timers during night to prevent leaking who is acting
      phaseEndsAt: room.phase === 'night' ? null : room.phaseEndsAt,
      settings: JSON.parse(JSON.stringify(room.settings)),
      players: playersView,
      me: {
        id: viewer.id,
        name: viewer.name,
        avatarId: viewer.avatarId,
        isHost: viewer.isHost,
        alive: viewer.alive,
        role: viewer.role,
        sniperBullets: viewer.sniperBullets,
        mayorRevealed: viewer.mayorRevealed,
        isSilenced: room.silencedPlayerId === viewer.id,
        mafiaAllies,
      },
      silencedPlayerId: room.silencedPlayerId,
      chatMessages: room.chatMessages.slice(-80),
      lastMorning: room.lastMorning,
      lastVoteResult: room.lastVoteResult,
      gameOver: room.gameOver,
      nightPrompt,
      votedCount,
      livingCount,
      speaker,
      speechQueue,
      finalCandidateIds: room.finalCandidateIds,
    };
  }

  private isActorForStep(room: Room, player: Player, step: NightStepType): boolean {
    if (!player.alive || !player.role) return false;
    const livingMafia = room.players.filter((p) => p.alive && isMafiaRole(p.role));

    switch (step) {
      case 'lone_mafia':
        return livingMafia.length === 1 && isMafiaRole(player.role);
      case 'silencer':
        return player.role === 'mafia_silencer';
      case 'mafia_kill': {
        if (!isMafiaRole(player.role)) return false;
        const hasBoss = livingMafia.some((p) => p.role === 'mafia_boss');
        if (hasBoss) return player.role === 'mafia_boss';
        const hasNormal = livingMafia.some((p) => p.role === 'mafia_normal');
        if (hasNormal) return player.role === 'mafia_normal';
        return true;
      }
      case 'doctor':
        return player.role === 'doctor';
      case 'sniper':
        return player.role === 'sniper' && player.sniperBullets > 0;
      case 'detective':
        return player.role === 'detective';
    }
  }

  private buildNightPromptForPlayer(room: Room, player: Player): NightPromptView | null {
    const ns = room.nightState;
    if (!ns) return null;
    const step = ns.steps[ns.currentStepIndex];
    if (!step || !this.isActorForStep(room, player, step)) {
      return null;
    }

    const aliveAtStart = room.players.filter((p) => ns.aliveAtStartIds.includes(p.id));

    if (step === 'lone_mafia') {
      const candidates = aliveAtStart
        .filter((p) => p.id !== player.id)
        .map((p) => ({
          id: p.id,
          name: p.name,
          avatarId: p.avatarId,
        }));
      return {
        step,
        endsAt: ns.stepEndsAt,
        round: ns.round,
        candidates,
        myVoteTargetId: ns.mafiaFinalTargetId,
        mySilenceTargetId: ns.silencerTargetId,
        alreadySubmitted: ns.mafiaKillSubmitted && ns.silencerSubmitted,
      };
    }

    if (step === 'silencer') {
      const candidates = aliveAtStart
        .filter((p) => p.id !== player.id)
        .map((p) => ({
          id: p.id,
          name: p.name,
          avatarId: p.avatarId,
          isMafiaAlly: isMafiaRole(p.role),
        }));
      return {
        step,
        endsAt: ns.stepEndsAt,
        round: ns.round,
        candidates,
        mySilenceTargetId: ns.silencerTargetId,
        alreadySubmitted: ns.silencerSubmitted,
      };
    }

    if (step === 'mafia_kill') {
      const mafiaVoteCounts: Record<string, number> = {};
      for (const targetId of Object.values(ns.mafiaVotes)) {
        mafiaVoteCounts[targetId] = (mafiaVoteCounts[targetId] || 0) + 1;
      }
      const candidates = aliveAtStart
        .filter((p) => !isMafiaRole(p.role))
        .map((p) => ({
          id: p.id,
          name: p.name,
          avatarId: p.avatarId,
        }));
      const myVote = ns.mafiaVotes[player.id] || ns.mafiaFinalTargetId || null;
      return {
        step,
        endsAt: ns.stepEndsAt,
        round: ns.round,
        candidates,
        mafiaVoteCounts,
        myVoteTargetId: myVote,
        alreadySubmitted: Boolean(ns.mafiaVotes[player.id]) || ns.mafiaKillSubmitted,
      };
    }

    if (step === 'doctor') {
      const canSelfSave = player.doctorLastSelfSaveRound !== ns.round - 1;
      const candidates = aliveAtStart.map((p) => ({
        id: p.id,
        name: p.name,
        avatarId: p.avatarId,
        disabledReason:
          p.id === player.id && !canSelfSave
            ? 'أنقذت نفسك الجولة الفاتت، ما تكدر تنقذ نفسك هسة'
            : undefined,
      }));
      return {
        step,
        endsAt: ns.stepEndsAt,
        round: ns.round,
        candidates,
        canSelfSave,
        myVoteTargetId: ns.doctorTargets[player.id] || null,
        alreadySubmitted: ns.doctorSubmittedIds.includes(player.id),
      };
    }

    if (step === 'sniper') {
      const candidates = aliveAtStart
        .filter((p) => p.id !== player.id)
        .map((p) => ({
          id: p.id,
          name: p.name,
          avatarId: p.avatarId,
        }));
      return {
        step,
        endsAt: ns.stepEndsAt,
        round: ns.round,
        candidates,
        sniperBullets: player.sniperBullets,
        myVoteTargetId:
          ns.sniperChoice?.sniperId === player.id ? ns.sniperChoice.targetId : null,
        alreadySubmitted: ns.sniperSubmittedIds.includes(player.id),
      };
    }

    if (step === 'detective') {
      const candidates = aliveAtStart
        .filter((p) => p.id !== player.id)
        .map((p) => ({
          id: p.id,
          name: p.name,
          avatarId: p.avatarId,
        }));
      const result = ns.detectiveResults[player.id] || null;
      return {
        step,
        endsAt: ns.stepEndsAt,
        round: ns.round,
        candidates,
        alreadySubmitted: ns.detectiveSubmittedIds.includes(player.id),
        detectiveResult: result,
      };
    }

    return null;
  }

  public createRoom(
    socket: Socket,
    payload: { playerName: string; roomName?: string; isPublic: boolean }
  ):
    | { ok: true; roomId: string; playerId: string; reconnectToken: string }
    | { ok: false; error: string } {
    const nameCheck = validateTwoWordName(payload.playerName);
    if (!nameCheck.ok) return nameCheck;

    const existingCodes = new Set(Array.from(this.rooms.values()).map((r) => r.code));
    const code = generateRoomCode(existingCodes);
    const roomId = crypto.randomUUID();
    const rawRoomName = (payload.roomName || '').replace(/[<>]/g, '').trim().slice(0, 36);
    const firstWord = nameCheck.name.split(' ')[0];
    const roomName = rawRoomName || `ديوانية ${firstWord}`;

    const playerId = crypto.randomUUID();
    const reconnectToken = crypto.randomBytes(24).toString('hex');

    const hostPlayer: Player = {
      id: playerId,
      name: nameCheck.name,
      avatarId: crypto.randomInt(AVATAR_COUNT),
      reconnectToken,
      socketId: socket.id,
      connected: true,
      isHost: true,
      alive: true,
      role: null,
      deathReason: null,
      sniperBullets: 0,
      doctorLastSelfSaveRound: null,
      mayorRevealed: false,
      joinedAt: Date.now(),
    };

    const room: Room = {
      id: roomId,
      code,
      name: roomName,
      isPublic: Boolean(payload.isPublic),
      createdAt: Date.now(),
      phase: 'lobby',
      round: 0,
      phaseEndsAt: null,
      settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
      players: [hostPlayer],
      silencedPlayerId: null,
      readyToVoteIds: [],
      speech: null,
      finalCandidateIds: null,
      dayVotes: {},
      chatMessages: [],
      nightState: null,
      lastMorning: null,
      lastVoteResult: null,
      gameOver: null,
      timerHandle: null,
    };

    this.rooms.set(roomId, room);
    this.attachSocketToPlayer(socket, room, hostPlayer);
    this.broadcastRoomState(room);

    return { ok: true, roomId, playerId, reconnectToken };
  }

  public joinRoom(
    socket: Socket,
    payload: { playerName: string; code: string }
  ):
    | { ok: true; roomId: string; playerId: string; reconnectToken: string }
    | { ok: false; error: string } {
    const nameCheck = validateTwoWordName(payload.playerName);
    if (!nameCheck.ok) return nameCheck;

    const cleanCode = (payload.code || '').trim().toUpperCase();
    const room = Array.from(this.rooms.values()).find((r) => r.code === cleanCode);
    if (!room) {
      return { ok: false, error: 'ماكو غرفة بهذا الرمز، تأكد من الرمز وحاول مرة ثانية.' };
    }
    if (room.phase !== 'lobby') {
      return { ok: false, error: 'اللعبة بدت بهذي الغرفة، انتظر الجولة الجاية.' };
    }
    const duplicate = room.players.some(
      (p) => p.name.toLowerCase() === nameCheck.name.toLowerCase()
    );
    if (duplicate) {
      return { ok: false, error: 'هذا الاسم مستخدم داخل الغرفة، اختار اسم ثنائي ثاني.' };
    }

    const playerId = crypto.randomUUID();
    const reconnectToken = crypto.randomBytes(24).toString('hex');

    const newPlayer: Player = {
      id: playerId,
      name: nameCheck.name,
      avatarId: crypto.randomInt(AVATAR_COUNT),
      reconnectToken,
      socketId: socket.id,
      connected: true,
      isHost: false,
      alive: true,
      role: null,
      deathReason: null,
      sniperBullets: 0,
      doctorLastSelfSaveRound: null,
      mayorRevealed: false,
      joinedAt: Date.now(),
    };

    room.players.push(newPlayer);
    this.attachSocketToPlayer(socket, room, newPlayer);
    this.broadcastRoomState(room);

    return { ok: true, roomId: room.id, playerId, reconnectToken };
  }

  public reconnectPlayer(
    socket: Socket,
    payload: { roomId: string; playerId: string; reconnectToken: string }
  ): { ok: true } | { ok: false; error: string } {
    const room = this.rooms.get(payload.roomId);
    if (!room) {
      return { ok: false, error: 'الغرفة انتهت أو انغلقت.' };
    }
    const player = room.players.find((p) => p.id === payload.playerId);
    if (!player) {
      return { ok: false, error: 'مقعدك مو موجود بهذي الغرفة بعد.' };
    }
    const provided = Buffer.from(String(payload.reconnectToken || ''));
    const expected = Buffer.from(player.reconnectToken);
    if (
      provided.length !== expected.length ||
      !crypto.timingSafeEqual(provided, expected)
    ) {
      return { ok: false, error: 'رمز إعادة الاتصال غير صالح.' };
    }

    player.socketId = socket.id;
    player.connected = true;
    this.attachSocketToPlayer(socket, room, player);
    this.broadcastRoomState(room);
    return { ok: true };
  }

  private attachSocketToPlayer(socket: Socket, room: Room, player: Player): void {
    // Leave any previous room sockets
    for (const joined of socket.rooms) {
      if (joined !== socket.id && joined !== '__dev_panel__') {
        socket.leave(joined);
      }
    }
    socket.join(room.id);
    socket.data.roomId = room.id;
    socket.data.playerId = player.id;
  }

  public handleDisconnect(socket: Socket): void {
    const roomId = socket.data.roomId as string | undefined;
    const playerId = socket.data.playerId as string | undefined;
    if (!roomId || !playerId) return;

    const room = this.rooms.get(roomId);
    if (!room) return;

    const player = room.players.find((p) => p.id === playerId);
    if (!player || player.socketId !== socket.id) return;

    player.connected = false;
    player.socketId = null;
    this.broadcastRoomState(room);
  }

  public leaveRoom(socket: Socket): void {
    const roomId = socket.data.roomId as string | undefined;
    const playerId = socket.data.playerId as string | undefined;
    if (!roomId || !playerId) return;

    const room = this.rooms.get(roomId);
    if (!room) return;

    const idx = room.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return;

    const leaving = room.players[idx];
    socket.leave(room.id);
    socket.data.roomId = undefined;
    socket.data.playerId = undefined;

    if (room.phase === 'lobby' || room.phase === 'game_over') {
      room.players.splice(idx, 1);
      if (room.players.length === 0) {
        this.clearRoomTimer(room);
        this.rooms.delete(room.id);
        this.broadcastPublicRooms();
        this.broadcastDevSnapshot();
        return;
      }
      if (leaving.isHost) {
        const nextHost = room.players.find((p) => p.connected) || room.players[0];
        if (nextHost) nextHost.isHost = true;
      }
    } else {
      leaving.connected = false;
      leaving.socketId = null;
      if (leaving.isHost) {
        const nextHost = room.players.find((p) => p.connected && p.id !== leaving.id);
        if (nextHost) {
          leaving.isHost = false;
          nextHost.isHost = true;
        }
      }
    }

    this.broadcastRoomState(room);
  }

  public updateSettings(
    socket: Socket,
    newSettings: Partial<RoomSettings>
  ): { ok: true } | { ok: false; error: string } {
    const ctx = this.getSocketContext(socket);
    if (!ctx) return { ok: false, error: 'أنت مو داخل غرفة.' };
    const { room, player } = ctx;
    if (!player.isHost) {
      return { ok: false, error: 'بس المضيف يكدر يعدّل إعدادات الغرفة.' };
    }
    if (room.phase !== 'lobby') {
      return { ok: false, error: 'ما تكدر تعدّل الأدوار بعد ما بدت اللعبة.' };
    }

    this.applyRoomSettings(room, newSettings);
    this.broadcastRoomState(room);
    return { ok: true };
  }

  public applyRoomSettings(room: Room, newSettings: Partial<RoomSettings>): void {
    if (newSettings.roles) {
      const r: RoleConfig = {
        mafia_boss: clamp(newSettings.roles.mafia_boss, 0, 10, room.settings.roles.mafia_boss),
        mafia_silencer: clamp(
          newSettings.roles.mafia_silencer,
          0,
          10,
          room.settings.roles.mafia_silencer
        ),
        mafia_normal: clamp(
          newSettings.roles.mafia_normal,
          0,
          30,
          room.settings.roles.mafia_normal
        ),
        doctor: clamp(newSettings.roles.doctor, 0, 10, room.settings.roles.doctor),
        sniper: clamp(newSettings.roles.sniper, 0, 10, room.settings.roles.sniper),
        mayor: clamp(newSettings.roles.mayor, 0, 5, room.settings.roles.mayor),
        good_boy: clamp(newSettings.roles.good_boy, 0, 5, room.settings.roles.good_boy),
        detective: clamp(newSettings.roles.detective, 0, 10, room.settings.roles.detective),
      };
      room.settings.roles = r;
    }

    if (newSettings.timers) {
      room.settings.timers = {
        nightActionTime: clamp(
          newSettings.timers.nightActionTime,
          10,
          120,
          room.settings.timers.nightActionTime
        ),
        discussionTime: clamp(
          newSettings.timers.discussionTime,
          10,
          180,
          room.settings.timers.discussionTime
        ),
        defenseTime: clamp(
          newSettings.timers.defenseTime,
          10,
          120,
          room.settings.timers.defenseTime
        ),
        votingTime: clamp(
          newSettings.timers.votingTime,
          15,
          120,
          room.settings.timers.votingTime
        ),
      };
    }

    if (typeof newSettings.revealRoleOnDeath === 'boolean') {
      room.settings.revealRoleOnDeath = newSettings.revealRoleOnDeath;
    }
  }

  public startGame(socket: Socket): { ok: true } | { ok: false; error: string } {
    const ctx = this.getSocketContext(socket);
    if (!ctx) return { ok: false, error: 'أنت مو داخل غرفة.' };
    const { room, player } = ctx;
    if (!player.isHost) {
      return { ok: false, error: 'بس المضيف يكدر يبدأ اللعبة.' };
    }
    if (room.phase !== 'lobby') {
      return { ok: false, error: 'اللعبة بادية أصلاً.' };
    }

    const totalPlayers = room.players.length;
    if (totalPlayers < 5) {
      return {
        ok: false,
        error: `لازم يكونون 5 لاعبين على الأقل حتى تبدي اللعبة (الموجودين هسة ${totalPlayers}).`,
      };
    }

    const rc = room.settings.roles;
    const totalMafia = rc.mafia_boss + rc.mafia_silencer + rc.mafia_normal;
    const totalSpecialTown = rc.doctor + rc.sniper + rc.mayor + rc.good_boy + rc.detective;
    const totalAssigned = totalMafia + totalSpecialTown;

    if (totalMafia < 1) {
      return { ok: false, error: 'لازم تخلي واحد مافيا على الأقل.' };
    }
    if (totalAssigned > totalPlayers) {
      return {
        ok: false,
        error: `مجموع الشخصيات المختارة (${totalAssigned}) أكثر من عدد اللاعبين (${totalPlayers}).`,
      };
    }
    const totalTown = totalPlayers - totalMafia;
    if (totalMafia >= totalTown) {
      return {
        ok: false,
        error: 'عدد المافيا لازم يكون أقل من عدد فريق المواطنين حتى تبدي اللعبة.',
      };
    }

    // Build role deck
    const deck: RoleId[] = [];
    for (let i = 0; i < rc.mafia_boss; i++) deck.push('mafia_boss');
    for (let i = 0; i < rc.mafia_silencer; i++) deck.push('mafia_silencer');
    for (let i = 0; i < rc.mafia_normal; i++) deck.push('mafia_normal');
    for (let i = 0; i < rc.doctor; i++) deck.push('doctor');
    for (let i = 0; i < rc.sniper; i++) deck.push('sniper');
    for (let i = 0; i < rc.mayor; i++) deck.push('mayor');
    for (let i = 0; i < rc.good_boy; i++) deck.push('good_boy');
    for (let i = 0; i < rc.detective; i++) deck.push('detective');
    while (deck.length < totalPlayers) {
      deck.push('citizen');
    }

    const shuffledDeck = shuffleArray(deck);
    room.players.forEach((p, idx) => {
      const assigned = shuffledDeck[idx];
      p.role = assigned;
      p.alive = true;
      p.deathReason = null;
      p.sniperBullets = assigned === 'sniper' ? 1 : 0;
      p.doctorLastSelfSaveRound = null;
      p.mayorRevealed = false;
    });

    room.round = 0;
    room.silencedPlayerId = null;
    room.readyToVoteIds = [];
    room.speech = null;
    room.finalCandidateIds = null;
    room.dayVotes = {};
    room.lastMorning = null;
    room.lastVoteResult = null;
    room.gameOver = null;
    room.chatMessages = [
      {
        id: crypto.randomUUID(),
        playerId: null,
        playerName: 'النظام',
        text: 'بدت اللعبة! كل لاعب يستلم شخصيته السرية هسة. الليل الأول خيّم على الكراكشة.',
        isSystem: true,
        timestamp: Date.now(),
      },
    ];

    this.startNight(room);
    return { ok: true };
  }

  public restartToLobby(socket: Socket): { ok: true } | { ok: false; error: string } {
    const ctx = this.getSocketContext(socket);
    if (!ctx) return { ok: false, error: 'أنت مو داخل غرفة.' };
    const { room, player } = ctx;
    if (!player.isHost) {
      return { ok: false, error: 'بس المضيف يكدر يرجّع الغرفة لصالة الانتظار.' };
    }
    if (room.phase !== 'game_over') {
      return { ok: false, error: 'اللعبة بعدها شغالة.' };
    }

    this.clearRoomTimer(room);
    room.phase = 'lobby';
    room.round = 0;
    room.phaseEndsAt = null;
    room.silencedPlayerId = null;
    room.readyToVoteIds = [];
    room.speech = null;
    room.finalCandidateIds = null;
    room.dayVotes = {};
    room.nightState = null;
    room.lastMorning = null;
    room.lastVoteResult = null;
    room.gameOver = null;
    room.chatMessages = [];
    for (const p of room.players) {
      p.alive = true;
      p.role = null;
      p.deathReason = null;
      p.sniperBullets = 0;
      p.doctorLastSelfSaveRound = null;
      p.mayorRevealed = false;
    }

    this.broadcastRoomState(room);
    return { ok: true };
  }

  private startNight(room: Room): void {
    this.clearRoomTimer(room);
    room.round += 1;
    room.phase = 'night';
    room.silencedPlayerId = null;
    room.readyToVoteIds = [];
    room.speech = null;
    room.finalCandidateIds = null;
    room.dayVotes = {};
    room.lastVoteResult = null;

    const alivePlayers = room.players.filter((p) => p.alive);
    const livingMafia = alivePlayers.filter((p) => isMafiaRole(p.role));
    const steps: NightStepType[] = [];

    if (livingMafia.length === 1) {
      steps.push('lone_mafia');
    } else if (livingMafia.length >= 2) {
      if (livingMafia.some((p) => p.role === 'mafia_silencer')) {
        steps.push('silencer');
      }
      steps.push('mafia_kill');
    }

    if (alivePlayers.some((p) => p.role === 'doctor')) {
      steps.push('doctor');
    }
    if (alivePlayers.some((p) => p.role === 'sniper' && p.sniperBullets > 0)) {
      steps.push('sniper');
    }
    if (alivePlayers.some((p) => p.role === 'detective')) {
      steps.push('detective');
    }

    if (steps.length === 0) {
      this.resolveNight(room);
      return;
    }

    const durationMs = room.settings.timers.nightActionTime * 1000;
    room.nightState = {
      round: room.round,
      steps,
      currentStepIndex: 0,
      stepEndsAt: Date.now() + durationMs,
      aliveAtStartIds: alivePlayers.map((p) => p.id),
      silencerTargetId: null,
      silencerSubmitted: false,
      mafiaVotes: {},
      mafiaFinalTargetId: null,
      mafiaKillSubmitted: false,
      doctorTargets: {},
      doctorSubmittedIds: [],
      sniperChoice: null,
      sniperSubmittedIds: [],
      detectiveSubmittedIds: [],
      detectiveResults: {},
    };
    room.phaseEndsAt = room.nightState.stepEndsAt;

    this.scheduleCurrentNightStepTimer(room, durationMs);
    this.broadcastRoomState(room);
  }

  private scheduleCurrentNightStepTimer(room: Room, durationMs: number): void {
    this.clearRoomTimer(room);
    room.timerHandle = setTimeout(() => {
      this.advanceNightStep(room);
    }, durationMs);
  }

  private advanceNightStep(room: Room): void {
    const ns = room.nightState;
    if (!ns || room.phase !== 'night') return;

    this.clearRoomTimer(room);
    if (ns.currentStepIndex + 1 < ns.steps.length) {
      ns.currentStepIndex += 1;
      const durationMs = room.settings.timers.nightActionTime * 1000;
      ns.stepEndsAt = Date.now() + durationMs;
      room.phaseEndsAt = ns.stepEndsAt;
      this.scheduleCurrentNightStepTimer(room, durationMs);
      this.broadcastRoomState(room);
    } else {
      this.resolveNight(room);
    }
  }

  public submitNightAction(
    socket: Socket,
    payload: {
      action:
        | 'lone_mafia'
        | 'silencer'
        | 'mafia_kill'
        | 'doctor'
        | 'sniper'
        | 'detective'
        | 'detective_ack';
      targetId?: string | null;
      silenceTargetId?: string | null;
    }
  ): { ok: true } | { ok: false; error: string } {
    const ctx = this.getSocketContext(socket);
    if (!ctx) return { ok: false, error: 'أنت مو داخل غرفة.' };
    const { room, player } = ctx;
    const ns = room.nightState;

    if (room.phase !== 'night' || !ns) {
      return { ok: false, error: 'هسة مو وقت الليل.' };
    }
    const step = ns.steps[ns.currentStepIndex];
    if (!step || !this.isActorForStep(room, player, step)) {
      return { ok: false, error: 'مو دورك هسة.' };
    }

    const aliveSet = new Set(ns.aliveAtStartIds);

    if (step === 'lone_mafia' && payload.action === 'lone_mafia') {
      if (payload.targetId) {
        if (!aliveSet.has(payload.targetId) || payload.targetId === player.id) {
          return { ok: false, error: 'هدف القتل غير صالح.' };
        }
        ns.mafiaFinalTargetId = payload.targetId;
      } else {
        ns.mafiaFinalTargetId = null;
      }
      ns.mafiaKillSubmitted = true;

      if (payload.silenceTargetId) {
        if (!aliveSet.has(payload.silenceTargetId) || payload.silenceTargetId === player.id) {
          return { ok: false, error: 'هدف التسكيت غير صالح.' };
        }
        ns.silencerTargetId = payload.silenceTargetId;
      } else {
        ns.silencerTargetId = null;
      }
      ns.silencerSubmitted = true;

      this.advanceNightStep(room);
      return { ok: true };
    }

    if (step === 'silencer' && payload.action === 'silencer') {
      if (payload.targetId) {
        if (!aliveSet.has(payload.targetId) || payload.targetId === player.id) {
          return { ok: false, error: 'هدف التسكيت غير صالح.' };
        }
        ns.silencerTargetId = payload.targetId;
      } else {
        ns.silencerTargetId = null;
      }
      ns.silencerSubmitted = true;
      this.advanceNightStep(room);
      return { ok: true };
    }

    if (step === 'mafia_kill' && payload.action === 'mafia_kill') {
      const target = room.players.find((p) => p.id === payload.targetId);
      if (!target || !aliveSet.has(target.id) || isMafiaRole(target.role)) {
        return { ok: false, error: 'اختار لاعب من خارج فريق المافيا.' };
      }

      const activeActors = room.players.filter((p) =>
        this.isActorForStep(room, p, 'mafia_kill')
      );
      if (activeActors.length === 1) {
        ns.mafiaFinalTargetId = target.id;
        ns.mafiaVotes[player.id] = target.id;
        ns.mafiaKillSubmitted = true;
        this.advanceNightStep(room);
      } else {
        ns.mafiaVotes[player.id] = target.id;
        const allVoted = activeActors.every((a) => Boolean(ns.mafiaVotes[a.id]));
        if (allVoted) {
          ns.mafiaKillSubmitted = true;
          this.advanceNightStep(room);
        } else {
          this.broadcastRoomState(room);
        }
      }
      return { ok: true };
    }

    if (step === 'doctor' && payload.action === 'doctor') {
      const targetId = payload.targetId;
      if (!targetId || !aliveSet.has(targetId)) {
        return { ok: false, error: 'اختار لاعب صالح للإنقاذ.' };
      }
      if (targetId === player.id && player.doctorLastSelfSaveRound === ns.round - 1) {
        return {
          ok: false,
          error: 'أنقذت نفسك الجولة الفاتت، ما تكدر تنقذ نفسك هذي الجولة.',
        };
      }
      ns.doctorTargets[player.id] = targetId;
      if (!ns.doctorSubmittedIds.includes(player.id)) {
        ns.doctorSubmittedIds.push(player.id);
      }
      const activeDoctors = room.players.filter((p) => this.isActorForStep(room, p, 'doctor'));
      if (activeDoctors.every((d) => ns.doctorSubmittedIds.includes(d.id))) {
        this.advanceNightStep(room);
      } else {
        this.broadcastRoomState(room);
      }
      return { ok: true };
    }

    if (step === 'sniper' && payload.action === 'sniper') {
      if (player.sniperBullets <= 0) {
        return { ok: false, error: 'ما بقت عندك رصاصة.' };
      }
      if (payload.targetId) {
        if (!aliveSet.has(payload.targetId) || payload.targetId === player.id) {
          return { ok: false, error: 'هدف القنص غير صالح.' };
        }
        ns.sniperChoice = { sniperId: player.id, targetId: payload.targetId };
      } else {
        ns.sniperChoice = { sniperId: player.id, targetId: null };
      }
      if (!ns.sniperSubmittedIds.includes(player.id)) {
        ns.sniperSubmittedIds.push(player.id);
      }
      this.advanceNightStep(room);
      return { ok: true };
    }

    if (step === 'detective' && payload.action === 'detective') {
      if (ns.detectiveSubmittedIds.includes(player.id)) {
        return { ok: false, error: 'حققت ويا لاعب بهذي الليلة بالفعل.' };
      }
      const target = room.players.find((p) => p.id === payload.targetId);
      if (!target || !aliveSet.has(target.id) || target.id === player.id) {
        return { ok: false, error: 'اختار لاعب صالح للتحقيق.' };
      }

      ns.detectiveSubmittedIds.push(player.id);
      ns.detectiveResults[player.id] = {
        targetId: target.id,
        targetName: target.name,
        isMafia: isMafiaRole(target.role),
      };

      // Give the detective up to 6 seconds to read the Green/Red result screen
      const remaining = Math.max(2000, ns.stepEndsAt - Date.now());
      const viewWindow = Math.min(remaining, 6500);
      ns.stepEndsAt = Date.now() + viewWindow;
      this.scheduleCurrentNightStepTimer(room, viewWindow);
      this.broadcastRoomState(room);
      return { ok: true };
    }

    if (step === 'detective' && payload.action === 'detective_ack') {
      if (ns.detectiveSubmittedIds.includes(player.id)) {
        const activeDetectives = room.players.filter((p) =>
          this.isActorForStep(room, p, 'detective')
        );
        if (activeDetectives.every((d) => ns.detectiveSubmittedIds.includes(d.id))) {
          this.advanceNightStep(room);
        }
      }
      return { ok: true };
    }

    return { ok: false, error: 'إجراء غير صالح.' };
  }

  private triggerGoodBoyDrag(
    room: Room,
    goodBoy: Player,
    deaths: DeathAnnouncement[]
  ): { goodBoyName: string; victimName: string } | null {
    const candidates = room.players.filter((p) => p.alive && p.id !== goodBoy.id);
    if (candidates.length === 0) return null;
    const victim = candidates[crypto.randomInt(candidates.length)];
    victim.alive = false;
    victim.deathReason = 'good_boy_drag';
    deaths.push({
      playerId: victim.id,
      playerName: victim.name,
      reason: 'good_boy_drag',
      revealedRole: room.settings.revealRoleOnDeath && victim.role ? victim.role : null,
      goodBoyDraggedBy: goodBoy.name,
    });
    return {
      goodBoyName: goodBoy.name,
      victimName: victim.name,
    };
  }

  private resolveNight(room: Room): void {
    this.clearRoomTimer(room);
    const ns = room.nightState;
    const deaths: DeathAnnouncement[] = [];
    let goodBoyEvent: { goodBoyName: string; victimName: string } | null = null;

    if (ns) {
      // 1. التسكيت (Silence)
      if (ns.silencerTargetId) {
        const silencedPlayer = room.players.find(
          (p) => p.id === ns.silencerTargetId && p.alive
        );
        if (silencedPlayer) {
          room.silencedPlayerId = silencedPlayer.id;
        }
      }

      // 2. إنقاذ الطبيب (Doctor Save)
      const savedIds = new Set<string>();
      for (const [docId, targetId] of Object.entries(ns.doctorTargets)) {
        const doc = room.players.find((p) => p.id === docId && ns.aliveAtStartIds.includes(p.id));
        if (!doc) continue;
        if (targetId === doc.id) {
          if (doc.doctorLastSelfSaveRound !== ns.round - 1) {
            savedIds.add(targetId);
            doc.doctorLastSelfSaveRound = ns.round;
          }
        } else if (ns.aliveAtStartIds.includes(targetId)) {
          savedIds.add(targetId);
        }
      }

      // 3. قتل المافيا (Mafia Kill)
      let mafiaTargetId = ns.mafiaFinalTargetId;
      if (!mafiaTargetId) {
        const counts: Record<string, number> = {};
        for (const tId of Object.values(ns.mafiaVotes)) {
          counts[tId] = (counts[tId] || 0) + 1;
        }
        let maxCount = 0;
        let topTargets: string[] = [];
        for (const [tId, count] of Object.entries(counts)) {
          if (count > maxCount) {
            maxCount = count;
            topTargets = [tId];
          } else if (count === maxCount) {
            topTargets.push(tId);
          }
        }
        if (topTargets.length > 0) {
          mafiaTargetId = topTargets[crypto.randomInt(topTargets.length)];
        }
      }

      if (mafiaTargetId && !savedIds.has(mafiaTargetId)) {
        const victim = room.players.find((p) => p.id === mafiaTargetId && p.alive);
        if (victim) {
          victim.alive = false;
          victim.deathReason = 'killed_night';
          deaths.push({
            playerId: victim.id,
            playerName: victim.name,
            reason: 'killed_night',
            revealedRole: room.settings.revealRoleOnDeath && victim.role ? victim.role : null,
          });
          if (victim.role === 'good_boy') {
            goodBoyEvent = this.triggerGoodBoyDrag(room, victim, deaths);
          }
        }
      }

      // 4. رصاصة القناص (Sniper Shot)
      if (ns.sniperChoice && ns.sniperChoice.targetId) {
        const sniper = room.players.find((p) => p.id === ns.sniperChoice!.sniperId);
        // Sniper only fires if still alive after Step 3 (Mafia kill resolves before Sniper shot)
        if (sniper && sniper.alive && sniper.sniperBullets > 0) {
          sniper.sniperBullets = 0;
          const target = room.players.find(
            (p) => p.id === ns.sniperChoice!.targetId && p.alive
          );
          if (target && !savedIds.has(target.id)) {
            target.alive = false;
            target.deathReason = 'sniper_shot';
            deaths.push({
              playerId: target.id,
              playerName: target.name,
              reason: 'sniper_shot',
              revealedRole:
                room.settings.revealRoleOnDeath && target.role ? target.role : null,
            });
            if (target.role === 'good_boy') {
              const drag = this.triggerGoodBoyDrag(room, target, deaths);
              if (drag) goodBoyEvent = drag;
            }
          }
        }
      }

      // 5. المحقق (Detective) already resolved privately during Step 5
    }

    const silencedPlayer = room.silencedPlayerId
      ? room.players.find((p) => p.id === room.silencedPlayerId)
      : null;

    room.nightState = null;
    room.lastMorning = {
      round: room.round,
      deaths,
      silencedPlayerId: silencedPlayer ? silencedPlayer.id : null,
      silencedPlayerName: silencedPlayer ? silencedPlayer.name : null,
      goodBoyEvent,
    };

    // Log morning summary to room feed
    if (deaths.length === 0) {
      this.pushSystemMessage(room, `صبح الخير يا أهل الكراكشة! ليلة هادئة.. محد انقتل البارحة.`);
    } else {
      const names = deaths.map((d) => d.playerName).join('، ');
      this.pushSystemMessage(room, `گعدوا الصبح ولكوا ضحايا الليل: ${names}.`);
    }
    if (goodBoyEvent) {
      this.pushSystemMessage(
        room,
        `الولد الصالح (${goodBoyEvent.goodBoyName}) قبل ما يطلع سحب وياه (${goodBoyEvent.victimName})!`
      );
    }
    if (silencedPlayer) {
      this.pushSystemMessage(
        room,
        `تنبيه: اللاعب (${silencedPlayer.name}) مسكّت هاي الجولة، ما يكدر يحچي بالنقاش بس يكدر يصوّت.`
      );
    }

    // Show Morning Report screen for 7 seconds before moving to Win Check / Discussion
    room.phase = 'morning';
    const morningDuration = 7000;
    room.phaseEndsAt = Date.now() + morningDuration;
    room.timerHandle = setTimeout(() => {
      if (this.checkAndHandleWin(room)) return;
      this.startDayDiscussion(room);
    }, morningDuration);

    this.broadcastRoomState(room);
  }

  private startDayDiscussion(room: Room): void {
    this.clearRoomTimer(room);
    room.phase = 'day_discussion';
    room.readyToVoteIds = [];
    room.finalCandidateIds = null;

    // Everyone alive speaks in turn (silenced player skips their turn)
    const queue = room.players
      .filter((p) => p.alive && room.silencedPlayerId !== p.id)
      .map((p) => p.id);

    if (queue.length === 0) {
      this.startDayVoting(room);
      return;
    }
    this.startSpeech(room, 'discussion', queue);
  }

  private startSpeech(room: Room, kind: 'discussion' | 'defense', queue: string[]): void {
    this.clearRoomTimer(room);
    room.speech = { kind, queue, index: 0 };
    this.beginCurrentSpeaker(room);
  }

  private beginCurrentSpeaker(room: Room): void {
    this.clearRoomTimer(room);
    const sp = room.speech;
    if (!sp) return;

    // Skip players who are no longer alive
    while (sp.index < sp.queue.length) {
      const p = room.players.find((x) => x.id === sp.queue[sp.index]);
      if (p && p.alive) break;
      sp.index += 1;
    }
    if (sp.index >= sp.queue.length) {
      this.finishSpeech(room);
      return;
    }

    const seconds =
      sp.kind === 'discussion'
        ? room.settings.timers.discussionTime
        : room.settings.timers.defenseTime;
    const durationMs = seconds * 1000;
    room.phaseEndsAt = Date.now() + durationMs;
    const speakerId = sp.queue[sp.index];
    room.timerHandle = setTimeout(() => {
      this.advanceSpeaker(room, speakerId);
    }, durationMs);

    this.broadcastRoomState(room);
  }

  private advanceSpeaker(room: Room, expectedSpeakerId: string): void {
    const sp = room.speech;
    if (!sp) return;
    if (sp.queue[sp.index] !== expectedSpeakerId) return;
    sp.index += 1;
    this.beginCurrentSpeaker(room);
  }

  private finishSpeech(room: Room): void {
    const kind = room.speech?.kind;
    room.speech = null;
    if (kind === 'defense') {
      this.startFinalVoting(room);
    } else {
      this.startDayVoting(room);
    }
  }

  // Speaker (or host) presses "done" to end the current turn early
  public finishTurn(socket: Socket): { ok: true } | { ok: false; error: string } {
    const ctx = this.getSocketContext(socket);
    if (!ctx) return { ok: false, error: 'أنت مو داخل غرفة.' };
    const { room, player } = ctx;
    const sp = room.speech;
    if (!sp || (room.phase !== 'day_discussion' && room.phase !== 'day_defense')) {
      return { ok: false, error: 'مافي دور حالياً.' };
    }
    const currentId = sp.queue[sp.index];
    if (player.id !== currentId && !player.isHost) {
      return { ok: false, error: 'هذا مو دورك.' };
    }
    this.advanceSpeaker(room, currentId);
    return { ok: true };
  }

  public sendDayChat(
    socket: Socket,
    rawText: string
  ): { ok: true } | { ok: false; error: string } {
    const ctx = this.getSocketContext(socket);
    if (!ctx) return { ok: false, error: 'أنت مو داخل غرفة.' };
    const { room, player } = ctx;

    if (room.phase !== 'day_discussion') {
      return { ok: false, error: 'النقاش مفتوح بس بوقت النهار.' };
    }
    if (!player.alive) {
      return { ok: false, error: 'اللاعبين الميتين ما يكدرون يحچون.' };
    }
    if (room.silencedPlayerId === player.id) {
      return {
        ok: false,
        error: 'أنت مسكّت هاي الجولة! ما تكدر تحچي بالنقاش بس تكدر تصوّت.',
      };
    }

    const text = (rawText || '').replace(/[<>]/g, '').trim().slice(0, 280);
    if (!text) return { ok: false, error: 'الرسالة فارغة.' };

    room.chatMessages.push({
      id: crypto.randomUUID(),
      playerId: player.id,
      playerName: player.name,
      text,
      isSystem: false,
      timestamp: Date.now(),
    });
    if (room.chatMessages.length > 120) {
      room.chatMessages = room.chatMessages.slice(-80);
    }

    this.broadcastRoomState(room);
    return { ok: true };
  }

  public toggleReadyToVote(socket: Socket): { ok: true } | { ok: false; error: string } {
    const ctx = this.getSocketContext(socket);
    if (!ctx) return { ok: false, error: 'أنت مو داخل غرفة.' };
    const { room, player } = ctx;

    if (room.phase !== 'day_discussion' || !player.alive || room.speech) {
      return { ok: false, error: 'النقاش صار بالدور، اضغط خلصت لما تخلص كلامك.' };
    }

    if (room.readyToVoteIds.includes(player.id)) {
      room.readyToVoteIds = room.readyToVoteIds.filter((id) => id !== player.id);
    } else {
      room.readyToVoteIds.push(player.id);
    }

    const livingPlayers = room.players.filter((p) => p.alive);
    if (livingPlayers.every((p) => room.readyToVoteIds.includes(p.id))) {
      this.startDayVoting(room);
    } else {
      this.broadcastRoomState(room);
    }
    return { ok: true };
  }

  public revealMayor(socket: Socket): { ok: true } | { ok: false; error: string } {
    const ctx = this.getSocketContext(socket);
    if (!ctx) return { ok: false, error: 'أنت مو داخل غرفة.' };
    const { room, player } = ctx;

    if (room.phase !== 'day_discussion' && room.phase !== 'day_defense' && room.phase !== 'day_voting') {
      return { ok: false, error: 'العمدة يكشف نفسه بالنهار فقط.' };
    }
    if (!player.alive || player.role !== 'mayor') {
      return { ok: false, error: 'هذي الميزة خاصة بالعمدة الحي فقط.' };
    }
    if (player.mayorRevealed) {
      return { ok: false, error: 'كشفت نفسك قبل هيج.' };
    }

    player.mayorRevealed = true;
    this.pushSystemMessage(
      room,
      `إعلان عاجل: (${player.name}) كشف عن نفسه كـ عمدة! صوته بالتصويت صار ينحسب بـ 3 أصوات.`
    );
    this.broadcastRoomState(room);
    return { ok: true };
  }

  private startDayVoting(room: Room): void {
    this.clearRoomTimer(room);
    room.phase = 'day_voting';
    room.speech = null;
    room.finalCandidateIds = null;
    room.dayVotes = {};
    const durationMs = room.settings.timers.votingTime * 1000;
    room.phaseEndsAt = Date.now() + durationMs;

    this.pushSystemMessage(room, 'انتهى النقاش! هسة وقت التصويت السري من موبايلاتكم.');

    room.timerHandle = setTimeout(() => {
      this.resolveDayVoting(room);
    }, durationMs);

    this.broadcastRoomState(room);
  }

  public submitDayVote(
    socket: Socket,
    targetId: string
  ): { ok: true } | { ok: false; error: string } {
    const ctx = this.getSocketContext(socket);
    if (!ctx) return { ok: false, error: 'أنت مو داخل غرفة.' };
    const { room, player } = ctx;

    if (room.phase !== 'day_voting') {
      return { ok: false, error: 'هسة مو وقت التصويت.' };
    }
    if (!player.alive) {
      return { ok: false, error: 'اللاعب المقصى ما يكدر يصوّت.' };
    }

    if (targetId !== 'skip') {
      const target = room.players.find((p) => p.id === targetId && p.alive);
      if (!target) {
        return { ok: false, error: 'اختيار التصويت غير صالح.' };
      }
      if (target.id === player.id) {
        return { ok: false, error: 'ما تكدر تصوّت على نفسك.' };
      }
      if (room.finalCandidateIds && !room.finalCandidateIds.includes(target.id)) {
        return { ok: false, error: 'بالتصويت النهائي تختار بس من المتهمين.' };
      }
    }

    room.dayVotes[player.id] = targetId;

    const livingPlayers = room.players.filter((p) => p.alive);
    if (livingPlayers.every((p) => Boolean(room.dayVotes[p.id]))) {
      this.resolveDayVoting(room);
    } else {
      this.broadcastRoomState(room);
    }
    return { ok: true };
  }

  private startDefense(room: Room, accusedIds: string[]): void {
    this.clearRoomTimer(room);
    room.phase = 'day_defense';
    room.finalCandidateIds = accusedIds;
    const names = accusedIds
      .map((id) => room.players.find((p) => p.id === id)?.name)
      .filter(Boolean)
      .join('، ');
    this.pushSystemMessage(
      room,
      `انتهى التصويت الأول! كل واحد انصوّت عليه ياخذ وقت تبرير: ${names}.`
    );
    this.startSpeech(room, 'defense', accusedIds);
  }

  private startFinalVoting(room: Room): void {
    this.clearRoomTimer(room);
    room.phase = 'day_voting';
    room.speech = null;
    room.dayVotes = {};
    const durationMs = room.settings.timers.votingTime * 1000;
    room.phaseEndsAt = Date.now() + durationMs;

    this.pushSystemMessage(room, 'انتهت التبريرات! هسة التصويت النهائي.');

    room.timerHandle = setTimeout(() => {
      this.resolveDayVoting(room);
    }, durationMs);

    this.broadcastRoomState(room);
  }

  private resolveDayVoting(room: Room): void {
    this.clearRoomTimer(room);

    // First vote: accused players (anyone who got at least one vote) get a defense turn
    if (room.finalCandidateIds === null) {
      const accused: string[] = [];
      for (const voter of room.players) {
        if (!voter.alive) continue;
        const choice = room.dayVotes[voter.id];
        if (!choice || choice === 'skip') continue;
        const t = room.players.find((p) => p.id === choice && p.alive);
        if (t && !accused.includes(t.id)) accused.push(t.id);
      }
      if (accused.length > 0) {
        this.startDefense(room, accused);
        return;
      }
    }

    room.finalCandidateIds = null;
    const counts: Record<string, number> = {};
    let skipVotes = 0;

    for (const voter of room.players) {
      if (!voter.alive) continue;
      const choice = room.dayVotes[voter.id];
      if (!choice) continue;
      const weight = voter.role === 'mayor' && voter.mayorRevealed ? 3 : 1;
      if (choice === 'skip') {
        skipVotes += weight;
      } else {
        counts[choice] = (counts[choice] || 0) + weight;
      }
    }

    const tally = Object.entries(counts)
      .map(([targetId, votes]) => {
        const target = room.players.find((p) => p.id === targetId);
        return {
          targetId,
          targetName: target ? target.name : 'مجهول',
          votes,
        };
      })
      .sort((a, b) => b.votes - a.votes);

    let eliminatedPlayer: Player | null = null;
    let isTie = false;

    if (tally.length > 0) {
      const topVotes = tally[0].votes;
      const tiedTop = tally.filter((t) => t.votes === topVotes);
      if (tiedTop.length > 1 || skipVotes >= topVotes) {
        isTie = true;
      } else {
        eliminatedPlayer = room.players.find((p) => p.id === tally[0].targetId) || null;
      }
    } else {
      isTie = true;
    }

    let goodBoyEvent: { goodBoyName: string; victimName: string } | null = null;
    let revealedRole: RoleId | null = null;

    if (eliminatedPlayer && eliminatedPlayer.alive) {
      eliminatedPlayer.alive = false;
      eliminatedPlayer.deathReason = 'voted_out';
      if (room.settings.revealRoleOnDeath && eliminatedPlayer.role) {
        revealedRole = eliminatedPlayer.role;
      }
      this.pushSystemMessage(
        room,
        `انتهى التصويت! تم طرد (${eliminatedPlayer.name}) من الكراكشة.`
      );

      if (eliminatedPlayer.role === 'good_boy') {
        const extraDeaths: DeathAnnouncement[] = [];
        goodBoyEvent = this.triggerGoodBoyDrag(room, eliminatedPlayer, extraDeaths);
        if (goodBoyEvent) {
          this.pushSystemMessage(
            room,
            `الولد الصالح (${goodBoyEvent.goodBoyName}) سحب وياه (${goodBoyEvent.victimName}) قبل ما يطلع!`
          );
        }
      }
    } else {
      this.pushSystemMessage(room, 'صار تعادل أو امتناع بالأصوات.. ما أحد طلع اليوم!');
    }

    room.lastVoteResult = {
      round: room.round,
      eliminatedPlayerId: eliminatedPlayer ? eliminatedPlayer.id : null,
      eliminatedPlayerName: eliminatedPlayer ? eliminatedPlayer.name : null,
      revealedRole,
      isTie,
      tally,
      skipVotes,
      goodBoyEvent,
    };

    room.phase = 'vote_result';
    const resultDuration = 6500;
    room.phaseEndsAt = Date.now() + resultDuration;
    room.timerHandle = setTimeout(() => {
      if (this.checkAndHandleWin(room)) return;
      this.startNight(room);
    }, resultDuration);

    this.broadcastRoomState(room);
  }

  private checkAndHandleWin(room: Room): boolean {
    const livingMafia = room.players.filter((p) => p.alive && isMafiaRole(p.role)).length;
    const livingTown = room.players.filter((p) => p.alive && !isMafiaRole(p.role)).length;

    if (livingMafia === 0) {
      this.finishGame(
        room,
        'town',
        'فازوا المواطنين! انقضت كل المافيا ورجع الأمان للكراكشة.'
      );
      return true;
    }

    if (livingMafia >= livingTown) {
      this.finishGame(
        room,
        'mafia',
        'فازوا المافيا! تساوى عددهم ويا المواطنين وسيطروا على الكراكشة.'
      );
      return true;
    }

    return false;
  }

  private finishGame(
    room: Room,
    winner: 'town' | 'mafia' | 'cancelled',
    reason: string
  ): void {
    this.clearRoomTimer(room);
    room.phase = 'game_over';
    room.phaseEndsAt = null;
    room.nightState = null;
    room.gameOver = {
      winner,
      reason,
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatarId: p.avatarId,
        role: p.role || 'citizen',
        alive: p.alive,
        deathReason: p.deathReason,
      })),
    };
    this.pushSystemMessage(room, reason);

    if (winner === 'town' || winner === 'mafia') {
      try {
        recordCompletedMatch({
          matchId: crypto.randomUUID(),
          roomCode: room.code,
          roomName: room.name,
          winner,
          rounds: room.round,
          reason,
          finishedAt: Date.now(),
          participants: room.players.map((p) => {
            const role: RoleId = p.role || 'citizen';
            const faction = isMafiaRole(role) ? 'mafia' : 'town';
            return {
              playerName: p.name,
              avatarId: p.avatarId,
              role,
              faction,
              won: faction === winner,
              survived: p.alive,
              deathReason: p.deathReason,
              isHost: p.isHost,
            };
          }),
        });
        this.io.emit('leaderboard:updated');
      } catch (err) {
        console.error('Failed to record match to SQLite:', err);
      }
    }

    this.broadcastRoomState(room);
  }

  private pushSystemMessage(room: Room, text: string): void {
    room.chatMessages.push({
      id: crypto.randomUUID(),
      playerId: null,
      playerName: 'الراوي الآلي',
      text,
      isSystem: true,
      timestamp: Date.now(),
    });
    if (room.chatMessages.length > 120) {
      room.chatMessages = room.chatMessages.slice(-80);
    }
  }

  private getSocketContext(socket: Socket): { room: Room; player: Player } | null {
    const roomId = socket.data.roomId as string | undefined;
    const playerId = socket.data.playerId as string | undefined;
    if (!roomId || !playerId) return null;
    const room = this.rooms.get(roomId);
    if (!room) return null;
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return null;
    return { room, player };
  }

  // --- Developer Panel Authoritative Controls ---

  public devCloseRoom(roomId: string): { ok: true } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'الغرفة مو موجودة.' };

    this.clearRoomTimer(room);
    this.io.to(room.id).emit('room:closed', {
      reason: 'تم إغلاق الغرفة من لوحة المطوّر.',
    });

    for (const p of room.players) {
      if (p.socketId) {
        const sock = this.io.sockets.sockets.get(p.socketId);
        if (sock) {
          sock.leave(room.id);
          sock.data.roomId = undefined;
          sock.data.playerId = undefined;
        }
      }
    }

    this.rooms.delete(roomId);
    this.broadcastPublicRooms();
    this.broadcastDevSnapshot();
    return { ok: true };
  }

  public devKickPlayer(
    roomId: string,
    playerId: string
  ): { ok: true } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'الغرفة مو موجودة.' };

    const idx = room.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return { ok: false, error: 'اللاعب مو موجود.' };

    const kicked = room.players[idx];
    if (kicked.socketId) {
      const sock = this.io.sockets.sockets.get(kicked.socketId);
      if (sock) {
        sock.emit('room:kicked', { reason: 'تم طردك من الغرفة بواسطة المطوّر.' });
        sock.leave(room.id);
        sock.data.roomId = undefined;
        sock.data.playerId = undefined;
      }
    }

    if (room.phase === 'lobby' || room.phase === 'game_over') {
      room.players.splice(idx, 1);
      if (room.players.length === 0) {
        this.clearRoomTimer(room);
        this.rooms.delete(room.id);
        this.broadcastPublicRooms();
        this.broadcastDevSnapshot();
        return { ok: true };
      }
      if (kicked.isHost) {
        const nextHost = room.players.find((p) => p.connected) || room.players[0];
        if (nextHost) nextHost.isHost = true;
      }
    } else {
      // Mid-game kick marks player dead and checks win condition
      kicked.alive = false;
      kicked.connected = false;
      kicked.socketId = null;
      kicked.deathReason = 'kicked';
      if (kicked.isHost) {
        kicked.isHost = false;
        const nextHost = room.players.find((p) => p.connected) || room.players[0];
        if (nextHost) nextHost.isHost = true;
      }
      this.pushSystemMessage(room, `تم إخراج اللاعب (${kicked.name}) من اللعبة.`);
      if (this.checkAndHandleWin(room)) {
        return { ok: true };
      }
      if (room.phase === 'night' && room.nightState) {
        const curStep = room.nightState.steps[room.nightState.currentStepIndex];
        const hasActor = curStep && room.players.some((p) => this.isActorForStep(room, p, curStep));
        if (!hasActor) {
          this.advanceNightStep(room);
          return { ok: true };
        }
      } else if (room.speech) {
        const curId = room.speech.queue[room.speech.index];
        const cur = room.players.find((p) => p.id === curId);
        if (!cur || !cur.alive) {
          this.beginCurrentSpeaker(room);
          return { ok: true };
        }
      } else if (room.phase === 'day_voting') {
        const living = room.players.filter((p) => p.alive);
        if (living.length > 0 && living.every((p) => Boolean(room.dayVotes[p.id]))) {
          this.resolveDayVoting(room);
          return { ok: true };
        }
      }
    }

    this.broadcastRoomState(room);
    return { ok: true };
  }

  public devUpdateRoomSettings(
    roomId: string,
    settings: Partial<RoomSettings>
  ): { ok: true } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'الغرفة مو موجودة.' };

    // Timers and revealRoleOnDeath can be edited anytime; roles only in lobby
    const patch: Partial<RoomSettings> = {
      timers: settings.timers,
      revealRoleOnDeath: settings.revealRoleOnDeath,
      roles: room.phase === 'lobby' ? settings.roles : undefined,
    };

    this.applyRoomSettings(room, patch);
    this.broadcastRoomState(room);
    return { ok: true };
  }

  public devEndGame(roomId: string): { ok: true } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'الغرفة مو موجودة.' };
    if (room.phase === 'lobby') {
      return { ok: false, error: 'اللعبة أصلاً بعدهي بصالة الانتظار.' };
    }

    this.finishGame(room, 'cancelled', 'تم إنهاء اللعبة من لوحة المطوّر.');
    return { ok: true };
  }
}
