// Unit test of the day-vote flow: final vote on someone who never defended -> they defend first.
import { GameManager } from '../server/gameEngine';
let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', m); };
const fakeIo: any = { emit() {}, to() { return { emit() {} }; }, sockets: { sockets: new Map() } };
const gm: any = new GameManager(fakeIo);
const names = ['A', 'B', 'C', 'D', 'E', 'F'];
function makeRoom() {
  const players = names.map((n, i) => ({
    id: n, name: n, avatarId: 1, reconnectToken: '', socketId: null, connected: true, isHost: i === 0,
    alive: true, role: i === 0 ? 'mafia_normal' : 'citizen', deathReason: null, sniperBullets: 0,
    doctorLastSelfSaveRound: null, mayorRevealed: false, joinedAt: 0, isBot: false, isSpectator: false,
  }));
  const room: any = {
    id: 'r1', code: 'X', name: 't', isPublic: false, createdAt: 0, phase: 'day_discussion', round: 1,
    phaseEndsAt: null, settings: { roles: {}, timers: { nightActionTime: 10, discussionTime: 10, votingTime: 15, defenseTime: 10 },
      revealRoleOnDeath: true, manualRoles: false, publicVoting: false, hostPlays: true },
    players, silencedPlayerId: null, readyToVoteIds: [], speech: null, finalCandidateIds: null, defendedIds: [],
    manualAssignments: {}, devAssignments: {}, botTimer: null, botSpeechKey: null, isFinalVote: false, dayVotes: {},
    chatMessages: [], nightState: null, lastMorning: null, lastVoteResult: null, gameOver: null, timerHandle: null,
  };
  gm.rooms.set(room.id, room);
  return room;
}
const voteAll = (room: any, target: string) => { room.dayVotes = {}; for (const p of room.players) if (p.alive) room.dayVotes[p.id] = target; };
const finishDefense = (room: any) => { gm.finishSpeech(room); };

// Case 1: final vote on the same person who defended -> out
{
  const room = makeRoom();
  gm.startDayVoting(room); voteAll(room, 'B'); gm.resolveDayVoting(room);
  ok(room.phase === 'day_defense' && room.finalCandidateIds.join() === 'B', 'first vote -> B defends');
  finishDefense(room); ok(room.phase === 'day_voting' && room.isFinalVote, 'then final vote');
  voteAll(room, 'B'); gm.resolveDayVoting(room);
  ok(room.phase === 'vote_result' && room.lastVoteResult.eliminatedPlayerId === 'B', 'final vote on B (defended) -> B is out');
  gm.clearRoomTimer(room);
}
// Case 2: final vote on someone else -> they defend, then a new final vote
{
  const room = makeRoom();
  gm.startDayVoting(room); voteAll(room, 'B'); gm.resolveDayVoting(room); finishDefense(room);
  voteAll(room, 'C'); gm.resolveDayVoting(room);
  ok(room.phase === 'day_defense' && room.finalCandidateIds.join() === 'C', 'final vote on C (never defended) -> C defends');
  ok(room.players.find((p: any) => p.id === 'C').alive, 'C is NOT out yet');
  ok(room.chatMessages.some((m: any) => m.text.includes('تصويت نهائي جديد')), 'players are told a new final vote follows');
  finishDefense(room); ok(room.phase === 'day_voting' && room.isFinalVote, 'new final vote starts');
  voteAll(room, 'C'); gm.resolveDayVoting(room);
  ok(room.lastVoteResult?.eliminatedPlayerId === 'C', 'new final vote on C (now defended) -> C is out');
  gm.clearRoomTimer(room);
}
// Case 3: new final vote goes back to B -> B out (already defended)
{
  const room = makeRoom();
  gm.startDayVoting(room); voteAll(room, 'B'); gm.resolveDayVoting(room); finishDefense(room);
  voteAll(room, 'C'); gm.resolveDayVoting(room); finishDefense(room);
  voteAll(room, 'B'); gm.resolveDayVoting(room);
  ok(room.lastVoteResult?.eliminatedPlayerId === 'B', 'after C defends, final vote back on B -> B out');
  gm.clearRoomTimer(room);
}
// Case 4: tie and skip in final vote -> nobody out (unchanged)
{
  const room = makeRoom();
  gm.startDayVoting(room); voteAll(room, 'B'); gm.resolveDayVoting(room); finishDefense(room);
  room.dayVotes = { A: 'C', B: 'C', C: 'D', D: 'D', E: 'skip', F: 'skip' };
  gm.resolveDayVoting(room);
  ok(room.phase === 'vote_result' && room.lastVoteResult.isTie && !room.lastVoteResult.eliminatedPlayerId, 'final-vote tie -> nobody out, no extra defense');
  gm.clearRoomTimer(room);
  const r2 = makeRoom(); r2.id = 'r2'; gm.rooms.set('r2', r2);
  gm.startDayVoting(r2); voteAll(r2, 'B'); gm.resolveDayVoting(r2); finishDefense(r2);
  voteAll(r2, 'skip'); gm.resolveDayVoting(r2);
  ok(r2.phase === 'vote_result' && r2.lastVoteResult.roundSkipped, 'final-vote skip majority -> round skipped');
  gm.clearRoomTimer(r2);
}
// Case 5: the loop always ends (each person defends once per day)
{
  const room = makeRoom();
  gm.startDayVoting(room); voteAll(room, 'B'); gm.resolveDayVoting(room); finishDefense(room);
  let guard = 0;
  for (const t of ['C', 'D', 'E', 'F', 'A']) { voteAll(room, t); gm.resolveDayVoting(room); if (room.phase === 'day_defense') finishDefense(room); guard++; }
  voteAll(room, 'D'); gm.resolveDayVoting(room);
  ok(room.phase === 'vote_result' && room.lastVoteResult.eliminatedPlayerId === 'D', 'once everyone defended, final vote eliminates directly');
  ok(room.defendedIds.length === 6, 'each player defended exactly once');
  gm.clearRoomTimer(room);
}
// Case 6: new day resets who has defended
{
  const room = makeRoom();
  gm.startDayVoting(room); voteAll(room, 'B'); gm.resolveDayVoting(room); finishDefense(room);
  gm.startDayVoting(room);
  ok(room.defendedIds.length === 0, 'next day: defenders list resets');
  gm.clearRoomTimer(room);
}
for (const r of gm.rooms.values()) { gm.clearRoomTimer(r); gm.clearBotTimer?.(r); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
