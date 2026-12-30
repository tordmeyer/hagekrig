// Huset: egen Blender-modell. Våpen: laget for spillet. Hender: @webxr-input-profiles/assets, MIT-lisens, (c) 2019 Amazon.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createDuel } from './duel.js?v=2';

const $ = id => document.getElementById(id);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const rnd = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('hagekrig.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('hagekrig.' + k, JSON.stringify(v)); } catch {} }
};

/* ---------- renderer, sky, light ---------- */
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  $('play').textContent = 'WebGL mangler';
  $('note').textContent = 'Nettleseren støtter ikke 3D-grafikk (WebGL 2). Prøv en oppdatert Chrome, Safari eller Firefox.';
  throw e;
}
const ratioFor = q => Math.min(devicePixelRatio || 1, [1.5, .75, 2][q] || 1.5);
let pixelRatio = 1;
renderer.setPixelRatio(pixelRatio);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = .95;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.autoClear = false;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xd9b79a, 45, 170);
const camera = new THREE.PerspectiveCamera(74, 1, .06, 400);
camera.rotation.order = 'YXZ';
const gunScene = new THREE.Scene(), gunCam = new THREE.PerspectiveCamera(55, 1, .01, 10);
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = gunCam.aspect = w / h;
  camera.updateProjectionMatrix(); gunCam.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

const SUN = V(.8, .42, .36).normalize();
const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 20), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { s: { value: SUN } },
  vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `varying vec3 d;uniform vec3 s;
  float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5);}
  float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
  void main(){vec3 v=normalize(d);float y=max(v.y,0.),k=pow(1.-y,3.5),c=max(dot(v,s),0.);
  vec3 col=mix(vec3(.17,.32,.60),vec3(.93,.62,.40),k);
  vec2 p=v.xz/(y+.12)*1.3;float f=n(p)*.5+n(p*2.1+3.)*.27+n(p*4.3)*.15+n(p*9.)*.08;
  float cl=smoothstep(.48,.78,f)*smoothstep(.02,.2,y);
  col=mix(col,mix(vec3(.72,.55,.55),vec3(1.25,.86,.6),pow(c,2.)),cl*.8);
  col+=vec3(1.,.55,.22)*pow(c,9.)*.5+vec3(3.,2.1,1.2)*smoothstep(.9985,.9993,c);
  gl_FragColor=vec4(col,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  }` }));
sky.renderOrder = -1; scene.add(sky);
const sun = new THREE.DirectionalLight(0xffffff, 1);
sun.color.setRGB(5.2, 3.7, 2.1);
sun.position.set(-4, -2, 6).addScaledVector(SUN, 80); sun.target.position.set(-4, -2, 6);
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -.0004; sun.shadow.normalBias = .03;
Object.assign(sun.shadow.camera, { left: -47, right: 47, top: 34, bottom: -34, near: 5, far: 170 });
scene.add(sun, sun.target);

/* ---------- baked light volume, patched into every world material ---------- */
const VU = { vA: { value: null }, vB: { value: null }, vLo: { value: V() }, vSz: { value: V(1, 1, 1) }, vMx: { value: 1 } };
const volGLSL = `
varying vec3 vWP;uniform sampler3D vA,vB;uniform vec3 vLo,vSz;uniform float vMx;
vec3 volE(vec3 p,vec3 n){vec3 q=(p+n*.2-vLo)/vSz;vec3 o=vec3(.95,.92,.95)*(1.25+.75*n.y);
vec3 e=min(q,1.-q);float w=clamp(min(e.x,min(e.y,e.z))*14.,0.,1.);if(w<=0.)return o;
vec3 a=texture(vA,q).rgb;a*=a*vMx;vec3 d=texture(vB,q).xyz*2.-1.;return mix(o,a*max(.3,1.+1.9*dot(n,d)),w);}`;
function patch(m, o = {}) {
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, VU);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
      .replace('#include <project_vertex>', `#include <project_vertex>
      vec4 wp_=vec4(transformed,1.);
      #ifdef USE_INSTANCING
      wp_=instanceMatrix*wp_;
      #endif
      vWP=(modelMatrix*wp_).xyz;`);
    if (o.leaf) s.vertexShader = s.vertexShader.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal=normalize(objectNormal+vec3(.35,.7,.1));');
    let f = s.fragmentShader.replace('#include <common>', '#include <common>\nprecision highp sampler3D;' + volGLSL)
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
      irradiance+=volE(vWP,inverseTransformDirection(geometryNormal,viewMatrix));
      {vec3 r_=inverseTransformDirection(reflect(-geometryViewDir,geometryNormal),viewMatrix);radiance+=volE(vWP,r_)*.32;}`);
    if (o.world) {
      f = f.replace('#include <color_fragment>', 'diffuseColor.rgb*=2.*vColor.rgb*vColor.rgb;');
      if (o.solid) f = f.replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(vColor.a>.525?(vColor.a-.5)*2.:vColor.a*2.,.14,1.);')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=vColor.a>.525?.85:0.;');
    }
    if (o.leaf) f = f.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace(/gl_FrontFacing \? 1\.0 : - ?1\.0/, '1.0'));
    if (o.leaf) f = f.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor*=.25;material.specularF90=.12;'); // leaves must not turn white against the sun
    // a degenerate triangle must not leak NaN into the reflection maps
    f = f.replace('#include <opaque_fragment>', 'if(!(outgoingLight.r+outgoingLight.g+outgoingLight.b<1e4))outgoingLight=vec3(.05);\n#include <opaque_fragment>');
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => 'v' + JSON.stringify(o);
  return m;
}
const std = (p, o) => patch(new THREE.MeshStandardMaterial(p), o);

/* ---------- loading ---------- */
const bar = $('bar').firstElementChild;
async function bytes(url, packed, total) { // gzip on disk, unpacked by the browser while it downloads
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status); let got = 0;
  const count = new TransformStream({ transform(c, k) { got += c.length; const p = Math.min(1, got / packed); bar.style.width = p * 90 + '%'; $('play').textContent = `Laster huset ${Math.round(p * 100)} %`; k.enqueue(c); } });
  const rd = r.body.pipeThrough(count).pipeThrough(new DecompressionStream('gzip')).getReader(), out = new Uint8Array(total); let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; out.set(value, n); n += value.length; }
  return out;
}
let vol, volD;
function lightAt(p, out) { // CPU sample for the weapon in hand
  if (!vol) return out.setRGB(1, 1, 1);
  const { dim: d, lo, st, max } = vol, x = Math.floor((p.x - lo[0]) / st), y = Math.floor((p.y - lo[1]) / st), z = Math.floor((p.z - lo[2]) / st);
  if (x < 0 || y < 0 || z < 0 || x >= d[0] || y >= d[1] || z >= d[2]) return out.setRGB(1.1, 1.05, 1.05);
  const i = (x + d[0] * (y + d[1] * z)) * 4, f = k => (volD[i + k] / 255) ** 2 * max;
  return out.setRGB(f(0), f(1), f(2));
}
let paneMesh, paneFull; // every window pane in one draw call; a broken pane collapses to a point
function showPane(g, on) { g.on = on; const a = paneMesh.geometry.attributes.position; if (on) a.array.set(paneFull.subarray(g.at * 3, (g.at + g.n) * 3), g.at * 3); else a.array.fill(0, g.at * 3, (g.at + g.n) * 3); a.needsUpdate = true; }
let bvh; const doors = [], glass = [], nav = {};
const mats = {}, zones = {};
function roofTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) {
    const x = k * 64, y = r * 64, l = 175 + rnd(50), gr = g.createLinearGradient(x, 0, x + 64, 0);
    [[0, .45], [.2, .9], [.45, 1.15], [.75, .85], [1, .4]].forEach(([a, b]) => { const q = Math.min(255, l * b) | 0; gr.addColorStop(a, `rgb(${q},${q},${q})`); });
    g.fillStyle = gr; g.fillRect(x, y, 64, 64);
    const s = g.createLinearGradient(0, y, 0, y + 64); s.addColorStop(0, '#0000'); s.addColorStop(.8, '#0000'); s.addColorStop(1, '#000a'); g.fillStyle = s; g.fillRect(x, y, 64, 64);
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace; return t;
}
async function load() {
  const meta = await (await fetch('model.json?v=2')).json();
  const raw = await bytes('model.bin.gz?v=2', meta.gz, meta.size), buf = raw.buffer;
  const A = (T, [o, n]) => new T(buf, o, n);
  // light volume
  vol = meta.vol; const nv = vol.dim.reduce((a, b) => a * b) * 4;
  const t3 = o => { const t = new THREE.Data3DTexture(new Uint8Array(buf, o, nv), ...vol.dim); t.format = THREE.RGBAFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t; };
  volD = new Uint8Array(buf, vol.o, nv); VU.vA.value = t3(vol.o); VU.vB.value = t3(vol.o + nv);
  VU.vLo.value.fromArray(vol.lo); VU.vSz.value.set(...vol.dim.map(d => d * vol.st)); VU.vMx.value = vol.max;
  // geometry
  const geo = m => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(A(Int16Array, m.p), 4, true));
    g.setAttribute('normal', new THREE.BufferAttribute(A(Int8Array, m.n), 4, true));
    g.setAttribute('color', new THREE.BufferAttribute(A(Uint8Array, m.c), 4, true));
    if (m.uv) g.setAttribute('uv', new THREE.BufferAttribute(A(Uint16Array, m.uv), 2, true));
    g.setIndex(new THREE.BufferAttribute(A(m.w ? Uint32Array : Uint16Array, m.i), 1)); return g;
  };
  mats.solid = std({ vertexColors: true, side: THREE.DoubleSide }, { world: 1, solid: 1 });
  mats.leaf = std({ vertexColors: true, side: THREE.DoubleSide, roughness: .75 }, { world: 1, leaf: 1 });
  mats.emit = new THREE.MeshBasicMaterial({ vertexColors: true }); mats.emit.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.rgb*=6.*vColor.rgb*vColor.rgb;'); };
  mats.trans = std({ vertexColors: true, transparent: true, opacity: .3, roughness: .1, side: THREE.DoubleSide, depthWrite: false }, { world: 1 });
  mats.glass = std({ color: 0x9fb8bb, transparent: true, opacity: .17, roughness: .06, side: THREE.DoubleSide, depthWrite: false });
  const roof = roofTexture(), jobs = [], tl = new THREE.TextureLoader();
  let nc = 0; for (const m of meta.groups) nc += m.cc;
  const cp = new Float32Array((nc + meta.hedge.length * 12) * 9); let k = 0;
  for (const m of meta.groups) {
    const g = geo(m); let mat;
    if (m.key.endsWith('.png')) { // leaf cards
      mat = std({ vertexColors: true, side: THREE.DoubleSide, roughness: .7, alphaTest: .42, alphaToCoverage: true }, { world: 1, leaf: 1 });
      jobs.push(tl.loadAsync('tex/' + m.key.slice(2) + '?v=2').then(t => { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.repeat.set(m.us, m.us); t.offset.set(...m.u0); mat.map = t; mat.needsUpdate = true; }));
    } else if (m.uv) {
      mat = std({ vertexColors: true, side: THREE.DoubleSide, roughness: /accoya|eik|laminat|flis_|kj_|furu|teak|panel/.test(m.key) ? .5 : .9 }, { world: 1 });
      const set = t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(m.us, m.us); t.offset.set(...m.u0); };
      if (m.key === 'roof') { mat.map = roof.clone(); set(mat.map); }
      else jobs.push(tl.loadAsync('tex/' + m.key.slice(2) + '?v=2').then(t => { set(t); mat.map = t; mat.needsUpdate = true; }));
    } else mat = mats[m.key];
    const mesh = new THREE.Mesh(g, mat); mesh.position.fromArray(m.cen); mesh.scale.setScalar(m.sc);
    (zones[m.zone] ||= []).push(mesh); mesh.castShadow = !m.zone.startsWith('far') && m.key !== 'emit' && m.key !== 'trans'; mesh.receiveShadow = m.key !== 'emit';
    if (m.key === 'trans') mesh.renderOrder = 3;
    mesh.matrixAutoUpdate = false; mesh.updateMatrix(); scene.add(mesh);
    const P = g.attributes.position.array, I = g.index.array, s = m.sc / 32767, c = m.cen;
    for (let i = 0; i < m.cc * 3; i++) { const v = I[i] * 4; cp[k++] = P[v] * s + c[0]; cp[k++] = P[v + 1] * s + c[1]; cp[k++] = P[v + 2] * s + c[2]; }
  }
  const unit = new THREE.BoxGeometry(1, 1, 1).toNonIndexed().attributes.position.array;
  for (const [a, b, c, d, e, f] of meta.hedge) for (let i = 0; i < unit.length; i += 3) { cp[k++] = (a + d) / 2 + unit[i] * (d - a); cp[k++] = (b + e) / 2 + unit[i + 1] * (e - b); cp[k++] = (c + f) / 2 + unit[i + 2] * (f - c); }
  const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.BufferAttribute(cp, 3)); bvh = new MeshBVH(cg, { targetLeafSize: 8, maxLeafTris: 8 });
  // doors and panes
  const paneP = [], paneN = []; let panesV = 0;
  for (const m of meta.dyn) {
    const g = geo(m), mesh = new THREE.Mesh(g, m.kind === 'glass' ? mats.glass : mats.solid);
    mesh.position.fromArray(m.cen); mesh.scale.setScalar(m.sc); mesh.receiveShadow = m.kind !== 'glass';
    if (m.kind === 'glass') { mesh.updateMatrixWorld(); const f = g.toNonIndexed(), pv = V(); const fp = new Float32Array(f.attributes.position.count * 3), fn = fp.slice(); for (let i = 0; i < fp.length / 3; i++) for (let c = 0; c < 3; c++) { fp[i * 3 + c] = f.attributes.position.getComponent(i, c); fn[i * 3 + c] = f.attributes.normal.getComponent(i, c); } for (let i = 0; i < fp.length; i += 3) pv.fromArray(fp, i).applyMatrix4(mesh.matrixWorld).toArray(fp, i); const at = panesV; panesV += fp.length / 3; paneP.push(fp); paneN.push(fn); const b = new THREE.Box3().setFromObject(mesh), s = b.getSize(V()); glass.push({ mesh, box: b, flat: Math.min(s.x, s.z) < .12, on: true, at, n: fp.length / 3 }); }
    else {
      const h = new THREE.Group(); h.position.fromArray(m.hinge); h.rotation.y = m.ang; h.add(mesh); scene.add(h);
      const n = m.name, ajar = !!m.ajar;
      const mid = V((m.x0 + m.x1) / 2, 1, 0).applyAxisAngle(V(0, 1, 0), m.ang).add(h.position);
      doors.push({ h, gate: m.kind === 'gate', base: m.ang, x0: m.x0, x1: m.x1, hgt: m.h, mid, ajar, open: ajar ? 1 : 0, dir: 1, want: 0 });
    }
  }
  { const join = a => { const o = new Float32Array(panesV * 3); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return new THREE.BufferAttribute(o, 3); }, g = new THREE.BufferGeometry(); g.setAttribute('position', join(paneP)); g.setAttribute('normal', join(paneN)); paneMesh = new THREE.Mesh(g, mats.glass); paneMesh.renderOrder = 2; paneFull = g.attributes.position.array.slice(); paneMesh.frustumCulled = false; scene.add(paneMesh); }
  // navigation grid
  nav.p = A(Float32Array, meta.nav.p); nav.l = A(Uint16Array, meta.nav.l); nav.n = nav.p.length / 3; nav.cost = new Float32Array(nav.n).fill(1e9); nav.cell = new Map();
  nav.key = (x, z) => Math.floor((x - meta.nav.x0) / meta.nav.cs) * 4096 + Math.floor((z - meta.nav.z0) / meta.nav.cs);
  for (let i = 0; i < nav.n; i++) { const q = nav.key(nav.p[i * 3], nav.p[i * 3 + 2]); (nav.cell.get(q) || nav.cell.set(q, []).get(q)).push(i); }
  await Promise.all([...jobs, loadGuns()]); bar.style.width = '96%'; $('play').textContent = 'Setter på lyset';
  renderer.shadowMap.needsUpdate = true;
  await new Promise(r => setTimeout(r, 30)); renderer.compile(scene, camera); makeEnvs(); drawMaps();
}

/* ---------- navigation ---------- */
function nodeAt(p, r = 4) {
  let best = -1, bd = 1e9;
  for (let q = 0; q <= r; q++) {
    for (let i = -q; i <= q; i++) for (let j = -q; j <= q; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== q) continue;
      for (const n of nav.cell.get(nav.key(p.x + i * .25, p.z + j * .25)) || []) { const dy = Math.abs(nav.p[n * 3 + 1] - p.y), d = q * .25 + dy * 2; if (dy < 1.3 && d < bd) { bd = d; best = n; } }
    }
    if (best >= 0) return best;
  }
  return best;
}
const buckets = Array.from({ length: 16 }, () => []);
function flow(src) {
  if (src < 0) return; const { cost, l } = nav; cost.fill(1e9); cost[src] = 0; buckets.forEach(b => b.length = 0); buckets[0].push(src);
  for (let c = 0, idle = 0; idle < 16; c++) {
    const b = buckets[c & 15]; if (!b.length) { idle++; continue; } idle = 0;
    for (let i = 0; i < b.length; i++) { const n = b[i]; if (cost[n] !== c) continue;
      for (let k = 0; k < 8; k++) { const m = l[n * 8 + k]; if (m === 65535) continue; const nc = c + (k & 1 ? 14 : 10); if (nc < cost[m]) { cost[m] = nc; buckets[nc & 15].push(m); } } }
    b.length = 0;
  }
}
const nodePos = (n, o) => o.set(nav.p[n * 3], nav.p[n * 3 + 1], nav.p[n * 3 + 2]);

/* ---------- ray casting ---------- */
const ray = new THREE.Ray(), t1 = V(), t2 = V(), t3 = V();
function doorHit(d, o, v, max) {
  if (d.open > .5) return 0;
  const a = d.gate ? 0 : d.h.rotation.y, c = Math.cos(a), s = Math.sin(a), x = o.x - d.h.position.x, z = o.z - d.h.position.z;
  const lx = x * c - z * s, lz = x * s + z * c, vx = v.x * c - v.z * s, vz = v.x * s + v.z * c;
  if (Math.abs(vz) < 1e-5) return 0; const t = -lz / vz; if (t < 0 || t > max) return 0;
  const px = lx + vx * t, py = o.y + v.y * t - d.h.position.y; const lo = d.gate ? -d.hgt : 0, hi = d.gate ? 0 : d.hgt;
  return px > d.x0 && px < d.x1 && py > lo && py < hi ? t : 0;
}
function castWorld(o, v, max = 200) { // distance to first solid surface, with normal
  ray.origin.copy(o); ray.direction.copy(v);
  const h = bvh.raycastFirst(ray, THREE.DoubleSide); let d = h ? h.distance : 1e9, n = h ? h.face.normal : null;
  for (const q of doors) { const t = doorHit(q, o, v, Math.min(max, d)); if (t && t < d) { d = t; n = null; } }
  return d < max ? { d, n } : null;
}
function panes(o, v, max) { ray.origin.copy(o); ray.direction.copy(v); const r = []; for (const g of glass) if (g.on && ray.intersectBox(g.box, t3)) { const d = t3.distanceTo(o); if (d < max) r.push([d, g]); } return r; }
function sees(a, b) { t2.subVectors(b, a); const d = t2.length(); return !castWorld(a, t2.divideScalar(d).clone(), d - .1); }

/* ---------- effects ---------- */
const dummy = new THREE.Object3D(), col = new THREE.Color();
const BITS = 420, bits = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), std({ roughness: .5 }), BITS); bits.frustumCulled = false;
bits.instanceMatrix.setUsage(THREE.DynamicDrawUsage); dummy.scale.setScalar(0); dummy.updateMatrix(); for (let i = 0; i < BITS; i++) { bits.setMatrixAt(i, dummy.matrix); bits.setColorAt(i, col.set(1, 1, 1)); } scene.add(bits);
const bit = Array.from({ length: BITS }, () => ({ t: 0, p: V(), v: V(), r: V(), s: V() })); let bi = 0;
function burst(p, n, c, sp, size, flat) {
  for (let i = 0; i < n; i++) { const b = bit[bi]; b.t = b.T = rnd(.5, 1.3); b.p.copy(p); if (flat) b.p.set(rnd(flat.min.x, flat.max.x), rnd(flat.min.y, flat.max.y), rnd(flat.min.z, flat.max.z)); b.v.set(rnd(-1, 1), rnd(-.3, 1.3), rnd(-1, 1)).multiplyScalar(sp); b.s.set(size * rnd(.5, 1.5), size * rnd(.3, 1), size * (flat ? .1 : rnd(.5, 1))); b.r.set(rnd(6), rnd(6), rnd(6)); b.y = p.y - 6; b.p0 = null;
    const g = bvh.raycastFirst(new THREE.Ray(b.p, V(0, -1, 0)), THREE.DoubleSide); if (g) b.y = b.p.y - g.distance + .02;
    bits.setColorAt(bi, col.set(Array.isArray(c) ? c[i % c.length] : c)); bi = (bi + 1) % BITS; }
  bits.instanceColor.needsUpdate = true;
}
function glowTex() { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, '#fff'); r.addColorStop(.25, '#fffc'); r.addColorStop(1, '#fff0'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); }
const glow = glowTex(), puffs = [];
for (let i = 0; i < 40; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })); s.visible = false; scene.add(s); puffs.push({ s, t: 0, T: 1 }); } let pi = 0;
function puff(p, c, size, T) { const q = puffs[pi]; pi = (pi + 1) % puffs.length; q.t = q.T = T; q.z = size; q.s.position.copy(p); q.s.material.color.set(c).multiplyScalar(1.6); q.s.visible = true; }
const tracers = []; { const g = new THREE.CylinderGeometry(.008, .008, 1, 4); g.rotateX(Math.PI / 2); for (let i = 0; i < 24; i++) { const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); m.visible = false; scene.add(m); tracers.push({ m, t: 0 }); } } let ti = 0;
function tracer(a, b) { const q = tracers[ti]; ti = (ti + 1) % tracers.length; q.t = .07; q.m.visible = true; q.m.position.lerpVectors(a, b, .5); q.m.lookAt(b); q.m.scale.z = a.distanceTo(b); }
const HOLES = 90, holes = new THREE.InstancedMesh(new THREE.CircleGeometry(.022, 8), new THREE.MeshBasicMaterial({ color: 0x0c0b0a, polygonOffset: true, polygonOffsetFactor: -2 }), HOLES); holes.frustumCulled = false; for (let i = 0; i < HOLES; i++) holes.setMatrixAt(i, dummy.matrix); scene.add(holes); let hi = 0;
function hole(p, n) { dummy.position.copy(p).addScaledVector(n, .006); dummy.scale.setScalar(rnd(.8, 1.3)); dummy.lookAt(t1.copy(dummy.position).add(n)); dummy.updateMatrix(); holes.setMatrixAt(hi, dummy.matrix); hi = (hi + 1) % HOLES; holes.instanceMatrix.needsUpdate = true; }
function casing(p) { burst(p, 1, P.w === 1 ? '#a8321f' : '#c79a4a', .01, P.w === 1 ? .018 : .011); const b = bit[(bi + BITS - 1) % BITS]; b.t = b.T = 1.4; b.v.set(1.5 + rnd(.5), 1.6 + rnd(.6), rnd(.4)).applyEuler(new THREE.Euler(0, P.yaw, 0)); }
function smash(g, remote) { if (!g.on) return; if (duel && !remote) duel.glass(glass.indexOf(g)); showPane(g, false); const c = g.box.getCenter(V()); burst(c, 34, ['#cfe3e6', '#a9c4c8', '#eef8f8'], 1.3, .07, g.box); sfx.glass(c); }
function fx(dt) {
  for (let i = 0; i < BITS; i++) { const b = bit[i]; if (b.t <= 0) continue; b.t -= dt; b.v.y -= 9 * dt; b.p.addScaledVector(b.v, dt); if (b.p.y < b.y) { b.p.y = b.y; b.v.multiplyScalar(.4); b.v.y *= -.5; } dummy.position.copy(b.p); dummy.rotation.set(b.r.x + b.t * 6, b.r.y + b.t * 5, b.r.z); dummy.scale.copy(b.s).multiplyScalar(b.t <= 0 ? 0 : Math.min(1, b.t * 4)); dummy.updateMatrix(); bits.setMatrixAt(i, dummy.matrix); }
  bits.instanceMatrix.needsUpdate = true; dummy.rotation.set(0, 0, 0);
  for (const q of puffs) if (q.t > 0) { q.t -= dt; const k = Math.max(0, q.t / q.T); q.s.scale.setScalar(q.z * (1.6 - k * .6)); q.s.material.opacity = k; if (q.t <= 0) q.s.visible = false; }
  for (const q of tracers) if (q.t > 0) { q.t -= dt; q.m.material.opacity = q.t / .07 * .7; if (q.t <= 0) q.m.visible = false; }
}

/* ---------- sound ---------- */
let AC, master, noiseB;
const sfx = {
  init() { if (AC) { AC.resume(); return; } const C = window.AudioContext || window.webkitAudioContext; if (!C) return; AC = new C(); master = AC.createGain(); master.gain.value = opt.vol; const cmp = AC.createDynamicsCompressor(); master.connect(cmp).connect(AC.destination); noiseB = AC.createBuffer(1, AC.sampleRate, AC.sampleRate); const d = noiseB.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; },
  out(p, g) { const G = AC.createGain(); let pan = 0; if (p) { t1.subVectors(p, camera.position); const d = t1.length(); g *= 1 / (1 + d * .16); pan = clamp(t1.normalize().dot(t2.set(Math.cos(P.yaw), 0, -Math.sin(P.yaw))), -1, 1) * .8; } G.gain.value = g; if (AC.createStereoPanner) { const s = AC.createStereoPanner(); s.pan.value = pan; G.connect(s).connect(master); } else G.connect(master); return G; },
  noise(T, f, q, g, p, type = 'lowpass', f2 = f) { if (!AC) return; const t = AC.currentTime, s = AC.createBufferSource(), F = AC.createBiquadFilter(), e = AC.createGain(); s.buffer = noiseB; F.type = type; F.frequency.setValueAtTime(f, t); F.frequency.exponentialRampToValueAtTime(f2, t + T); F.Q.value = q; e.gain.setValueAtTime(1, t); e.gain.exponentialRampToValueAtTime(.001, t + T); s.connect(F).connect(e).connect(this.out(p, g)); s.start(t, rnd(.5), T); },
  tone(T, a, b, g, p, type = 'square', w = 0) { if (!AC) return; const t = AC.currentTime + w, o = AC.createOscillator(), e = AC.createGain(); o.type = type; o.frequency.setValueAtTime(a, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, b), t + T); e.gain.setValueAtTime(0.0001, t); e.gain.linearRampToValueAtTime(1, t + .005); e.gain.exponentialRampToValueAtTime(.001, t + T); o.connect(e).connect(this.out(p, g)); o.start(t); o.stop(t + T); },
  shot(k, p = null) { if (k === 1) { this.noise(.42, 2600, .4, .95, p, 'lowpass', 160); this.tone(.2, 150, 38, .7, p, 'sine'); } else { this.noise(k ? .13 : .16, 4200, .6, .5, p, 'lowpass', 500); this.tone(.09, k ? 260 : 330, 70, .32, p, 'triangle'); } },
  glass(p) { this.noise(.5, 5200, .7, .9, p, 'highpass'); for (let i = 0; i < 5; i++) this.tone(.18, rnd(2200, 5200), 1800, .09, p, 'sine', rnd(.25)); },
  boom(p) { this.noise(.6, 1100, .4, 1.2, p, 'lowpass', 70); this.tone(.35, 120, 30, .8, p, 'sine'); this.tone(.3, 900, 120, .12, p, 'sawtooth'); },
  hit() { this.tone(.05, 1500, 900, .13, null, 'square'); }, kill() { this.tone(.1, 700, 1400, .16, null, 'triangle'); },
  zap(p) { this.tone(.2, 900, 200, .45, p, 'sawtooth'); }, saw(p) { this.tone(.25, 210, 330, .5, p, 'sawtooth'); this.noise(.2, 3000, 2, .4, p, 'bandpass'); },
  hurt() { this.noise(.2, 700, .7, .8, null); this.tone(.2, 170, 80, .4, null, 'sawtooth'); }, step(o, p = null) { this.noise(.07, o ? 900 : 480, .8, p ? .42 : .16, p); },
  pump() { this.noise(.09, 2100, 1.5, .5, null, 'bandpass'); this.tone(.05, 420, 210, .2, null, 'square'); setTimeout(() => { this.noise(.08, 2900, 1.5, .55, null, 'bandpass'); this.tone(.05, 300, 520, .2, null, 'square'); }, 170); },
  click() { this.tone(.03, 1800, 900, .12, null, 'square'); }, reload() { this.click(); this.tone(.05, 500, 300, .15, null, 'square', .3); this.tone(.05, 800, 1200, .15, null, 'square', .65); },
  door(p) { this.noise(.22, 420, 1.2, .35, p); }, pick() { this.tone(.1, 660, 660, .16, null, 'triangle'); this.tone(.16, 990, 990, .16, null, 'triangle', .09); },
  wave() { [220, 277, 330, 440].forEach((f, i) => this.tone(.5, f, f, .14, null, 'sawtooth', i * .12)); }, over() { [330, 262, 208, 165].forEach((f, i) => this.tone(.7, f, f * .97, .16, null, 'sawtooth', i * .25)); }
};
let duel = null, open = false; // duel: running network match. open: its menu is showing
const opt = { sens: store.get('sens', 1), vol: store.get('vol', .6), diff: store.get('diff', 1), gfx: store.get('gfx', 0) };

/* ---------- robots ---------- */
const M = c => std({ color: c, roughness: .45 }), RM = { body: M('#e8772a'), dark: M('#22262a'), white: M('#e9e7e0'), metal: std({ color: '#b9bec2', roughness: .25, metalness: .7 }), red: M('#b92b1e'), eye: new THREE.MeshBasicMaterial({ color: '#ff3b20' }), eye2: new THREE.MeshBasicMaterial({ color: '#ffd34a' }) };
const mesh = (g, m, x = 0, y = 0, z = 0, p) => { const q = new THREE.Mesh(g, m); q.position.set(x, y, z); q.receiveShadow = true; if (p) p.add(q); return q; };
const box = (x, y, z) => new THREE.BoxGeometry(x, y, z), cyl = (r, h, n = 16, r2 = r) => new THREE.CylinderGeometry(r2, r, h, n);
const shell = (() => { const s = new THREE.Shape(), w = .25, l = .36, r = .2; s.moveTo(-w + r, -l); s.lineTo(w - r, -l); s.quadraticCurveTo(w, -l, w, -l + r); s.lineTo(w, l - .08); s.quadraticCurveTo(w, l, w - .08, l); s.lineTo(-w + .08, l); s.quadraticCurveTo(-w, l, -w, l - .08); s.lineTo(-w, -l + r); s.quadraticCurveTo(-w, -l, -w + r, -l); const g = new THREE.ExtrudeGeometry(s, { depth: .1, bevelEnabled: true, bevelThickness: .05, bevelSize: .05, bevelSegments: 4 }); g.rotateX(Math.PI / 2); return g; })();
const saw = (() => { const s = new THREE.Shape(); for (let i = 0; i < 28; i++) { const a = i / 28 * Math.PI * 2, r = i % 2 ? .2 : .155; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } const g = new THREE.ExtrudeGeometry(s, { depth: .012, bevelEnabled: false }); g.rotateX(Math.PI / 2); return g; })();
// all robots face -z
function mkMower() { const g = new THREE.Group(); mesh(shell, RM.body, 0, .29, 0, g); mesh(shell, RM.dark, 0, .2, .01, g).scale.set(.96, .8, .96); mesh(box(.3, .05, .3), RM.dark, 0, .35, .06, g); mesh(cyl(.035, .03), RM.red, 0, .385, .1, g);
  for (const s of [-1, 1]) { const w = mesh(cyl(.13, .08, 18), RM.dark, s * .29, .13, .2, g); w.rotation.z = Math.PI / 2; const h = mesh(cyl(.07, .09, 12), RM.metal, s * .29, .13, .2, g); h.rotation.z = Math.PI / 2; mesh(box(.1, .035, .03), RM.eye, s * .12, .27, -.405, g).rotation.z = s * .3; }
  mesh(box(.07, .04, .22), RM.metal, 0, .2, -.45, g); const b = mesh(saw, RM.metal, 0, .19, -.56, g); return { g, blade: b }; }
function mkDrone() { const g = new THREE.Group(); mesh(new THREE.SphereGeometry(.16, 20, 14), RM.white, 0, 0, 0, g).scale.set(1, .7, 1.25); mesh(new THREE.SphereGeometry(.075, 14, 10), RM.dark, 0, -.03, -.16, g); mesh(new THREE.SphereGeometry(.045, 12, 8), RM.eye, 0, -.03, -.21, g); const r = [];
  for (const x of [-1, 1]) for (const z of [-1, 1]) { const a = mesh(box(.03, .025, .3), RM.dark, x * .14, .03, z * .14, g); a.rotation.y = x * z * Math.PI / 4; mesh(cyl(.03, .07, 10), RM.red, x * .25, .05, z * .25, g); const q = mesh(box(.3, .006, .025), RM.dark, x * .25, .095, z * .25, g); r.push(q); }
  mesh(cyl(.022, .16, 10), RM.metal, 0, -.12, -.08, g).rotation.x = Math.PI / 2; return { g, rot: r }; }
function mkGuard() { const g = new THREE.Group(), body = new THREE.Group(); g.add(body); mesh(new THREE.CapsuleGeometry(.23, .3, 6, 18), RM.white, 0, 1.03, 0, body); mesh(box(.3, .2, .08), RM.dark, 0, 1.08, -.2, body); mesh(box(.2, .04, .02), RM.eye2, 0, 1.12, -.245, body);
  mesh(cyl(.22, .08, 18), RM.red, 0, .78, 0, body); const head = mesh(new THREE.SphereGeometry(.17, 20, 14), RM.white, 0, 1.52, 0, body); head.scale.y = .85; mesh(box(.24, .07, .1), RM.dark, 0, 1.53, -.12, body); mesh(box(.18, .03, .02), RM.eye, 0, 1.53, -.175, body); mesh(cyl(.006, .2, 6), RM.dark, .1, 1.72, 0, body); mesh(new THREE.SphereGeometry(.02, 8, 6), RM.eye, .1, 1.82, 0, body);
  const legs = []; for (const s of [-1, 1]) { const l = new THREE.Group(); l.position.set(s * .12, .76, 0); mesh(cyl(.05, .42, 10), RM.dark, 0, -.2, 0, l); mesh(cyl(.06, .3, 10, .045), RM.white, 0, -.52, 0, l); mesh(box(.13, .07, .26), RM.dark, 0, -.715, -.04, l); g.add(l); legs.push(l); mesh(new THREE.SphereGeometry(.075, 12, 8), RM.red, s * .28, 1.22, 0, body); const a = mesh(cyl(.045, .42, 10), RM.dark, s * .3, 1.1, -.17, body); a.rotation.x = 1.15; }
  mesh(cyl(.055, .4, 12), RM.metal, .3, 1.0, -.46, body).rotation.x = Math.PI / 2; return { g, legs, body }; }
const TYPES = {
  mower: { mk: mkMower, name: 'Klipper', hp: 42, sp: 3.1, pts: 100, dmg: 11, cy: .28, r: .4, h: .5, col: ['#e8772a', '#22262a', '#b9bec2'] },
  drone: { mk: mkDrone, name: 'Drone', hp: 30, sp: 2.7, pts: 150, dmg: 8, cy: 0, r: .3, fly: 1, h: .3, col: ['#e9e7e0', '#22262a', '#b92b1e'] },
  guard: { mk: mkGuard, name: 'Vaktrobot', hp: 120, sp: 1.7, pts: 300, dmg: 10, cy: .95, r: .36, head: 1.52, h: 1.7, col: ['#e9e7e0', '#22262a', '#b92b1e'] },
  boss: { mk: mkMower, name: 'Sjefsklipper', hp: 620, sp: 2.5, pts: 1500, dmg: 24, cy: .5, r: .62, scale: 1.75, h: .9, col: ['#e8772a', '#22262a', '#ffd34a'] }
};
const shadowT = glow, foes = [], shots = [], drops = [];
function spawn(type, node) {
  const T = TYPES[type], m = T.mk(), s = T.scale || 1, D = [.75, 1, 1.25][opt.diff]; m.g.scale.setScalar(s);
  const e = { type, T, ...m, hp: T.hp * D * (1 + (G.wave - 1) * .05), n: node, to: node, p: nodePos(node, V()), y: 0, yaw: rnd(6), cd: rnd(1, 2.5), t: rnd(9), off: rnd(-.09, .09), sp: T.sp * rnd(.88, 1.12) * [.85, 1, 1.12][opt.diff], los: false, lt: rnd(.4), burst: 0, flash: 0, lunge: 0 };
  e.y = e.p.y; e.max = e.hp; e.sh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: shadowT, color: 0, transparent: true, opacity: .5, depthWrite: false })); e.sh.scale.setScalar(T.r * 2.6); scene.add(e.sh, m.g); foes.push(e);
  puff(t1.copy(e.p).setY(e.p.y + .5), '#7fc4ff', 2.2, .7); return e;
}
const chest = (e, o) => T_y(e, o); function T_y(e, o) { return o.copy(e.g.position).setY(e.g.position.y + e.T.cy); }
function killFoe(e, head) {
  foes.splice(foes.indexOf(e), 1); scene.remove(e.g, e.sh); const c = chest(e, V()); burst(c, e.type === 'boss' ? 90 : 26, e.T.col, 3, e.type === 'boss' ? .16 : .09); puff(c, '#ff9a3d', e.T.r * 6, .35); puff(c, '#fff0c8', e.T.r * 3, .18); sfx.boom(c); sfx.kill();
  const pts = Math.round(e.T.pts * (head ? 1.5 : 1)); G.score += pts; G.kills++; feed(`${e.T.name} knust${head ? ' med hodeskudd' : ''}  +${pts}`);
  const low = P.hp < 45, r = Math.random(), g = V(e.p.x, e.p.y + .05, e.p.z);
  if (e.type === 'boss') { drop('hp', g); drop('ammo', V(g.x + .4, g.y, g.z)); } else if (r < (low ? .3 : .13)) drop('hp', g); else if (r < .48) drop('ammo', g);
  hud();
}
const LG = { hp: '#e2443a', ammo: '#e7b13f', w: '#e7cfa6' };
function drop(kind, p, w) {
  const g = new THREE.Group(); if (kind === 'hp') { mesh(box(.32, .22, .16), RM.white, 0, 0, 0, g); mesh(box(.16, .05, .17), RM.red, 0, 0, 0, g); mesh(box(.05, .16, .17), RM.red, 0, 0, 0, g); } else if (kind === 'ammo') { mesh(box(.3, .18, .2), RM.dark, 0, 0, 0, g); mesh(box(.31, .05, .21), RM.eye2, 0, .02, 0, g); } else { const q = GUN[w].src.clone(); q.traverse(m => { if (m.isMesh) m.material = GUN[w].world; }); q.visible = true; q.position.set(0, 0, 0); q.scale.setScalar(1.25); q.rotation.set(0, 0, -.25); g.add(q); }
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: LG[kind], opacity: .45, blending: THREE.AdditiveBlending, depthWrite: false })); s.scale.setScalar(1.1); g.add(s); g.position.copy(p); g.position.y += .45; scene.add(g); const d = { g, kind, w, y: g.position.y, t: kind === 'w' ? 1e9 : 45, a: rnd(6) }; drops.push(d); return d;
}
function updateFoes(dt) {
  const eye = t3.copy(P.p).setY(P.p.y + 1.35).clone();
  for (const e of [...foes]) {
    const T = e.T; e.t += dt; e.cd -= dt; e.lt -= dt; e.flash -= dt; e.lunge = Math.max(0, e.lunge - dt * 3);
    const pos = e.g.position, d = Math.hypot(P.p.x - e.p.x, P.p.z - e.p.z), dy = P.p.y - e.p.y;
    if (e.lt <= 0) { e.lt = .25 + rnd(.1); e.los = sees(chest(e, V()), eye); }
    const range = T === TYPES.drone ? 7 : 9, shooter = e.type === 'drone' || e.type === 'guard';
    let go = P.hp > 0 && !(shooter && e.los && d < range) && !(d < (e.type === 'boss' ? 1.25 : .85) && Math.abs(dy) < .8);
    const N = nodePos(e.to, t1); let dx = N.x - e.p.x, dz = N.z - e.p.z, l = Math.hypot(dx, dz);
    if (go && l < .12) { e.n = e.to; let b = nav.cost[e.n] + 3, bn = -1; for (let k = 0; k < 8; k++) { const m = nav.l[e.n * 8 + k]; if (m !== 65535 && nav.cost[m] + rnd(3) < b) { b = nav.cost[m]; bn = m; } } if (bn >= 0) e.to = bn; nodePos(e.to, N); dx = N.x - e.p.x; dz = N.z - e.p.z; l = Math.hypot(dx, dz); }
    let mv = 0;
    if (go && l > .01) { let s = e.sp; for (const o of foes) if (o !== e && nav.cost[o.n] < nav.cost[e.n] && Math.hypot(o.p.x - e.p.x, o.p.z - e.p.z) < (o.T.r + T.r) * .8 && Math.abs(o.p.y - e.p.y) < 1) { s *= .25; break; }
      mv = Math.min(l, s * dt); e.p.x += dx / l * mv; e.p.z += dz / l * mv; e.p.y += (N.y - e.p.y) * Math.min(1, mv / l + dt * 4); }
    const face = e.los && (shooter || d < 3) ? Math.atan2(-(P.p.x - e.p.x), -(P.p.z - e.p.z)) : l > .02 ? Math.atan2(-dx, -dz) : e.yaw; let a = face - e.yaw; a = Math.atan2(Math.sin(a), Math.cos(a)); e.yaw += a * Math.min(1, dt * 7);
    e.y += (e.p.y - e.y) * Math.min(1, dt * 14); const fy = T.fly ? 1.32 + Math.sin(e.t * 2.4) * .1 : 0;
    pos.set(e.p.x, e.y + fy, e.p.z); if (e.lunge > 0) { pos.x -= Math.sin(e.yaw) * e.lunge * .3; pos.z -= Math.cos(e.yaw) * e.lunge * .3; }
    e.g.rotation.set(T.fly ? (mv ? -.16 : 0) : 0, e.yaw, T.fly ? Math.sin(e.t * 1.7) * .08 : 0); if (e.flash > 0) { pos.x += rnd(-.02, .02); pos.y += rnd(-.02, .02); }
    e.sh.position.set(e.p.x, e.y + .025, e.p.z); if (T.fly) e.sh.material.opacity = .28;
    if (e.blade) e.blade.rotation.y += dt * (d < 4 ? 34 : 16); if (e.rot) e.rot.forEach((r, i) => r.rotation.y += dt * (i % 2 ? 48 : -48));
    if (e.legs) { const s = Math.sin(e.t * e.sp * 4.6) * (mv ? .5 : 0); e.legs[0].rotation.x = s; e.legs[1].rotation.x = -s; e.body.position.y = mv ? Math.abs(Math.cos(e.t * e.sp * 4.6)) * .03 : 0; }
    if (P.hp <= 0) continue;
    const dm = [.6, 1, 1.35][opt.diff];
    if (!shooter && d < (e.type === 'boss' ? 1.6 : 1.15) && Math.abs(dy) < 1 && e.cd <= 0) { e.cd = .9; e.lunge = 1; sfx.saw(pos); hurt(T.dmg * dm, pos); }
    if (e.type === 'boss' && e.los && d > 3 && e.cd <= 0) { e.cd = 2.6; for (let i = -2; i <= 2; i++) fire(e, 9, 9 * dm, i * .16, eye); }
    if (shooter && e.los && d < 18 && e.cd <= 0) { fire(e, e.type === 'guard' ? 13 : 10, T.dmg * dm, rnd(-.05, .05), eye); if (e.type === 'guard' && ++e.burst < 3) e.cd = .2; else { e.burst = 0; e.cd = rnd(1.5, 2.6); } }
  }
}
const boltG = new THREE.SphereGeometry(.06, 10, 8), boltM = new THREE.MeshBasicMaterial({ color: '#ffb27a' });
function fire(e, sp, dmg, sw, eye) { const o = chest(e, V()); if (e.type === 'guard') { o.x += Math.cos(e.yaw) * .3 - Math.sin(e.yaw) * .6; o.z += -Math.sin(e.yaw) * .3 - Math.cos(e.yaw) * .6; } const v = eye.clone().sub(o).normalize(); v.applyAxisAngle(V(0, 1, 0), sw); v.y += rnd(-.03, .03);
  const m = new THREE.Mesh(boltG, boltM); const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: '#ff5a2a', blending: THREE.AdditiveBlending, depthWrite: false })); s.scale.setScalar(.5); m.add(s); m.position.copy(o); scene.add(m); shots.push({ m, v: v.multiplyScalar(sp), dmg, t: 4, o }); sfx.zap(o); }
function updateShots(dt) {
  for (let i = shots.length - 1; i >= 0; i--) { const s = shots[i], p = s.m.position, v = s.v, L = v.length() * dt; s.t -= dt; const d = t1.copy(v).normalize().clone(); let dead = s.t <= 0; const w = castWorld(p, d, L + .05);
    for (const [, g] of panes(p, d, L + .05)) { smash(g); dead = true; }
    if (w) { dead = true; p.addScaledVector(d, w.d); }
    if (!dead) { p.addScaledVector(v, dt); const y = clamp(p.y, P.p.y + .2, P.p.y + 1.65); if (P.hp > 0 && (p.x - P.p.x) ** 2 + (p.z - P.p.z) ** 2 + (p.y - y) ** 2 < .1) { dead = true; hurt(s.dmg, s.o); } }
    if (dead) { puff(p, '#ff6a35', .7, .2); scene.remove(s.m); shots.splice(i, 1); } }
}

/* ---------- weapons ---------- */
const W = [
  { name: 'Pistol', mag: 18, dmg: 20, rate: .15, auto: false, spread: .006, n: 1, rel: .95, inf: true, kick: .014 },
  { name: 'Hagle', mag: 6, dmg: 13, rate: .78, auto: false, spread: .045, n: 9, rel: 1.5, kick: .055, add: 12, max: 48 },
  { name: 'Automatrifle', mag: 32, dmg: 17, rate: .085, auto: true, spread: .014, n: 1, rel: 1.35, kick: .011, add: 48, max: 192 }
];

const GUN = [
  { f: 'pistol', hip: [.082, -.088, -.33], ads: [0, -.0197, -.33], mz: [0, .001, -.125], eject: [.02, .01, -.02], move: 'slide', back: .034 },
  { f: 'shotgun', hip: [.088, -.098, -.27], ads: [0, -.036, -.33], mz: [0, 0, -.65], eject: [.03, 0, -.03], move: 'pump', back: .085 },
  { f: 'rifle', hip: [.086, -.112, -.21], ads: [0, -.070, -.2], mz: [0, 0, -.63], eject: [.03, 0, -.02], move: 'bolt', back: .045 }
];
const rig = new THREE.Group(), guns = []; gunScene.add(rig);
const gunSun = new THREE.DirectionalLight(0xffffff, 0); gunSun.color.setRGB(1, .74, .45); gunScene.add(gunSun, gunSun.target);
const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: '#ffc46b', blending: THREE.AdditiveBlending, depthTest: false })); flash.visible = false; rig.add(flash);
const dot = new THREE.Mesh(new THREE.CircleGeometry(.00055, 16), new THREE.MeshBasicMaterial({ color: '#ff2a18', depthTest: false, transparent: true, toneMapped: false })); dot.position.set(0, 0, -.25); dot.renderOrder = 9; gunScene.add(dot);
const FING = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
// curls: per finger [proximal, intermediate, distal] in radians, thumb: euler per joint
function poseHand(root, curls, thumb, sg) {
  let sm; root.traverse(o => { if (o.isSkinnedMesh) sm = o; }); root.updateMatrixWorld(true); const B = {}; sm.skeleton.bones.forEach(b => B[b.name] = b);
  const mk = (p, q) => new THREE.Matrix4().makeTranslation(p.x, p.y, p.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z)), at = b => V().setFromMatrixPosition(b.matrixWorld), out = {};
  const run = (names, rots) => { const M = new THREE.Matrix4(); names.forEach((n, i) => { const b = B[n]; if (!b) return; if (rots[i]) M.multiply(mk(at(b), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rots[i])))); out[n] = M.clone().multiply(b.matrixWorld); }); };
  FING.forEach((f, i) => run([f + '-phalanx-proximal', f + '-phalanx-intermediate', f + '-phalanx-distal', f + '-tip'], curls[i].map((c, j) => [0, 0, -c * sg])));
  run(['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'], thumb);
  for (const n in out) B[n].matrixWorld.copy(out[n]); sm.skeleton.update();
  const g = sm.geometry.clone(), P0 = g.attributes.position, np = new Float32Array(P0.count * 3), v = V(); for (let i = 0; i < P0.count; i++) { v.fromBufferAttribute(P0, i); sm.applyBoneTransform(i, v); v.applyMatrix4(sm.matrixWorld); v.toArray(np, i * 3); }
  g.setAttribute('position', new THREE.BufferAttribute(np, 3)); g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight'); g.computeVertexNormals(); g.computeBoundingBox(); return g;
}
function clothTex(size, fn, rep) { const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'), d = g.createImageData(size, size); for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const v = fn(x, y), i = (y * size + x) * 4; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; } g.putImageData(d, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...rep); t.anisotropy = 8; return t; }
function sleeve(mat) { // forearm along +z from the wrist, with folds
  const g = new THREE.CylinderGeometry(1, 1, 1, 64, 90, true), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const a = Math.atan2(p.getZ(i), p.getX(i)), t = .5 - p.getY(i); let r = .0385 + t * .021; r += .0021 * Math.sin(t * 31 + Math.sin(a * 2 + 1) * 2.6 + Math.sin(t * 9) * 2) * (.35 + .65 * Math.max(0, Math.sin(a + t * 5))) + .0012 * Math.sin(t * 67 + a * 3 + Math.sin(t * 13) * 2) + .0018 * Math.sin(a * 3 + t * 11); if (t < .075) r = .0365 + .0009 * Math.sin(t * 700) * (t > .012 ? 1 : 0); p.setXYZ(i, Math.cos(a) * r, Math.sin(a) * r * .9, t * .42); } g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); return m; }
const HP = {};
const HND = {};
async function loadGuns() {
  const L = new GLTFLoader(), TL = new THREE.TextureLoader(); const [hr, hl, ...gs] = await Promise.all([L.loadAsync('guns/right.glb'), L.loadAsync('guns/left.glb'), ...GUN.map(g => L.loadAsync(`guns/${g.f}.glb`))]);
  const T = async (u, srgb) => { const t = await TL.loadAsync('guns/' + u); t.flipY = false; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  await Promise.all(GUN.map(async (d, k) => { const [map, orm, nrm] = await Promise.all([T(d.f + '_col.jpg', 1), T(d.f + '_orm.jpg'), T(d.f + '_nrm.jpg')]); const o = { map, aoMap: orm, roughnessMap: orm, metalnessMap: orm, normalMap: nrm, roughness: 1, metalness: 1, color: new THREE.Color(2.15, 1.9, 1.6) }; d.mat = new THREE.MeshStandardMaterial(o); d.world = std({ ...o, metalness: .8 }); const g = gs[k].scene; g.traverse(m => { if (m.isMesh) m.material = d.mat; }); d.parts = {}; for (const n of ['slide', 'pump', 'bolt', 'mag', 'trigger']) { const q = g.getObjectByName(n); if (q) d.parts[n] = q; } d.src = g; guns[k] = g; rig.add(g); }));
  const leather = clothTex(256, (x, y) => 150 + 60 * Math.sin(x * .7 + Math.sin(y * .31) * 2) * Math.sin(y * .7 + Math.sin(x * .27) * 2) + rnd(-25, 25), [5, 5]), knit = clothTex(128, (x, y) => 128 + 70 * Math.sin((x + y) * Math.PI / 4) + 40 * Math.sin((x - y) * Math.PI / 8) + rnd(-20, 20), [16, 30]);
  const glove = new THREE.MeshStandardMaterial({ color: '#35312c', roughness: .72, bumpMap: leather, bumpScale: .6 }), coat = new THREE.MeshStandardMaterial({ color: '#39402f', roughness: .95, bumpMap: knit, bumpScale: 1.2, side: THREE.DoubleSide });
  const grip = [[.32, .55, .35], [1.32, 1.5, .85], [1.38, 1.55, .85], [1.42, 1.55, .9]], thumbR = [[0, 0, 0], [.15, 0, -.25], [.1, 0, -.35]], wrap = [[1.0, 1.0, .5], [1.05, 1.05, .55], [1.1, 1.05, .55], [1.1, 1.05, .6]], fore = [[.95, .8, .45], [1.0, .85, .45], [1.0, .85, .5], [1.0, .9, .5]];
  const mk = (src, c, t, sg) => { const g = new THREE.Group(), geo = poseHand(src.scene, c, t, sg); const m = new THREE.Mesh(geo, glove); g.add(m); const s = sleeve(coat); s.position.set(.037 * sg, .062, .009); s.userData.sl = 1; g.add(s); s.name = 'sl'; g.userData.s = s; rig.add(g); return g; };
  HND.r = mk(hr, grip, thumbR, 1); HND.pl = mk(hl, wrap, [[0, 0, 0], [0, 0, .1], [0, 0, .1]], -1); HND.fl = mk(await L.loadAsync('guns/left.glb'), fore, [[0, 0, 0], [0, 0, .1], [0, 0, .1]], -1);
}
let envOut, envIn;
function makeEnvs() { const pm = new THREE.PMREMGenerator(renderer); renderer.autoClear = true; envOut = pm.fromScene(scene, .01, .1, 350, { size: 256, position: V(12, -1.2, 9) }).texture; envIn = pm.fromScene(scene, .01, .1, 350, { size: 256, position: V(9, 1.7, -2) }).texture; renderer.autoClear = false; gunScene.environment = envOut; }

/* ---------- player ---------- */
const P = { p: V(9, -3.3, 9), v: V(), yaw: 0, pit: 0, hp: 100, ground: true, w: 0, cd: 0, rel: 0, mag: [18, 6, 32], res: [0, 18, 64], has: [true, false, false], kick: 0, bob: 0, ads: 0, eye: 1.62, swap: 0, inv: 0, air: 0 };
const keys = new Set(); let mouse = false, rmb = false, clicked = false;
const RAD = .26, tri = new THREE.Triangle(), capB = new THREE.Box3(), seg = new THREE.Line3(), cq = V(), cw = V();
function pushOut() {
  for (let it = 0; it < 3; it++) {
    let moved = false; const y0 = P.p.y + .46 + RAD, y1 = P.p.y + 1.72 - RAD;
    capB.min.set(P.p.x - RAD, P.p.y + .46, P.p.z - RAD); capB.max.set(P.p.x + RAD, P.p.y + 1.72, P.p.z + RAD);
    bvh.shapecast({ intersectsBounds: b => b.intersectsBox(capB), intersectsTriangle: t => {
      seg.start.set(P.p.x, y0, P.p.z); seg.end.set(P.p.x, y1, P.p.z); const d = t.closestPointToSegment(seg, cq, cw); if (d >= RAD) return false;
      let nx = cw.x - cq.x, nz = cw.z - cq.z, l = Math.hypot(nx, nz); if (l < .012) { t.getNormal(t1); nx = t1.x; nz = t1.z; l = Math.hypot(nx, nz); if (l < .3) return false; const s = (P.v.x * nx + P.v.z * nz) > 0 ? -1 : 1; nx *= s; nz *= s; }
      if (d > .01 && l / d < .5) return false; const k = Math.min(.12, RAD - d); P.p.x += nx / l * k; P.p.z += nz / l * k; moved = true; return false; } });
    for (const g of glass) if (g.on && g.flat && g.box.max.y > P.p.y + .3 && g.box.min.y < P.p.y + 1.6) { const x = clamp(P.p.x, g.box.min.x, g.box.max.x), z = clamp(P.p.z, g.box.min.z, g.box.max.z), dx = P.p.x - x, dz = P.p.z - z, l = Math.hypot(dx, dz); if (l < RAD && l > 1e-4) { P.p.x += dx / l * (RAD - l); P.p.z += dz / l * (RAD - l); moved = true; } }
    if (!moved) break;
  }
  P.p.x = clamp(P.p.x, -41.6, 33.6); P.p.z = clamp(P.p.z, -26.6, 38.6);
}
const dn = V(0, -1, 0), up = V(0, 1, 0), gr = new THREE.Ray();
function floorY(up_ = .46) { let best = -1e9; for (const [x, z] of [[0, 0], [.14, 0], [-.14, 0], [0, .14], [0, -.14]]) { gr.origin.set(P.p.x + x, P.p.y + up_, P.p.z + z); gr.direction.copy(dn); const h = bvh.raycastFirst(gr, THREE.DoubleSide); if (h) best = Math.max(best, P.p.y + up_ - h.distance); } return best; }
function movePlayer(dt) {
  const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0), s = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  if (keys.has('ArrowLeft')) P.yaw += dt * 2.2; if (keys.has('ArrowRight')) P.yaw -= dt * 2.2;
  const run = (keys.has('ShiftLeft') || keys.has('ShiftRight')) && f > 0 && !P.ads, sp = P.ads ? 2.5 : run ? 6.6 : 4.4, l = Math.hypot(f, s) || 1, sn = Math.sin(P.yaw), cs = Math.cos(P.yaw);
  const tx = (-sn * f + cs * s) / l * sp, tz = (-cs * f - sn * s) / l * sp, k = Math.min(1, dt * (P.ground ? 13 : 3));
  P.v.x += (tx - P.v.x) * k; P.v.z += (tz - P.v.z) * k; P.run = run && Math.hypot(P.v.x, P.v.z) > 4;
  if (keys.has('Space') && P.ground) { P.v.y = 5.1; P.ground = false; P.air = .12; }
  P.air -= dt; const n = Math.max(1, Math.ceil(Math.hypot(P.v.x, P.v.z) * dt / .1));
  for (let i = 0; i < n; i++) { P.p.x += P.v.x * dt / n; P.p.z += P.v.z * dt / n; pushOut(); }
  const wasY = P.p.y; const fy = floorY();
  if (P.ground) { if (fy > P.p.y - .42) P.p.y = fy; else P.ground = false; }
  if (!P.ground) { P.v.y -= 14 * dt; let ny = P.p.y + P.v.y * dt; if (P.v.y > 0) { gr.origin.set(P.p.x, P.p.y + 1, P.p.z); gr.direction.copy(up); const h = bvh.raycastFirst(gr, THREE.DoubleSide); if (h && P.p.y + 1 + h.distance < ny + 1.76) { P.v.y = 0; ny = P.p.y; } } P.p.y = ny; const g2 = floorY(.46 + Math.max(0, wasY - ny)); if (P.v.y <= 0 && P.air < 0 && P.p.y <= g2) { P.p.y = g2; if (P.v.y < -5) { sfx.step(1); P.dip = .1; } P.v.y = 0; P.ground = true; } if (P.p.y < -14) { if (duel) duel.fell(); P.p.set(9, -3, 9); P.v.set(0, 0, 0); } }
  P.cy = P.cy === undefined ? P.p.y : P.cy + (P.p.y - P.cy) * Math.min(1, dt * (P.ground ? 16 : 60));
  const v = Math.hypot(P.v.x, P.v.z); if (P.ground && v > .6) { const b = P.bob; P.bob += v * dt * 1.75; if (Math.floor(b / Math.PI) !== Math.floor(P.bob / Math.PI)) sfx.step(P.p.x < .1 || P.p.x > 11.6 || P.p.z > .8 || P.p.z < -9.2); }
  P.dip = Math.max(0, (P.dip || 0) - dt * .4);
}
function hurt(d, from) { if (P.hp <= 0 || P.inv > 0) return; P.hp = Math.max(0, P.hp - d); P.inv = .12; sfx.hurt(); P.dmgT = 1; if (from) { P.dirT = 1; P.dirP = from.clone(); } hud(); if (P.hp <= 0) gameOver(); }
function setW(i) { if (!P.has[i] || i === P.w) return; P.w = i; P.rel = 0; P.swap = .3; P.cd = .25; sfx.click(); hud(); }
function reload() { const w = W[P.w]; if (P.rel > 0 || P.mag[P.w] >= w.mag || (!w.inf && !P.res[P.w])) return; P.rel = w.rel; sfx.reload(); hud(); }
function shoot() {
  const w = W[P.w]; if (P.cd > 0 || P.rel > 0) return; if (P.mag[P.w] <= 0) { P.cd = .25; sfx.click(); reload(); return; }
  P.mag[P.w]--; P.cd = w.rate; P.kick = Math.min(1, P.kick + .8); P.pit = Math.min(1.5, P.pit + w.kick * (P.ads ? .6 : 1)); P.yaw += rnd(-1, 1) * w.kick * .35; flash.visible = true; flash.material.rotation = rnd(6); P.fl = .045; P.cyc = [.085, .62, .06][P.w]; sfx.shot(P.w); { const c = V(GUN[P.w].hip[0] * (1 - P.ads) + .02, -.07, -.32).applyEuler(camera.rotation).add(camera.position); casing(c); }
  const o = camera.position.clone(), sprd = w.spread * (P.ads ? .4 : 1) * (Math.hypot(P.v.x, P.v.z) > 2 ? 1.7 : 1); let any = false, killed = false; const ends = [], tally = new Map(), rivals = duel ? duel.targets() : [];
  const mz = V(.13 * (1 - P.ads), -.11, -.6).applyEuler(camera.rotation).add(o);
  for (let i = 0; i < w.n; i++) {
    const r = Math.sqrt(Math.random()) * sprd, a = rnd(6.283), v = V(Math.cos(a) * r, Math.sin(a) * r, -1).normalize().applyEuler(camera.rotation), h = castWorld(o, v); let D = h ? h.d : 90, foe = null, head = false, rival = null;
    for (const e of foes) { ray.origin.copy(o); ray.direction.copy(v); const test = (y, rr, hd) => { const c = t1.copy(e.g.position); c.y += y; const q = ray.intersectSphere(new THREE.Sphere(c, rr), t2); if (q) { const d = q.distanceTo(o); if (d < D) { D = d; foe = e; head = hd; } } }; test(e.T.cy, e.T.r, false); if (e.T.head) { test(.45, .3, false); test(e.T.head, .2, true); } }
    for (const a of rivals) { const q = a.hit(o, v, D); if (q && q.dist < D) { D = q.dist; rival = a; head = q.head; } }
    for (const [d, g] of panes(o, v, D)) smash(g);
    const end = o.clone().addScaledVector(v, D); if (i % 3 === 0) tracer(mz, end); if (duel) ends.push(end);
    if (rival) { any = true; const q = tally.get(rival.id) || [0, 0, 0]; q[head ? 1 : 0]++; q[2] = D; tally.set(rival.id, q); burst(end, 3, ['#d9d2c4', '#8b8578'], 1.6, .02); puff(end, '#ffe0b0', .28, .1); continue; }
    if (foe) { any = true; foe.hp -= w.dmg * (head ? 2 : 1) * (P.w === 1 ? clamp(1.25 - D / 22, .35, 1.1) : 1); foe.flash = .12; burst(end, 3, ['#ffd27a', foe.T.col[0]], 1.8, .025); puff(end, '#ffc46b', .3, .1); if (foe.hp <= 0 && foes.includes(foe)) { killed = true; killFoe(foe, head); } }
    else if (h) { if (h.n) { const nn = h.n.clone(); if (nn.dot(v) > 0) nn.negate(); hole(end, nn); } burst(end, 2, '#9c9284', 1.2, .02); puff(end, '#ffcf94', .22, .08); }
  }
  if (any) { $('hit').className = killed ? 'k' : ''; P.hitT = 1; if (!killed) sfx.hit(); } if (duel) duel.fired(P.w, ends, tally); hud();
}
function updateGun(dt) {
  P.cd -= dt; P.swap = Math.max(0, P.swap - dt); P.fl = (P.fl || 0) - dt; if (P.fl <= 0) flash.visible = false; P.kick = Math.max(0, P.kick - dt * 7);
  if (P.rel > 0) { P.rel -= dt; if (P.rel <= 0) { const w = W[P.w], n = w.inf ? w.mag : Math.min(w.mag, P.mag[P.w] + P.res[P.w]); if (!w.inf) P.res[P.w] -= n - P.mag[P.w]; P.mag[P.w] = n; hud(); } }
  if (mouse && (W[P.w].auto || clicked)) shoot(); clicked = false;
  const ads = rmb && P.rel <= 0 ? 1 : 0; P.adsK = (P.adsK || 0) + (ads - (P.adsK || 0)) * Math.min(1, dt * 12); P.ads = ads;
  const A = P.adsK, D = GUN[P.w], w = W[P.w], k = P.rel > 0 ? 1 - P.rel / w.rel : 0, r = P.rel > 0 ? Math.min(1, Math.sin(Math.PI * k) * 1.6) : 0, m = 1 - A * .88, v = Math.min(1, Math.hypot(P.v.x, P.v.z) / 5), L = (i) => D.hip[i] + (D.ads[i] - D.hip[i]) * A;
  let dy = P.yaw - (P.ly ?? P.yaw), dp = P.pit - (P.lp ?? P.pit); P.ly = P.yaw; P.lp = P.pit; P.sx = (P.sx || 0) + (clamp(dy * 1.4, -.09, .09) - (P.sx || 0)) * Math.min(1, dt * 9); P.sy = (P.sy || 0) + (clamp(dp * 1.4, -.07, .07) - (P.sy || 0)) * Math.min(1, dt * 9); P.runK = (P.runK || 0) + ((P.run && P.rel <= 0 ? 1 : 0) - (P.runK || 0)) * Math.min(1, dt * 9); P.life = (P.life || 0) + dt;
  const kk = P.kick * P.kick, big = P.w === 1 ? 1.9 : P.w === 0 ? 1.25 : .7;
  rig.position.set(L(0) + Math.cos(P.bob) * .006 * v * m + P.sx * .12 * m, L(1) - Math.abs(Math.sin(P.bob)) * .008 * v * m - r * .035 - P.swap * .8 + Math.sin(P.life * 1.6) * .0012 * m - P.runK * .025, L(2) + kk * .022 * big);
  rig.rotation.set(kk * .075 * big * (1 - A * .6) + r * (P.w === 1 ? .12 : .22) - P.swap * 1.4 - P.sy * m - P.runK * .22, .035 * (1 - A) + P.sx * m + P.runK * .55 - r * .12, r * -.38 + P.sx * .6 * m + P.runK * .12);
  // moving parts: recoiling slide or bolt, pump stroke, magazine change
  P.cyc = Math.max(0, (P.cyc || 0) - dt); const T = P.w === 1 ? .62 : P.w === 0 ? .085 : .06, c = P.cyc > 0 ? 1 - P.cyc / T : 1; let mv = 0;
  if (P.w === 1) { mv = c < 1 ? Math.max(0, Math.sin(clamp((c - .28) / .72, 0, 1) * Math.PI)) : 0; if (P.rel > 0) mv = k > .8 ? Math.sin((k - .8) / .2 * Math.PI) : 0; if (c < 1 && c > .3 && !P.pumpS) { P.pumpS = 1; sfx.pump(); } if (c >= 1) P.pumpS = 0; } else mv = c < 1 ? Math.sin(c * Math.PI) : 0; if (P.w === 0 && P.mag[0] === 0 && P.rel <= 0) mv = 1; if (P.w === 0 && P.rel > 0 && P.mag[0] === 0 && k < .85) mv = 1;
  if (D.parts[D.move]) D.parts[D.move].position.z = mv * D.back; const drop = P.rel > 0 && D.parts.mag ? (k < .2 ? 0 : k < .42 ? (k - .2) / .22 : k < .58 ? 1 : k < .78 ? 1 - (k - .58) / .2 : 0) : 0; if (D.parts.mag) { D.parts.mag.position.set(0, -drop * .22, drop * .05); D.parts.mag.visible = drop < .98; } if (D.parts.trigger) D.parts.trigger.rotation.x = 0;
  guns.forEach((g, i) => g.visible = i === P.w); HND.pl.visible = P.w === 0; HND.fl.visible = P.w > 0; placeHands(mv, drop, k);
  flash.position.set(...D.mz); flash.scale.setScalar(P.w === 1 ? .42 : .26);
  dot.visible = P.w === 2 && A > .75; dot.material.opacity = clamp((A - .75) * 4, 0, 1); $('x').style.opacity = clamp(1 - A * 1.6, 0, 1);
  // light on the weapon: baked light plus real sun visibility
  lightAt(camera.position, col); const b = (col.r * .3 + col.g * .6 + col.b * .1), inn = roomInside(P.p); if (envOut) gunScene.environment = inn ? envIn : envOut; const ti_ = inn ? clamp(b / .42, .45, 1.7) : clamp(b / 1.0, .4, 1.25); P.env = (P.env ?? 1) + (ti_ - (P.env ?? 1)) * Math.min(1, dt * 6); gunScene.environmentIntensity = P.env * (inn ? 1.9 : 1.5);
  P.sunT = (P.sunT || 0) - dt; if (P.sunT <= 0) { P.sunT = .12; P.sunW = castWorld(camera.position, SUN, 80) ? 0 : 1; } P.sunL = (P.sunL || 0) + (P.sunW * 4.2 - (P.sunL || 0)) * Math.min(1, dt * 8); gunSun.intensity = P.sunL + (P.fl > 0 ? 3 : 0); gunSun.position.copy(SUN).applyQuaternion(camera.quaternion.clone().invert()); gunScene.environmentRotation.set(-P.pit, 0, 0); gunScene.environmentRotation.y = -P.yaw;
}
const roomInside = p => p.x > .05 && p.x < 11.65 && p.z < .9 && p.z > -9.2 && p.y > -3.2 || p.x > 11.65 && p.x < 16 && p.z < -5.6 && p.z > -11.4 && p.y < -1.5;
const AX = { x: V(1, 0, 0), y: V(0, 1, 0), z: V(0, 0, 1) };
function placeHands(mv, drop, k) {
  const set = (h, p, e, aim) => { h.quaternion.identity(); for (const [ax, an] of e[0]) h.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(AX[ax], an)); h.position.set(...p).sub(V(...e[1]).applyQuaternion(h.quaternion)); const s = h.userData.s; s.lookAt(rig.localToWorld(V(...aim))); };
  rig.updateMatrixWorld(true); const H = HP.set[P.w]; set(HND.r, H.r[0], H.r[1], H.r[2]);
  const l = P.w === 0 ? HND.pl : HND.fl, p = [...H.l[0]]; if (P.w === 1) p[2] += mv * .085; if (drop > 0) { p[1] -= drop * .2; p[2] += drop * .1; } if (P.w === 2 && P.rel > 0) { const q = clamp(k < .5 ? k / .18 : (1 - k) / .18, 0, 1); p[2] += q * .2; p[1] -= q * .06; } if (P.w === 1 && P.rel > 0 && k < .8) { const q = clamp(k / .12, 0, 1) * clamp((.8 - k) / .1, 0, 1); p[2] += q * (.2 + Math.sin(k * 40) * .02); p[1] -= q * (.02 + Math.max(0, Math.sin(k * 40)) * .025); } set(l, p, H.l[1], H.l[2]);
}
const Q = Math.PI / 2, WEB = [.021, -.002, -.02], PALM = [-.010, -.014, .012];
// each hand: where the anchor sits on the gun, [rotations, anchor in hand space], point the forearm aims at
HP.set = [
  { r: [[0, -.030, .053], [[['x', Q - .24]], WEB], [.10, -.20, .45]], l: [[-.012, -.078, .040], [[['x', Q - .5], ['y', .1]], [0, 0, 0]], [-.18, -.22, .42]] },
  { r: [[0, -.024, .160], [[['x', Q - .62]], WEB], [.12, -.26, .55]], l: [[-.004, -.056, -.262], [[['x', Q], ['z', 1.35], ['y', -.75]], PALM], [-.24, -.30, .16]] },
  { r: [[0, -.047, .104], [[['x', Q - .30]], WEB], [.12, -.28, .5]], l: [[-.004, -.029, -.235], [[['x', Q], ['z', 1.35], ['y', -.75]], PALM], [-.24, -.28, .18]] }
];

/* ---------- doors, pickups, rooms ---------- */
function updateDoors(dt) {
  for (const d of doors) { if (d.ajar) continue; let near = null; const R = d.gate ? 3.4 : 1.5; const chk = p => { if (Math.abs(p.y + 1 - d.mid.y) < 1.5 && Math.hypot(p.x - d.mid.x, p.z - d.mid.z) < R) near = p; }; if (d.gate) d.mid.y = -1.7; for (const e of foes) chk(e.p); if (duel) for (const a of duel.others.values()) if (a.alive) chk(a.pos); if (state !== 'menu') chk(P.p);
    if (near && !d.want) { d.want = 1; const nx = Math.sin(d.base), nz = Math.cos(d.base), side = (near.x - d.mid.x) * nx + (near.z - d.mid.z) * nz, mx = Math.abs(d.x1) > Math.abs(d.x0) ? 1 : -1; if (d.open < .05) d.dir = (side > 0 ? 1 : -1) * mx; sfx.door(d.mid); } if (!near && d.want) d.want = 0;
    d.open += (d.want - d.open) * Math.min(1, dt * (d.gate ? 3 : 7)); if (d.gate) d.h.rotation.x = -d.open * 1.52; else d.h.rotation.y = d.base + d.dir * d.open * 1.6; }
}
function updateDrops(dt) {
  for (let i = drops.length - 1; i >= 0; i--) { const d = drops[i]; d.t -= dt; d.a += dt * 1.8; d.g.rotation.y = d.a; d.g.position.y = d.y + Math.sin(d.a * 1.6) * .06; d.g.visible = d.t > 6 || Math.sin(d.t * 12) > 0; let take = d.t <= 0;
    if (!take && !d.item && Math.hypot(d.g.position.x - P.p.x, d.g.position.z - P.p.z) < .85 && Math.abs(d.y - P.p.y - .5) < 1.1) {
      if (d.kind === 'hp' && P.hp < 100) { P.hp = Math.min(100, P.hp + 30); feed('Førstehjelp  +30 helse'); take = 1; } else if (d.kind === 'ammo') { let t = 0; for (const k of [1, 2]) if (P.has[k] && P.res[k] < W[k].max) { P.res[k] = Math.min(W[k].max, P.res[k] + W[k].add); t = 1; } if (t) { feed('Ammunisjon'); take = 1; } } else if (d.kind === 'w') { P.has[d.w] = true; say(W[d.w].name, `Bytt våpen med ${d.w + 1}`); setW(d.w); take = 1; }
      if (take) { sfx.pick(); hud(); } }
    if (take) { scene.remove(d.g); drops.splice(i, 1); } }
}
// [navn, x0, x1, y0, y1 (mot hagen), høyde]
const ROOMS = [['Hagestue', 12.7, 15.7, 6.9, 14.7, 0], ['Drivhuset', .2, 4.3, 19.9, 23.2, 2], ['Vaskerom', .2, 3.35, 5.2, 7, 0], ['WC', 5, 7.4, 7.15, 9.1, 0], ['Hall', 3.35, 7.1, 3.7, 9.2, 0], ['Kjøkken', .2, 3.9, -.1, 5.2, 0], ['Spisestue', 3.9, 7.3, -.9, 3.7, 0], ['Stue', 7.1, 11.6, 0, 7.1, 0], ['Altan', 7.8, 16.1, -1.3, 6.85, 0], ['Terrasse', 7.4, 16, 6.85, 16.5, 0], ['Inngang', -.1, 3.3, 7.1, 9.3, 0], ['Garasje', 11.7, 15.9, 5.5, 11.4, -2.7], ['Carport', 11.6, 16.1, -1.3, 5.5, -2.9], ['Verksted', 7.5, 11.6, 7.2, 11.4, -2.7], ['Bad i kjeller', 3.6, 7.3, 7.2, 9.2, -2.7], ['Bod', .2, 3.5, 5.7, 7.1, -2.7], ['Soverom øst', .2, 3.5, -.8, 5.7, -2.7], ['Soverom vest', 7.65, 11.6, .1, 4, -2.7], ['Skorom', 7.1, 9.65, 5.5, 7.1, -2.7], ['Gang', 7.6, 11.6, 4, 7.1, -2.7], ['Trapperom', 4.9, 7.6, 3.55, 7.1, -2.7], ['Gang', 3.5, 4.9, 3.55, 7.2, -2.7], ['Kjellerstue', 3.5, 7.65, -.9, 3.6, -2.7], ['Soverom øst loft', .2, 4, .1, 3.6, 2.7], ['Soverom rosa', 7.65, 11.6, .1, 3.6, 2.7], ['Hovedsoverom', 7.7, 11.6, 3.6, 8.3, 2.7], ['Bad på loftet', .2, 4.9, 3.6, 7.1, 2.7], ['Loftstue', 3.9, 7.7, -.9, 7.1, 2.7], ['Lekeplassen', -13, 19, -21, -10.6, -3.2], ['Gata', -42, 34, -11, -5.7, -3.2], ['Innkjørsel', -2, 16, -5.8, 0, -3.1], ['Øvre hage', -1.5, 16, 18.5, 24, 2], ['Bakhagen', -1.5, 16, 9, 18.5, 0], ['Hos naboen', -43, 35, -40, 28, 0]];
function roomAt(p) { const y = -p.z; for (const [n, a, b, c, d, h] of ROOMS) if (p.x >= a && p.x <= b && y >= c && y <= d && (Math.abs(p.y - h) < 1.45 || n === 'Hos naboen')) return n; return ''; }

/* ---------- minimap ---------- */
const mapC = $('map').getContext('2d'), layers = [];
const MS = 10; function drawMaps() { for (const [a, b] of [[-20, -1.35], [-1.35, 1.3], [1.3, 20]]) { const c = document.createElement('canvas'); c.width = 76 * MS; c.height = 66 * MS; const g = c.getContext('2d'); for (let i = 0; i < nav.n; i++) { const y = nav.p[i * 3 + 1], x = nav.p[i * 3], z = nav.p[i * 3 + 2], inn = x > 0 && x < 11.6 && z < .9 && z > -9.2, lot = x > -.4 && x < 16.4 && z < 1.4 && z > -17; if (lot && (y < a || y >= b)) continue; g.fillStyle = inn ? '#d9bd8d' : z > 5.6 && z < 10.6 ? '#9a9c9c' : '#7f8a80'; g.fillRect((x + 42 - .125) * MS, (z + 27 - .125) * MS, MS / 4 + .3, MS / 4 + .3); } layers.push(c); } }
function drawMap() {
  const g = mapC, S = 380, z = 1.35; g.clearRect(0, 0, S, S); const f = P.p.y < -1.35 ? 0 : P.p.y < 1.3 ? 1 : 2; g.save(); g.beginPath(); g.roundRect(0, 0, S, S, 12); g.clip(); g.translate(S / 2, S / 2); g.rotate(P.yaw); g.scale(z, z); const px = (P.p.x + 42) * MS, pz = (P.p.z + 27) * MS; g.globalAlpha = .85; g.drawImage(layers[f], -px, -pz); g.globalAlpha = 1;
  const dot = (x, z2, c, r, al) => { let X = (x + 42) * MS - px, Z = (z2 + 27) * MS - pz; const l = Math.hypot(X, Z), m = 128; if (l > m) { X *= m / l; Z *= m / l; } g.globalAlpha = al; g.fillStyle = c; g.beginPath(); g.arc(X, Z, r, 0, 7); g.fill(); };
  for (const d of drops) dot(d.g.position.x, d.g.position.z, d.kind === 'w' ? '#fff' : LG[d.kind], d.kind === 'w' ? 6 : 4, Math.abs(d.y - P.p.y) < 1.8 ? 1 : .45); for (const e of foes) dot(e.p.x, e.p.z, '#ff4a2e', e.type === 'boss' ? 9 : 6, Math.abs(e.p.y - P.p.y) < 1.6 ? 1 : .5); if (duel) for (const a of duel.others.values()) if (a.alive && duel.seenShooting(a.id)) dot(a.pos.x, a.pos.z, duel.colors[a.id % 2], 7, Math.abs(a.pos.y - P.p.y) < 1.6 ? 1 : .5); g.restore();
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(S / 2, S / 2 - 13); g.lineTo(S / 2 + 9, S / 2 + 10); g.lineTo(S / 2, S / 2 + 5); g.lineTo(S / 2 - 9, S / 2 + 10); g.fill();
}

/* ---------- game loop and waves ---------- */
let state = 'load', free = false; const G = { wave: 0, score: 0, kills: 0, queue: [], gap: 0, rest: 0 };
let msgT = 0, feedT = 0; function say(a, b = '') { const m = $('msg'); m.textContent = a; const s = document.createElement('small'); s.textContent = b; m.append(s); m.style.opacity = 1; msgT = 2.6; } function feed(t) { $('feed').textContent = t; feedT = 2.5; }
function hud() { $('hpn').textContent = Math.ceil(P.hp); $('hpb').firstElementChild.style.width = P.hp + '%'; const w = W[P.w]; $('wn').textContent = P.rel > 0 ? 'Lader' : w.name; $('mag').textContent = P.mag[P.w]; $('res').textContent = w.inf ? '∞' : P.res[P.w]; if (duel) { duelHud(); return; } $('wave').textContent = G.wave ? 'Bølge ' + G.wave : 'Forberedelse'; { const n = foes.length + G.queue.length; $('left').textContent = n ? `${n} ${n === 1 ? 'robot' : 'roboter'} igjen` : 'Ingen roboter'; }; $('score').textContent = G.score.toLocaleString('nb-NO') + ' poeng'; }
function nextWave() {
  G.wave++; const n = Math.round((3 + G.wave * 2) * [.8, 1, 1.25][opt.diff]), q = []; for (let i = 0; i < n; i++) { const r = Math.random(); q.push(G.wave >= 3 && r < .12 + G.wave * .015 ? 'guard' : G.wave >= 2 && r < .45 ? 'drone' : 'mower'); } if (G.wave % 5 === 0) q.unshift('boss'); G.queue = q; G.gap = 0; const B = ['', 'Klippere på vei mot huset', 'Droner i lufta', 'Vaktrobotene våkner'][G.wave]; say('Bølge ' + G.wave, G.wave % 5 === 0 ? 'Sjefsklipperen kommer' : B || `${n} roboter`); sfx.wave(); hud();
}
function spawnPoint() { const eye = V(P.p.x, P.p.y + 1.5, P.p.z); let any = -1; for (let i = 0; i < 160; i++) { const n = Math.floor(rnd(nav.n)), c = nav.cost[n]; if (c < 420 || c > 2600) continue; const x = nav.p[n * 3], z = nav.p[n * 3 + 2], inn = x > -.3 && x < 12 && z < 1.2 && z > -9.4; if (inn && Math.random() > .1) continue; any = n; if (Math.hypot(x - P.p.x, z - P.p.z) > 7 && !sees(V(x, nav.p[n * 3 + 1] + .6, z), eye)) return n; } return any; }
function waves(dt) {
  if (G.queue.length) { G.gap -= dt; if (G.gap <= 0 && foes.length < 13) { const n = spawnPoint(); if (n >= 0) { spawn(G.queue.shift(), n); G.gap = Math.max(.5, 1.7 - G.wave * .1); hud(); } } }
  else if (!foes.length) { if (G.rest <= 0) { G.rest = 6; if (G.wave) { G.score += G.wave * 250; P.hp = Math.min(100, P.hp + 15); say('Bølge ' + G.wave + ' stanset', `+${G.wave * 250} poeng. Neste bølge om 6 sekunder`); hud(); } } else { G.rest -= dt; if (G.rest <= 0) nextWave(); } }
}
const START = V(10.4, -3, 8.2);
function clearWorld() {
  for (const e of foes) scene.remove(e.g, e.sh); for (const s of shots) scene.remove(s.m); for (const d of drops) scene.remove(d.g); foes.length = shots.length = drops.length = 0; for (const g of glass) if (!g.on) showPane(g, true); dummy.scale.setScalar(0); dummy.updateMatrix(); for (let i = 0; i < HOLES; i++) holes.setMatrixAt(i, dummy.matrix); holes.instanceMatrix.needsUpdate = true;
}
function reset() {
  clearWorld();
  P.p.copy(START); P.v.set(0, 0, 0); P.p.y = floorY(2); P.cy = P.p.y; P.yaw = .3; P.pit = .08; P.hp = 100; P.w = 0; P.mag = W.map(w => w.mag); P.res = [0, 18, 64]; P.has = [true, false, false]; P.rel = P.cd = 0; P.ground = true;
  Object.assign(G, { wave: 0, score: 0, kills: 0, queue: [], gap: 0, rest: 5 });
  const at = (x, y, z) => nodePos(nodeAt(V(x, y, z), 8), V()); drop('w', at(9.8, -2.7, -9), 1); drop('w', at(5.8, 2.69, -1.8), 2); drop('hp', at(1.8, 0, -6)); drop('hp', at(5.2, -2.7, -8.2)); drop('ammo', at(13.6, -2.7, -8)); drop('ammo', at(2.5, 2, -21)); for (const d of drops) d.t = 1e9; flow(nodeAt(P.p)); hud(); say('Gjør deg klar', 'Hagle i verkstedet, automatrifle på loftet');
}
function gameOver() { state = 'over'; sfx.over(); mouse = rmb = false; document.exitPointerLock?.(); const best = store.get('best', 0), rec = G.score > best; if (rec) store.set('best', G.score); setTimeout(() => menu('over', rec), 900); }
function menu(kind, rec) {
  show('home');
  $('menu').hidden = false; $('hud').hidden = true; const best = store.get('best', 0), pts = n => n.toLocaleString('nb-NO');
  $('friend').hidden = kind === 'pause' || kind === 'over'; $('home2').hidden = kind !== 'over';  $('diff').hidden = kind === 'pause'; $('again').hidden = kind !== 'pause';
  if (kind === 'pause') { $('ttl').textContent = 'Pause'; $('lead').textContent = `Bølge ${G.wave}, ${pts(G.score)} poeng.`; $('play').textContent = 'Fortsett'; }
  if (kind === 'over') { $('ttl').textContent = 'Huset er tapt'; $('lead').textContent = `Du kom til bølge ${G.wave} og knuste ${G.kills} roboter. ${pts(G.score)} poeng${rec ? ', ny rekord.' : `. Rekorden er ${pts(best)}.`}`; $('play').textContent = 'Prøv igjen'; }
  if (kind === 'start') { $('ttl').textContent = 'Hagekrig'; $('lead').textContent = LEAD; $('play').textContent = 'Øv mot roboter'; if (best) $('note').textContent = `Rekord: ${pts(best)} poeng`; }
}
function begin(fresh) { sfx.init(); if (fresh) reset(); $('menu').hidden = true; $('hud').hidden = false; keys.clear(); state = 'play'; last = performance.now(); lock(); document.activeElement?.blur?.(); }
const LEAD = $('lead').textContent; let hadLock = false;
function lock() { const c = $('c'); if (!c.requestPointerLock) { free = true; return; } try { const r = c.requestPointerLock(); r?.catch?.(noLock); } catch { noLock(); } }
function noLock() { if (state !== 'play' || open || document.pointerLockElement) return; if (hadLock) { setTimeout(() => { if (state === 'play' && !document.pointerLockElement) { pause(); $('note').textContent = 'Nettleseren slapp ikke til musen ennå. Trykk Fortsett en gang til.'; } }, 60); } else { free = true; feed('Musen kan ikke låses her. Hold den mot kanten for å snu.'); } }
document.addEventListener('pointerlockerror', noLock);
document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement) { hadLock = true; free = false; $('note').textContent = ''; } else if (duel) { if (!open && !free) duelMenu(); } else if (state === 'play' && !free) pause(); });
function pause() { if (duel) { duelMenu(); return; } if (state !== 'play') return; state = 'pause'; mouse = rmb = false; keys.clear(); document.exitPointerLock?.(); menu('pause'); }
$('home2').onclick = () => { state = 'menu'; menu('start'); };
$('play').onclick = () => { if (state === 'pause') begin(false); else if (state === 'menu' || state === 'over') begin(true); };
$('again').onclick = () => begin(true);
$('diff').onclick = e => { const b = e.target.closest('button'); if (!b) return; opt.diff = +b.dataset.d; store.set('diff', opt.diff); setDiff(); };
function setGfx() { [...$('gfx').children].forEach(b => b.setAttribute('aria-pressed', +b.dataset.g === opt.gfx)); pixelRatio = ratioFor(opt.gfx); slow = 0; renderer.setPixelRatio(pixelRatio); resize(); resizeDirty = true; }
$('gfx').onclick = e => { const b = e.target.closest('button'); if (!b) return; opt.gfx = +b.dataset.g; store.set('gfx', opt.gfx); setGfx(); };
const setDiff = () => [...$('diff').children].forEach(b => b.setAttribute('aria-pressed', +b.dataset.d === opt.diff)); setDiff();
for (const k of ['sens', 'vol']) { $(k).value = opt[k]; $(k).oninput = e => { opt[k] = +e.target.value; store.set(k, opt[k]); if (master) master.gain.value = opt.vol; }; }
if (matchMedia('(pointer:coarse)').matches && !matchMedia('(any-pointer:fine)').matches) $('note').textContent = 'Spillet krever tastatur og mus.';
let mx = 0;
addEventListener('mousemove', e => { if (state !== 'play' || open) return; mx = e.clientX / innerWidth; if (!document.pointerLockElement && !free) return; const s = .0021 * opt.sens * (P.ads ? .6 : 1); if (Math.abs(e.movementX) > 400) return; P.yaw -= e.movementX * s; P.pit = clamp(P.pit - e.movementY * s, -1.5, 1.5); });
addEventListener('mousedown', e => { if (state !== 'play' || open) return; if (e.button === 0) { mouse = clicked = true; } if (e.button === 2) rmb = true; });
addEventListener('mouseup', e => { if (e.button === 0) mouse = false; if (e.button === 2) rmb = false; }); addEventListener('contextmenu', e => e.preventDefault());
addEventListener('wheel', e => { if (state !== 'play' || open) return; const o = [0, 1, 2].filter(i => P.has[i]); setW(o[(o.indexOf(P.w) + (e.deltaY > 0 ? 1 : o.length - 1)) % o.length]); }, { passive: true });
addEventListener('keydown', e => { if (duel && !open && e.code === 'Tab') { e.preventDefault(); board(true); } if (state !== 'play' || open) return; if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault(); if (e.code === 'Escape' && free) pause(); if (e.repeat) return; keys.add(e.code); if (e.code === 'KeyR') reload(); const n = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code); if (n >= 0) setW(n); });
addEventListener('keyup', e => { keys.delete(e.code); if (e.code === 'Tab') board(false); }); addEventListener('blur', () => { keys.clear(); mouse = rmb = false; }); document.addEventListener('visibilitychange', () => { if (document.hidden) { if (duel) { keys.clear(); mouse = rmb = false; } else pause(); } });

/* ---------- duel: lobby, hud and the hooks duel.js calls ---------- */
const show = id => { for (const k of ['home', 'lobby']) $(k).hidden = k !== id; };
const mmss = n => String(Math.ceil(n));
function rows(el) { el.replaceChildren(...duel.table().map(r => { const tr = document.createElement('tr'); for (const v of [r.name + (r.me ? ' (deg)' : ''), r.kills, r.deaths, r.me ? '' : Number.isFinite(r.ping) ? Math.round(r.ping) + ' ms' : '']) { const td = document.createElement('td'); td.textContent = v; tr.append(td); } tr.firstChild.style.setProperty('--c', r.color); return tr; })); }
function board(on) { $('board').hidden = !on; if (on && duel) rows($('boardR')); }
function duelHud() { const t = duel.table(), me = t.find(r => r.me), top = t.find(r => !r.me); $('wave').textContent = `Du ${me?.kills ?? 0}` + (top ? `, ${top.name} ${top.kills}` : ''); $('left').textContent = `Først til ${duel.limit}`; $('score').textContent = top && Number.isFinite(top.ping) ? `${Math.round(top.ping)} ms` : ''; if (!$('board').hidden) rows($('boardR')); }
function lobby() {
  if (!duel) return; const n = duel.net.peers.size, host = duel.net.isHost, ph = duel.phase, b = $('go');
  $('menu').hidden = false; show('lobby'); $('note2').textContent ||= '';
  $('invite').hidden = ph !== 'wait' && !host; $('code').textContent = duel.code; rows($('lobbyR'));
  const win = duel.winner; $('lt').textContent = ph === 'end' ? (win === duel.net.id ? 'Du vant duellen' : win == null ? 'Duellen er over' : `${duel.names.get(win) || 'Motspilleren'} vant`) : ph === 'wait' ? 'Duell' : 'Duellen pågår';
  $('ls').textContent = ph === 'wait' ? (host ? (n < 2 ? 'Send lenken til den du vil spille mot, og la denne siden stå åpen.' : 'Alle er på plass. Start når du vil.') : 'Du er med. Venter på at verten starter.') : ph === 'end' ? (host ? '' : 'Venter på at verten starter omkamp.') : 'Klikk for å gå inn i huset.';
  b.hidden = !host && (ph === 'wait' || ph === 'end'); b.disabled = host && n < 2 && (ph === 'wait' || ph === 'end'); b.textContent = ph === 'wait' ? 'Start duellen' : ph === 'end' ? 'Omkamp' : 'Spill';
}
function duelMenu() { open = true; mouse = rmb = false; keys.clear(); board(false); $('hud').hidden = true; if (document.pointerLockElement) document.exitPointerLock(); lobby(); }
function enterDuel() { open = false; $('note2').textContent = ''; $('menu').hidden = true; $('hud').hidden = false; keys.clear(); lock(); document.activeElement?.blur?.(); }
function duelTick() { if (duel.phase === 'count') { const n = mmss(duel.left); if (n !== cnt) { cnt = n; if (+n > 0) { say(n, 'Gjør deg klar'); sfx.click(); } } } else cnt = ''; }
let cnt = '', busy = false; const itemDrops = new Map();
const hooks = {
  THREE, V, P, W, scene, sfx, say, feed, material: p => std(p), gunSource: i => { const g = GUN[i].src.clone(); g.visible = true; g.position.set(0, 0, 0); g.rotation.set(0, 0, 0); g.traverse(m => { if (m.isMesh) m.material = GUN[i].world; if (m.name === 'mag') { m.position.set(0, 0, 0); m.visible = true; } if (['slide', 'pump', 'bolt'].includes(m.name)) m.position.z = 0; }); return g; },
  get glassCount() { return glass.length; }, smash: (i, quiet) => { const g = glass[i]; if (!g || !g.on) return; if (quiet) showPane(g, false); else smash(g, true); },
  resetWorld: () => { itemDrops.clear(); clearWorld(); },
  showItem: i => { const d = itemDrops.get(i.id); if (i.on && !d) { const q = drop(i.kind, V(i.x, i.y, i.z), i.w); q.t = 1e9; q.item = i.id; itemDrops.set(i.id, q); } else if (!i.on && d) { scene.remove(d.g); const k = drops.indexOf(d); if (k >= 0) drops.splice(k, 1); itemDrops.delete(i.id); } },
  wants: i => i.kind === 'hp' ? P.hp < 100 : i.kind === 'w' ? !P.has[i.w] || P.res[i.w] < W[i.w].max : [1, 2].some(k => P.has[k] && P.res[k] < W[k].max),
  gotItem: i => { sfx.pick(); const add = k => P.res[k] = Math.min(W[k].max, P.res[k] + W[k].add); if (i.kind === 'hp') feed('Førstehjelp'); else if (i.kind === 'ammo') { [1, 2].forEach(k => P.has[k] && add(k)); feed('Ammunisjon'); } else if (P.has[i.w]) { add(i.w); feed('Ammunisjon'); } else { P.has[i.w] = true; P.mag[i.w] = W[i.w].mag; P.res[i.w] = W[i.w].add; feed(W[i.w].name); setW(i.w); } hud(); },
  respawn: e => { P.p.set(e.x, e.y + .05, e.z); P.v.set(0, 0, 0); P.cy = undefined; P.yaw = P.ly = +e.yaw || 0; P.pit = P.lp = 0; P.hp = 100; P.eye = 1.62; P.w = 0; P.mag = W.map(w => w.mag); P.res = [0, 0, 0]; P.has = [true, false, false]; P.rel = P.cd = P.kick = 0; P.ground = true; keys.clear(); state = 'play'; if (!document.pointerLockElement && !free && !open) duelMenu(); hud(); },
  setHp: (hp, from, hurtMe) => { P.hp = hp; if (hurtMe) { sfx.hurt(); P.dmgT = 1; if (from) { P.dirT = 1; P.dirP = from.clone(); } } hud(); },
  confirmHit: () => {}, confirmKill: t => { feed(t); say(t); $('hit').className = 'k'; P.hitT = 1; sfx.kill(); },
  die: t => { P.hp = 0; state = 'dead'; mouse = rmb = false; sfx.over(); say(t, 'Ny sjanse om 3 sekunder'); hud(); },
  remoteShot: (m, ends, w) => { sfx.shot(w, m); puff(m, '#ffc46b', .5, .06); ends.forEach((e, i) => { const q = V(...e); if (i % 3 === 0) tracer(m, q); puff(q, '#ffcf94', .22, .08); }); },
  phase: ph => { if (ph === 'end') { sfx.wave(); setTimeout(() => duel && duel.phase === 'end' && duelMenu(), 1200); } else if (ph === 'count' && !document.pointerLockElement) duelMenu(); if (open) lobby(); },
  changed: () => { if (!duel) return; if (open) lobby(); else hud(); if (!$('board').hidden) rows($('boardR')); },
  closed: why => { leaveDuel(); $('note').textContent = why; }
};
function leaveDuel() { const d = duel; duel = null; open = false; itemDrops.clear(); d?.stop(); board(false); clearWorld(); state = 'menu'; if (document.pointerLockElement) document.exitPointerLock(); if (/spill=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); menu('start'); }
async function connect(code) {
  if (busy || duel) return; busy = true; sfx.init(); const name = $('nick').value.trim().slice(0, 16) || 'Spiller', b = code ? $('jn') : $('mk'), old = b.textContent; store.set('nick', name); b.disabled = true; b.textContent = 'Kobler til'; $('note').textContent = '';
  try { itemDrops.clear(); clearWorld(); const test = location.hash.includes('test') && window.testNet; duel = await createDuel(hooks, { name, code, options: test || {} }); state = duel.dead ? 'dead' : 'play'; open = true; $('hud').hidden = true; lobby(); }
  catch (e) { console.warn(e); duel = null; $('note').textContent = e.code ? e.message : 'Fikk ikke koblet til. Prøv igjen.'; }
  b.disabled = false; b.textContent = old; busy = false;
}
const cleanCode = s => (s.toUpperCase().match(/SPILL=([A-Z0-9]{5})/) || [, s.toUpperCase().replace(/[^A-Z0-9]/g, '')])[1];
$('nick').value = store.get('nick', ''); $('mk').onclick = () => connect(''); $('joinF').onsubmit = e => { e.preventDefault(); const c = cleanCode($('jcode').value); if (c.length === 5) connect(c); else $('note').textContent = 'Koden har fem tegn.'; };
$('go').onclick = () => { if (!duel) return; if (['wait', 'end'].includes(duel.phase)) { duel.start(); if (duel?.phase === 'count') enterDuel(); } else enterDuel(); };
$('quit').onclick = leaveDuel;
$('copy').onclick = async () => { const u = location.origin + location.pathname + '#spill=' + duel.code; try { await navigator.clipboard.writeText(u); $('copy').textContent = 'Kopiert'; } catch { $('note2').textContent = u; } setTimeout(() => $('copy').textContent = 'Kopier lenke', 1800); };
function invited() { const m = location.hash.match(/spill=([A-Za-z0-9]{5})/); if (!m) return; $('jcode').value = m[1].toUpperCase(); $('mk').hidden = $('diff').hidden = true; $('lead').textContent = 'Du er invitert til duell. Skriv navnet ditt og bli med.'; $('jn').classList.add('big'); }

let tick = 0, halt = false, last = 0, flowT = 0, slow = 0, orb = 0, rm = '';
function step(dt) {
  if (state === 'play' && duel?.phase !== 'wait') { if (free) { if (mx < .06) P.yaw += dt * 2.4; if (mx > .94) P.yaw -= dt * 2.4; } P.inv -= dt; if (duel && !duel.canMove()) { keys.clear(); mouse = clicked = false; } movePlayer(dt); updateCam(dt); updateGun(dt); if (!duel) { waves(dt); flowT -= dt; if (flowT <= 0) { flowT = .22; if (P.ground) flow(nodeAt(P.p)); } updateFoes(dt); updateShots(dt); } updateDrops(dt); }
  if (state === 'dead' && duel?.phase !== 'wait') { P.eye = Math.max(.35, P.eye - dt * 2.2); updateCam(dt); updateDrops(dt); }
  if (duel) { duel.update(dt); duelTick(); }
  if (state === 'over') { P.eye = Math.max(.35, P.eye - dt * 1.6); updateCam(dt); updateFoes(dt); updateShots(dt); } else if (state !== 'dead') P.eye = 1.62;
  if (state !== 'pause') { updateDoors(dt); fx(dt); }
  const ho = (id, k, r) => { if (P[k] > 0 || P[k + 'x']) { P[k] = Math.max(0, (P[k] || 0) - dt * r); P[k + 'x'] = P[k] > 0; $(id).style.opacity = P[k]; } }; ho('hit', 'hitT', 4); ho('dmg', 'dmgT', 2.2); ho('dir', 'dirT', .9);
  if (P.dirT > 0) $('dir').style.transform = `rotate(${Math.atan2(P.dirP.x - P.p.x, -(P.dirP.z - P.p.z)) + P.yaw}rad)`;
  if (msgT > 0 && (msgT -= dt) <= 0) $('msg').style.opacity = 0; if (feedT > 0 && (feedT -= dt) <= 0) $('feed').textContent = '';
}
function updateCam(dt) {
  const v = P.ground ? Math.min(1, Math.hypot(P.v.x, P.v.z) / 5) : 0; camera.position.set(P.p.x, P.cy + P.eye - (P.dip || 0) + Math.abs(Math.sin(P.bob)) * .035 * v, P.p.z); camera.rotation.set(P.pit, P.yaw, state === 'over' || state === 'dead' ? .5 * (1.62 - P.eye) : 0);
  const f = 74 - (P.adsK || 0) * 24 + (P.run ? 5 : 0); if (Math.abs(camera.fov - f) > .05) { camera.fov += (f - camera.fov) * Math.min(1, dt * 11); camera.updateProjectionMatrix(); }
  const sp = 7 + (P.kick * 9 + v * 6) * (1 - (P.adsK || 0)), x = $('x').children; x[0].style.top = -sp - 9 + 'px'; x[1].style.top = sp + 'px'; x[2].style.left = -sp - 9 + 'px'; x[3].style.left = sp + 'px';
}
const floorOf = p => p.y < -1.3 ? 0 : p.y < 1.6 ? 1 : 2;
let shown = '';
function cull() { // storeys and gardens that cannot be seen from here are not drawn
  const orbit = state === 'menu' || duel?.phase === 'wait', inn = !orbit && roomInside(P.p), p = P.p;
  const away = !orbit && Math.hypot(Math.max(0, -p.x, p.x - 16), Math.max(0, -24 - p.z, p.z - 6)) > 13, k = inn ? 'i' + floorOf(p) : (p.z < -10 ? 'back' : p.z > 4 ? 'street' : 'out') + (away ? 's' : ''); if (k === shown) return; shown = k;
  const hide = { i0: ['int2', 'int2s', 'back', 'backs', 'n2', 'n5', 'n8', 'far2', 'far3'], i1: [], i2: ['int0', 'int0s'], back: ['int0', 'int0s', 'fronts'], street: ['backs'], out: [] }[k.replace(/s$/, '')] || [];
  if (away) hide.push('int0s', 'int1s', 'int2s', 'backs', 'fronts', 'houses'); // small things in and around the house
  for (const z in zones) { const v = !hide.includes(z); for (const m of zones[z]) m.visible = v; }
}
function render() {
  cull();
  sky.position.copy(camera.position); renderer.clear(); renderer.render(scene, camera);
  if (state === 'play' && duel?.phase !== 'wait') { renderer.clearDepth(); renderer.render(gunScene, gunCam); }
}
function frame(now) {
  if (halt) return; requestAnimationFrame(frame); const raw = (now - last) / 1000; last = now; const dt = Math.min(.05, Math.max(.001, raw));
  if (state === 'load' || (state === 'pause' && !resizeDirty)) return; resizeDirty = false;
  if (state === 'menu' || duel?.phase === 'wait') { orb += dt * .05; const a = 1.02 + Math.sin(orb) * .35; camera.fov = 48; camera.updateProjectionMatrix(); camera.position.set(9 + Math.sin(a) * 23, 6.4, -2 + Math.cos(a) * 23); camera.lookAt(4.2, .3, -3); }
  step(dt); if (!window.testSkip) render();
  if (state === 'play' || state === 'dead') { if (tick++ & 1) drawMap(); const r = roomAt(P.p); if (r !== rm) $('room').textContent = rm = r; if (raw < .2) slow = slow * .97 + (raw > .024 ? 1 : 0) * .03; if (opt.gfx === 0 && slow > .6 && pixelRatio > .7) { pixelRatio = Math.max(.75, pixelRatio * .82); renderer.setPixelRatio(pixelRatio); resize(); slow = 0; } }
}
let resizeDirty = false; addEventListener('resize', () => resizeDirty = true);
setGfx();
load().then(() => { bar.parentElement.hidden = true; state = 'menu'; $('play').disabled = $('mk').disabled = $('jn').disabled = false; menu('start'); invited(); requestAnimationFrame(frame); }).catch(e => { console.error(e); $('play').textContent = 'Kunne ikke laste'; $('note').textContent = 'Modellen lot seg ikke laste. Last siden på nytt. (' + e.message + ')'; });
if (location.hash.includes('test')) window.game = { drawMap, get duel() { return duel; }, get open() { return open; }, shoot, setW, HP, HND, GUN, guns, rig, gunScene, gunCam, THREE, scene, P, G, nav, foes, shots, drops, glass, doors, keys, camera, renderer, step, render, flow, nodeAt, spawn, floorY, sees, begin, roomAt, smash, opt, set state(s) { state = s; }, get state() { return state; }, setMouse(b) { mouse = clicked = b; }, setRmb(b) { rmb = b; }, stop() { halt = true; } };
