export type RoleId =
  | 'mafia_boss'
  | 'mafia_normal'
  | 'mafia_silencer'
  | 'doctor'
  | 'sniper'
  | 'mayor'
  | 'good_boy'
  | 'detective'
  | 'citizen';

export type GamePhase =
  | 'lobby'
  | 'night'
  | 'morning'
  | 'day_discussion'
  | 'day_defense'
  | 'day_voting'
  | 'vote_result'
  | 'game_over';

export type NightStepType =
  | 'lone_mafia'
  | 'silencer'
  | 'mafia_kill'
  | 'doctor'
  | 'sniper'
  | 'detective';

export type DeathReason =
  | 'killed_night'
  | 'sniper_shot'
  | 'voted_out'
  | 'good_boy_drag'
  | 'kicked';

export interface RoleConfig {
  mafia_boss: number;
  mafia_silencer: number;
  mafia_normal: number;
  doctor: number;
  sniper: number;
  mayor: number;
  good_boy: number;
  detective: number;
}

export interface RoomTimers {
  nightActionTime: number; // seconds per night role turn
  discussionTime: number;  // seconds for day discussion
  votingTime: number;
  defenseTime: number; // seconds of justification for each accused player      // seconds for day voting
}

export interface RoomSettings {
  roles: RoleConfig;
  timers: RoomTimers;
  revealRoleOnDeath: boolean;
  manualRoles: boolean; // host picks specific roles for specific players (secret from others)
  publicVoting: boolean; // true = votes are visible to everyone, false = hidden (only the tally is shown)
  hostPlays: boolean; // true = host gets a role and plays; false = host is admin/moderator only (no role)
}

export interface Player {
  id: string;
  name: string;
  avatarId: number;
  reconnectToken: string;
  socketId: string | null;
  connected: boolean;
  isHost: boolean;
  alive: boolean;
  role: RoleId | null;
  deathReason: DeathReason | null;
  sniperBullets: number;
  doctorLastSelfSaveRound: number | null;
  mayorRevealed: boolean;
  joinedAt: number;
  isBot: boolean;
  isSpectator: boolean; // admin-only host during a game: no role, cannot act or vote
}

export interface ChatMessage {
  id: string;
  playerId: string | null;
  playerName: string;
  text: string;
  isSystem: boolean;
  timestamp: number;
}

export interface DeathAnnouncement {
  playerId: string;
  playerName: string;
  reason: DeathReason;
  revealedRole: RoleId | null;
  goodBoyDraggedBy?: string;
}

export interface MorningSummary {
  round: number;
  deaths: DeathAnnouncement[];
  silencedPlayerId: string | null;
  silencedPlayerName: string | null;
  goodBoyEvent: {
    goodBoyName: string;
    victimName: string;
  } | null;
}

export interface VoteResultSummary {
  round: number;
  eliminatedPlayerId: string | null;
  eliminatedPlayerName: string | null;
  revealedRole: RoleId | null;
  isTie: boolean;
  roundSkipped: boolean; // majority of voters chose skip (سكب)
  tally: Array<{
    targetId: string;
    targetName: string;
    votes: number;
  }>;
  skipVotes: number;
  // who voted for whom (only filled when publicVoting is on, otherwise empty)
  votes: Array<{
    voterId: string;
    voterName: string;
    targetId: string | null; // null = skip
    targetName: string | null;
    weight: number;
  }>;
  goodBoyEvent: {
    goodBoyName: string;
    victimName: string;
  } | null;
}

export interface NightState {
  round: number;
  steps: NightStepType[];
  currentStepIndex: number;
  stepEndsAt: number;
  aliveAtStartIds: string[];
  silencerTargetId: string | null;
  silencerSubmitted: boolean;
  mafiaVotes: Record<string, string>; // voterId -> targetId
  mafiaFinalTargetId: string | null;
  mafiaKillSubmitted: boolean;
  doctorTargets: Record<string, string>; // doctorId -> targetId
  doctorSubmittedIds: string[];
  sniperChoice: { sniperId: string; targetId: string | null } | null; // null targetId = skip
  sniperSubmittedIds: string[];
  detectiveSubmittedIds: string[];
  detectiveResults: Record<string, { targetId: string; targetName: string; isMafia: boolean }>;
}

export interface GameOverSummary {
  winner: 'town' | 'mafia' | 'cancelled';
  reason: string;
  players: Array<{
    id: string;
    name: string;
    avatarId: number;
    role: RoleId;
    alive: boolean;
    deathReason: DeathReason | null;
  }>;
}

export interface Room {
  id: string;
  code: string;
  name: string;
  isPublic: boolean;
  createdAt: number;
  phase: GamePhase;
  round: number;
  phaseEndsAt: number | null;
  settings: RoomSettings;
  players: Player[];
  silencedPlayerId: string | null;
  readyToVoteIds: string[];
  speech: { kind: 'discussion' | 'defense'; queue: string[]; index: number } | null;
  finalCandidateIds: string[] | null; // set after first vote: top-voted players who defend
  defendedIds: string[]; // everyone who already defended this day (each player defends once per day)
  manualAssignments: Record<string, RoleId>; // playerId -> role picked by host (lobby only)
  devAssignments: Record<string, RoleId>; // playerId -> role forced by developer; applied at the NEXT game start
  botTimer: ReturnType<typeof setTimeout> | null;
  botSpeechKey: string | null;
  isFinalVote: boolean; // second (final) vote where everyone alive can be chosen
  dayVotes: Record<string, string>; // voterId -> targetId | 'skip'
  chatMessages: ChatMessage[];
  nightState: NightState | null;
  lastMorning: MorningSummary | null;
  lastVoteResult: VoteResultSummary | null;
  gameOver: GameOverSummary | null;
  timerHandle: ReturnType<typeof setTimeout> | null;
}

export interface SpeakerView {
  id: string;
  name: string;
  avatarId: number;
  kind: 'discussion' | 'defense';
  position: number;
  total: number;
}

export interface SpeechQueueItem {
  id: string;
  name: string;
  done: boolean;
  current: boolean;
}

export interface PublicPlayerView {
  id: string;
  name: string;
  avatarId: number;
  connected: boolean;
  isHost: boolean;
  alive: boolean;
  revealedRole: RoleId | null; // only populated if mayorRevealed OR (dead & revealRoleOnDeath) OR game_over
  mayorRevealed: boolean;
  isSilenced: boolean;
  hasVoted: boolean;
  isReadyToVote: boolean;
  isBot: boolean;
  isSpectator: boolean;
}

export interface NightPromptView {
  step: NightStepType;
  endsAt: number;
  round: number;
  candidates: Array<{
    id: string;
    name: string;
    avatarId: number;
    isMafiaAlly?: boolean;
    disabledReason?: string;
  }>;
  canSelfSave?: boolean;
  sniperBullets?: number;
  mafiaVoteCounts?: Record<string, number>;
  myVoteTargetId?: string | null;
  mySilenceTargetId?: string | null;
  alreadySubmitted: boolean;
  detectiveResult?: {
    targetId: string;
    targetName: string;
    isMafia: boolean;
  } | null;
}

export interface ClientRoomState {
  roomId: string;
  code: string;
  name: string;
  isPublic: boolean;
  phase: GamePhase;
  round: number;
  phaseEndsAt: number | null;
  settings: RoomSettings;
  players: PublicPlayerView[];
  me: {
    id: string;
    name: string;
    avatarId: number;
    isHost: boolean;
    alive: boolean;
    role: RoleId | null;
    sniperBullets: number;
    mayorRevealed: boolean;
    isSilenced: boolean;
    isSpectator: boolean;
    mafiaAllies: Array<{ id: string; name: string }>;
  };
  silencedPlayerId: string | null;
  chatMessages: ChatMessage[];
  lastMorning: MorningSummary | null;
  lastVoteResult: VoteResultSummary | null;
  gameOver: GameOverSummary | null;
  nightPrompt: NightPromptView | null;
  votedCount: number;
  livingCount: number;
  speaker: SpeakerView | null;
  speechQueue: SpeechQueueItem[];
  finalCandidateIds: string[] | null; // players with the most votes who defend themselves
  isFinalVote: boolean; // true during the final vote (everyone can be voted for)
  manualAssignments: Record<string, RoleId> | null; // only sent to the host, in the lobby
  publicVotes: Record<string, string> | null; // voterId -> targetId | 'skip' (only when publicVoting is on)
}

export interface PublicRoomListing {
  id: string;
  code: string;
  name: string;
  hostName: string;
  playerCount: number;
  phase: GamePhase;
}

export interface DevRoomSnapshot {
  id: string;
  code: string;
  name: string;
  isPublic: boolean;
  phase: GamePhase;
  round: number;
  settings: RoomSettings;
  players: Array<{
    id: string;
    name: string;
    avatarId: number;
    connected: boolean;
    isHost: boolean;
    alive: boolean;
    role: RoleId | null;
    deathReason: DeathReason | null;
    mayorRevealed: boolean;
    sniperBullets: number;
    isSilenced: boolean;
    isBot: boolean;
    isSpectator: boolean;
  }>;
  devAssignments: Record<string, RoleId>; // queued developer role picks (applied at next game start)
}
