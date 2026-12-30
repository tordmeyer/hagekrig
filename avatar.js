// Remote player figure: one skinned mesh in tactical gear, posed entirely in code (foot planting, two-bone IK, no clips).
// Everything is solved in group space: metres, y up, feet at the origin, facing -z. Bones are a flat list, each given its full matrix.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const { Vector3, Quaternion, Matrix4, Euler, Color } = THREE;
const V = (x = 0, y = 0, z = 0) => new Vector3(x, y, z), clamp = (v, a, b) => v < a ? a : v > b ? b : v, mix = (a, b, k) => a + (b - a) * k;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt)), wrap = a => a - Math.round(a / 6.283185307) * 6.283185307;
const eul = new Euler(), quat = (x, y, z, order = 'YXZ', out = new Quaternion()) => out.setFromEuler(eul.set(x, y, z, order));
const fin = v => typeof v === 'number' && Number.isFinite(v);

const DELAY = 100, MAXEX = 120, REST_Y = .915; // ms behind, ms of extrapolation, pelvis height when standing
// Per weapon: grip and fore-end points, butt of the stock (long guns), muzzle, reload seconds, how far the torso is turned
const GUNS = [
  { grip: V(0, -.052, .058), fore: V(-.004, -.066, .040), tilt: .24, muzzle: V(0, .001, -.125), reload: .95, blade: -.12, kick: .035 },
  { grip: V(0, -.058, .165), fore: V(0, -.036, -.20), tilt: .62, butt: V(0, -.085, .475), muzzle: V(0, 0, -.65), reload: 1.5, blade: -.62, kick: .06 },
  { grip: V(0, -.085, .098), fore: V(0, -.030, -.235), tilt: .30, butt: V(0, -.040, .365), muzzle: V(0, 0, -.63), reload: 1.35, blade: -.5, kick: .022 }
];
const basis = (x, y, z) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x.normalize(), y.normalize(), z.normalize()));
// Hand frames relative to the gun (hand: -z fingers, +y back of the hand; thumb at -x on the right hand, +x on the left)
const HAND_R = basis(V(0, -1, 0), V(1, 0, 0), V(0, 0, 1)), HAND_L = basis(V(0, 1, 0), V(-1, 0, 0), V(0, 0, 1));
const FORE_L = basis(V(0, 0, -1), V(0, -1, 0), V(-1, 0, 0));
const FIST = V(0, -.036, -.092), WRAP = V(0, -.040, -.088); // centre of what the closed hand holds, in hand space

let A = null; // shared assets
export async function loadAvatar(base = './') {
  if (A) return A;
  const at = f => base + 'avatar/' + f, tl = new THREE.TextureLoader();
  const tex = async (f, srgb) => { const t = await tl.loadAsync(at(f)); t.flipY = false; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const [g, map, orm, nrm] = await Promise.all([new GLTFLoader().loadAsync(at('avatar.glb')), tex('avatar_col.jpg', true), tex('avatar_orm.jpg'), tex('avatar_nrm.jpg')]);
  g.scene.updateMatrixWorld(true);
  const gear = g.scene.getObjectByName('gear'), tint = g.scene.getObjectByName('tint'), sk = gear.skeleton, idx = {}, bind = {};
  sk.bones.forEach((b, i) => { const m = sk.boneInverses[i].clone().invert(); idx[b.name] = i; bind[b.name] = { p: V().setFromMatrixPosition(m), q: new Quaternion().setFromRotationMatrix(m) }; });
  return A = { gear: gear.geometry, tint: tint.geometry, inv: sk.boneInverses, names: sk.bones.map(b => b.name), idx, bind, map, orm, nrm };
}

/* ---------- scratch, shared by every figure (updates never interleave) ---------- */
const v1 = V(), v2 = V(), v3 = V(), v4 = V(), v5 = V(), bx = V(), by = V(), bz = V(), q1 = new Quaternion(), q2 = new Quaternion(), q3 = new Quaternion(), m1 = new Matrix4(), ONE = V(1, 1, 1), YUP = V(0, 1, 0), XAX = V(1, 0, 0);
// Quaternion for a limb: -z along dir, x along the bend axis n
function limbQ(dir, n, out) { bz.copy(dir).negate(); bx.copy(n).addScaledVector(bz, -n.dot(bz)).normalize(); by.crossVectors(bz, bx); return out.setFromRotationMatrix(m1.makeBasis(bx, by, bz)); }
const HITS = 15; // number of capsules, see shapes()
const result = { dist: 0, head: false };

export class Avatar {
  constructor({ material, gunSource, color = '#cc4433', name = '' }) {
    if (!A) throw new Error('loadAvatar() must finish first');
    this.name = name; this.color = color; this.gunSource = gunSource;
    this.group = new THREE.Group(); this.pos = V(); this.vx = this.vz = this.yaw = this.pitch = 0; this.alive = true; this.seen = false; this.flags = 0; this.w = 0;
    const tex = { map: A.map, normalMap: A.nrm, roughnessMap: A.orm, metalnessMap: A.orm, aoMap: A.orm, roughness: 1, metalness: 1, side: THREE.DoubleSide, shadowSide: THREE.BackSide, normalScale: new THREE.Vector2(1, -1) };
    this.mats = [material({ ...tex, color: new Color(1.9, 1.85, 1.8) }), material({ ...tex, vertexColors: true, color: new Color(color), emissive: new Color(color), emissiveIntensity: .12 })];
    this.bones = A.names.map(n => { const b = new THREE.Bone(); b.name = n; b.matrixAutoUpdate = false; this.group.add(b); return b; });
    this.skeleton = new THREE.Skeleton(this.bones, A.inv);
    this.meshes = [A.gear, A.tint].map((geo, i) => {
      const m = new THREE.SkinnedMesh(geo, this.mats[i]); m.bind(this.skeleton, new Matrix4()); m.castShadow = m.receiveShadow = true;
      m.boundingSphere = new THREE.Sphere(V(0, .85, 0), 1.7); m.boundingBox = new THREE.Box3(V(-1.7, -.8, -1.7), V(1.7, 2.6, 1.7)); this.group.add(m); return m;
    });
    // solved pose
    const pq = () => ({ p: V(), q: new Quaternion() });
    this.P = {}; for (const k of ['pelvis', 'spine', 'chest', 'head', 'handR', 'handL', 'footR', 'footL', 'gun']) this.P[k] = pq();
    this.S = {}; for (const k in this.P) this.S[k] = pq(); // snapshot at death
    this.J = { shR: V(), shL: V(), elR: V(), elL: V(), hipR: V(), hipL: V(), knR: V(), knL: V() };
    this.poleKn = { R: V(0, 0, -1), L: V(0, 0, -1) }; this.poleEl = { R: V(), L: V() };
    this.feet = { R: this.foot(1), L: this.foot(-1) };
    this.shape = new Float64Array(HITS * 7);
    this.buf = []; this.stat = { last: 0, gap: 33, seq: -1 };
    this.ph = 0; this.k = { ads: 0, run: 0, air: 0, reload: 0, move: 0, kick: 0, swap: 0, vf: 0, vr: 0, hip: 0, land: 0, pitch: 0 }; this.tRel = 0; this.time = Math.random() * 9; this.tDead = 0; this.bornAt = -1e9; this.diedAt = -1e9; this.spin = 0;
    this.guns = []; this.shown = 0; this.setGun(0); this.animate(0);
  }
  foot(s) { return { s, p: V(s * .12, 0, 0), from: V(), yaw: 0, fromYaw: 0, pitch: 0, down: true, t: 1, fresh: true }; }
  setGun(i) {
    this.shown = i;
    if (!this.guns[i]) {
      const g = this.guns[i] = this.gunSource(i); g.traverse(m => { if (m.isMesh) m.castShadow = true; }); g.matrixAutoUpdate = false; this.group.add(g);
      const mag = i !== 1 && g.getObjectByName('mag'); g.userData.mag = mag || null; if (mag) g.userData.home = mag.position.clone();
    }
    this.guns.forEach((g, k) => { if (g) g.visible = k === i; });
  }

  /* ---------- network ---------- */
  push(a, recv) {
    if (!Array.isArray(a) || a.length < 10) return; for (let i = 0; i < 10; i++) if (!fin(a[i])) return;
    const s = this.stat, silent = recv - s.last > 1500; if (a[0] <= s.seq && !silent) return; // late or duplicate
    const dead = !!(a[7] & 16);
    if (dead && recv - this.bornAt < 700) return; // sent before the respawn we already know about
    // even out arrival jitter: states are sent at a steady rate, so trust the average spacing more than each arrival
    const last = this.buf[this.buf.length - 1]; let t = recv;
    if (last && !silent) { const gap = recv - s.last; if (gap < 200) s.gap += (gap - s.gap) * .05; const est = last.t + s.gap; t = Math.abs(recv - est) < 80 ? est + (recv - est) * .15 : recv; if (t <= last.t) t = last.t + 1; }
    s.last = recv; s.seq = a[0];
    const n = { t, x: a[1], y: a[2], z: a[3], yaw: a[4], pitch: clamp(a[5], -1.55, 1.55), w: clamp(a[6] | 0, 0, 2), flags: a[7] | 0, vx: clamp(a[8], -20, 20), vz: clamp(a[9], -20, 20) };
    if (last && Math.hypot(n.x - last.x, n.y - last.y, n.z - last.z) > 3) { this.buf.length = 0; this.place(n.x, n.y, n.z, n.yaw); }
    if (!this.seen) this.place(n.x, n.y, n.z, n.yaw);
    this.buf.push(n); if (this.buf.length > 40) this.buf.shift();
    if (dead) { if (this.alive) this.die(); } else if (!this.alive && recv - this.diedAt > 1200) this.respawn(n.x, n.y, n.z, n.yaw, recv);
  }
  place(x, y, z, yaw) { this.pos.set(x, y, z); this.yaw = yaw; this.vx = this.vz = 0; this.seen = true; for (const f of [this.feet.R, this.feet.L]) { f.fresh = true; f.down = true; f.t = 1; } }
  sample(now) {
    const b = this.buf, t = now - DELAY; if (!b.length) return;
    while (b.length > 2 && b[1].t <= t) b.shift();
    const p = b[0], n = b[1]; let s = p;
    if (n && t >= p.t) {
      const k = clamp((t - p.t) / (n.t - p.t), 0, 1); s = k < .5 ? p : n;
      this.pos.set(mix(p.x, n.x, k), mix(p.y, n.y, k), mix(p.z, n.z, k)); this.yaw = p.yaw + wrap(n.yaw - p.yaw) * k; this.pitch = mix(p.pitch, n.pitch, k); this.vx = mix(p.vx, n.vx, k); this.vz = mix(p.vz, n.vz, k);
      if (k === 1) this.extra(n, t);
    } else { this.pos.set(p.x, p.y, p.z); this.yaw = p.yaw; this.pitch = p.pitch; this.vx = p.vx; this.vz = p.vz; if (t > p.t) this.extra(p, t); }
    this.flags = s.flags; if (s.w !== this.w) { this.w = s.w; this.k.swap = 1; }
  }
  extra(s, t) { const e = Math.min(t - s.t, MAXEX) / 1000; this.pos.x = s.x + s.vx * e; this.pos.z = s.z + s.vz * e; if (t - s.t > 400) this.vx = this.vz = 0; }

  /* ---------- events ---------- */
  shoot() { this.k.kick = 1; this.k.reload = 0; }
  die() {
    if (!this.alive) return; this.alive = false; this.tDead = 0; this.diedAt = performance.now(); this.spin = Math.random() * .7 - .35; this.side = Math.random() < .5 ? -1 : 1;
    for (const k in this.P) { this.S[k].p.copy(this.P[k].p); this.S[k].q.copy(this.P[k].q); }
    const g = this.guns[this.shown], u = g.userData; if (u.mag) u.mag.position.copy(u.home);
  }
  respawn(x, y, z, yaw = 0, now = performance.now()) {
    if (![x, y, z, yaw].every(fin)) return;
    this.buf.length = 0; this.stat.last = 0; this.stat.seq = -1; this.bornAt = now; this.alive = true; this.flags = 0; this.pitch = 0; this.w = 0; this.setGun(0);
    for (const k in this.k) this.k[k] = 0; this.place(x, y, z, yaw);
  }
  muzzle(out) { const g = this.P.gun; return out.copy(GUNS[this.shown].muzzle).applyQuaternion(g.q).add(g.p).applyAxisAngle(YUP, this.yaw).add(this.pos); }
  dispose() { this.group.removeFromParent(); this.skeleton.dispose(); for (const m of this.mats) m.dispose(); } // geometry, textures and guns are shared

  update(dt, now) {
    dt = clamp(dt, 0, .1); if (this.alive) this.sample(now); this.animate(dt);
    this.group.position.copy(this.pos); this.group.rotation.set(0, this.yaw, 0);
    const pulse = this.alive && this.flags & 32 ? .45 + .35 * Math.sin(this.time * 9) : .12; this.mats[1].emissiveIntensity = pulse; // spawn protection glows
  }

  /* ---------- pose ---------- */
  animate(dt) {
    this.time += dt; if (this.alive) this.live(dt); else this.dying(dt);
    this.solve();
  }
  live(dt) {
    const k = this.k, P = this.P, B = A.bind, fl = this.flags, sn = Math.sin(this.yaw), cs = Math.cos(this.yaw), speed = Math.hypot(this.vx, this.vz), G = GUNS[this.shown];
    // velocity in the figure's frame: forward and right
    k.vf = damp(k.vf, -this.vx * sn - this.vz * cs, 14, dt); k.vr = damp(k.vr, this.vx * cs - this.vz * sn, 14, dt);
    const air = fl & 4 ? 1 : 0; if (k.air > .5 && !air) k.land = 1;
    k.air = damp(k.air, air, air ? 14 : 22, dt); k.land = damp(k.land, 0, 9, dt); k.ads = damp(k.ads, fl & 1, 12, dt); k.move = damp(k.move, speed > .35 ? 1 : 0, 10, dt); k.kick = damp(k.kick, 0, 13, dt); k.pitch = damp(k.pitch, this.pitch, 30, dt);
    const rel = fl & 8 ? 1 : 0; this.tRel = rel ? this.tRel + dt : 0; k.reload = damp(k.reload, rel, 12, dt); k.run = damp(k.run, fl & 2 && !rel && k.kick < .2 ? 1 : 0, 9, dt);
    if (k.swap > 0) { const b = k.swap; k.swap = Math.max(0, k.swap - dt / .36); if (b > .5 && k.swap <= .5) this.setGun(this.w); }
    // hips turn towards the direction of travel; walking backwards turns them the other way
    let dir = Math.atan2(-k.vr, k.vf); if (Math.abs(dir) > 1.75) dir -= Math.sign(dir) * Math.PI;
    const long = !!G.butt, stance = long ? -.42 : -.12; k.hip = damp(k.hip, mix(stance, clamp(dir * .62, -.85, .85), k.move), 9, dt);
    this.walk(dt, speed, sn, cs);
    const c = this.ph * 6.2832, jog = smooth(2.2, 5, speed) * k.move * (1 - k.air), bob = k.move * (1 - k.air) * (jog > 0 ? Math.cos(2 * c - 1.1) * mix(.014, .030, jog) : Math.cos(2 * c - 1.1) * .014), breath = Math.sin(this.time * 1.9) * .004;
    const pit = k.pitch, lean = .035 + clamp(k.vf, -4, 7) * .026 + k.run * .06 + k.land * .16, roll = -clamp(k.vr, -5, 5) * .018;
    P.pelvis.p.set(Math.cos(c) * .014 * k.move, REST_Y - .02 * jog - bob - k.land * .13 + k.air * .02 - Math.abs(k.hip) * .012 * (1 - k.move), 0);
    quat(-lean * .55, k.hip, roll + Math.cos(c) * .035 * k.move, 'XYZ', P.pelvis.q);
    const tw = Math.sin(c) * .05 * k.move, blade = mix(G.blade, G.blade * .55, k.run);
    quat(-lean - k.kick * -.05 + pit * (pit > 0 ? .34 : .46) + breath, blade + tw, roll * .5, 'XYZ', P.chest.q);
    this.torso();
    // the eye belongs over the feet: let the hips take up most of the shift from leaning
    const dx = clamp(-P.head.p.x * .8, -.1, .1), dz = clamp((-.03 - P.head.p.z) * .75 - .03 * lean, -.17, .17);
    for (const n of ['pelvis', 'spine', 'chest', 'head']) { P[n].p.x += dx; P[n].p.z += dz; }
    quat(pit * .94 - .03 - k.run * .05, -.04 * k.ads, long ? -.10 - .14 * k.ads : 0, 'XYZ', P.head.q);
    this.holdGun(G, pit);
  }
  torso() { // chain pelvis -> spine -> chest -> head positions from the pelvis and chest orientations
    const P = this.P, B = A.bind; P.spine.q.slerpQuaternions(P.pelvis.q, P.chest.q, .5);
    P.spine.p.subVectors(B.spine.p, B.pelvis.p).applyQuaternion(P.pelvis.q).add(P.pelvis.p); P.chest.p.subVectors(B.chest.p, B.spine.p).applyQuaternion(P.spine.q).add(P.spine.p); P.head.p.subVectors(B.head.p, B.chest.p).applyQuaternion(P.chest.q).add(P.chest.p); P.head.p.y -= .016;
  }
  chestPoint(x, y, z, out) { const B = A.bind.chest.p; return out.set(x - B.x, y - B.y, z - B.z).applyQuaternion(this.P.chest.q).add(this.P.chest.p); }
  holdGun(G, pit) {
    const k = this.k, P = this.P, g = P.gun, long = !!G.butt, low = Math.sin(k.swap * Math.PI), rl = k.reload, run = k.run, rk = k.kick;
    // aim, then turn away for running, reloading and swapping
    quat(pit + rk * .055, 0, 0, 'XYZ', g.q);
    if (long) quat(-run * .55 + rl * .30 - low * .8, run * .75 + rl * .22, run * .15 - rl * .42, 'YXZ', q1); else quat(run * .25 + rl * .45 - low * .9, run * .12 + rl * .12, -rl * .55, 'YXZ', q1);
    g.q.multiply(q1);
    if (long) { // stock in the shoulder pocket
      this.chestPoint(mix(.118, .098, k.ads), mix(1.368, 1.415, k.ads) - run * .07 - rl * .03, -.105 + rk * G.kick, v1);
      g.p.copy(G.butt).multiplyScalar(-1).applyQuaternion(g.q).add(v1);
    } else {
      v1.set(0, .105, -.05).applyQuaternion(P.head.q).add(P.head.p); quat(pit, 0, 0, 'XYZ', q2);
      v2.set(mix(.035, 0, k.ads) + run * .06, mix(-.155, -.045, k.ads) - run * .20 - rl * .07 - low * .15, mix(-.40, -.43, k.ads) + run * .12 + rl * .10 + rk * G.kick).applyQuaternion(q2); g.p.copy(v1).add(v2);
    }
    // right hand on the grip
    quat(-G.tilt, 0, 0, 'XYZ', q2); P.handR.q.copy(g.q).multiply(q2).multiply(HAND_R); v1.copy(G.grip).applyQuaternion(g.q).add(g.p); P.handR.p.copy(FIST).applyQuaternion(P.handR.q).negate().add(v1);
    // left hand: over the right one on the pistol, under the fore-end on the long guns
    if (long) { quat(0, .62, 0, 'YXZ', q2); quat(0, 0, -.55, 'XYZ', q3); P.handL.q.copy(g.q).multiply(q3).multiply(q2).multiply(FORE_L); } else { quat(-G.tilt - .45, .22, 0, 'XYZ', q2); P.handL.q.copy(g.q).multiply(q2).multiply(HAND_L); }
    v2.copy(long ? WRAP : FIST); if (!long) { v2.x += .004; v2.y -= .014; }
    v2.applyQuaternion(P.handL.q); v1.copy(G.fore);
    this.chestPoint(-.185, 1.425, .01, v4); let slide = 0;
    for (let i = 0; i < 3; i++) { v3.copy(v1); v3.z += slide; v3.applyQuaternion(g.q).add(g.p).sub(v2); const over = v3.distanceTo(v4) - .565; if (over <= 0 || !long) break; slide = Math.min(.12, slide + over * 1.15); }
    P.handL.p.copy(v3);
    if (rl > .01) this.reloadHand(G, rl);
    const s = this.guns[this.shown].userData; if (s.mag && rl <= .01) s.mag.position.copy(s.home);
    this.poleEl.R.set(.62, -1, .30).applyQuaternion(P.chest.q); this.poleEl.L.set(-.42, -1, .05).applyQuaternion(P.chest.q);
    if (!long) { this.poleEl.R.set(.55, -1, .1); this.poleEl.L.set(-.55, -1, .1); }
  }
  reloadHand(G, rl) { // left hand: weapon -> pouch on the belt -> weapon; the magazine travels with it
    const P = this.P, i = this.shown, g = P.gun, T = i === 1 ? .5 : G.reload, u = i === 1 ? this.tRel / T % 1 : Math.min(1, this.tRel / T), out = smooth(.02, .20, u), belt = smooth(.18, .42, u) * (1 - smooth(.50, .74, u)), back = smooth(.86, 1, u);
    v5.copy(i === 0 ? v1.set(-.012, -.135, .060) : i === 1 ? v1.set(-.01, -.075, -.03) : v1.set(-.012, -.205, -.075)).applyQuaternion(g.q).add(g.p); // where the magazine or shell goes in
    quat(.5, -.35, .2, 'YXZ', q2); q3.copy(g.q).multiply(q2).multiply(HAND_L); v2.copy(FIST).applyQuaternion(q3).negate(); v5.add(v2);
    this.chestPoint(-.13, 1.13, -.225, v4); v5.lerp(v4, belt); const w = rl * out * (1 - back); P.handL.p.lerp(v5, w); P.handL.q.slerp(q3, w);
    const d = this.guns[i].userData; if (!d.mag) return;
    if (u > .1 && u < .76) { v4.copy(FIST).applyQuaternion(P.handL.q).add(P.handL.p).sub(g.p).applyQuaternion(q2.copy(g.q).invert()); v4.sub(i === 0 ? v1.set(-.012, -.135, .060) : v1.set(-.012, -.205, -.075)); d.mag.position.copy(d.home).addScaledVector(v4, smooth(.1, .2, u) * (1 - smooth(.70, .76, u))); } else d.mag.position.copy(d.home);
  }
  // Feet: each one is locked to a world position while it carries weight, and swings to a predicted landing point in between
  walk(dt, speed, sn, cs) {
    const k = this.k, move = speed > .35, cyc = speed < 3 ? mix(1.05, .74, smooth(.8, 3, speed)) : mix(.74, .56, smooth(3, 6.6, speed)), reach = Math.min(.80, .36 + .12 * speed) * (1 - .22 * Math.min(1, Math.abs(k.vr) / Math.max(speed, 1))), duty = clamp(reach / (Math.max(speed, .4) * cyc), .22, .62);
    if (move) this.ph = (this.ph + dt / cyc) % 1; const long = !!GUNS[this.shown].butt;
    for (const f of [this.feet.R, this.feet.L]) {
      const s = f.s, P = this.P[s > 0 ? 'footR' : 'footL'];
      // resting spot in the figure's frame; feet close in on the line of travel when moving
      let rx = s * mix(.135, .085, k.move), rz = mix(long ? s * .15 : s * .07, 0, k.move) - .055, ryaw = k.hip + mix(s > 0 ? -.34 : .12, -s * .06, k.move);
      const hx = rx * Math.cos(k.hip * k.move) + rz * Math.sin(k.hip * k.move), hz = -rx * Math.sin(k.hip * k.move) + rz * Math.cos(k.hip * k.move);
      const wx = this.pos.x + hx * cs + hz * sn, wz = this.pos.z - hx * sn + hz * cs, wyaw = this.yaw + ryaw; let lift = 0, tip = 0;
      if (f.fresh) { f.p.set(wx, this.pos.y, wz); f.yaw = wyaw; f.fresh = false; f.down = true; f.t = 1; }
      if (k.air > .35 && this.flags & 4) { // tucked while in the air
        f.p.x = damp(f.p.x, wx + sn * (s > 0 ? -.10 : .16), 16, dt); f.p.z = damp(f.p.z, wz + cs * (s > 0 ? -.10 : .16), 16, dt); f.p.y = this.pos.y; f.yaw = damp(f.yaw, f.yaw + wrap(wyaw - f.yaw), 14, dt); f.down = true; f.t = 1; f.lift = damp(f.lift || 0, s > 0 ? .24 : .13, 12, dt); lift = f.lift; tip = -.45;
      } else if (move) {
        const u = (this.ph + (s > 0 ? 0 : .5)) % 1;
        if (u < duty) { if (!f.down) { f.down = true; f.p.y = this.pos.y; } const q = u / duty, fw = clamp(k.vf / 2.5, -1, 1); tip = fw >= 0 ? -smooth(.55, 1, q) * .75 * fw + (1 - smooth(0, .18, q)) * .22 * fw : -(1 - smooth(0, .35, q)) * .40 * -fw; f.t = 1; }
        else {
          if (f.down) { f.down = false; f.from.copy(f.p); f.fromYaw = f.yaw; }
          const q = (u - duty) / (1 - duty), e = q * q * (3 - 2 * q), rest = (1 - q) * (1 - duty) * cyc, ahead = rest + duty * cyc * .5, back = Math.min(.13, speed * .03) / Math.max(speed, .1), tx = wx + this.vx * (ahead - back), tz = wz + this.vz * (ahead - back), fw = clamp(k.vf / 2.5, -1, 1), rn = smooth(2.5, 5.5, speed);
          f.p.set(mix(f.from.x, tx, e), mix(f.from.y, this.pos.y, e), mix(f.from.z, tz, e)); f.yaw = f.fromYaw + wrap(wyaw - f.fromYaw) * e;
          lift = Math.sin(Math.PI * Math.pow(q, .8)) * mix(.07, .20, rn); tip = fw >= 0 ? mix(-.75, .22, smooth(.15, .95, q)) * fw - Math.sin(Math.PI * q) * .35 * rn * fw : mix(0, -.40, q) * -fw; f.t = 1;
        }
        f.lift = lift;
      } else { // standing: step only when the body has turned or drifted away from the foot
        const o = f === this.feet.R ? this.feet.L : this.feet.R, off = Math.hypot(f.p.x - wx, f.p.z - wz), dy = Math.abs(wrap(f.yaw - wyaw));
        if (!f.down) { f.down = true; f.t = 0; f.from.copy(f.p); f.fromYaw = f.yaw; f.h0 = f.lift || 0; } else if (f.t >= 1 && o.t >= 1 && (off > .10 || dy > .5 || Math.abs(f.p.y - this.pos.y) > .03)) { f.t = 0; f.from.copy(f.p); f.fromYaw = f.yaw; f.h0 = 0; }
        if (f.t < 1) { f.t = Math.min(1, f.t + dt / .24); const e = smooth(0, 1, f.t); f.p.set(mix(f.from.x, wx, e), mix(f.from.y, this.pos.y, e), mix(f.from.z, wz, e)); f.yaw = f.fromYaw + wrap(wyaw - f.fromYaw) * e; lift = Math.max(Math.sin(Math.PI * f.t) * .055, (f.h0 || 0) * (1 - e)); tip = -Math.sin(Math.PI * f.t) * .25; }
        f.lift = lift;
      }
      f.pitch = damp(f.pitch, tip, 26, dt);
      // sole to ankle, rolling over the ball of the foot when the heel lifts and over the heel when the toes do
      const x = f.p.x - this.pos.x, z = f.p.z - this.pos.z; quat(f.pitch, f.yaw - this.yaw, 0, 'YXZ', P.q); const pz = f.pitch < 0 ? -.10 : .06; quat(0, f.yaw - this.yaw, 0, 'YXZ', q1);
      P.p.set(0, .085, .02 - pz + 0).applyQuaternion(P.q).add(v1.set(0, 0, pz + .055).applyQuaternion(q1)); P.p.x += x * cs - z * sn; P.p.z += x * sn + z * cs; P.p.y += f.p.y - this.pos.y + lift;
      this.poleKn[s > 0 ? 'R' : 'L'].set(s * .10, .0, -1).applyAxisAngle(YUP, (k.hip + wrap(f.yaw - this.yaw)) * .5);
    }
  }
  /* ---------- death: knees give way, then the body tips over backwards and settles ---------- */
  dying(dt) {
    const t = this.tDead += dt, P = this.P, S = this.S, sd = this.side, sp = this.spin, a = smooth(0, .36, t), fall = clamp((t - .26) / .50, 0, 1), b = fall * fall * (2.2 - 1.2 * fall), jolt = t > .76 ? Math.sin((t - .76) * 20) * Math.exp(-(t - .76) * 11) * .03 : 0;
    const key = (o, s, x1, y1, z1, q1_, x2, y2, z2, q2_) => { o.p.copy(s.p).lerp(v1.set(x1, y1, z1), a).lerp(v2.set(x2, y2, z2), b); if (q1_) o.q.copy(s.q).slerp(q1_, a).slerp(q2_, b); };
    key(P.pelvis, S.pelvis, S.pelvis.p.x, .50, S.pelvis.p.z + .10, quat(.10, sp * .3, 0, 'YXZ', q1), sd * .05, .135 + jolt, .24, quat(1.36, sp, sd * .10, 'YXZ', q2));
    P.chest.q.copy(S.chest.q).slerp(quat(-.38, sp * .4, sd * .12, 'YXZ', q1), a).slerp(quat(1.28 + jolt * 2, sp, -sd * .06, 'YXZ', q2), b); this.torso();
    P.head.q.copy(S.head.q).slerp(quat(-.75, sp * .3, sd * .25, 'YXZ', q1), a).slerp(quat(1.78 + jolt * 4, sp - sd * .35, sd * .1, 'YXZ', q2), smooth(.1, 1, b));
    for (const s of [1, -1]) {
      const R = s > 0, h = R ? P.handR : P.handL, hs = R ? S.handR : S.handL, f = R ? P.footR : P.footL, fs = R ? S.footR : S.footL, far = s === sd;
      quat(-1.1, 0, s * .5, 'YXZ', q1); quat(-.10, sp + s * (far ? -1.25 : -2.15), s * (far ? 2.85 : .15), 'YXZ', q2);
      key(h, hs, s * .27, .62, S.pelvis.p.z - .20, q1, 0, 0, 0, q2);
      // lying: arm thrown out from the shoulder on the ground
      this.chestPoint(s * .185, 1.425, .01, v3); v4.set(s * (far ? .44 : .30), 0, far ? -.10 : .30).applyAxisAngle(YUP, sp).add(v3); v4.y = .055; h.p.copy(hs.p).lerp(v1.set(s * .27, .62, S.pelvis.p.z - .20), smooth(.08, .50, t)).lerp(v4, b);
      quat(-.55, sp * .2 - s * .15, 0, 'YXZ', q1); quat(.95 - (far ? 0 : .75), sp - s * (far ? .55 : .25), 0, 'YXZ', q2); const g0 = Math.max(.12, Math.min(fs.p.y, .16));
      key(f, fs, fs.p.x, g0, fs.p.z, q1, s * (far ? .20 : .17), .088, far ? -.56 : -.38, q2);
      this.poleKn[R ? 'R' : 'L'].set(s * (.2 + b * .9), b * .55, -1 + b).normalize(); this.poleEl[R ? 'R' : 'L'].set(s * .8, -.6 + .3 * b, .4);
    }
    // the weapon drops beside the body and comes to rest on its side
    const g = P.gun, tf = clamp(t / .48, 0, 1), y1 = .032, bounce = t > .48 ? Math.abs(Math.sin((t - .48) * 13)) * .05 * Math.exp(-(t - .48) * 8) : 0;
    g.p.set(S.gun.p.x + .30 * smooth(0, .6, t), mix(S.gun.p.y, y1, tf * tf) + bounce, S.gun.p.z - .10 * smooth(0, .6, t)); g.q.copy(S.gun.q).slerp(quat(0, .9 + sp, 1.571, 'YXZ', q1), smooth(0, .46, t));
  }

  /* ---------- limbs, bone matrices and hit shapes ---------- */
  set(name, p, q) { const b = this.bones[A.idx[name]]; b.matrix.compose(p, q, ONE); b.matrixWorldNeedsUpdate = true; }
  // a -> joint -> c with lengths l1, l2; pulls c in when it is out of reach
  limb(a, c, pole, l1, l2, mid, up, joint, low) {
    v1.subVectors(c, a); let d = v1.length(); const mx = (l1 + l2) * .998, mn = Math.abs(l1 - l2) + .10; if (d > mx) { c.copy(a).addScaledVector(v1, mx / d); d = mx; } else if (d < mn) d = mn; v1.normalize();
    v2.copy(pole).addScaledVector(v1, -pole.dot(v1)).normalize(); const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - x * x)); mid.copy(a).addScaledVector(v1, x).addScaledVector(v2, h);
    v3.subVectors(mid, a).normalize(); v4.subVectors(c, mid).normalize(); v5.crossVectors(v2, v1); // bend axis, stable when the limb is straight
    limbQ(v3, v5, q1); limbQ(v4, v5, q2); q3.slerpQuaternions(q1, q2, .5); this.set(up, a, q1); this.set(joint, mid, q3); this.set(low, mid, q2);
  }
  solve() {
    const P = this.P, B = A.bind, J = this.J; for (const n of ['pelvis', 'spine', 'chest', 'head']) this.set(n, P[n].p, P[n].q);
    for (const s of ['R', 'L']) {
      const sg = s === 'R' ? 1 : -1, sh = J['sh' + s], hip = J['hip' + s], hand = P['hand' + s], foot = P['foot' + s], b = B[s + 'up'].p, l1 = .285, l2 = .255;
      this.chestPoint(b.x, b.y, b.z, sh); v1.subVectors(hand.p, sh); const need = v1.length() - .50; if (need > 0) sh.addScaledVector(v1.normalize(), Math.min(.055, need)); // the shoulder follows a long reach
      this.limb(sh, hand.p, this.poleEl[s], l1, l2, J['el' + s], s + 'up', s + 'elb', s + 'fore'); this.set(s + 'hand', hand.p, hand.q);
      hip.subVectors(B[s + 'thigh'].p, B.pelvis.p).applyQuaternion(P.pelvis.q).add(P.pelvis.p); this.limb(hip, foot.p, this.poleKn[s], .4307, .4171, J['kn' + s], s + 'thigh', s + 'knee', s + 'shin'); this.set(s + 'foot', foot.p, foot.q);
    }
    const g = this.guns[this.shown]; g.matrix.compose(P.gun.p, P.gun.q, ONE); g.matrixWorldNeedsUpdate = true;
    this.shapes();
  }
  cap(i, a, b, r) { const s = this.shape, o = i * 7; s[o] = a.x; s[o + 1] = a.y; s[o + 2] = a.z; s[o + 3] = b.x; s[o + 4] = b.y; s[o + 5] = b.z; s[o + 6] = r; }
  shapes() {
    const P = this.P, J = this.J, at = (o, x, y, z, out) => out.set(x, y, z).applyQuaternion(o.q).add(o.p);
    this.cap(0, at(P.head, 0, .150, .012, v1), at(P.head, 0, .118, -.018, v2), .128); // helmet and mask: shape 0 is the head
    this.cap(1, at(P.pelvis, -.06, -.01, .0, v1), at(P.pelvis, .06, -.01, .0, v2), .135);
    this.cap(2, at(P.chest, -.055, -.12, .005, v1), at(P.chest, .055, -.12, .005, v2), .155);
    this.cap(3, at(P.chest, -.065, .06, .01, v1), at(P.chest, .065, .06, .01, v2), .165);
    this.cap(4, at(P.chest, -.13, .185, .005, v1), at(P.chest, .13, .185, .005, v2), .080);
    let i = 5; for (const s of ['R', 'L']) { const f = P['foot' + s]; this.cap(i++, J['sh' + s], J['el' + s], .068); this.cap(i++, J['el' + s], P['hand' + s].p, .052); this.cap(i++, J['hip' + s], J['kn' + s], .088); this.cap(i++, J['kn' + s], f.p, .066); }
    for (const f of [P.footR, P.footL]) this.cap(i++, at(f, 0, -.035, .02, v1), at(f, 0, -.04, -.14, v2), .047);
  }
  hit(ro, rd, max = Infinity) {
    if (!this.alive) return null;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw), wx = ro.x - this.pos.x, oy = ro.y - this.pos.y, wz = ro.z - this.pos.z, ox = wx * c - wz * s, oz = wx * s + wz * c, dx = rd.x * c - rd.z * s, dy = rd.y, dz = rd.x * s + rd.z * c;
    const m = -(ox * dx + (oy - .9) * dy + oz * dz), px = ox + dx * m, py = oy - .9 + dy * m, pz = oz + dz * m; if (px * px + py * py + pz * pz > 1.7) return null; // nowhere near
    let best = max, head = false, any = false; const S = this.shape;
    for (let i = 0; i < HITS; i++) { const t = rayCap(ox, oy, oz, dx, dy, dz, S, i * 7); if (t >= 0 && t < best) { best = t; head = i === 0; any = true; } }
    if (!any) return null; result.dist = best; result.head = head; return result;
  }
}
// Distance along a unit ray to a capsule, or -1
function rayCap(ox, oy, oz, dx, dy, dz, S, o) {
  const bx = S[o + 3] - S[o], by = S[o + 4] - S[o + 1], bz = S[o + 5] - S[o + 2], ax = ox - S[o], ay = oy - S[o + 1], az = oz - S[o + 2], r = S[o + 6];
  const bb = bx * bx + by * by + bz * bz, bd = bx * dx + by * dy + bz * dz, ba = bx * ax + by * ay + bz * az, da = dx * ax + dy * ay + dz * az, aa = ax * ax + ay * ay + az * az, a = bb - bd * bd; let b = bb * da - ba * bd, c = bb * aa - ba * ba - r * r * bb, h = b * b - a * c, y = -1;
  if (a > 1e-9) { if (h < 0) return -1; const t = (-b - Math.sqrt(h)) / a; y = ba + t * bd; if (y > 0 && y < bb) return t; }
  const e = y <= 0 ? 0 : 1, cx = ax - bx * e, cy = ay - by * e, cz = az - bz * e; b = dx * cx + dy * cy + dz * cz; c = cx * cx + cy * cy + cz * cz - r * r; h = b * b - c; return h > 0 ? -b - Math.sqrt(h) : -1;
}
