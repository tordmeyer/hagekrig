// Duel mode: glue between the game, the network (net.js), the rules (match.js, host only) and the other players (avatar.js).
import { createNet } from './net.js?v=2';
import { createMatch } from './match.js?v=2';
import { SPAWNS, ITEMS } from './arena.js?v=2';
import { loadAvatar, Avatar } from './avatar.js?v=2';

const COLORS = ['#e0452f', '#2f8fe0'];
const LIMIT = 10;
const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const point = p => Array.isArray(p) && p.length === 3 && p.every(v => num(v, -200, 200));

export async function createDuel(H, { name, code, options }) {
  const { P, V } = H, net = createNet(options), T = () => performance.now() / 1000;
  const others = new Map(), scores = new Map(), names = new Map(), broken = new Set(); // names outlive players, for the final table
  let match = null, phase = 'wait', phaseEnd = 0, seq = 0, dead = true, gone = false, protEnd = 0, winner = null, timer = 0, shotSeen = new Map();
  const items = new Map(ITEMS.map(i => [i.id, { ...i, on: true, ask: 0 }]));

  /* ---- players ---- */
  function syncPeers() {
    for (const [id, p] of net.peers) {
      names.set(id, p.name); if (!scores.has(id)) scores.set(id, [0, 0]);
      if (id !== net.id && !others.has(id)) {
        const a = new Avatar({ THREE: H.THREE, material: H.material, gunSource: H.gunSource, color: COLORS[id % 2], name: p.name });
        a.id = id; a.step = 0; a.group.visible = false; others.set(id, a); H.scene.add(a.group);
      }
    }
    for (const [id, a] of others) if (!net.peers.has(id)) { H.scene.remove(a.group); a.dispose(); others.delete(id); scores.delete(id); }
    H.changed();
  }
  const nm = id => id === net.id ? 'Du' : names.get(id) || 'Ukjent';

  /* ---- rules: the host decides, everyone (host included) applies the same events ---- */
  function publish(ev) { if (!ev || !ev.length) return; net.send('ev', ev); apply(ev); }
  function apply(list) {
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      if (e.e === 'phase') {
        phase = e.phase; phaseEnd = T() + (num(e.left, 0, 600) ? e.left : 0);
        if (phase === 'count') { winner = null; broken.clear(); H.resetWorld(); for (const i of items.values()) { i.on = true; H.showItem(i); } for (const k of scores.keys()) scores.set(k, [0, 0]); }
        if (phase === 'live') { H.say('Duellen er i gang', `Først til ${LIMIT}`); H.sfx.wave(); }
        H.phase(phase);
      } else if (e.e === 'spawn' && point([e.x, e.y, e.z])) {
        if (e.id === net.id) { dead = false; protEnd = T() + (num(e.prot, 0, 10) ? e.prot : 0); H.respawn(e); }
        else others.get(e.id)?.respawn(e.x, e.y, e.z, num(e.yaw, -99, 99) ? e.yaw : 0);
      } else if (e.e === 'hp' && num(e.hp, 0, 100)) {
        if (e.id === net.id) H.setHp(e.hp, e.dmg > 0 ? others.get(e.from)?.pos : null, e.dmg > 0);
        else if (e.from === net.id && e.dmg > 0) H.confirmHit(e.head);
      } else if (e.e === 'kill') {
        const self = e.by === e.id || e.by == null;
        if (e.id === net.id) { dead = true; H.die(self ? 'Du falt utenfor' : `${nm(e.by)} tok deg`); } else others.get(e.id)?.die();
        if (!self && e.by === net.id) H.confirmKill(`Du tok ${nm(e.id)}${e.head ? ' med hodeskudd' : ''}`);
        else H.feed(self ? `${nm(e.id)} falt utenfor` : `${nm(e.by)} tok ${e.id === net.id ? 'deg' : nm(e.id)}`);
      } else if (e.e === 'item') {
        const i = items.get(e.id); if (!i) continue; i.on = !!e.on; H.showItem(i); if (!e.on && e.by === net.id) H.gotItem(i);
      } else if (e.e === 'score' && Array.isArray(e.s)) {
        for (const r of e.s) if (Array.isArray(r) && num(r[0], 0, 9) && num(r[1], 0, 999) && num(r[2], 0, 999)) scores.set(r[0], [r[1], r[2]]);
      } else if (e.e === 'win') winner = e.id;
    }
    H.changed();
  }
  // requests from any player, the host's own included
  function request(id, type, d) {
    const t = T();
    if (type === 'fire') {
      if (!d || ![0, 1, 2].includes(d.w) || !Array.isArray(d.e) || d.e.length > 9 || !d.e.every(point)) return;
      publish(match.shot(id, d.w, t));
      if (Array.isArray(d.h)) for (const h of d.h.slice(0, 3)) if (Array.isArray(h)) publish(match.hit({ from: id, to: h[0], w: d.w, body: h[1], head: h[2], dist: h[3], t }));
      relay('fire', { id, w: d.w, e: d.e }, id); if (id !== net.id) remoteFire(id, d.w, d.e);
    } else if (type === 'glass') { if (Number.isInteger(d) && d >= 0 && d < H.glassCount && !broken.has(d)) { broken.add(d); relay('glass', d, id); if (id !== net.id) H.smash(d); } }
    else if (type === 'pick') publish(match.pickup(id, d, t));
    else if (type === 'die') publish(match.die(id, t));
  }
  function relay(type, d, except) { for (const id of net.peers.keys()) if (id !== net.id && id !== except) net.send(type, d, id); }
  const ask = (type, d) => net.isHost ? request(net.id, type, d) : net.send(type, d);
  function remoteFire(id, w, ends) { const a = others.get(id); if (!a) return; a.shoot(); shotSeen.set(id, T()); const m = a.muzzle(V()); H.remoteShot(m, ends, w); }

  net.on('state', (id, a, sent) => {
    if (!Array.isArray(a) || a.length < 10 || !a.every(v => num(v, -1e9, 1e9)) || Math.abs(a[1]) > 200 || Math.abs(a[2]) > 200 || Math.abs(a[3]) > 200) return;
    a[6] = Math.min(2, Math.max(0, a[6] | 0)); others.get(id)?.push(a, performance.now());
    if (match) publish(match.setPos(id, a[1], a[2], a[3], T()));
  });
  net.on('msg', (from, type, d) => {
    if (net.isHost) return request(from, type, d);
    if (type === 'ev' && Array.isArray(d)) apply(d);
    else if (type === 'fire' && d && [0, 1, 2].includes(d.w) && Array.isArray(d.e) && d.e.length <= 9 && d.e.every(point)) remoteFire(d.id, d.w, d.e);
    else if (type === 'glass' && Number.isInteger(d)) H.smash(d);
    else if (type === 'snap' && d) loadSnap(d);
  });
  function loadSnap(d) {
    const s = d.match || {};
    if (Array.isArray(d.glass)) for (const g of d.glass) if (Number.isInteger(g)) H.smash(g, true);
    if (Array.isArray(s.players)) for (const p of s.players) if (p && num(p.id, 0, 9)) scores.set(p.id, [p.kills | 0, p.deaths | 0]);
    if (Array.isArray(s.items)) for (const x of s.items) { const [id, on] = Array.isArray(x) ? x : [x?.id, x?.on], i = items.get(id); if (i) { i.on = !!on; H.showItem(i); } }
    if (['wait', 'count', 'live', 'end'].includes(s.phase)) { phase = s.phase; phaseEnd = T() + (num(s.left, 0, 600) ? s.left : 0); H.phase(phase); }
    H.changed();
  }
  net.on('join', p => { syncPeers(); if (net.isHost) { const ev = match.addPlayer(p.id, p.name, T()); net.send('snap', { match: match.snapshot(T()), glass: [...broken] }, p.id); publish(ev); } H.feed(`${p.name} er med`); H.sfx.pick(); });
  net.on('leave', id => { const n = nm(id); if (net.isHost) publish(match.removePlayer(id, T())); syncPeers(); H.feed(`${n} forlot spillet`); });
  net.on('peers', () => H.changed());
  net.on('closed', why => { if (gone) return; const w = why === 'host-left' ? 'Verten avsluttet spillet.' : 'Forbindelsen ble brutt.'; stop(); H.closed(w); });

  /* ---- loop ---- */
  function tick() { if (net.isHost && match) publish(match.tick(T())); }
  function update(dt) { // every rendered frame
    const now = performance.now();
    for (const [id, a] of others) {
      a.update(dt, now); a.group.visible = phase !== 'wait' && a.seen !== false;
      const v = Math.hypot(a.vx || 0, a.vz || 0), d = a.last ? a.last.distanceTo(a.pos) : 0; a.last = (a.last || V()).copy(a.pos);
      if (a.alive && d < 1) { a.step += d; if (a.step > 1.8) { a.step = 0; H.sfx.step(1, a.pos); } }
    }
    if (dead || phase === 'wait') { if (phase !== 'wait') net.sendState([++seq, P.p.x, P.p.y, P.p.z, P.yaw, P.pit, P.w, 16, 0, 0]); return; }
    const fl = (P.ads ? 1 : 0) | (P.run ? 2 : 0) | (P.ground ? 0 : 4) | (P.rel > 0 ? 8 : 0) | (T() < protEnd ? 32 : 0), r = v => Math.round(v * 1000) / 1000;
    net.sendState([++seq, r(P.p.x), r(P.p.y), r(P.p.z), r(P.yaw), r(P.pit), P.w, fl, r(P.v.x), r(P.v.z)]);
    if (match) publish(match.setPos(net.id, P.p.x, P.p.y, P.p.z, T()));
    for (const i of items.values()) if (i.on && T() > i.ask && Math.hypot(i.x - P.p.x, i.z - P.p.z) < .9 && Math.abs(i.y - P.p.y) < 1.2 && H.wants(i)) { i.ask = T() + .5; ask('pick', i.id); }
  }
  function stop() { if (gone) return; gone = true; clearInterval(timer); for (const a of others.values()) { H.scene.remove(a.group); a.dispose(); } others.clear(); for (const i of items.values()) { i.on = false; H.showItem(i); } net.leave(); }

  const api = {
    net, update, stop, scores, names, colors: COLORS, limit: LIMIT,
    get phase() { return phase; }, get left() { return Math.max(0, phaseEnd - T()); }, get dead() { return dead; }, get winner() { return winner; }, get code() { return net.code; }, get match() { return match; },
    canMove: () => phase === 'live', others,
    targets: () => [...others.values()].filter(a => a.alive && a.group.visible),
    seenShooting: id => T() - (shotSeen.get(id) || -9) < 1.5,
    fired: (w, ends, tally) => ask('fire', { w, e: ends.map(p => [p.x, p.y, p.z].map(v => Math.round(v * 100) / 100)), h: [...tally].map(([id, h]) => [id, h[0], h[1], Math.round(h[2] * 100) / 100]) }),
    glass: i => ask('glass', i), fell: () => { if (!dead) ask('die', null); },
    start: () => { if (net.isHost && net.peers.size > 1) publish(phase === 'end' ? match.rematch(T()) : match.start(T())); },
    table: () => [...scores].map(([id, [k, d]]) => ({ id, name: names.get(id) || '?', kills: k, deaths: d, me: id === net.id, color: COLORS[id % 2], ping: net.peers.get(!net.isHost && id === 0 ? net.id : id)?.ping })).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
  };
  await loadAvatar('./');
  if (code) await net.join(code, { name });
  else { await net.host({ name }); match = createMatch({ limit: LIMIT, spawns: SPAWNS, items: ITEMS }); publish(match.addPlayer(net.id, name, T())); }
  syncPeers(); timer = setInterval(tick, 50);
  return api;
}
