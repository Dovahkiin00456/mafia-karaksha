import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import type { DeathReason, RoleId } from './types.js';

const DEFAULT_DB_DIR = path.resolve(process.cwd(), 'data');
const configuredPath = process.env.SQLITE_DB_PATH?.trim();
const DB_PATH = configuredPath
  ? path.resolve(process.cwd(), configuredPath)
  : path.join(DEFAULT_DB_DIR, 'karaksha.sqlite');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    room_name TEXT NOT NULL,
    winner TEXT NOT NULL CHECK (winner IN ('town', 'mafia')),
    rounds INTEGER NOT NULL,
    player_count INTEGER NOT NULL,
    reason TEXT NOT NULL,
    finished_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS match_players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    player_name TEXT NOT NULL,
    player_name_norm TEXT NOT NULL,
    avatar_id INTEGER NOT NULL,
    role TEXT NOT NULL,
    faction TEXT NOT NULL CHECK (faction IN ('town', 'mafia')),
    won INTEGER NOT NULL CHECK (won IN (0, 1)),
    survived INTEGER NOT NULL CHECK (survived IN (0, 1)),
    death_reason TEXT,
    is_host INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_match_players_norm ON match_players(player_name_norm);
  CREATE INDEX IF NOT EXISTS idx_matches_finished ON matches(finished_at DESC);
`);

export interface MatchParticipantInput {
  playerName: string;
  avatarId: number;
  role: RoleId;
  faction: 'town' | 'mafia';
  won: boolean;
  survived: boolean;
  deathReason: DeathReason | null;
  isHost: boolean;
}

export interface RecordMatchInput {
  matchId: string;
  roomCode: string;
  roomName: string;
  winner: 'town' | 'mafia';
  rounds: number;
  reason: string;
  finishedAt: number;
  participants: MatchParticipantInput[];
}

export interface LeaderboardEntry {
  playerName: string;
  avatarId: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  winRate: number;
  mafiaWins: number;
  townWins: number;
  survivedGames: number;
  lastPlayedAt: number;
}

export interface RecentMatchEntry {
  id: string;
  roomCode: string;
  roomName: string;
  winner: 'town' | 'mafia';
  rounds: number;
  playerCount: number;
  reason: string;
  finishedAt: number;
}

export interface PlayerRoleStat {
  role: RoleId;
  games: number;
  wins: number;
  survived: number;
}

export interface PlayerMatchHistoryItem {
  matchId: string;
  roomName: string;
  roomCode: string;
  winner: 'town' | 'mafia';
  rounds: number;
  playerCount: number;
  role: RoleId;
  faction: 'town' | 'mafia';
  won: boolean;
  survived: boolean;
  deathReason: DeathReason | null;
  finishedAt: number;
}

export interface PlayerProfileData {
  playerName: string;
  avatarId: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  winRate: number;
  survivedGames: number;
  mafiaGames: number;
  mafiaWins: number;
  townGames: number;
  townWins: number;
  hostGames: number;
  lastPlayedAt: number;
  roleStats: PlayerRoleStat[];
  recentMatches: PlayerMatchHistoryItem[];
}

export function normalizePlayerName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

const insertMatchStmt = db.prepare(`
  INSERT OR IGNORE INTO matches (id, room_code, room_name, winner, rounds, player_count, reason, finished_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);

const insertParticipantStmt = db.prepare(`
  INSERT INTO match_players (
    match_id, player_name, player_name_norm, avatar_id, role, faction,
    won, survived, death_reason, is_host, created_at
  )
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const saveMatchTx = db.transaction((input: RecordMatchInput) => {
  const info = insertMatchStmt.run(
    input.matchId,
    input.roomCode,
    input.roomName,
    input.winner,
    input.rounds,
    input.participants.length,
    input.reason,
    input.finishedAt
  );
  if (info.changes === 0) return;

  for (const p of input.participants) {
    insertParticipantStmt.run(
      input.matchId,
      p.playerName,
      normalizePlayerName(p.playerName),
      p.avatarId,
      p.role,
      p.faction,
      p.won ? 1 : 0,
      p.survived ? 1 : 0,
      p.deathReason,
      p.isHost ? 1 : 0,
      input.finishedAt
    );
  }
});

export function recordCompletedMatch(input: RecordMatchInput): void {
  saveMatchTx(input);
}

const leaderboardStmt = db.prepare(`
  SELECT
    (SELECT mp2.player_name FROM match_players mp2 WHERE mp2.player_name_norm = mp.player_name_norm ORDER BY mp2.created_at DESC, mp2.id DESC LIMIT 1) AS playerName,
    (SELECT mp2.avatar_id FROM match_players mp2 WHERE mp2.player_name_norm = mp.player_name_norm ORDER BY mp2.created_at DESC, mp2.id DESC LIMIT 1) AS avatarId,
    COUNT(*) AS gamesPlayed,
    SUM(mp.won) AS wins,
    SUM(CASE WHEN mp.won = 0 THEN 1 ELSE 0 END) AS losses,
    ROUND(SUM(mp.won) * 100.0 / COUNT(*), 1) AS winRate,
    SUM(CASE WHEN mp.faction = 'mafia' AND mp.won = 1 THEN 1 ELSE 0 END) AS mafiaWins,
    SUM(CASE WHEN mp.faction = 'town' AND mp.won = 1 THEN 1 ELSE 0 END) AS townWins,
    SUM(mp.survived) AS survivedGames,
    MAX(mp.created_at) AS lastPlayedAt
  FROM match_players mp
  GROUP BY mp.player_name_norm
  ORDER BY wins DESC, winRate DESC, gamesPlayed DESC, lastPlayedAt DESC
  LIMIT ?
`);

export function getLeaderboard(limit = 50): LeaderboardEntry[] {
  const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
  return leaderboardStmt.all(safeLimit) as LeaderboardEntry[];
}

const recentMatchesStmt = db.prepare(`
  SELECT
    id,
    room_code AS roomCode,
    room_name AS roomName,
    winner,
    rounds,
    player_count AS playerCount,
    reason,
    finished_at AS finishedAt
  FROM matches
  ORDER BY finished_at DESC
  LIMIT ?
`);

export function getRecentMatches(limit = 15): RecentMatchEntry[] {
  const safeLimit = Math.max(1, Math.min(50, Math.round(limit)));
  return recentMatchesStmt.all(safeLimit) as RecentMatchEntry[];
}

const profileSummaryStmt = db.prepare(`
  SELECT
    (SELECT mp2.player_name FROM match_players mp2 WHERE mp2.player_name_norm = mp.player_name_norm ORDER BY mp2.created_at DESC, mp2.id DESC LIMIT 1) AS playerName,
    (SELECT mp2.avatar_id FROM match_players mp2 WHERE mp2.player_name_norm = mp.player_name_norm ORDER BY mp2.created_at DESC, mp2.id DESC LIMIT 1) AS avatarId,
    COUNT(*) AS gamesPlayed,
    SUM(mp.won) AS wins,
    SUM(CASE WHEN mp.won = 0 THEN 1 ELSE 0 END) AS losses,
    ROUND(SUM(mp.won) * 100.0 / COUNT(*), 1) AS winRate,
    SUM(mp.survived) AS survivedGames,
    SUM(CASE WHEN mp.faction = 'mafia' THEN 1 ELSE 0 END) AS mafiaGames,
    SUM(CASE WHEN mp.faction = 'mafia' AND mp.won = 1 THEN 1 ELSE 0 END) AS mafiaWins,
    SUM(CASE WHEN mp.faction = 'town' THEN 1 ELSE 0 END) AS townGames,
    SUM(CASE WHEN mp.faction = 'town' AND mp.won = 1 THEN 1 ELSE 0 END) AS townWins,
    SUM(mp.is_host) AS hostGames,
    MAX(mp.created_at) AS lastPlayedAt
  FROM match_players mp
  WHERE mp.player_name_norm = ?
  GROUP BY mp.player_name_norm
`);

const profileRolesStmt = db.prepare(`
  SELECT
    role,
    COUNT(*) AS games,
    SUM(won) AS wins,
    SUM(survived) AS survived
  FROM match_players
  WHERE player_name_norm = ?
  GROUP BY role
  ORDER BY games DESC, wins DESC
`);

const profileMatchesStmt = db.prepare(`
  SELECT
    m.id AS matchId,
    m.room_name AS roomName,
    m.room_code AS roomCode,
    m.winner AS winner,
    m.rounds AS rounds,
    m.player_count AS playerCount,
    mp.role AS role,
    mp.faction AS faction,
    mp.won AS won,
    mp.survived AS survived,
    mp.death_reason AS deathReason,
    m.finished_at AS finishedAt
  FROM match_players mp
  JOIN matches m ON m.id = mp.match_id
  WHERE mp.player_name_norm = ?
  ORDER BY m.finished_at DESC
  LIMIT 30
`);

export function getPlayerProfile(rawName: string): PlayerProfileData | null {
  const norm = normalizePlayerName(rawName);
  if (!norm) return null;

  const summary = profileSummaryStmt.get(norm) as
    | Omit<PlayerProfileData, 'roleStats' | 'recentMatches'>
    | undefined;
  if (!summary || !summary.gamesPlayed) return null;

  const roleStats = profileRolesStmt.all(norm) as PlayerRoleStat[];
  const rawHistory = profileMatchesStmt.all(norm) as Array<{
    matchId: string;
    roomName: string;
    roomCode: string;
    winner: 'town' | 'mafia';
    rounds: number;
    playerCount: number;
    role: RoleId;
    faction: 'town' | 'mafia';
    won: number;
    survived: number;
    deathReason: DeathReason | null;
    finishedAt: number;
  }>;

  return {
    ...summary,
    roleStats,
    recentMatches: rawHistory.map((row) => ({
      ...row,
      won: row.won === 1,
      survived: row.survived === 1,
    })),
  };
}

const searchPlayersStmt = db.prepare(`
  SELECT
    (SELECT mp2.player_name FROM match_players mp2 WHERE mp2.player_name_norm = mp.player_name_norm ORDER BY mp2.created_at DESC, mp2.id DESC LIMIT 1) AS playerName,
    (SELECT mp2.avatar_id FROM match_players mp2 WHERE mp2.player_name_norm = mp.player_name_norm ORDER BY mp2.created_at DESC, mp2.id DESC LIMIT 1) AS avatarId,
    COUNT(*) AS gamesPlayed,
    SUM(mp.won) AS wins,
    SUM(CASE WHEN mp.won = 0 THEN 1 ELSE 0 END) AS losses,
    ROUND(SUM(mp.won) * 100.0 / COUNT(*), 1) AS winRate,
    SUM(CASE WHEN mp.faction = 'mafia' AND mp.won = 1 THEN 1 ELSE 0 END) AS mafiaWins,
    SUM(CASE WHEN mp.faction = 'town' AND mp.won = 1 THEN 1 ELSE 0 END) AS townWins,
    SUM(mp.survived) AS survivedGames,
    MAX(mp.created_at) AS lastPlayedAt
  FROM match_players mp
  WHERE mp.player_name_norm LIKE ? ESCAPE '\'
  GROUP BY mp.player_name_norm
  ORDER BY wins DESC, gamesPlayed DESC
  LIMIT 20
`);

export function searchPlayers(query: string): LeaderboardEntry[] {
  const clean = normalizePlayerName(query);
  if (!clean) return getLeaderboard(20);
  const escaped = clean.replace(/[%_\\]/g, '\\$&');
  return searchPlayersStmt.all(`%${escaped}%`) as LeaderboardEntry[];
}
