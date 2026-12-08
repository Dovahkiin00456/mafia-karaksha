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
  VoteResultSummary,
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
  manualRoles: false,
  publicVoting: false,
  hostPlays: true,
};

/** Largest mafia count that still leaves the town side bigger (mafia < town). */
export function maxMafiaFor(participants: number): number {
  return Math.max(0, Math.floor((participants - 1) / 2));
}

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

type NightActionPayload = {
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
};

const ALL_ROLE_IDS: RoleId[] = [
  'mafia_boss',
  'mafia_silencer',
  'mafia_normal',
  'doctor',
  'sniper',
  'mayor',
  'good_boy',
  'detective',
  'citizen',
];

const BOT_FIRST_NAMES = ['علي','حسين','مصطفى','زينب','فاطمة','سارة','عمر','يوسف','كرار','حيدر','نور','رنا','مريم','أحمد','محمد','هدى','ليث','سجاد','ضياء','بتول'];
const BOT_LAST_NAMES = ['البغدادي','البصري','الموصلي','الكربلائي','النجفي','الكركوكي','الأنباري','الديواني','السماوي','العمارتي','الحلي','الناصري'];
const BOT_DISCUSSION_LINES = [
  'أني بريء والله، لا تتسرعون.',
  'أشك بـ {name}.. تصرفاته مو طبيعية.',
  'خلونا نركز، المافيا بينّا.',
  '{name} قليل يحچي، هذا شي مريب.',
  'ما عندي دليل على أحد هسة، بس راح أراقب.',
  'لا تصوتون عشوائي، فكروا زين.',
];
const BOT_DEFENSE_LINES = [
  'والله أني بريء، لا تغلطون!',
  'اسمعوني رجاءً، أني مواطن عادي.',
  'إذا طردتوني تفرحون المافيا.',
];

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
          isBot: p.isBot,
          isSpectator: p.isSpectator,
        })),
        devAssignments: { ...room.devAssignments },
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
    this.scheduleBots(room);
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
        isBot: p.isBot,
        isSpectator: p.isSpectator,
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
        isSpectator: viewer.isSpectator,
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
      isFinalVote: room.isFinalVote,
      manualAssignments:
        viewer.isHost && room.phase === 'lobby' && room.settings.manualRoles
          ? { ...room.manualAssignments }
          : null,
      publicVotes:
        room.settings.publicVoting && room.phase === 'day_voting' ? { ...room.dayVotes } : null,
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
      // Includes self: allowed as a silence target, but never as a kill target
      const candidates = aliveAtStart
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
      // The silencer may silence anyone, including themselves or another mafia member
      const candidates = aliveAtStart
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
      isBot: false,
      isSpectator: false,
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
      isFinalVote: false,
      manualAssignments: {},
      devAssignments: {},
      defendedIds: [],
      botTimer: null,
      botSpeechKey: null,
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
      isBot: false,
      isSpectator: false,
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
      if (!room.players.some((p) => !p.isBot)) {
        this.clearRoomTimer(room);
        this.clearBotTimer(room);
        this.rooms.delete(room.id);
        this.broadcastPublicRooms();
        this.broadcastDevSnapshot();
        return;
      }
      if (leaving.isHost) {
        const nextHost =
          room.players.find((p) => p.connected && !p.isBot) || room.players.find((p) => !p.isBot);
        if (nextHost) nextHost.isHost = true;
      }
    } else {
      leaving.connected = false;
      leaving.socketId = null;
      if (leaving.isHost) {
        const nextHost = room.players.find(
          (p) => p.connected && !p.isBot && p.id !== leaving.id
        );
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

    if (typeof newSettings.manualRoles === 'boolean') {
      room.settings.manualRoles = newSettings.manualRoles;
    }

    if (typeof newSettings.publicVoting === 'boolean') {
      room.settings.publicVoting = newSettings.publicVoting;
    }

    if (typeof newSettings.hostPlays === 'boolean') {
      room.settings.hostPlays = newSettings.hostPlays;
      if (!newSettings.hostPlays) {
        // An admin-only host can't hold a role
        for (const p of room.players) if (p.isHost) delete room.manualAssignments[p.id];
      }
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

    // Who actually plays this game? (admin-only host sits out)
    const participants = room.players.filter((p) => room.settings.hostPlays || !p.isHost);
    const totalPlayers = participants.length;
    if (totalPlayers < 5) {
      return {
        ok: false,
        error: room.settings.hostPlays
          ? `لازم يكونون 5 لاعبين على الأقل حتى تبدي اللعبة (الموجودين هسة ${totalPlayers}).`
          : `لازم يكونون 5 لاعبين على الأقل غير المضيف المشرف (الموجودين هسة ${totalPlayers}).`,
      };
    }
    const maxMafia = maxMafiaFor(totalPlayers);

    const rc = room.settings.roles;
    const totalMafia = rc.mafia_boss + rc.mafia_silencer + rc.mafia_normal;
    const totalSpecialTown = rc.doctor + rc.sniper + rc.mayor + rc.good_boy + rc.detective;
    const totalAssigned = totalMafia + totalSpecialTown;

    // Fixed picks: host's manual picks (if enabled), then developer picks override them.
    const participantIds = new Set(participants.map((p) => p.id));
    const fixed = new Map<string, RoleId>();
    if (room.settings.manualRoles) {
      for (const [pid, r] of Object.entries(room.manualAssignments)) {
        if (participantIds.has(pid) && ALL_ROLE_IDS.includes(r)) fixed.set(pid, r);
      }
    }
    for (const [pid, r] of Object.entries(room.devAssignments)) {
      if (participantIds.has(pid) && ALL_ROLE_IDS.includes(r)) fixed.set(pid, r);
    }

    const fixedMafia = [...fixed.values()].filter((r) => isMafiaRole(r)).length;
    if (fixedMafia > maxMafia) {
      return {
        ok: false,
        error: `عيّنت ${fixedMafia} مافيا، والحد الأقصى المسموح لـ ${totalPlayers} لاعبين هو ${maxMafia} مافيا. قلّل المافيا حتى تبدي اللعبة.`,
      };
    }

    if (fixed.size === 0) {
      if (totalMafia < 1) {
        return { ok: false, error: 'لازم تخلي واحد مافيا على الأقل.' };
      }
      if (totalAssigned > totalPlayers) {
        return {
          ok: false,
          error: `مجموع الشخصيات المختارة (${totalAssigned}) أكثر من عدد اللاعبين (${totalPlayers}).`,
        };
      }
      if (totalMafia > maxMafia) {
        return {
          ok: false,
          error: `اخترت ${totalMafia} مافيا، والحد الأقصى المسموح لـ ${totalPlayers} لاعبين هو ${maxMafia} مافيا.`,
        };
      }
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

    let shuffledDeck: RoleId[];
    if (fixed.size > 0) {
      // Fixed picks stay; everyone else gets random roles from what's left of the deck,
      // never pushing the mafia total over the allowed maximum.
      const pool = [...deck];
      for (const r of fixed.values()) {
        const at = pool.indexOf(r);
        if (at >= 0) pool.splice(at, 1);
      }
      const unassignedCount = totalPlayers - fixed.size;
      let mafiaRoom = maxMafia - fixedMafia;
      const picked: RoleId[] = [];
      for (const r of shuffleArray(pool)) {
        if (picked.length >= unassignedCount) break;
        if (isMafiaRole(r)) {
          if (mafiaRoom <= 0) continue;
          mafiaRoom -= 1;
        }
        picked.push(r);
      }
      while (picked.length < unassignedCount) picked.push('citizen');
      const randomPool = shuffleArray(picked);
      shuffledDeck = participants.map((pl) => fixed.get(pl.id) ?? (randomPool.pop() as RoleId));

      const mafiaCount = shuffledDeck.filter((r) => isMafiaRole(r)).length;
      if (mafiaCount < 1) {
        return { ok: false, error: 'التوزيع اليدوي: لازم يكون بالأقل لاعب واحد مافيا.' };
      }
      if (mafiaCount > maxMafia) {
        return {
          ok: false,
          error: `التوزيع فيه ${mafiaCount} مافيا، والحد الأقصى المسموح لـ ${totalPlayers} لاعبين هو ${maxMafia}.`,
        };
      }
    } else {
      shuffledDeck = shuffleArray(deck);
    }
    room.manualAssignments = {};
    room.devAssignments = {}; // developer picks are consumed by this game
    for (const p of room.players) {
      p.deathReason = null;
      p.sniperBullets = 0;
      p.doctorLastSelfSaveRound = null;
      p.mayorRevealed = false;
      if (!participantIds.has(p.id)) {
        // Admin-only host: watches and runs the room, no role, no actions, no votes
        p.isSpectator = true;
        p.role = null;
        p.alive = false;
      }
    }
    participants.forEach((p, idx) => {
      const assigned = shuffledDeck[idx];
      p.isSpectator = false;
      p.role = assigned;
      p.alive = true;
      p.sniperBullets = assigned === 'sniper' ? 1 : 0;
    });

    room.round = 0;
    room.silencedPlayerId = null;
    room.readyToVoteIds = [];
    room.speech = null;
    room.finalCandidateIds = null;
    room.defendedIds = [];
    room.isFinalVote = false;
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
    room.manualAssignments = {};
    this.clearBotTimer(room);
    room.round = 0;
    room.phaseEndsAt = null;
    room.silencedPlayerId = null;
    room.readyToVoteIds = [];
    room.speech = null;
    room.finalCandidateIds = null;
    room.defendedIds = [];
    room.isFinalVote = false;
    room.dayVotes = {};
    room.nightState = null;
    room.lastMorning = null;
    room.lastVoteResult = null;
    room.gameOver = null;
    room.chatMessages = [];
    for (const p of room.players) {
      p.alive = true;
      p.isSpectator = false;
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
    room.isFinalVote = false;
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
    payload: NightActionPayload
  ): { ok: true } | { ok: false; error: string } {
    const ctx = this.getSocketContext(socket);
    if (!ctx) return { ok: false, error: 'أنت مو داخل غرفة.' };
    return this.applyNightAction(ctx.room, ctx.player, payload);
  }

  private applyNightAction(
    room: Room,
    player: Player,
    payload: NightActionPayload
  ): { ok: true } | { ok: false; error: string } {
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
        if (!aliveSet.has(payload.silenceTargetId)) {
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
        if (!aliveSet.has(payload.targetId)) {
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
    room.isFinalVote = false;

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
    room.defendedIds = [];
    room.isFinalVote = false;
    room.dayVotes = {};
    const durationMs = room.settings.timers.votingTime * 1000;
    room.phaseEndsAt = Date.now() + durationMs;

    this.pushSystemMessage(room, room.settings.publicVoting
        ? 'انتهى النقاش! هسة وقت التصويت العلني، الكل يشوف مين صوّت لمن.'
        : 'انتهى النقاش! هسة وقت التصويت السري من موبايلاتكم.');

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
    return this.applyDayVote(ctx.room, ctx.player, targetId);
  }

  private applyDayVote(
    room: Room,
    player: Player,
    targetId: string
  ): { ok: true } | { ok: false; error: string } {
    if (room.phase !== 'day_voting') {
      return { ok: false, error: 'هسة مو وقت التصويت.' };
    }
    if (player.isSpectator) {
      return { ok: false, error: 'أنت المشرف بهاي الجولة، ما تصوّت.' };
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

  private startDefense(room: Room, accusedIds: string[], afterFinalVote = false): void {
    this.clearRoomTimer(room);
    room.phase = 'day_defense';
    room.finalCandidateIds = accusedIds;
    for (const id of accusedIds) {
      if (!room.defendedIds.includes(id)) room.defendedIds.push(id);
    }
    const names = accusedIds
      .map((id) => room.players.find((p) => p.id === id)?.name)
      .filter(Boolean)
      .join('، ');
    this.pushSystemMessage(
      room,
      afterFinalVote
        ? `التصويت النهائي طلع على (${names}) وهو بعده ما برر! هسة ياخذ دوره يبرر، وبعدها تصويت نهائي جديد.`
        : `انتهى التصويت الأول! اللي جابوا أعلى الأصوات يبررون: ${names}. وبعدها التصويت النهائي على الكل.`
    );
    this.startSpeech(room, 'defense', accusedIds);
  }

  private startFinalVoting(room: Room): void {
    this.clearRoomTimer(room);
    room.phase = 'day_voting';
    room.speech = null;
    room.isFinalVote = true;
    room.dayVotes = {};
    const durationMs = room.settings.timers.votingTime * 1000;
    room.phaseEndsAt = Date.now() + durationMs;

    this.pushSystemMessage(
      room,
      'انتهت التبريرات! هسة التصويت النهائي على أي واحد حي. إذا طلع على واحد ما برر، يبرر هو أول وبعدها يصير تصويت نهائي جديد.'
    );

    room.timerHandle = setTimeout(() => {
      this.resolveDayVoting(room);
    }, durationMs);

    this.broadcastRoomState(room);
  }

  private resolveDayVoting(room: Room): void {
    this.clearRoomTimer(room);

    // Skip (سكب) majority: if most of the votes cast are skip, the whole round is skipped
    let skipWeight = 0;
    let totalWeight = 0;
    for (const voter of room.players) {
      if (!voter.alive) continue;
      const choice = room.dayVotes[voter.id];
      if (!choice) continue;
      const w = voter.role === 'mayor' && voter.mayorRevealed ? 3 : 1;
      totalWeight += w;
      if (choice === 'skip') skipWeight += w;
    }
    const skipMajority = totalWeight > 0 && skipWeight * 2 > totalWeight;

    // First vote: only the player(s) with the highest vote count defend themselves
    if (!room.isFinalVote && !skipMajority) {
      const firstCounts: Record<string, number> = {};
      for (const voter of room.players) {
        if (!voter.alive) continue;
        const choice = room.dayVotes[voter.id];
        if (!choice || choice === 'skip') continue;
        const t = room.players.find((p) => p.id === choice && p.alive);
        if (!t) continue;
        const weight = voter.role === 'mayor' && voter.mayorRevealed ? 3 : 1;
        firstCounts[t.id] = (firstCounts[t.id] || 0) + weight;
      }
      const topCount = Math.max(0, ...Object.values(firstCounts));
      if (topCount > 0) {
        const accused = Object.keys(firstCounts).filter((id) => firstCounts[id] === topCount);
        this.startDefense(room, accused);
        return;
      }
    }

    const wasFinalVote = room.isFinalVote;
    room.finalCandidateIds = null;
    room.isFinalVote = false;
    const counts: Record<string, number> = {};
    let skipVotes = 0;
    const votesList: VoteResultSummary['votes'] = [];

    for (const voter of room.players) {
      if (!voter.alive) continue;
      const choice = room.dayVotes[voter.id];
      if (!choice) continue;
      const weight = voter.role === 'mayor' && voter.mayorRevealed ? 3 : 1;
      if (room.settings.publicVoting) {
        const tgt = choice === 'skip' ? null : room.players.find((p) => p.id === choice) || null;
        votesList.push({
          voterId: voter.id,
          voterName: voter.name,
          targetId: tgt ? tgt.id : null,
          targetName: tgt ? tgt.name : null,
          weight,
        });
      }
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

    if (skipMajority) {
      isTie = false;
    } else if (tally.length > 0) {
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

    // Final vote landed on someone who never defended today: they defend first, then a new final vote.
    // Each player defends at most once per day, so this always ends.
    if (
      wasFinalVote &&
      eliminatedPlayer &&
      eliminatedPlayer.alive &&
      !room.defendedIds.includes(eliminatedPlayer.id)
    ) {
      this.startDefense(room, [eliminatedPlayer.id], true);
      return;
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
      this.pushSystemMessage(room, skipMajority
          ? 'تم تسكيب الجولة! أغلب المصوتين سكبوا (Skip) وما أحد طلع اليوم.'
          : 'صار تعادل بالأصوات.. ما أحد طلع اليوم!');
    }

    room.lastVoteResult = {
      round: room.round,
      eliminatedPlayerId: eliminatedPlayer ? eliminatedPlayer.id : null,
      eliminatedPlayerName: eliminatedPlayer ? eliminatedPlayer.name : null,
      revealedRole,
      isTie,
      roundSkipped: skipMajority,
      tally,
      skipVotes,
      votes: votesList,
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
      players: room.players.filter((p) => !p.isSpectator).map((p) => ({
        id: p.id,
        name: p.name,
        avatarId: p.avatarId,
        role: p.role || 'citizen',
        alive: p.alive,
        deathReason: p.deathReason,
      })),
    };
    this.pushSystemMessage(room, reason);

    if ((winner === 'town' || winner === 'mafia') && !room.players.some((p) => p.isBot)) {
      try {
        recordCompletedMatch({
          matchId: crypto.randomUUID(),
          roomCode: room.code,
          roomName: room.name,
          winner,
          rounds: room.round,
          reason,
          finishedAt: Date.now(),
          participants: room.players.filter((p) => !p.isSpectator).map((p) => {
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

  public assignManualRole(
    socket: Socket,
    payload: { playerId?: string; role?: RoleId | null; clear?: boolean }
  ): { ok: true } | { ok: false; error: string } {
    const ctx = this.getSocketContext(socket);
    if (!ctx) return { ok: false, error: 'أنت مو داخل غرفة.' };
    const { room, player } = ctx;
    if (!player.isHost) return { ok: false, error: 'بس المضيف يكدر يوزّع الشخصيات.' };
    if (room.phase !== 'lobby') return { ok: false, error: 'التوزيع اليدوي بصالة الانتظار بس.' };
    if (!room.settings.manualRoles) {
      return { ok: false, error: 'فعّل خيار اختيار الشخصيات أولاً.' };
    }

    if (payload.clear) {
      room.manualAssignments = {};
    } else {
      const target = room.players.find((p) => p.id === payload.playerId);
      if (!target) return { ok: false, error: 'اللاعب مو موجود.' };
      if (target.isHost && !room.settings.hostPlays && payload.role) {
        return { ok: false, error: 'المضيف مشرف بس هاي الجولة، ما ياخذ شخصية.' };
      }
      if (payload.role === null || payload.role === undefined) {
        delete room.manualAssignments[target.id];
      } else if (ALL_ROLE_IDS.includes(payload.role)) {
        room.manualAssignments[target.id] = payload.role;
      } else {
        return { ok: false, error: 'شخصية غير صالحة.' };
      }
    }
    this.broadcastRoomState(room);
    return { ok: true };
  }

  // ---------------- Bots ----------------
  private clearBotTimer(room: Room): void {
    if (room.botTimer) {
      clearTimeout(room.botTimer);
      room.botTimer = null;
    }
  }

  private pickRandom<T>(items: T[]): T | null {
    return items.length > 0 ? items[crypto.randomInt(items.length)] : null;
  }

  private scheduleBots(room: Room): void {
    if (room.botTimer) return;
    if (!room.players.some((p) => p.isBot && p.alive)) return;
    if (
      room.phase !== 'night' &&
      room.phase !== 'day_discussion' &&
      room.phase !== 'day_defense' &&
      room.phase !== 'day_voting'
    ) {
      return;
    }

    let delay = 1500 + crypto.randomInt(3000);
    if (room.phase === 'night' && room.nightState) {
      // Bots act somewhere in the middle of the step so a fast step doesn't reveal that a bot holds the role
      const remaining = Math.max(0, room.nightState.stepEndsAt - Date.now());
      delay = Math.max(1500, Math.round(remaining * (0.3 + Math.random() * 0.4)));
    }

    room.botTimer = setTimeout(() => {
      room.botTimer = null;
      if (this.rooms.get(room.id) !== room) return;
      try {
        this.runBots(room);
      } catch (err) {
        console.error('Bot error:', err);
      }
    }, delay);
  }

  private runBots(room: Room): void {
    const bots = room.players.filter((p) => p.isBot && p.alive);
    if (bots.length === 0) return;

    if (room.phase === 'night' && room.nightState) {
      const ns = room.nightState;
      const step = ns.steps[ns.currentStepIndex];
      if (!step) return;
      for (const bot of bots.filter((b) => this.isActorForStep(room, b, step))) {
        if (this.botNightAction(room, bot, step)) return; // one action per tick
      }
      return;
    }

    if (room.speech && (room.phase === 'day_discussion' || room.phase === 'day_defense')) {
      const sp = room.speech;
      const curId = sp.queue[sp.index];
      const bot = bots.find((b) => b.id === curId);
      if (!bot) return;
      const key = `${room.phase}:${room.round}:${sp.index}`;
      if (room.botSpeechKey !== key) {
        room.botSpeechKey = key;
        const others = room.players.filter((p) => p.alive && p.id !== bot.id);
        const line =
          this.pickRandom(room.phase === 'day_defense' ? BOT_DEFENSE_LINES : BOT_DISCUSSION_LINES) ||
          '';
        const target = this.pickRandom(others);
        room.chatMessages.push({
          id: crypto.randomUUID(),
          playerId: bot.id,
          playerName: bot.name,
          text: line.replace('{name}', target ? target.name : 'أحد'),
          isSystem: false,
          timestamp: Date.now(),
        });
        if (room.chatMessages.length > 120) room.chatMessages = room.chatMessages.slice(-80);
        this.broadcastRoomState(room);
        return;
      }
      this.advanceSpeaker(room, curId);
      return;
    }

    if (room.phase === 'day_voting') {
      const pending = bots.filter((b) => !room.dayVotes[b.id]);
      const bot = this.pickRandom(pending);
      if (!bot) return;
      this.applyDayVote(room, bot, this.botVoteChoice(room, bot));
    }
  }

  private botVoteChoice(room: Room, bot: Player): string {
    const alive = room.players.filter((p) => p.alive && p.id !== bot.id);
    const candidates = isMafiaRole(bot.role) ? alive.filter((p) => !isMafiaRole(p.role)) : alive;
    if (candidates.length === 0 || crypto.randomInt(100) < 12) return 'skip';
    // Sometimes follow whoever is currently leading (only possible to see in public voting)
    if (room.settings.publicVoting && crypto.randomInt(100) < 40) {
      const counts: Record<string, number> = {};
      for (const [vid, choice] of Object.entries(room.dayVotes)) {
        if (vid === bot.id || choice === 'skip') continue;
        counts[choice] = (counts[choice] || 0) + 1;
      }
      const leader = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      if (leader && candidates.some((c) => c.id === leader[0])) return leader[0];
    }
    return (this.pickRandom(candidates) as Player).id;
  }

  private botNightAction(room: Room, bot: Player, step: NightStepType): boolean {
    const ns = room.nightState;
    if (!ns) return false;
    const aliveAtStart = room.players.filter((p) => ns.aliveAtStartIds.includes(p.id));
    const others = aliveAtStart.filter((p) => p.id !== bot.id);
    const nonMafia = others.filter((p) => !isMafiaRole(p.role));

    switch (step) {
      case 'lone_mafia': {
        if (ns.mafiaKillSubmitted && ns.silencerSubmitted) return false;
        const kill = this.pickRandom(nonMafia);
        const silence = crypto.randomInt(100) < 40 ? this.pickRandom(aliveAtStart) : null;
        return this.applyNightAction(room, bot, {
          action: 'lone_mafia',
          targetId: kill ? kill.id : null,
          silenceTargetId: silence ? silence.id : null,
        }).ok;
      }
      case 'silencer': {
        if (ns.silencerSubmitted) return false;
        const target = crypto.randomInt(100) < 55 ? this.pickRandom(aliveAtStart) : null;
        return this.applyNightAction(room, bot, {
          action: 'silencer',
          targetId: target ? target.id : null,
        }).ok;
      }
      case 'mafia_kill': {
        if (ns.mafiaKillSubmitted || ns.mafiaVotes[bot.id]) return false;
        const tally: Record<string, number> = {};
        for (const t of Object.values(ns.mafiaVotes)) tally[t] = (tally[t] || 0) + 1;
        const leader = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
        const target =
          leader && nonMafia.some((p) => p.id === leader[0])
            ? { id: leader[0] }
            : this.pickRandom(nonMafia);
        if (!target) return false;
        return this.applyNightAction(room, bot, { action: 'mafia_kill', targetId: target.id }).ok;
      }
      case 'doctor': {
        if (ns.doctorSubmittedIds.includes(bot.id)) return false;
        const canSelf = bot.doctorLastSelfSaveRound !== ns.round - 1;
        const target = this.pickRandom(canSelf ? aliveAtStart : others);
        if (!target) return false;
        return this.applyNightAction(room, bot, { action: 'doctor', targetId: target.id }).ok;
      }
      case 'sniper': {
        if (ns.sniperSubmittedIds.includes(bot.id)) return false;
        const target = crypto.randomInt(100) < 35 ? this.pickRandom(others) : null;
        return this.applyNightAction(room, bot, {
          action: 'sniper',
          targetId: target ? target.id : null,
        }).ok;
      }
      case 'detective': {
        if (ns.detectiveSubmittedIds.includes(bot.id)) {
          return this.applyNightAction(room, bot, { action: 'detective_ack' }).ok;
        }
        const target = this.pickRandom(others);
        if (!target) return false;
        return this.applyNightAction(room, bot, { action: 'detective', targetId: target.id }).ok;
      }
      default:
        return false;
    }
  }

  private generateBotName(room: Room): string {
    const used = new Set(room.players.map((p) => p.name.toLowerCase()));
    for (let i = 0; i < 300; i++) {
      const name = `${this.pickRandom(BOT_FIRST_NAMES)} ${this.pickRandom(BOT_LAST_NAMES)}`;
      if (!used.has(name.toLowerCase())) return name;
    }
    return `بوت ${crypto.randomInt(10000)}`;
  }

  public devAddBots(
    roomId: string,
    opts: { count?: number; fillTo?: number }
  ): { ok: true; added: number } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'الغرفة مو موجودة.' };
    if (room.phase !== 'lobby') {
      return { ok: false, error: 'البوتات تنضاف بصالة الانتظار بس.' };
    }

    const MAX_PLAYERS = 30;
    let toAdd = 0;
    if (typeof opts.fillTo === 'number' && Number.isFinite(opts.fillTo)) {
      toAdd = Math.round(opts.fillTo) - room.players.length;
    } else if (typeof opts.count === 'number' && Number.isFinite(opts.count)) {
      toAdd = Math.round(opts.count);
    }
    toAdd = Math.max(0, Math.min(toAdd, MAX_PLAYERS - room.players.length));
    if (toAdd <= 0) {
      return { ok: false, error: `ماكو شي ينضاف (العدد كافي أو وصلت الحد الأعلى ${MAX_PLAYERS}).` };
    }

    for (let i = 0; i < toAdd; i++) {
      room.players.push({
        id: crypto.randomUUID(),
        name: this.generateBotName(room),
        avatarId: crypto.randomInt(AVATAR_COUNT),
        reconnectToken: crypto.randomBytes(24).toString('hex'),
        socketId: null,
        connected: true,
        isHost: false,
        alive: true,
        role: null,
        deathReason: null,
        sniperBullets: 0,
        doctorLastSelfSaveRound: null,
        mayorRevealed: false,
        joinedAt: Date.now(),
        isBot: true,
        isSpectator: false,
      });
    }
    this.broadcastRoomState(room);
    return { ok: true, added: toAdd };
  }

  public devRemoveBots(roomId: string): { ok: true; removed: number } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'الغرفة مو موجودة.' };
    if (room.phase !== 'lobby' && room.phase !== 'game_over') {
      return { ok: false, error: 'حذف البوتات بصالة الانتظار أو بعد انتهاء اللعبة بس.' };
    }
    const before = room.players.length;
    room.players = room.players.filter((p) => !p.isBot);
    for (const id of Object.keys(room.manualAssignments)) {
      if (!room.players.some((p) => p.id === id)) delete room.manualAssignments[id];
    }
    this.broadcastRoomState(room);
    return { ok: true, removed: before - room.players.length };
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
    this.clearBotTimer(room);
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
      if (!room.players.some((p) => !p.isBot)) {
        this.clearRoomTimer(room);
        this.clearBotTimer(room);
        this.rooms.delete(room.id);
        this.broadcastPublicRooms();
        this.broadcastDevSnapshot();
        return { ok: true };
      }
      if (kicked.isHost) {
        const nextHost =
          room.players.find((p) => p.connected && !p.isBot) || room.players.find((p) => !p.isBot);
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
        const nextHost =
          room.players.find((p) => p.connected && !p.isBot) || room.players.find((p) => !p.isBot);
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
      publicVoting: settings.publicVoting,
      roles: room.phase === 'lobby' ? settings.roles : undefined,
    };

    this.applyRoomSettings(room, patch);
    this.broadcastRoomState(room);
    return { ok: true };
  }

  /**
   * Developer forces a specific role on a player.
   * Lobby: applied when the game starts. Game in progress: queued for the NEXT game,
   * the current game is not touched.
   */
  public devAssignRole(
    roomId: string,
    playerId: string,
    role: RoleId | null
  ): { ok: true; queued: boolean } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'الغرفة مو موجودة.' };
    const target = room.players.find((p) => p.id === playerId);
    if (!target) return { ok: false, error: 'اللاعب مو موجود.' };
    if (role !== null && !ALL_ROLE_IDS.includes(role)) {
      return { ok: false, error: 'شخصية غير صالحة.' };
    }
    if (role && target.isHost && !room.settings.hostPlays) {
      return { ok: false, error: 'المضيف مضبوط كمشرف بس، ما ياخذ شخصية.' };
    }
    if (role === null) delete room.devAssignments[target.id];
    else room.devAssignments[target.id] = role;
    this.broadcastDevSnapshot();
    return { ok: true, queued: room.phase !== 'lobby' };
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
