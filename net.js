// Peer-to-peer transport for up to 4 players. Star topology: guests connect to the host, the host relays.
// PeerJS is used for signalling and for ONE reliable, ordered text channel per guest (JSON arrays).
// PeerJS cannot open a lossy channel (its unordered mode still retransmits), so player state goes over
// a second, raw RTCDataChannel on the same RTCPeerConnection. That channel is pre-negotiated with a
// fixed stream id, so it needs no extra signalling.
//
// Text messages:  guest -> host  ['hello', version, name, token]   both ways  ['p',t,hidden] ping, ['q',t] reply
//                 host -> guest  ['w', version, id, roster] welcome, ['no', reason], ['j', entry], ['l', id, reason],
//                                ['r', [[id,ping]..]] pings        both ways  ['m', type, data] app, ['bye']
// Binary state:   Float64Array [uid, seq, sentAt, ...values]
// 'hello' and 'no' must keep their shape in future versions, or the version check stops working.

const VERSION = 1, PREFIX = 'hagekrig-', ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_GUESTS = 1, STATE_CHANNEL = 10, MAX_STATE = 64;
const GUEST_TEXT = 16384, HOST_TEXT = 65536;        // max characters per text message, by sender
const STATE_MS = 1000 / 30, BACKLOG = 16384;        // skip state while this much is still queued
const DEAD_MS = 8000, HIDDEN_MS = 35000;            // silence before a visible / hidden peer is dropped
const HELLO_MS = 15000, HOST_MS = 15000, JOIN_MS = 20000, FLUSH_MS = 400;

const MESSAGES = {
  'not-found': 'Fant ikke noe spill med den koden.',
  full: 'Spillet er fullt.',
  version: 'Dere har ulike versjoner av spillet. Last siden på nytt, begge to.',
  network: 'Fikk ikke kontakt. Sjekk nettforbindelsen og prøv igjen.',
  timeout: 'Det tok for lang tid å koble til. Prøv igjen.',
  'in-use': 'Du er allerede i et spill.',
};
const netError = (code, message = MESSAGES[code]) => Object.assign(new Error(message), { code });

function randomText(n) {
  let out = '';
  while (out.length < n) {
    const b = crypto.getRandomValues(new Uint8Array(1))[0];
    if (b < 248) out += ALPHABET[b % 31];           // 248 = 8 * 31, avoids modulo bias
  }
  return out;
}

// \p{C} covers control characters, zero-width and bidi override characters.
function cleanName(name) {
  const s = typeof name === 'string' ? name.slice(0, 200).replace(/\p{C}/gu, '').replace(/\s+/g, ' ').trim() : '';
  return [...s].slice(0, 16).join('').trim() || 'Spiller';
}
const isId = v => Number.isInteger(v) && v >= 0 && v <= MAX_GUESTS;
const isType = v => typeof v === 'string' && v.length > 0 && v.length <= 24;
const cleanPing = v => Number.isFinite(v) ? Math.min(9999, Math.max(0, Math.round(v))) : 0;

export function createNet({ PeerClass = globalThis.Peer, options = {}, now = () => performance.now() } = {}) {
  let cur = null;                                   // current session, null when idle
  const handlers = new Map();
  const net = { id: null, isHost: false, code: null, peers: new Map() };
  const hidden = () => globalThis.document?.visibilityState === 'hidden';

  function emit(ev, ...args) {                      // a bug in the game must not break the connection
    for (const fn of [...(handlers.get(ev) || [])]) try { fn(...args); } catch (e) { console.error(e); }
  }

  // Token bucket: take(cost) is false when more than `rate` per second is used, after `burst` in one go.
  function bucket(rate, burst) {
    let left = burst, at = now();
    return cost => {
      const t = now();
      left = Math.min(burst, left + (t - at) / 1000 * rate); at = t;
      if (left < cost) return false;
      left -= cost; return true;
    };
  }

  // ---- links: one per remote player (guests have exactly one, to the host) ----

  function addLink(s, conn) {
    const t = now();
    const l = { s, conn, state: null, id: null, uid: 0, token: null, seq: -1, born: t, last: t, hidden: false, ping: 0,
      graced: false, dead: false,
      // Bursts are generous: a network hiccup delivers several seconds of traffic at once.
      texts: bucket(80, 700), bytes: bucket(1e5, 5e5), states: bucket(45, 60), stateFlood: bucket(200, 1500) };
    s.links.add(l);
    conn.on('data', d => {
      if (l.dead) return;
      heard(l);
      if (typeof d !== 'string' || d.length > (s.host ? GUEST_TEXT : HOST_TEXT)) return kick(l);
      if (s.host && !(l.texts(1) && l.bytes(d.length))) return kick(l);
      let m; try { m = JSON.parse(d); } catch { return; }
      if (Array.isArray(m)) (s.host ? onGuestText : onHostText)(l, m);
    });
    conn.on('close', () => drop(l, 'lost'));
    return l;
  }
  function heard(l) { l.last = now(); l.graced = false; }

  function sendRaw(l, text) {
    if (l.dead || !l.conn.open) return false;
    try { l.conn.send(text); return true; } catch { return false; }
  }
  const tell = (l, ...m) => sendRaw(l, JSON.stringify(m));
  const players = s => [...s.links].filter(l => l.id !== null);
  const tellAll = (s, except, ...m) => { for (const l of players(s)) if (l !== except) tell(l, ...m); };
  const closeSoon = l => setTimeout(() => l.conn.close(), FLUSH_MS);   // lets the last message get out

  function drop(l, reason, last) {
    if (l.dead) return;
    if (last) tell(l, ...last);
    l.dead = true; l.s.links.delete(l);
    if (last) closeSoon(l); else l.conn.close();
    if (cur !== l.s) return;
    if (!l.s.host) return l.s.live ? end(l.s, reason) : end(l.s, 'lost', netError('network'));
    if (l.id === null) return;
    net.peers.delete(l.id);
    tellAll(l.s, l, 'l', l.id, reason);
    emit('leave', l.id, reason); emit('peers');
  }
  // Guests have nothing to kick; a host that sends garbage is simply ignored.
  function kick(l) { if (l.s.host) drop(l, 'kicked', ['no', 'kicked']); }

  function pong(l, m) {
    if (m[0] === 'p' && Number.isFinite(m[1])) { l.hidden = !!m[2]; tell(l, 'q', m[1]); }
    // A cheater can fake the echoed time. Ping is only ever displayed, never used for rules.
    else if (m[0] === 'q' && Number.isFinite(m[1])) { const p = cleanPing(now() - m[1]); l.ping = l.ping ? l.ping * .7 + p * .3 : p; }
    else return false;
    return true;
  }

  // ---- unreliable state ----

  function openState(l) {
    const dc = l.conn.peerConnection.createDataChannel('state', { negotiated: true, id: STATE_CHANNEL, ordered: false, maxRetransmits: 0 });
    dc.binaryType = 'arraybuffer';
    dc.onmessage = ({ data }) => { if (!l.dead) onState(l, data); };
    l.state = dc;
  }
  function onState(l, data) {
    const s = l.s;
    if (s.host) {
      if (!l.stateFlood(1)) return kick(l);
      if (!l.states(1)) return;
    }
    const n = data instanceof ArrayBuffer ? data.byteLength / 8 : 0;
    if (!Number.isInteger(n) || n < 4 || n > 3 + MAX_STATE) return;
    const f = new Float64Array(data);
    if (!f.every(Number.isFinite)) return;
    heard(l);
    // The host trusts the link, never the uid in the packet. Guests look the uid up in the roster.
    const from = s.host ? l : s.uids.get(f[0]);
    if (!from || f[1] <= from.seq) return;          // unknown sender, or older than what we have
    from.seq = f[1];
    if (s.host) {
      f[0] = l.uid;
      for (const o of players(s)) if (o !== l) sendBinary(o, f);
    }
    emit('state', from.id, Array.from(f.subarray(3)), f[2]);
  }
  function sendBinary(l, f) {
    const dc = l.state;
    if (l.dead || dc?.readyState !== 'open' || dc.bufferedAmount > BACKLOG) return;
    try { dc.send(f); } catch { /* closing */ }
  }

  // ---- host side ----

  function onGuestText(l, m) {
    const s = l.s;
    if (l.id === null) { if (m[0] === 'hello') onHello(l, m); return; }
    if (pong(l, m)) return;
    if (m[0] === 'bye') drop(l, 'left');
    else if (m[0] === 'm' && isType(m[1])) emit('msg', l.id, m[1], m[2] ?? null);
  }
  function onHello(l, [, version, name, token]) {
    const s = l.s;
    if (version !== VERSION) return drop(l, 'version', ['no', 'version']);
    // The same browser coming back before its old link timed out: free the old seat first.
    l.token = typeof token === 'string' && token.length >= 16 && token.length <= 64 ? token : null;
    if (l.token) for (const o of players(s)) if (o.token === l.token) drop(o, 'lost');
    if (cur !== s || l.dead) return;                // a 'leave' handler may have ended the game
    const taken = players(s).map(o => o.id), id = Array.from({ length: MAX_GUESTS }, (_, i) => i + 1).find(i => !taken.includes(i));
    if (!id) return drop(l, 'full', ['no', 'full']);
    try { openState(l); } catch { return drop(l, 'lost'); }
    // Seats are reused but uids are not, so late packets from a previous player are never misattributed.
    l.id = id; l.uid = ++s.lastUid;
    const peer = { id, name: cleanName(name), ping: 0 };
    net.peers.set(id, peer);
    const roster = [[0, 0, net.peers.get(0).name, 0], ...players(s).map(o => [o.id, o.uid, net.peers.get(o.id).name, cleanPing(o.ping)])];
    tell(l, 'w', VERSION, id, roster);
    tellAll(s, l, 'j', [id, l.uid, peer.name, 0]);
    emit('join', peer); emit('peers');
  }

  // ---- guest side ----

  function addPeer(s, e) {
    if (!Array.isArray(e) || !isId(e[0]) || !Number.isInteger(e[1])) return null;
    const peer = { id: e[0], name: cleanName(e[2]), ping: cleanPing(e[3]) };
    for (const [uid, u] of s.uids) if (u.id === peer.id) s.uids.delete(uid);
    s.uids.set(e[1], { id: peer.id, seq: -1 });
    net.peers.set(peer.id, peer);
    return peer;
  }
  function onHostText(l, m) {
    const s = l.s;
    if (m[0] === 'no') {
      const code = ['full', 'version'].includes(m[1]) ? m[1] : 'network';
      return end(s, 'lost', netError(code));
    }
    if (!s.live) {
      if (m[0] !== 'w') return;
      if (m[1] !== VERSION) return end(s, 'lost', netError('version'));
      if (!isId(m[2]) || m[2] === 0 || !Array.isArray(m[3])) return end(s, 'lost', netError('network'));
      l.id = net.id = m[2];
      m[3].slice(0, MAX_GUESTS + 1).forEach(e => addPeer(s, e));
      goLive(s); s.resolve({ id: net.id });
      return emit('peers');
    }
    if (pong(l, m)) return;
    if (m[0] === 'bye') drop(l, 'host-left');
    else if (m[0] === 'm' && isType(m[1])) emit('msg', 0, m[1], m[2] ?? null);
    else if (m[0] === 'j') { const p = addPeer(s, m[1]); if (p) { emit('join', p); emit('peers'); } }
    else if (m[0] === 'l' && isId(m[1]) && m[1] !== 0 && m[1] !== net.id) {
      for (const [uid, u] of s.uids) if (u.id === m[1]) s.uids.delete(uid);
      if (net.peers.delete(m[1])) { emit('leave', m[1], isType(m[2]) ? m[2] : 'lost'); emit('peers'); }
    } else if (m[0] === 'r' && Array.isArray(m[1])) {
      for (const e of m[1].slice(0, 4)) { const p = Array.isArray(e) && net.peers.get(e[0]); if (p) p.ping = cleanPing(e[1]); }
      emit('peers');
    }
  }

  // ---- session life cycle ----

  function start(host, timeout) {
    const s = cur = { host, live: false, peer: null, links: new Set(), uids: new Map(), lastUid: 0, seq: 0, nextState: 0, tickAt: now(), timer: 0 };
    s.deadline = setTimeout(() => end(s, 'lost', netError('timeout')), timeout);
    s.promise = new Promise((resolve, reject) => { s.resolve = resolve; s.reject = reject; });
    return s;
  }
  function goLive(s) {
    s.live = true; clearTimeout(s.deadline);
    s.tickAt = now(); s.timer = setInterval(tick, 1000, s);
  }
  // Ends a session. Before it is live the promise is rejected; afterwards 'closed' is emitted.
  function end(s, reason, error, instant) {
    if (cur !== s) return;
    cur = null;
    clearTimeout(s.deadline); clearInterval(s.timer);
    if (reason === 'left') for (const l of s.links) tell(l, 'bye');
    for (const l of s.links) l.dead = true;
    if (instant || !s.links.size) s.peer?.destroy(); else setTimeout(() => s.peer?.destroy(), FLUSH_MS);
    net.id = null; net.isHost = false; net.code = null; net.peers.clear();
    if (s.live) emit('closed', reason); else s.reject(error);
  }

  function tick(s) {
    const t = now(), late = t - s.tickAt > 3000;
    s.tickAt = t;
    for (const l of [...s.links]) {
      if (cur !== s) return;
      if (l.id === null) { if (t - l.born > HELLO_MS) drop(l, 'lost'); continue; }
      // Our own timers were asleep (background tab, laptop lid): give each link one chance to be heard.
      if (late && !l.graced) { l.graced = true; l.last = Math.max(l.last, t - DEAD_MS + 3000); }
      if (t - l.last > (l.hidden ? HIDDEN_MS : DEAD_MS)) drop(l, 'lost');
      else tell(l, 'p', t, hidden() ? 1 : 0);
    }
    if (cur !== s || !s.host) return;
    const pings = players(s).map(l => [l.id, net.peers.get(l.id).ping = cleanPing(l.ping)]);
    if (pings.length) { tellAll(s, null, 'r', pings); emit('peers'); }
  }

  const newPeer = id => new PeerClass(id, { debug: 0, ...options });

  function openHost(s, tries) {
    const code = randomText(5), peer = s.peer = newPeer(PREFIX + code);
    let retry = 2000;
    peer.on('open', () => {
      retry = 2000;
      if (cur !== s || s.live) return;
      net.code = code; goLive(s); s.resolve(code); emit('peers');
    });
    peer.on('error', e => {
      if (cur !== s || s.live) return;              // later errors concern single guests or signalling
      if (e.type !== 'unavailable-id') return end(s, 'lost', netError('network'));
      peer.destroy();
      if (tries > 1) openHost(s, tries - 1); else end(s, 'lost', netError('in-use', 'Fant ingen ledig spillkode. Prøv igjen.'));
    });
    // Losing the signalling server does not affect players already connected, but new ones need it.
    peer.on('disconnected', () => {
      if (cur !== s || !s.live) return;
      setTimeout(() => { if (cur === s && peer.disconnected && !peer.destroyed) peer.reconnect(); }, retry);
      retry = Math.min(30000, retry * 2);
    });
    peer.on('connection', conn => {
      const waiting = s.links.size - players(s).length;
      if (cur !== s || conn.serialization !== 'raw' || waiting >= 8) return conn.close();
      addLink(s, conn);
    });
    peer.on('call', call => call.close());
  }

  net.host = async ({ name } = {}) => {
    if (cur) throw netError('in-use');
    if (!PeerClass) throw netError('network');
    const s = start(true, HOST_MS);
    net.isHost = true; net.id = 0;
    net.peers.set(0, { id: 0, name: cleanName(name), ping: 0 });
    try { openHost(s, 5); } catch { end(s, 'lost', netError('network')); }
    return s.promise;
  };

  const token = randomText(24);                     // private to us and the host, see onHello
  net.join = async (code, { name } = {}) => {
    if (cur) throw netError('in-use');
    if (!PeerClass) throw netError('network');
    code = String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 5 || [...code].some(c => !ALPHABET.includes(c))) throw netError('not-found');
    const s = start(false, JOIN_MS);
    net.code = code;
    const fail = e => { if (!s.live) end(s, 'lost', netError(e?.type === 'peer-unavailable' ? 'not-found' : 'network')); };
    try {
      const peer = s.peer = newPeer(PREFIX + 'g-' + randomText(16));
      peer.on('error', fail);
      peer.on('open', () => {
        if (cur !== s || s.links.size) return;
        const conn = peer.connect(PREFIX + code, { serialization: 'raw', reliable: true });
        const l = addLink(s, conn);
        conn.on('error', fail);
        conn.on('open', () => {
          if (cur !== s) return;
          try { openState(l); } catch (e) { return fail(e); }
          tell(l, 'hello', VERSION, cleanName(name), token);
        });
      });
    } catch (e) { fail(e); }
    return s.promise;
  };

  net.leave = () => { if (cur) end(cur, 'left', Object.assign(netError('network', 'Avbrutt.'), { cancelled: true })); };

  net.sendState = arr => {
    const s = cur, t = now();
    if (!s?.live || t < s.nextState - 2) return;    // -2 ms: 60 Hz frames must not alias down to 20 Hz
    if (!Array.isArray(arr) || !arr.length || arr.length > MAX_STATE || !arr.every(Number.isFinite)) return;
    s.nextState = Math.max(s.nextState + STATE_MS, t);
    const f = Float64Array.of(0, ++s.seq, t, ...arr);   // uid 0 = host; the host replaces it for guests
    for (const l of players(s)) sendBinary(l, f);
  };

  // Returns false if it could not be sent (not connected, unknown receiver, or too large).
  net.send = (type, data = null, to) => {
    const s = cur;
    if (!s?.live || !isType(type)) return false;
    const text = JSON.stringify(['m', type, data]);
    if (text.length > (s.host ? HOST_TEXT : GUEST_TEXT)) { console.warn('net: for stor melding', type, text.length); return false; }
    const links = players(s).filter(l => !s.host || to === undefined || l.id === to);
    return links.map(l => sendRaw(l, text)).some(Boolean);
  };

  net.on = (ev, fn) => {
    if (!handlers.has(ev)) handlers.set(ev, new Set());
    handlers.get(ev).add(fn);
    return () => handlers.get(ev).delete(fn);
  };

  globalThis.addEventListener?.('pagehide', () => { if (cur) end(cur, 'left', netError('network'), true); });
  // Tell the others at once, so they apply the longer limit even if this tab is frozen a moment later.
  globalThis.document?.addEventListener('visibilitychange', () => {
    if (cur?.live) for (const l of players(cur)) tell(l, 'p', now(), hidden() ? 1 : 0);
  });
  return net;
}
