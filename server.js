const express = require('express'), http = require('http'), { Server } = require('socket.io');
const app = express(), srv = http.createServer(app), io = new Server(srv);
app.use(express.static(__dirname + '/public'));

// Cards are dealt from this list in order (players + 3 centre cards). Edit to change the mix.
// 5 core cards always in play; the rest are drawn at random from POOL. Edit freely.
const CORE = ['werewolf','werewolf','seer','robber','troublemaker'];
const POOL = ['villager','villager','drunk','insomniac','minion','hunter','mason','mason','tanner','mysticwolf','dreamwolf','apprenticeseer','investigator','sentinel','villageidiot','beholder','bodyguard','prince'];
const WF = k => ['werewolf','mysticwolf','dreamwolf'].includes(k);
const rooms = {};
const shuf = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pl = (r, id) => r.players.find(p => p.id === id);
const nm = (r, id) => pl(r, id)?.name;

function push(r) {
  io.to(r.code).emit('room', { code: r.code, phase: r.phase, host: r.host,
    players: r.players.map(p => ({ id: p.id, name: p.name, done: p.id in r.acts, voted: p.id in r.votes })) });
}

function start(r) {
  const n = r.players.length, roles = shuf(CORE.concat(shuf(POOL.slice()).slice(0, n - 2)));
  r.cards = {}; r.players.forEach((p, i) => r.cards[p.id] = roles[i]);
  [0, 1, 2].forEach(i => r.cards['c' + i] = roles[n + i]);
  r.init = { ...r.cards }; r.acts = {}; r.votes = {}; r.phase = 'night'; push(r);
  const w = r.players.filter(p => r.init[p.id] === 'werewolf' || r.init[p.id] === 'mysticwolf'), m = r.players.filter(p => r.init[p.id] === 'mason');
  r.players.forEach(p => {
    const role = r.init[p.id]; let mates = [];
    if (role === 'werewolf' || role === 'mysticwolf') mates = w.filter(x => x !== p);
    if (role === 'beholder') mates = r.players.filter(x => r.init[x.id] === 'seer');
    if (role === 'minion') mates = w;
    if (role === 'mason') mates = m.filter(x => x !== p);
    io.to(p.id).emit('you', { role, mates: mates.map(x => x.name), lone: role === 'werewolf' && w.length === 1 });
  });
}

// Night order: werewolf (lone) -> seer -> robber -> troublemaker -> drunk -> insomniac
function night(r) {
  const C = r.cards, out = {}, add = (id, m) => (out[id] = out[id] || []).push(m);
  const by = role => r.players.filter(p => r.init[p.id] === role);
  const act = p => r.acts[p.id] || {};
  let sh = null; by('sentinel').forEach(p => { const a = act(p); if (a.t === 'p' && pl(r, a.a) && a.a !== p.id && a.a !== sh) { sh = a.a; add(p.id, ['p', nm(r, a.a), 'sentinel']); } });
  by('werewolf').forEach(p => { const i = [].concat(act(p).a ?? [])[0]; if (act(p).t === 'c' && ('c' + i) in C) add(p.id, ['c', i, C['c' + i]]); });
  by('seer').forEach(p => {
    const a = act(p);
    if (a.t === 'p' && pl(r, a.a) && a.a !== p.id && a.a !== sh) add(p.id, ['p', nm(r, a.a), C[a.a]]);
    else if (a.t === 'c') [...new Set([].concat(a.a ?? []))].slice(0, 2).forEach(i => ('c' + i) in C && add(p.id, ['c', i, C['c' + i]]));
  });
  by('mysticwolf').forEach(p => { const a = act(p); if (a.t === 'p' && pl(r, a.a) && a.a !== p.id && a.a !== sh) add(p.id, ['p', nm(r, a.a), C[a.a]]); });
  by('apprenticeseer').forEach(p => { const a = act(p), i = [].concat(a.a ?? [])[0]; if (a.t === 'c' && ('c' + i) in C) add(p.id, ['c', i, C['c' + i]]); });
  by('investigator').forEach(p => {
    const a = act(p);
    if (a.t === 'i') for (const x of [].concat(a.a ?? []).slice(0, 2)) {
      if (!pl(r, x) || x === p.id || x === sh) continue;
      add(p.id, ['p', nm(r, x), C[x]]);
      if (WF(C[x]) || C[x] === 'tanner') { C[p.id] = C[x]; break; }
    }
  });
  by('robber').forEach(p => {
    const a = act(p);
    if (a.t === 'p' && pl(r, a.a) && a.a !== p.id && a.a !== sh) { [C[p.id], C[a.a]] = [C[a.a], C[p.id]]; add(p.id, ['p', nm(r, a.a), C[p.id]]); }
  });
  by('troublemaker').forEach(p => {
    const a = act(p), q = [].concat(a.a ?? []);
    if (a.t === 's' && q.length === 2 && q[0] !== q[1] && q.every(x => pl(r, x) && x !== p.id && x !== sh)) {
      [C[q[0]], C[q[1]]] = [C[q[1]], C[q[0]]]; add(p.id, ['s', nm(r, q[0]), nm(r, q[1])]);
    }
  });
  by('villageidiot').forEach(p => {
    const a = act(p), ids = r.players.map(x => x.id).filter(x => x !== p.id && x !== sh);
    if (a.t === 'm' && ids.length > 1) {
      const v = ids.map(x => C[x]), k = a.a === 'l' ? 1 : v.length - 1;
      ids.forEach((x, i) => C[x] = v[(i + k) % v.length]); add(p.id, ['m', a.a]);
    }
  });
  by('drunk').forEach(p => {
    const a = act(p);
    if (a.t === 'd' && ('c' + a.a) in C) { [C[p.id], C['c' + a.a]] = [C['c' + a.a], C[p.id]]; add(p.id, ['d', a.a]); }
  });
  by('insomniac').forEach(p => add(p.id, ['i', C[p.id]]));
  r.players.forEach(p => io.to(p.id).emit('info', out[p.id] || []));
  r.phase = 'day'; push(r);
}

function tally(r) {
  const cnt = {}; Object.values(r.votes).forEach(v => cnt[v] = (cnt[v] || 0) + 1);
  const mx = Math.max(...Object.values(cnt));
  let dead = mx > 1 ? Object.keys(cnt).filter(k => cnt[k] === mx) : [];
  dead.slice().filter(d => r.cards[d] === 'hunter').forEach(h => { const t = r.votes[h]; if (t && !dead.includes(t)) dead.push(t); });
  const prot = new Set(r.players.filter(p => r.cards[p.id] === 'bodyguard').map(p => r.votes[p.id]).concat(r.players.filter(p => r.cards[p.id] === 'prince').map(p => p.id)));
  for (let i = dead.length - 1; i >= 0; i--) if (prot.has(dead[i])) dead.splice(i, 1);
  const F = id => r.cards[id];
  const anyW = r.players.some(p => WF(F(p.id)));
  const wd = dead.some(d => WF(F(d))), td = dead.some(d => F(d) === 'tanner');
  const village = anyW ? wd : (!dead.length || dead.some(d => F(d) === 'minion'));
  r.phase = 'end';
  const rows = r.players.map(p => {
    const f = F(p.id), wt = WF(f) || f === 'minion';
    return { name: p.name, init: r.init[p.id], final: f, vote: nm(r, r.votes[p.id]), dead: dead.includes(p.id),
      win: f === 'tanner' ? td : wt ? !village : village };
  });
  io.to(r.code).emit('end', { rows, village, tanner: td, noWolf: !anyW, center: [0, 1, 2].map(i => r.cards['c' + i]) });
  push(r);
}

io.on('connection', s => {
  const R = () => rooms[s.data.room];
  const enter = (r, name) => { r.players.push({ id: s.id, name: String(name || '?').slice(0, 12) }); s.data.room = r.code; s.join(r.code); push(r); };
  s.on('create', name => {
    let c; do c = Math.random().toString(36).slice(2, 6).toUpperCase(); while (rooms[c]);
    enter(rooms[c] = { code: c, host: s.id, players: [], phase: 'lobby', acts: {}, votes: {} }, name);
  });
  s.on('join', (c, name) => {
    const r = rooms[String(c || '').toUpperCase()];
    if (!r) return s.emit('err', 'noroom');
    if (!['lobby', 'end'].includes(r.phase) || r.players.length >= 10) return s.emit('err', 'closed');
    enter(r, name);
  });
  s.on('start', () => { const r = R(); if (r && r.host === s.id && r.players.length >= 3 && ['lobby', 'end'].includes(r.phase)) start(r); });
  s.on('act', a => {
    const r = R();
    if (r?.phase === 'night' && !(s.id in r.acts)) {
      r.acts[s.id] = a && typeof a === 'object' ? a : {}; push(r);
      if (Object.keys(r.acts).length === r.players.length) night(r);
    }
  });
  s.on('tovote', () => { const r = R(); if (r?.host === s.id && r.phase === 'day') { r.phase = 'vote'; push(r); } });
  s.on('vote', t => {
    const r = R();
    if (r?.phase === 'vote' && !(s.id in r.votes) && pl(r, t) && t !== s.id) {
      r.votes[s.id] = t; push(r);
      if (Object.keys(r.votes).length === r.players.length) tally(r);
    }
  });
  s.on('disconnect', () => {
    const r = R(); if (!r) return;
    r.players = r.players.filter(p => p.id !== s.id);
    if (!r.players.length) return void delete rooms[r.code];
    if (r.host === s.id) r.host = r.players[0].id;
    push(r);
  });
});
srv.listen(process.env.PORT || 3000, () => console.log('Running'));
