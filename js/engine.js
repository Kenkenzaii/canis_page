// Small multi-view 3D engine: one WebGL context renders every viewer on the page and copies the result into 2D canvases.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const DPR = Math.min(window.devicePixelRatio || 1, 2);
const RAD = Math.PI / 180;
export const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
export const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * x * (x * (6 * x - 15) + 10); };

let renderer = null;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
} catch (err) {
  document.documentElement.classList.add("no-webgl");
}
let bufW = 0, bufH = 0;

/** Row-major 3x3 -> quaternion. */
export function quat(m) {
  const r = m || [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const M = new THREE.Matrix4().set(r[0][0], r[0][1], r[0][2], 0, r[1][0], r[1][1], r[1][2], 0, r[2][0], r[2][1], r[2][2], 0, 0, 0, 0, 1);
  return new THREE.Quaternion().setFromRotationMatrix(M);
}

/** Camera orbit shared by any number of views: azimuth / elevation, same convention as the paper figures. */
export class Orbit {
  constructor(az = 305, el = 18) { this.home = [az, el]; this.az = az; this.el = el; this.views = new Set(); }
  set(az, el) { this.az = az; this.el = Math.max(-89, Math.min(89, el)); this.views.forEach((v) => v.touch()); }
  apply(q) {
    const e = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), this.el * RAD);
    const a = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.az * RAD);
    q.copy(e).multiply(a);
  }
}

const views = new Set();
export class View {
  /** options: orbit, shadow (opacity of the drop shadow), half (half extent of the orthographic camera), light (multiplier) */
  constructor(canvas, o = {}) {
    this.c = canvas; this.ctx = canvas.getContext("2d"); this.o = o;
    this.orbit = o.orbit || new Orbit(); this.orbit.views.add(this);
    this.half = o.half || 1.03; this.dirty = true; this.near = false; this.onload = null; this.after = null; this.tw = null;
    this.q = new THREE.Quaternion(); this.frames = [this.q];
    const s = (this.scene = new THREE.Scene());
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20); this.cam.position.z = 6;
    this.rig = new THREE.Group(); this.pose = new THREE.Group(); this.rig.add(this.pose); s.add(this.rig);
    const k = o.light || 1;
    s.add(new THREE.HemisphereLight(0xffffff, 0xe4e2dd, 1.78 * k));
    const d = new THREE.DirectionalLight(0xfff8ee, 1.42 * k); d.position.set(-1.25, 2.0, 3.9); s.add(d);
    const f = new THREE.DirectionalLight(0xdfe8ff, 0.36 * k); f.position.set(3, -0.4, 2); s.add(f);
    views.add(this); near.observe(canvas); size.observe(canvas);
    this.drag();
  }
  touch() { this.dirty = true; wake(); }
  clear() { this.pose.clear(); this.touch(); }
  show(obj) { this.pose.clear(); this.pose.add(obj); this.touch(); }
  setPose(q) { this.tw = null; this.q.copy(q); this.touch(); }
  mix(a, b, t) { this.tw = null; this.q.slerpQuaternions(a, b, ease(t)); this.touch(); }
  turn(to, dur = 1300, delay = 0) {
    this.tw = { a: this.q.clone(), b: to.clone(), t0: performance.now() + delay, dur }; wake();
  }
  /** content coordinates -> css pixels inside the canvas */
  project(x, y, z) {
    const v = new THREE.Vector3(x, y, z).applyQuaternion(this.q); const q = new THREE.Quaternion(); this.orbit.apply(q); v.applyQuaternion(q);
    const w = this.c.clientWidth, h = this.c.clientHeight, m = Math.min(w, h) / (2 * this.half);
    return [w / 2 + v.x * m, h / 2 - v.y * m, v.z];
  }
  draw(now) {
    if (this.tw) {
      const t = (now - this.tw.t0) / this.tw.dur;
      this.q.slerpQuaternions(this.tw.a, this.tw.b, ease(t)); this.dirty = true;
      if (t >= 1) this.tw = null;
    }
    if (!this.dirty || !this.near || !renderer) return;
    const W = Math.round(this.c.clientWidth * DPR), H = Math.round(this.c.clientHeight * DPR);
    if (!W || !H) return;
    this.dirty = false;
    if (this.c.width !== W || this.c.height !== H) { this.c.width = W; this.c.height = H; }
    if (W > bufW || H > bufH) { bufW = Math.max(W, bufW); bufH = Math.max(H, bufH); renderer.setSize(bufW, bufH, false); }
    const m = Math.min(W, H), hx = (this.half * W) / m, hy = (this.half * H) / m;
    Object.assign(this.cam, { left: -hx, right: hx, top: hy, bottom: -hy }); this.cam.updateProjectionMatrix();
    this.orbit.apply(this.rig.quaternion); this.pose.quaternion.copy(this.q);
    this.pose.traverse((n) => { if (n.material && n.material.uniforms && n.material.uniforms.px) n.material.uniforms.px.value = (n.userData.size * m) / (2 * this.half); });
    renderer.setViewport(0, bufH - H, W, H); renderer.setScissor(0, bufH - H, W, H); renderer.setScissorTest(true);
    renderer.clear(); renderer.render(this.scene, this.cam);
    const x = this.ctx; x.clearRect(0, 0, W, H);
    if (this.o.shadow) { x.shadowColor = `rgba(0,0,0,${this.o.shadow})`; x.shadowBlur = 0.084 * m; x.shadowOffsetX = 0.03 * m; x.shadowOffsetY = 0.055 * m; }   // soft drop shadow of the silhouette, clipped to the tile
    x.drawImage(renderer.domElement, 0, 0, W, H, 0, 0, W, H);
    if (this.after) this.after();
  }
  drag() {
    if (this.o.fixed) return;
    const c = this.c; let p = null;
    c.style.touchAction = "pan-y"; c.classList.add("grab");
    c.addEventListener("pointerdown", (e) => { p = [e.clientX, e.clientY]; c.setPointerCapture(e.pointerId); c.classList.add("grabbing"); });
    c.addEventListener("pointermove", (e) => {
      if (!p) return;
      this.orbit.set(this.orbit.az + (e.clientX - p[0]) * 0.55, this.orbit.el + (e.clientY - p[1]) * 0.4); p = [e.clientX, e.clientY];
    });
    const end = () => { p = null; c.classList.remove("grabbing"); };
    c.addEventListener("pointerup", end); c.addEventListener("pointercancel", end);
    c.addEventListener("dblclick", () => this.orbit.set(...this.orbit.home));
  }
}

const near = new IntersectionObserver((es) => es.forEach((e) => {
  for (const v of views) if (v.c === e.target) { v.near = e.isIntersecting; if (v.near) { if (v.onload) { const f = v.onload; v.onload = null; f(); } v.touch(); } }
}), { rootMargin: "250px 0px" });
const size = new ResizeObserver((es) => es.forEach((e) => { for (const v of views) if (v.c === e.target) v.touch(); }));

let running = false;
function wake() { if (!running) { running = true; requestAnimationFrame(tick); } }
function tick(now) {
  let busy = false;
  for (const v of views) { v.draw(now); if (v.tw || (v.dirty && v.near && v.c.clientWidth)) busy = true; }
  if (busy && renderer) requestAnimationFrame(tick); else running = false;
}

// ---------------------------------------------------------------- loaders
const cache = new Map();
const once = (key, f) => { if (!cache.has(key)) cache.set(key, f().catch((e) => { cache.delete(key); throw e; })); return cache.get(key); };
const bin = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(url); return r.arrayBuffer(); });
const gltf = new GLTFLoader();

export const loadGLB = (name) => once("g:" + name, async () => {
  const g = (await gltf.loadAsync(`assets/glb/${name}.glb`)).scene;
  g.traverse((n) => {
    if (!n.isMesh) return;
    n.frustumCulled = false;
    for (const m of [].concat(n.material)) { m.metalness = 0; m.roughness = 0.75; m.side = THREE.DoubleSide; if (m.map) m.map.anisotropy = 4; }
  });
  const b = new THREE.Box3().setFromObject(g), c = b.getCenter(new THREE.Vector3()); let r = 0; const p = new THREE.Vector3();
  g.updateMatrixWorld(true);
  g.traverse((n) => { if (n.isMesh) { const a = n.geometry.attributes.position; for (let i = 0; i < a.count; i++) r = Math.max(r, p.fromBufferAttribute(a, i).applyMatrix4(n.matrixWorld).distanceTo(c)); } });
  const w = new THREE.Group(); g.position.sub(c); w.add(g); w.scale.setScalar(1 / r); const out = new THREE.Group(); out.add(w); return out;
}).then((g) => g.clone());

const PV = `attribute vec3 rgb; attribute vec3 nrm; uniform float px; varying vec3 vC;
void main(){ vec3 n=normalize(normalMatrix*nrm); if(n.z<0.) n=-n; float l=max(dot(n,normalize(vec3(-.4,.6,.75))),0.);
 vC=rgb*(.66+.46*l); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); gl_PointSize=px; }`;
const PF = `varying vec3 vC; void main(){ vec2 d=gl_PointCoord-.5; if(dot(d,d)>.25) discard; gl_FragColor=vec4(vC,1.); }`;

/** Coloured, lit point cloud. marks: [{pts:[indices], col:"#hex"}] recolours regions. */
export async function loadPts(id, { size: s = 0.021, marks = [] } = {}) {
  const b = await once("p:" + id, () => bin(`assets/bin/${id}.pts`));
  const n = new DataView(b).getUint32(0, true);
  const xyz = new Int16Array(b.slice(4, 4 + 6 * n)), rgb = new Uint8Array(b.slice(4 + 6 * n, 4 + 9 * n)), nr = new Int8Array(b.slice(4 + 9 * n, 4 + 12 * n));
  const P = new Float32Array(3 * n); for (let i = 0; i < 3 * n; i++) P[i] = xyz[i] / 32767;
  for (const m of marks) { const c = new THREE.Color(m.col).convertLinearToSRGB(); const v = [c.r, c.g, c.b]; for (const i of m.pts) for (let k = 0; k < 3; k++) rgb[3 * i + k] = 255 * v[k]; }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("rgb", new THREE.BufferAttribute(rgb, 3, true));
  g.setAttribute("nrm", new THREE.BufferAttribute(nr, 3, true));
  const o = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: PV, fragmentShader: PF, uniforms: { px: { value: 3 } } }));
  o.userData.size = s; o.frustumCulled = false; return o;
}

/** Voxel surface: only exposed faces, with per-corner ambient occlusion. Returns {obj, at(p)}; at() maps voxel to content coordinates. */
let grid = null;
function gridTexture() {                                       // faint cell border; mipmaps blur it away on fine grids
  if (grid) return grid;
  const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, 64, 64); g.strokeStyle = "#cfc6b4"; g.lineWidth = 5; g.strokeRect(0, 0, 64, 64);
  grid = new THREE.CanvasTexture(c); grid.colorSpace = THREE.SRGBColorSpace; grid.anisotropy = 8; return grid;
}
export async function loadVox(id, vmax, { color = "#f1ddb6", marks = [] } = {}) {
  const b = new Uint8Array(await once("v:" + id, () => bin(`assets/bin/${id}.vox`)));
  const n = b.length / 3, K = 140, key = (x, y, z) => x + 2 + K * (y + 2 + K * (z + 2)), set = new Map();
  for (let i = 0; i < n; i++) set.set(key(b[3 * i], b[3 * i + 1], b[3 * i + 2]), i);
  const has = (x, y, z) => set.has(key(x, y, z)), c = vmax.map((v) => v / 2); let r = 0;
  for (let i = 0; i < n; i++) r = Math.max(r, Math.hypot(b[3 * i] + 0.5 - c[0], b[3 * i + 1] + 0.5 - c[1], b[3 * i + 2] + 0.5 - c[2]));
  r += 0.7; const s = 1 / r, tint = new Map(), base = new THREE.Color(color);
  for (const m of marks) {                                   // light one-voxel margin first, then the region itself
    const col = new THREE.Color(m.col);
    for (const i of m.vox) for (let dx = -1; dx < 2; dx++) for (let dy = -1; dy < 2; dy++) for (let dz = -1; dz < 2; dz++) {
      const j = set.get(key(b[3 * i] + dx, b[3 * i + 1] + dy, b[3 * i + 2] + dz)); if (j !== undefined && !tint.has(j)) tint.set(j, base.clone().lerp(col, 0.5));
    }
  }
  for (const m of marks) for (const i of m.vox) tint.set(i, new THREE.Color(m.col));
  const P = [], N = [], C = [], U = [], I = [], AO = [0.6, 0.76, 0.89, 1];
  for (let i = 0; i < n; i++) {
    const p = [b[3 * i], b[3 * i + 1], b[3 * i + 2]], col = tint.get(i) || base;
    for (let a = 0; a < 3; a++) for (const sg of [-1, 1]) {
      const q = [...p]; q[a] += sg; if (has(...q)) continue;
      const u = (a + 1) % 3, v = (a + 2) % 3, at0 = P.length / 3, ao = [];
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const e1 = [...q], e2 = [...q], e3 = [...q]; e1[u] += su; e2[v] += sv; e3[u] += su; e3[v] += sv;
        const h1 = has(...e1), h2 = has(...e2); const k = h1 && h2 ? 0 : 3 - h1 - h2 - has(...e3); ao.push(k);
        const w = [p[0] + 0.5, p[1] + 0.5, p[2] + 0.5]; w[a] += sg / 2; w[u] += su / 2; w[v] += sv / 2;
        P.push((w[0] - c[0]) * s, (w[1] - c[1]) * s, (w[2] - c[2]) * s); const nn = [0, 0, 0]; nn[a] = sg; N.push(...nn);
        C.push(col.r * AO[k], col.g * AO[k], col.b * AO[k]); U.push((su + 1) / 2, (sv + 1) / 2);
      }
      const t = ao[0] + ao[2] > ao[1] + ao[3] ? [0, 1, 2, 0, 2, 3] : [1, 2, 3, 1, 3, 0];
      for (const k of sg > 0 ? t : [...t].reverse()) I.push(at0 + k);
    }
  }
  const g = new THREE.BufferGeometry(), f = (x, k) => new THREE.Float32BufferAttribute(x, k);
  g.setAttribute("position", f(P, 3)); g.setAttribute("normal", f(N, 3)); g.setAttribute("color", f(C, 3)); g.setAttribute("uv", f(U, 2)); g.setIndex(I);
  const o = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, map: gridTexture(), roughness: 0.95, metalness: 0 }));
  o.frustumCulled = false;
  return { obj: o, at: (p) => p.map((v, k) => (v - c[k]) * s) };
}

/** Candidate cameras (wire frusta) around an object, the selected one in red. cams: [{d: direction, u: image up, x: image right}] */
export function cameraRig(object, cams, sel, scene, bg) {
  scene.fog = new THREE.Fog(bg, 5.1, 7.9);                    // cameras on the far side fade towards the background
  object.material.fog = false;
  const G = new THREE.Group(), V = (a) => new THREE.Vector3(...a); object.scale.multiplyScalar(0.6); G.add(object);
  cams.forEach((cam, i) => {
    const on = i === sel, d = V(cam.d), u = V(cam.u), x = V(cam.x), w = on ? 0.12 : 0.085, rad = on ? 0.012 : 0.006, depth = on ? 0.2 : 0.15;
    const mat = new THREE.MeshBasicMaterial({ color: on ? "#c8102e" : "#3c4566", fog: !on }), apex = d.clone(), mid = d.clone().multiplyScalar(1 - depth);
    const k = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => mid.clone().addScaledVector(x, a * w).addScaledVector(u, b * w));
    const bar = (p, q) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, p.distanceTo(q), 6), mat);
      m.position.copy(p).lerp(q, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), q.clone().sub(p).normalize()); G.add(m);
    };
    k.forEach((p, j) => { bar(p, k[(j + 1) % 4]); bar(apex, p); });
  });
  return G;
}

/** Vertex-coloured mesh with one or more colour sets. Returns {obj, use(k)}. */
export async function loadMesh(id, { gain = 1 } = {}) {
  const b = await once("m:" + id, () => bin(`assets/bin/${id}.msh`));
  const h = new DataView(b), nv = h.getUint32(0, true), nf = h.getUint32(4, true), nc = h.getUint32(8, true);
  let o = 12; const xyz = new Int16Array(b.slice(o, (o += 6 * nv))); const P = new Float32Array(3 * nv); for (let i = 0; i < 3 * nv; i++) P[i] = xyz[i] / 32767;
  const sets = []; const lin = new Float32Array(256); for (let i = 0; i < 256; i++) { const c = i / 255; lin[i] = gain * (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)); }
  for (let k = 0; k < nc; k++) { const u = new Uint8Array(b, o, 3 * nv); o += 3 * nv; sets.push(new THREE.BufferAttribute(Float32Array.from(u, (v) => lin[v]), 3)); }
  const idx = nv < 65536 ? new Uint16Array(b.slice(o, o + 6 * nf)) : new Uint32Array(b.slice(o, o + 12 * nf));
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(P, 3)); g.setAttribute("color", sets[0]);
  g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide }));
  m.frustumCulled = false;
  return { obj: m, use: (k) => g.setAttribute("color", sets[k]) };
}
