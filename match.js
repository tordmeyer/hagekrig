// Rules for a multiplayer duel. Pure logic that runs on the host only: no DOM, no three.js.
// Mutators return JSON-safe events that the host both applies and broadcasts. Times are host seconds.
const WEAPONS = [{ dmg: 20, rate: .15, n: 1 }, { dmg: 13, rate: .78, n: 9 }, { dmg: 17, rate: .085, n: 1 }]; // pistol, shotgun, rifle
const COUNTDOWN = 3, RESPAWN = 3, PROTECT = 1.5, HEAL = 30, MAX_PLAYERS = 2;
const ITEM_TIME = { hp: 20, ammo: 20, w: 25 }, PICK_RANGE = 2;
const LATE = .25;     // a shot fired just before death still counts this long after it
const HISTORY = .6;   // seconds of positions kept for the plausibility checks
const DIST_SLACK = 4; // metres
const BURST = .5;     // seconds of shots that may arrive bunched up by the network
const SHOT_AGE = .5;  // a hit must follow its shot() within this time

const num = Number.isFinite, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const count = v => Number.isInteger(v) && v >= 0 && v <= 9;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const cleanName = s => (typeof s === 'string' ? s : '').replace(/\p{C}/gu, '').trim().slice(0, 16).toWellFormed() || 'Spiller';

export function createMatch({ limit = 10, spawns, items = [], rng = Math.random }) {
  const players = new Map(), stock = new Map(items.map(i => [i.id, { ...i, on: true, at: 0 }]));
  let phase = 'wait', liveAt = 0;

  const score = () => ({ e: 'score', s: [...players.values()].map(p => [p.id, p.kills, p.deaths]) });
  const setPhase = (ph, t) => { phase = ph; return { e: 'phase', phase, t, left: ph === 'count' ? COUNTDOWN : 0 }; };
  const last = p => p.hist[p.hist.length - 1];

  // Far from living enemies, but anything from 16 to 34 m is equally good so the choice stays unpredictable
  // and nobody has to walk across the whole neighbourhood to find the other one.
  function pickSpawn(id) {
    const foes = [...players.values()].filter(q => q.id !== id && q.alive).map(last);
    let best = spawns[0], bs = -1;
    for (const s of spawns) {
      let d = 16; for (const f of foes) d = Math.min(d, Math.hypot(s[0] - f.x, (s[1] - f.y) * 2, s[2] - f.z)); // another floor counts double
      let far = 1e9; for (const f of foes) far = Math.min(far, Math.hypot(s[0] - f.x, s[2] - f.z));
      const v = d - (foes.length ? Math.max(0, far - 34) * .5 : 0) + rng() * 3; if (v > bs) { bs = v; best = s; }
    }
    return best;
  }
  function spawn(p, t) {
    const [x, y, z, yaw] = pickSpawn(p.id), safeFrom = phase === 'count' ? liveAt : t;
    Object.assign(p, { hp: 100, alive: true, owned: [true, false, false], hist: [{ t, x, y, z }], safe: safeFrom + PROTECT, next: 0, trigger: null });
    return { e: 'spawn', id: p.id, x, y, z, yaw, prot: p.safe - t };
  }
  function begin(t) {
    if (!num(t) || players.size < 2) return [];
    liveAt = t + COUNTDOWN; const ev = [setPhase('count', t)];
    for (const p of players.values()) Object.assign(p, { kills: 0, deaths: 0, alive: false });
    for (const i of stock.values()) { i.on = true; ev.push({ e: 'item', id: i.id, on: true }); }
    ev.push(score()); for (const p of players.values()) ev.push(spawn(p, t));
    return ev;
  }
  const finish = (id, t) => [{ e: 'win', id }, setPhase('end', t)];
  function kill(p, by, w, head, t) {
    p.alive = false; p.hp = 0; p.deaths++; p.diedAt = t; if (by) by.kills++;
    const ev = [{ e: 'kill', by: by ? by.id : null, id: p.id, w, head }, score()];
    if (by && by.kills >= limit) ev.push(...finish(by.id, t));
    return ev;
  }
  const canFire = (p, t) => p.alive || t - p.diedAt <= LATE;
  // Both players moved while the hit was under way: accept any pair of recent positions that fits.
  const plausible = (a, b, d) => a.hist.some(p => b.hist.some(q => Math.abs(dist(p, q) - d) <= DIST_SLACK));

  return {
    addPlayer(id, name, t) {
      if (!Number.isInteger(id) || id < 0 || !num(t) || players.has(id) || players.size >= MAX_PLAYERS) return [];
      const p = { id, name: cleanName(name), kills: 0, deaths: 0, hp: 0, alive: false, diedAt: -1e9, owned: [true, false, false], hist: [], safe: 0, next: 0, trigger: null };
      players.set(id, p); return phase === 'end' ? [score()] : [score(), spawn(p, t)];
    },
    removePlayer(id, t) {
      if (!players.delete(id)) return [];
      const ev = [score()]; if (players.size > 1) return ev;
      if (phase === 'live' && players.size) ev.push(...finish([...players.keys()][0], t)); // the last one standing wins
      else if (phase === 'count' || !players.size) ev.push(setPhase('wait', t));
      return ev;
    },
    start: t => phase === 'wait' ? begin(t) : [],
    rematch: t => phase === 'end' ? begin(t) : [],
    tick(t) {
      if (!num(t)) return []; const ev = [];
      if (phase === 'count' && t >= liveAt) ev.push(setPhase('live', t));
      if (phase !== 'live') return ev;
      for (const p of players.values()) if (!p.alive && t - p.diedAt >= RESPAWN) ev.push(spawn(p, t));
      for (const i of stock.values()) if (!i.on && t >= i.at) { i.on = true; ev.push({ e: 'item', id: i.id, on: true }); }
      return ev;
    },
    setPos(id, x, y, z, t) {
      const p = players.get(id); if (!p?.alive || ![x, y, z, t].every(num) || Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > 1000) return [];
      p.hist.push({ t, x, y, z }); while (p.hist.length > 1 && (t - p.hist[0].t > HISTORY || p.hist.length > 80)) p.hist.shift();
      return [];
    },
    // Must be called before the hit() calls that belong to the same trigger pull.
    shot(id, w, t) {
      const p = players.get(id), W = Number.isInteger(w) && WEAPONS[w]; if (!p || !W || !num(t)) return [];
      p.trigger = null; if (phase !== 'live' || !canFire(p, t) || !p.owned[w] || p.next - t > BURST) return [];
      p.next = Math.max(p.next, t) + W.rate * .92; p.trigger = { w, t, left: W.n, hit: new Set() };
      return [];
    },
    hit(h) {
      const { from, to, w, body, head, dist: d, t } = h || {}, a = players.get(from), b = players.get(to), g = a?.trigger;
      if (phase !== 'live' || !a || !b || a === b || !b.alive || !num(t) || !canFire(a, t) || t < b.safe) return [];
      if (!g || g.w !== w || !a.owned[w] || t - g.t > SHOT_AGE || g.hit.has(to)) return [];
      if (!count(body) || !count(head) || !(body + head) || body + head > g.left) return [];
      if (!num(d) || d < 0 || !plausible(a, b, d)) return [];
      g.left -= body + head; g.hit.add(to);
      const fall = w === 1 ? clamp(1.25 - d / 22, .35, 1.1) : 1, dmg = Math.round(WEAPONS[w].dmg * (body + head * 2) * fall);
      b.hp = Math.max(0, b.hp - dmg);
      const ev = [{ e: 'hp', id: to, hp: b.hp, from, dmg, head: head > 0 }];
      return b.hp ? ev : ev.concat(kill(b, a, w, head > 0, t));
    },
    pickup(id, itemId, t) {
      const p = players.get(id), i = stock.get(itemId);
      if (phase !== 'live' || !p?.alive || !i?.on || !num(t) || !p.hist.some(q => dist(q, i) <= PICK_RANGE) || (i.kind === 'hp' && p.hp >= 100)) return [];
      i.on = false; i.at = t + ITEM_TIME[i.kind]; const ev = [{ e: 'item', id: i.id, on: false, by: id }];
      if (i.kind === 'w') p.owned[i.w] = true;
      if (i.kind === 'hp') { p.hp = Math.min(100, p.hp + HEAL); ev.push({ e: 'hp', id, hp: p.hp, from: null, dmg: 0, head: false }); }
      return ev;
    },
    die(id, t) {
      const p = players.get(id); if (!p?.alive || !num(t) || phase === 'end') return [];
      return phase === 'live' ? kill(p, null, -1, false, t) : [spawn(p, t)];
    },
    snapshot: t => ({
      phase, limit, left: phase === 'count' ? Math.max(0, liveAt - t) : 0,
      players: [...players.values()].map(p => { const q = last(p) || { x: 0, y: 0, z: 0 }; return { id: p.id, name: p.name, hp: p.hp, alive: p.alive, kills: p.kills, deaths: p.deaths, weapons: [...p.owned], x: q.x, y: q.y, z: q.z }; }),
      items: [...stock.values()].map(i => ({ id: i.id, on: i.on }))
    })
  };
}
