import { io } from 'socket.io-client';
const URL=process.env.URL||'http://localhost:3131'; let pass=0,fail=0; const ok=(c,m)=>{c?pass++:fail++;console.log(c?'PASS':'FAIL',m)};
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const s=await new Promise(r=>{const x=io(URL,{transports:['websocket']});x.on('connect',()=>r(x))});
let st=null; s.on('room:state',x=>st=x);
const call=(ev,...a)=>new Promise(r=>s.emit(ev,...a,r));
const token=(await (await fetch(URL+'/api/dev/login',{method:'POST',headers:{'content-type':'application/json'},body:'{"pin":"0087"}'})).json()).token;
const dev=(p,b)=>fetch(URL+p,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(b||{})}).then(r=>r.json());
const c=await call('room:create',{playerName:'علي حسن',isPublic:false});
await dev(`/api/dev/rooms/${c.roomId}/bots`,{count:5});
await call('room:updateSettings',{hostPlays:false,timers:{nightActionTime:10,discussionTime:10,defenseTime:10,votingTime:15}});
ok((await call('room:start')).ok,'start admin-host game');
const r1=await call('night:action',{targetId:st.players[1].id});
ok(!r1?.ok,'admin host cannot do a night action');
// let bots play for a while; server must not crash
let phases=new Set(); for(let i=0;i<60;i++){await sleep(1000); phases.add(st.phase); if(st.phase==='day_voting'){const v=await call('day:vote',st.players[1].id); ok(!v.ok,'admin host cannot vote: '+v.error); break;}}
console.log('phases seen:',[...phases].join(','));
await dev(`/api/dev/rooms/${c.roomId}/end`); await sleep(200);
ok(st.phase==='game_over' && !st.gameOver.players.some(p=>p.id===c.playerId),'game-over list excludes the admin host');
ok((await call('room:restartLobby')).ok && st.me.isSpectator===false,'back in lobby, host no longer spectator');
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail?1:0);
