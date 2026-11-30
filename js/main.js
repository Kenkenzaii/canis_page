import { View, Orbit, quat, loadGLB, loadPts, loadVox, loadMesh, cameraRig } from "./engine.js";

// name -> [citation, link]; titles and first authors checked against arXiv
const REF = {
  CaCa: ["Sun et al., 2021", "2012.04718"], ConDor: ["Sajnani et al., 2022", "2201.07788"], ShapeMatcher: ["Di et al., 2024", "2311.11106"], SR3D: ["Scarvelis et al., 2025", "2410.02101"],
  OrientAnything: ["Wang et al., 2025", "2412.18605"], "OrientAnything V2": ["Wang et al., 2026", "2601.05573"],
  TRELLIS: ["Xiang et al., 2025", "2412.01506"], "TRELLIS-OA": ["Lu et al., 2025", "2506.08640"], TripoSG: ["Li et al., 2025", "2502.06608"],
};
const CONDS = ["Cut 75%", "Cut 50%", "Single view", "1,000 points", "500 points"];

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const json = (n) => fetch(`assets/data/${n}.json`).then((r) => r.json());
const deg = (e) => `${e.toFixed(1)}°`;
const verdict = (e) => { const s = el("span", e <= 30 ? "good" : "poor"); s.textContent = deg(e); return s; };
const cite = (name) => { const a = el("a", "cite", `(${REF[name][0]})`); a.href = "https://arxiv.org/abs/" + REF[name][1]; a.target = "_blank"; a.rel = "noopener"; return a; };
const IDQ = quat(null);
const press = (box, i) => [...box.children].forEach((b, k) => b.setAttribute("aria-pressed", String(k === i)));
/** Button group: labels -> buttons, calls pick(i). */
function group(box, labels, pick, start = 0) {
  box.replaceChildren(...labels.map((l, i) => { const b = el("button", "", l); b.type = "button"; b.onclick = () => { press(box, i); pick(i); }; return b; }));
  press(box, start);
}
const wire = (box, pick) => [...box.children].forEach((b, i) => (b.onclick = () => { press(box, i); pick(i); }));
const cap = (s) => s.replace("deer_moose", "deer").replace(/^./, (c) => c.toUpperCase());
/** figure > .vw3 > canvas, with a caption line */
function pane(parent, cls = "") {
  const f = el("figure", cls), box = el("div", "vw3"), c = el("canvas"), k = el("figcaption", "k");
  box.append(c); f.append(box, k); parent.append(f); return { f, box, c, k };
}

// ------------------------------------------------------------------ hero
{
  // both videos play by themselves; if the browser blocks one, retry when data arrives, it becomes visible, or the visitor does anything
  for (const v of document.querySelectorAll("video")) {
    v.muted = true; const go = () => { if (v.paused) v.play().catch(() => {}); };
    go(); v.addEventListener("canplay", go); document.addEventListener("visibilitychange", go);
    new IntersectionObserver(([e]) => e.isIntersecting && go()).observe(v);
    for (const e of ["scroll", "pointermove", "pointerdown", "touchstart", "keydown"]) addEventListener(e, go, { passive: true });
  }
}
// ------------------------------------------------------------------ nav
{
  const links = [...document.querySelectorAll(".nav a")], on = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) links.forEach((a) => a.classList.toggle("on", a.hash === "#" + e.target.id));
  }), { rootMargin: "-30% 0px -65% 0px" });
  links.forEach((a) => on.observe(document.querySelector(a.hash)));
}

const [cases, results, meshes] = await Promise.all([json("cases"), json("results"), json("meshes")]);

// ------------------------------------------------------------------ walk-through
{
  const C = cases.crab, orb = new Orbit(284, 42), q0 = quat(C.R0), crab = () => loadMesh("crab", { gain: 1.35 });
  const vin = new View($("w-in"), { orbit: orb, shadow: 0.17 });
  vin.onload = async () => { vin.setPose(q0); vin.show((await crab()).obj); };
  // candidate cameras around the input; the red one is the real selected camera, linked to the image it sees
  const vc = new View($("w-views"), { orbit: orb, half: 1.12 }), L = $("w-link");
  vc.after = () => {
    const [x, y] = vc.project(...C.cams[C.sel].d), box = $("w-views").getBoundingClientRect(), t = $("w-sel").getBoundingClientRect(), cx = t.left - box.left + t.width / 2, top = t.top - box.top;
    for (const [k, v] of Object.entries({ x1: x, y1: y, x2: cx, y2: top })) L.setAttribute(k, v);
  };
  vc.onload = async () => { const m = (await crab()).obj; m.quaternion.copy(q0); vc.show(cameraRig(m, C.cams, C.sel, vc.scene, "#f7e7c6")); };
  const vpx = new View($("w-px"), { orbit: orb, shadow: 0.17 }); let pass = "r1";
  const proxy = async () => vpx.show((await loadVox("crab_" + pass, C[pass].vmax)).obj);
  vpx.onload = proxy; wire($("w-pass"), (i) => { pass = i ? "r2" : "r1"; proxy(); });
}

// ------------------------------------------------------------------ semantic bridge
{
  const B = cases.bridge, orb = new Orbit(), L = $("br-links"), S = $("br-stage");
  const vi = new View($("br-in"), { orbit: orb }), vp = new View($("br-px"), { orbit: orb });
  let cur = 0, solo = -1, canon = false, at = null, img = null, run = 0;
  const im = $("br-img"), ictx = im.getContext("2d");
  const drawImg = () => {
    if (!img) return; const b = B[cur], d = Math.min(devicePixelRatio || 1, 2), w = im.clientWidth * d; im.width = im.height = w; const [x, y, s] = b.crop, k = w / s;
    ictx.drawImage(img, -x * k, -y * k, img.width * k, img.height * k);
    b.anchors.forEach((a, i) => { const off = solo >= 0 && solo !== i, [u0, v0, u1, v1] = a.box; ictx.fillStyle = off ? "#ffffff00" : a.col + "66"; ictx.strokeStyle = off ? "#9097a6" : a.col; ictx.lineWidth = (off ? 1.2 : 2.5) * d; ictx.fillRect((u0 - x) * k, (v0 - y) * k, (u1 - u0) * k, (v1 - v0) * k); ictx.strokeRect((u0 - x) * k, (v0 - y) * k, (u1 - u0) * k, (v1 - v0) * k);
      ictx.font = `600 ${15 * d}px "Source Serif 4", serif`; ictx.textBaseline = "bottom"; ictx.lineWidth = 4 * d; ictx.strokeStyle = "#fff"; const t = String(i + 1), px = (u0 - x) * k, py = (v0 - y) * k - 2 * d;
      ictx.strokeText(t, px, py); ictx.fillStyle = off ? "#9097a6" : a.col; ictx.fillText(t, px, py); });
  };
  const links = () => {
    const b = B[cur], d = Math.min(devicePixelRatio || 1, 2), W = S.clientWidth, H = S.clientHeight; L.width = W * d; L.height = H * d; const g = L.getContext("2d"); g.scale(d, d); g.clearRect(0, 0, W, H);
    if (!at) return; const R = S.getBoundingClientRect(), off = (c) => { const r = c.getBoundingClientRect(); return [r.left - R.left, r.top - R.top, r.width]; };
    const [ax, ay] = off(vi.c), [ix, iy, iw] = off(im), [px, py] = off(vp.c), [cx, cy, cs] = b.crop, k = iw / cs;
    b.anchors.forEach((a, i) => {
      if (solo >= 0 && solo !== i) return;
      const p = vi.project(...a.x), q = vp.project(...at(a.y)), [u0, v0, u1, v1] = a.box, my = iy + ((v0 + v1) / 2 - cy) * k;
      const P = [ax + p[0], ay + p[1]], M0 = [ix + (u0 - cx) * k, my], M1 = [ix + (u1 - cx) * k, my], Q = [px + q[0], py + q[1]];
      g.strokeStyle = a.col; g.lineWidth = 1.8; g.lineCap = "round";
      for (const [s, e] of [[P, M0], [M1, Q]]) { const h = (e[0] - s[0]) * 0.5; g.beginPath(); g.moveTo(...s); g.bezierCurveTo(s[0] + h, s[1], e[0] - h, e[1], ...e); g.stroke(); }
      for (const s of [P, Q]) { g.beginPath(); g.arc(s[0], s[1], 3, 0, 7); g.fillStyle = a.col; g.fill(); }
    });
  };
  vi.after = vp.after = links; new ResizeObserver(() => { drawImg(); links(); }).observe(S);
  const marks = (b, key) => b.anchors.filter((_, i) => solo < 0 || solo === i).map((a) => ({ col: a.col, [key]: a[key] }));
  const note = () => { const b = B[cur]; $("br-note").textContent = `${cap(b.cat)}, ${b.mod === "mesh" ? "mesh" : "point cloud"} input, error ${deg(b.err)}`; };
  async function fill() {
    const b = B[cur], id = ++run; const [p, v] = await Promise.all([loadPts(b.id, { marks: marks(b, "pts"), size: 0.032 }), loadVox(b.id, b.vmax, { marks: marks(b, "vox") })]);
    if (id !== run) return; vi.show(p); vp.show(v.obj); at = v.at; drawImg(); vi.touch(); vp.touch();
  }
  async function pick(i) {
    cur = i; solo = -1; at = null; const b = B[i]; orb.home = [...b.pview.slice(0, 2)]; orb.set(...orb.home);
    vi.setPose(canon ? quat(b.R) : IDQ); note();
    const pickRegion = (k) => { solo = k === solo ? -1 : k; press($("br-trace"), solo + 1); fill(); };
    group($("br-trace"), ["All regions", ...b.anchors.map((_, k) => `Region ${k + 1}`)], (k) => { solo = -2; pickRegion(k - 1); });
    [...$("br-trace").children].slice(1).forEach((x, k) => x.style.setProperty("--c", b.anchors[k].col));
    im.onclick = (e) => {                                        // a region can also be chosen in the image
      const r = im.getBoundingClientRect(), [x0, y0, s] = b.crop, u = x0 + ((e.clientX - r.left) / r.width) * s, v = y0 + ((e.clientY - r.top) / r.height) * s;
      const k = b.anchors.findIndex(({ box: [a0, b0, a1, b1] }) => u > a0 - 6 && u < a1 + 6 && v > b0 - 14 && v < b1 + 6); pickRegion(k);
    };
    img = new Image(); img.src = `assets/img/${b.id}_view.webp`; await img.decode().catch(() => {}); fill();
  }
  $("br-thumbs").replaceChildren(...B.map((b, i) => { const x = el("button"), t = el("img"); x.type = "button"; t.src = `assets/img/${b.id}_view.webp`; t.alt = ""; t.loading = "lazy"; x.append(t, cap(b.cat)); x.onclick = () => { press($("br-thumbs"), i); pick(i); }; return x; }));
  press($("br-thumbs"), 3);
  wire($("br-pose"), (i) => { canon = !!i; vi.turn(canon ? quat(B[cur].R) : IDQ, 1600); });
  vi.onload = () => pick(3);
}

// ------------------------------------------------------------------ tiles with a shared slider
function tiles(box, n, colours, range, button, orbit) {
  const T = [...Array(n)].map((_, i) => {
    const d = el("div", "tile c-" + colours[i % colours.length]), c = el("canvas"), s = el("span"); d.append(c, s); box.append(d);
    return { v: new View(c, { orbit, shadow: 0.17 }), s, d, a: IDQ, b: IDQ, err: 0, name: "" };
  });
  let raf = 0;
  const set = (t) => { range.value = t * 100; T.forEach((x) => { x.v.mix(x.a, x.b, t); x.s.textContent = t > 0.99 ? `${x.name ? x.name + ", " : ""}error ${deg(x.err)}` : x.name || "Input"; }); button.textContent = t > 0.99 ? "Back to input" : "Canonicalize"; };
  const run = (to) => {
    cancelAnimationFrame(raf);
    const from = range.value / 100, t0 = performance.now(); const f = (now) => { const k = Math.min(1, Math.max(0, (now - t0) / 1500)); set(from + (to - from) * k); if (k < 1) raf = requestAnimationFrame(f); }; raf = requestAnimationFrame(f);
  };
  range.oninput = () => { cancelAnimationFrame(raf); set(range.value / 100); };
  button.onclick = () => run(range.value > 99 ? 0 : 1);
  return { T, set, run };
}
{
  const G = results.gallery, names = Object.keys(G), orb = new Orbit(305, 18);
  const W = tiles($("g-tiles"), 6, ["coral", "sun", "cobalt", "mint", "violet", "sky"], $("g-t"), $("g-play"), orb);
  let cat = 0, rot = 0, run = 0;
  const poses = () => G[names[cat]].forEach((o, i) => Object.assign(W.T[i], { a: quat(o.r[rot].i), b: quat(o.r[rot].o), err: o.r[rot].e }));
  async function pick(i) {
    cat = i; const id = ++run; orb.set(...orb.home); poses(); W.set(0);
    const g = await Promise.all(G[names[i]].map((o) => loadGLB(o.o))); if (id !== run) return;
    g.forEach((o, k) => W.T[k].v.show(o)); setTimeout(() => id === run && W.run(1), 900);
  }
  group($("g-tabs"), names, pick);
  wire($("g-rot"), (r) => { rot = r; poses(); W.set(0); const id = ++run; setTimeout(() => id === run && W.run(1), 700); });
  W.T[0].v.onload = () => pick(0);
}
{
  const O = results.omni, NAME = { omni_teddy_bear_003: "Teddy bear", omni_toy_bus_021: "Toy bus", omni_glasses_003: "Glasses", omni_toy_train_034: "Toy race car", omni_toy_car_021: "Toy car", omni_guitar_002: "Guitar", omni_hamburger_042: "Hamburger", omni_toy_plant_001: "Toy plant" };
  const list = Object.keys(NAME).map((k) => O.find((x) => x.o === k));
  const W = tiles($("o-tiles"), 8, ["cobalt", "cream", "coral", "sky", "mint", "pink", "teal", "violet"], $("o-t"), $("o-play"), new Orbit(305, 18));
  list.forEach((o, i) => Object.assign(W.T[i], { a: quat(o.i), b: quat(o.out), err: o.e, name: NAME[o.o] })); W.set(0);
  W.T[0].v.onload = async () => { await Promise.all(list.map(async (o, i) => W.T[i].v.show((await loadMesh(o.o, { gain: 1.75 })).obj))); setTimeout(() => W.run(1), 900); };
}

// ------------------------------------------------------------------ comparison
{
  const K = results.cmp, grid = $("c-grid"), orb = new Orbit(305, 18);
  const ORDER = [["Input", "Input", "big in"], ["CaCa", "CaCa"], ["ConDor", "ConDor"], ["ShapeMatcher", "ShapeMatcher"], ["CANIS", "CANIS", "big ours"], ["GT", "Ground truth", "big gt"], ["SR3D", "SR3D"], ["OA1", "OrientAnything"], ["OA2", "OrientAnything V2"]];
  const P = ORDER.map(([key, name, cls]) => ({ key, name, ...pane(grid, cls || "") })); P.forEach((p) => (p.v = new View(p.c, { orbit: orb })));
  let run = 0;
  async function pick(i) {
    const d = K[i], id = ++run; orb.set(...orb.home);
    const obj = await Promise.all(P.map(() => (d.mod === "mesh" ? loadGLB(d.id) : loadPts(d.id, { size: 0.031 })))); if (id !== run) return;
    P.forEach((p, k) => {
      p.k.replaceChildren(el("b", "", p.name)); if (REF[p.name]) p.k.append(cite(p.name)); if (d.err[p.key] !== undefined) p.k.append(verdict(d.err[p.key]));
      p.v.setPose(quat(d.R.Input)); p.v.show(obj[k]); if (p.key !== "Input") p.v.turn(quat(d.R[p.key]), 1500, 600);
    });
  }
  group($("c-thumbs"), K.map((d) => `${cap(d.cat)} (${d.mod === "mesh" ? "mesh" : "point cloud"})`), pick);
  P[0].v.onload = () => pick(0);
}

// ------------------------------------------------------------------ anchors in registration
{
  const A = cases.anch, grid = $("a-grid"), oi = new Orbit(305, 18), op = new Orbit(305, 18);
  const col = A[0].var.map((v, k) => {
    const d = el("div", k === 2 ? "full" : ""), m = el("div", "match"), a = el("canvas"), b = el("canvas"), l = el("canvas", "wires"), st = el("p", "k"); m.append(a, b, l);
    d.append(el("h3", "", ["Without anchors", "Anchor gate only", "Gate and anchor term (full)"][k]), m, st); grid.append(d); const r = pane(d);
    return { m, l, st, r, vi: new View(a, { orbit: oi }), vp: new View(b, { orbit: op }), vr: new View(r.c, { orbit: op }) };
  });
  let cur = 0, at = null, run = 0;
  const term = (n, v) => { const s = el("span"); s.append(el("i", "", "S"), el("sub", "", n), ` ${v.toFixed(3)}`); return s; };
  col.forEach((c, k) => {
    c.draw = () => {
      const d = Math.min(devicePixelRatio || 1, 2), W = c.m.clientWidth, H = c.m.clientHeight; c.l.width = W * d; c.l.height = H * d; const g = c.l.getContext("2d"); g.scale(d, d); if (!at) return;
      for (const s of A[cur].var[k].lines) {
        const p = c.vi.project(s[0], s[1], s[2]), q = c.vp.project(...at([s[3], s[4], s[5]])); q[0] += W / 2;
        g.strokeStyle = g.fillStyle = s[6] ? "#1f5fd6" : "#e0560f"; g.lineWidth = 1.5; g.globalAlpha = 0.85; g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke(); g.globalAlpha = 1;
        for (const z of [p, q]) { g.beginPath(); g.arc(z[0], z[1], 2.4, 0, 7); g.fill(); }
      }
    };
    c.vi.after = c.vp.after = c.draw;
  });
  async function pick(i) {
    cur = i; const d = A[i], id = ++run; at = null; oi.set(...oi.home); op.set(...op.home);
    for (const [k, c] of col.entries()) {
      const [p, r, v] = await Promise.all([loadPts(d.id, { size: 0.035 }), loadPts(d.id, { size: 0.035 }), loadVox(d.id, d.vmax, { color: "#e9e4da" })]); if (id !== run) return;
      at = v.at; c.vi.show(p); c.vp.show(v.obj); c.vr.setPose(IDQ); c.vr.show(r); c.vr.turn(quat(d.var[k].R), 1500, 500);
      const x = d.var[k]; c.st.replaceChildren(term("geo", x.m), term("anc", x.a)); c.r.k.replaceChildren(el("b", "", "Result"), verdict(x.err));
    }
  }
  group($("a-thumbs"), A.map((d) => `${cap(d.cat)} (${d.mod === "mesh" ? "mesh" : "point cloud"})`), pick);
  col[0].vi.onload = () => pick(0);
}

// ------------------------------------------------------------------ robustness
{
  const R = results.rob, keys = ["crop75", "crop50", "partial", "sparse1000", "sparse500"], box = $("r-grid"), oi = new Orbit(305, 18), oo = new Orbit(305, 18);
  const top = keys.map((k, i) => { const p = pane(box); p.k.append(el("b", "", CONDS[i])); return { p, v: new View(p.c, { orbit: oi, half: 1.02 }) }; });
  const bot = keys.map(() => { const p = pane(box); return { p, v: new View(p.c, { orbit: oo, half: 1.02 }) }; });
  let run = 0;
  async function pick(i) {
    const d = R[i], id = ++run; oi.set(...oi.home); oo.set(...oo.home);
    await Promise.all(keys.map(async (k, j) => {
      const c = d.c[k], s = c.n > 2500 ? 0.024 : c.n > 700 ? 0.04 : 0.052, [a, b] = await Promise.all([loadPts(c.id, { size: s }), loadPts(c.id, { size: s })]); if (id !== run) return;
      top[j].v.show(a); bot[j].v.setPose(IDQ); bot[j].v.show(b); bot[j].v.turn(quat(c.D), 1500, 500); bot[j].p.k.replaceChildren(el("b", "", "CANIS"), verdict(c.err));
    }));
  }
  group($("r-tabs"), R.map((d) => cap(d.cat)), pick);
  top[0].v.onload = () => pick(0);
}

// ------------------------------------------------------------------ other generators
{
  const X = [2, 3, 0, 1, 4, 5].map((k) => meshes.xgen[k]), box = $("x-grid"), f = el("figure"), w = el("div", "vw3"), im = el("canvas"), kk = el("figcaption", "k"); w.append(im); f.append(w, kk); box.append(f); kk.append(el("b", "", "Selected view"));
  const orb = new Orbit(0, 0), V = [["trellis", "TRELLIS"], ["trellis_oa", "TRELLIS-OA"], ["triposg", "TripoSG"]].map(([m, n]) => { const p = pane(box); p.k.append(el("b", "", n), cite(n)); return { m, v: new View(p.c, { orbit: orb, half: 1.0 }) }; });
  let cur = 0, img = null, run = 0;
  const paint = () => {
    if (!img || !im.clientWidth) return; const d = Math.min(devicePixelRatio || 1, 2), s = (im.width = im.height = im.clientWidth * d), g = im.getContext("2d"), x = X[cur], [x0, y0, z] = x.crop, pad = 0.09 * s, k = (s - 2 * pad) / z, T = (u, v) => [pad + (u - x0) * k, pad + (v - y0) * k];
    g.drawImage(img, ...T(0, 0), img.width * k, img.height * k);
    for (const a of x.anchors) { const has = new Set(a.cells.map(String)); g.fillStyle = a.col + "77"; g.strokeStyle = a.col; g.lineWidth = 2.5 * d; for (const [r, c] of a.cells) { const [px, py] = T(c * 14, r * 14), e = 14 * k; g.fillRect(px, py, e, e); g.beginPath(); for (const [dr, dc, p, q] of [[-1, 0, [0, 0], [e, 0]], [1, 0, [0, e], [e, e]], [0, -1, [0, 0], [0, e]], [0, 1, [e, 0], [e, e]]]) if (!has.has(`${r + dr},${c + dc}`)) { g.moveTo(px + p[0], py + p[1]); g.lineTo(px + q[0], py + q[1]); } g.stroke(); } }
  };
  async function pick(i) {
    cur = i; const x = X[i], id = ++run; img = new Image(); img.src = `assets/img/${x.id}.webp`; img.decode().then(paint, () => {});
    // the input camera is a fixed rotation: bake it into the pose so that dragging starts from the selected view
    orb.set(0, 0); const q = quat(x.cam);
    const o = await Promise.all(V.map((v) => loadMesh(`${x.id}_${v.m}`))); if (id !== run) return;
    V.forEach((v, k) => { v.v.setPose(q); v.v.show(o[k].obj); });
  }
  new ResizeObserver(paint).observe(im);
  group($("x-tabs"), X.map((x) => x.name), pick);
  V[0].v.onload = () => pick(0);
}

// ------------------------------------------------------------------ dense correspondence
{
  const T = meshes.tosca, box = $("t-grid"), orb = new Orbit(305, 18), or = new Orbit(305, 18);
  const P = ["Input", "Target", "Rotated", "+ CANIS"].map((n, i) => { const p = pane(box); return { n, p, v: new View(p.c, { orbit: i % 2 ? orb : or }) }; });
  let cur = 0, mt = 0, run = 0, M = null;
  const paint = () => {
    const e = T[cur].err, m = ["ulrssm", "partfield"][mt], lab = [null, null, e[m + "_rot"], e[m + "_can"]];
    M[2].use(1 + 2 * mt); M[3].use(2 + 2 * mt);
    P.forEach((p, i) => { p.p.k.replaceChildren(el("b", "", p.n)); if (lab[i] !== null) p.p.k.append(el("span", lab[i] === Math.min(lab[2], lab[3]) ? "good" : "poor", lab[i].toFixed(1))); p.v.touch(); });
  };
  async function pick(i) {
    cur = i; const d = T[i], id = ++run; orb.set(...orb.home); or.set(...or.home);
    const o = await Promise.all([loadMesh(d.id), loadMesh(d.id + "_t"), loadMesh(d.id), loadMesh(d.id)]); if (id !== run) return; M = o;
    const q = quat(d.Rrot); P.forEach((p, k) => { p.v.setPose(k === 1 ? IDQ : q); p.v.show(o[k].obj); }); paint(); P[3].v.turn(IDQ, 1500, 600);
  }
  group($("t-tabs"), T.map((d) => cap(d.s.replace(/\d+/, ""))), pick);
  wire($("t-m"), (i) => { mt = i; if (M) paint(); });
  P[0].v.onload = () => pick(0);
}

// ------------------------------------------------------------------ failures
{
  for (const d of results.fail) {
    const c = el("div"), q = el("div", "quad"), o = new Orbit(305, 18); c.append(el("h3", "", `${cap(d.cat)}: ${d.kind.toLowerCase()}`), q);
    const cell = (n) => { const b = el("div", "vw3"); b.append(el("em", "", n)); q.append(b); return b; };
    const im = el("img"); im.src = `assets/img/${d.id}_view.webp`; im.alt = `Selected view of the ${d.cat}`; im.loading = "lazy"; cell("View").append(im);
    const mk = (n) => { const k = el("canvas"); cell(n).append(k); return new View(k, { orbit: o, half: 1.22 }); }, vp = mk("Proxy"), vr = mk("CANIS"), vg = mk("Truth");
    vp.onload = async () => {
      vp.show((await loadVox(d.id, d.vmax)).obj);
      for (const [v, R] of [[vr, d.R], [vg, d.G]]) { v.setPose(quat(R)); v.show(await loadPts(d.id, { size: 0.042 })); }
    };
    c.append(el("p", "k", `Rotation error ${deg(d.err)}`)); $("f-grid").append(c);
  }
}
