// End-to-end test against a running server: host mode, mafia limit, dev role control.
import { io } from 'socket.io-client';
const URL = process.env.URL || 'http://localhost:3130';
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('PASS', m); } else { fail++; console.log('FAIL', m); } };
const conn = () => new Promise((r) => { const s = io(URL, { transports: ['websocket'] }); s.on('connect', () => r(s)); });
const call = (s, ev, ...a) => new Promise((r) => s.emit(ev, ...a, r));
const states = new WeakMap();
const track = (s) => s.on('room:state', (st) => states.set(s, st));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dev = async (path, body, method = 'POST') => {
  const r = await fetch(URL + path, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
};
const snap = async (roomId) => (await dev('/api/dev/rooms', null, 'GET')).rooms.find((x) => x.id === roomId);
const isMafia = (r) => r && r.startsWith('mafia');

const login = await (await fetch(URL + '/api/dev/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: process.env.PIN || '0087' }) })).json();
const token = login.token;
ok(!!token, 'developer login');

async function newRoom(bots) {
  const h = await conn(); track(h);
  const c = await call(h, 'room:create', { playerName: 'علي حسن', roomName: 'اختبار', isPublic: false });
  if (bots) await dev(`/api/dev/rooms/${c.roomId}/bots`, { count: bots });
  await sleep(150);
  return { h, roomId: c.roomId, hostId: c.playerId };
}

// ---- 1. Host mode
{
  const { h, roomId, hostId } = await newRoom(4); // host + 4 bots
  ok((await call(h, 'room:updateSettings', { hostPlays: false })).ok, 'host can switch to admin-only');
  let r = await call(h, 'room:start');
  ok(!r.ok && /5/.test(r.error), 'admin host + 4 players -> cannot start (needs 5 besides host): ' + r.error);
  await dev(`/api/dev/rooms/${roomId}/bots`, { count: 1 });
  await sleep(100);
  r = await call(h, 'room:start');
  ok(r.ok, 'admin host + 5 players -> starts');
  await sleep(150);
  const s = await snap(roomId);
  const host = s.players.find((p) => p.id === hostId);
  ok(host.role === null && host.isSpectator && !host.alive, 'admin host has no role and is a spectator');
  const roled = s.players.filter((p) => p.role);
  ok(roled.length === 5, 'exactly 5 roles dealt to the 5 players');
  ok(roled.filter((p) => isMafia(p.role)).length <= 2, 'mafia within max (2 of 5)');
  const st = states.get(h);
  ok(st.me.isSpectator === true && st.me.role === null, 'host client sees itself as admin');
  // playing host mode
  const b = await newRoom(4);
  r = await call(b.h, 'room:start');
  ok(r.ok, 'playing host + 4 bots (5 total) -> starts');
  await sleep(150);
  const s2 = await snap(b.roomId);
  ok(s2.players.find((p) => p.id === b.hostId).role !== null, 'playing host gets a role');
  h.close(); b.h.close();
}

// ---- 2. Manual mafia validation
{
  const { h, roomId, hostId } = await newRoom(5); // 6 players -> max mafia 2
  await call(h, 'room:updateSettings', { manualRoles: true });
  await sleep(100);
  const ids = (await snap(roomId)).players.map((p) => p.id);
  for (const id of ids.slice(0, 3)) await call(h, 'room:assignRole', { playerId: id, role: 'mafia_normal' });
  let r = await call(h, 'room:start');
  ok(!r.ok && r.error.includes('2'), 'manual: 3 mafia for 6 players blocked, shows max 2: ' + r.error);
  ok((await snap(roomId)).phase === 'lobby', 'game did not start');
  await call(h, 'room:assignRole', { playerId: ids[2], role: null });
  r = await call(h, 'room:start');
  ok(r.ok, 'manual: 2 mafia for 6 players starts');
  await sleep(150);
  const s = await snap(roomId);
  ok(s.players.filter((p) => isMafia(p.role)).length <= 2, 'manual game total mafia <= 2');
  ok(isMafia(s.players.find((p) => p.id === ids[0]).role) && isMafia(s.players.find((p) => p.id === ids[1]).role), 'manual picks honoured');
  // non-manual config too many mafia
  const c = await newRoom(5);
  await call(c.h, 'room:updateSettings', { roles: { mafia_boss: 1, mafia_silencer: 1, mafia_normal: 1, doctor: 0, sniper: 0, mayor: 0, good_boy: 0, detective: 0 } });
  r = await call(c.h, 'room:start');
  ok(!r.ok && r.error.includes('2'), 'auto: 3 mafia for 6 players blocked with max 2: ' + r.error);
  // admin host cannot be given a role by host
  await call(c.h, 'room:updateSettings', { hostPlays: false, manualRoles: true });
  r = await call(c.h, 'room:assignRole', { playerId: c.hostId, role: 'doctor' });
  ok(!r.ok, 'admin-only host cannot be assigned a role');
  h.close(); c.h.close();
}

// ---- 3. Developer role control
{
  const { h, roomId, hostId } = await newRoom(5);
  const ids = (await snap(roomId)).players.map((p) => p.id);
  const target = ids[3];
  let r = await dev(`/api/dev/rooms/${roomId}/assign-role`, { playerId: target, role: 'detective' });
  ok(r.ok && r.queued === false, 'dev assigns in lobby (not queued)');
  const bad = await fetch(URL + `/api/dev/rooms/${roomId}/assign-role`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ playerId: target, role: 'doctor' }) });
  ok(bad.status === 401, 'assign without developer token is rejected (401)');
  r = await dev(`/api/dev/rooms/${roomId}/assign-role`, { playerId: target, role: 'wizard' });
  ok(!r.ok, 'invalid role rejected');
  r = await call(h, 'room:start');
  ok(r.ok, 'game starts with dev pick');
  await sleep(150);
  let s = await snap(roomId);
  ok(s.players.find((p) => p.id === target).role === 'detective', 'dev pick applied at start');
  ok(Object.keys(s.devAssignments).length === 0, 'dev pick consumed after start');
  const before = Object.fromEntries(s.players.map((p) => [p.id, p.role]));
  r = await dev(`/api/dev/rooms/${roomId}/assign-role`, { playerId: ids[4], role: 'sniper' });
  ok(r.ok && r.queued === true, 'dev assigns during game -> queued');
  await sleep(100);
  s = await snap(roomId);
  ok(s.players.every((p) => p.role === before[p.id]), 'current game roles unchanged');
  ok(s.devAssignments[ids[4]] === 'sniper', 'queued pick stored');
  await dev(`/api/dev/rooms/${roomId}/end`);
  await sleep(100);
  ok((await call(h, 'room:restartLobby')).ok, 'back to lobby');
  r = await call(h, 'room:start');
  ok(r.ok, 'next game starts');
  await sleep(150);
  s = await snap(roomId);
  ok(s.players.find((p) => p.id === ids[4]).role === 'sniper', 'queued pick applied in next game');
  // dev mafia overload is also validated
  await dev(`/api/dev/rooms/${roomId}/end`); await sleep(100); await call(h, 'room:restartLobby');
  for (const id of ids.slice(0, 3)) await dev(`/api/dev/rooms/${roomId}/assign-role`, { playerId: id, role: 'mafia_boss' });
  r = await call(h, 'room:start');
  ok(!r.ok && r.error.includes('2'), 'dev assigning too many mafia also blocked: ' + r.error);
  h.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
