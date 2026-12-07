// Conveyor + vision sorting cell: replays simulated runs (belt, smart camera, two Epson T3s with conveyor tracking, kicker flaps).
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { ROBOTS, BELT, PART, TYPES, CAMERA, TRAYS, traySlot, FLAPS, FLAPGEO, flapPose, BINS, MANIFOLD, FRL, CABINET, MOTOR, PLATE, deg } from "./layout.js";
import { fk, tcpOf } from "./kin.js";
import { simulate, FRAME_DT } from "./sim.js";
import { PLC_IO, ROBOT_IO, IO_NAMES, IO_INFO, STEPS, PROGRAM_A, PROGRAM_B, RUNS, PARTS, QUIZ, VALVES, ACTUATORS, TUBES, SUPPLY_INFO } from "./data.js";
import { createIso, pidSvg } from "./iso.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const COL = { air: 0x22d3ee, exh: 0xc084fc, vent: 0x5c5048, trap: 0xfb923c, sig: 0x4ade80, p24: 0xfacc15, m0: 0x60a5fa, off: 0x3a322c };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const IOI = Object.fromEntries(IO_NAMES.map((n, i) => [n, i]));
const S = { run: null, frames: [], events: [], meta: null, t: 0, playing: false, speed: 1, air: false, elec: false, door: false, explode: 0,
  sel: null, quiz: 0, quizDone: new Set(), named: new Map(), objs: new Map(), pick: [], ghost: new Set(), lamps: [], tubes: {}, cables: {}, dyn: [], ports: {}, parts: [] };

// ------------------------------------------------------------------------------------------------ three
const canvas = $("c3d");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping;
const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.8;
const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(2, 4, 3);
scene.add(sun, new THREE.HemisphereLight(0xfff1e6, 0x2a221c, 0.5), new THREE.GridHelper(5, 50, 0x3a322c, 0x27211d));
const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 50);
const controls = new OrbitControls(camera, canvas); controls.enableDamping = true; controls.screenSpacePanning = true;
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
let world;
const Z2Y = (p) => world.localToWorld(V(...p));
const wpos = (obj, local = V()) => world.worldToLocal(obj.localToWorld(local.clone()));
new ResizeObserver(() => { const r = canvas.parentElement.getBoundingClientRect(); renderer.setSize(r.width, r.height, false); camera.aspect = r.width / Math.max(1, r.height); camera.updateProjectionMatrix(); }).observe(canvas.parentElement);

const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0.1, ...o });
const M = {
  plate: mat(0x6f747a, { metalness: 0.5, roughness: 0.5 }), alu: mat(0xc9ced4, { metalness: 0.6, roughness: 0.35 }), aluDark: mat(0x3a4048, { metalness: 0.5, roughness: 0.4 }),
  t3White: mat(0xe9e8e3, { roughness: 0.5 }), t3Grey: mat(0x9aa0a6), t3Dark: mat(0x1d2125, { roughness: 0.6 }), t3Blue: mat(0x2350d8),
  chrome: mat(0xf2f4f6, { metalness: 1, roughness: 0.15 }), led: mat(0x7a3a05, { emissive: 0xff9020, emissiveIntensity: 0 }),
  steel: mat(0x8d939a, { metalness: 0.7, roughness: 0.45 }), pom: mat(0xece8e0, { roughness: 0.6 }), pu: mat(0x2f6fd6, { roughness: 0.55 }), cable: mat(0x2b2f36, { roughness: 0.7 }),
  rubber: mat(0x1b1b1b, { roughness: 0.9 }), motor: mat(0x2f4f7a, { roughness: 0.5 }), red: mat(0xd02020, { roughness: 0.5 }),
  brass: mat(TYPES.brass.color, { metalness: 0.9, roughness: 0.3 }), aluPart: mat(TYPES.alu.color, { metalness: 0.85, roughness: 0.28 }), pomPart: mat(TYPES.pom.color, { roughness: 0.55 }),
  flash: new THREE.MeshBasicMaterial({ color: 0xeaf6ff, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }),
};
const PM = { brass: M.brass, alu: M.aluPart, pom: M.pomPart };
const ghostOf = (m) => { if (!m.userData.ghost) { const g = m.clone(); g.transparent = true; g.opacity = 0.09; g.depthWrite = false; g.emissive?.setHex(0); m.userData.ghost = g; } return m.userData.ghost; };
function register(obj, inst) {
  obj.userData.inst = inst; if (!S.objs.has(inst)) S.objs.set(inst, []); S.objs.get(inst).push(obj);
  obj.traverse((o) => { if (o.isMesh) { o.userData.inst = inst; S.pick.push(o); if (!inst.startsWith("line:")) S.ghost.add(o); } });
}
function box(w, d, h, m, x, y, z, parent) { const o = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), m); o.position.set(x, y, z); parent.add(o); return o; }
function boxZ(x0, y0, z0, x1, y1, z1, m, parent) { return box(x1 - x0, y1 - y0, z1 - z0, m, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, parent); }
function cyl(r, z0, z1, m, x, y, parent, seg = 32) { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, z1 - z0, seg), m); o.rotation.x = Math.PI / 2; o.position.set(x, y, (z0 + z1) / 2); parent.add(o); return o; }
function rod(a, b, r, m, parent, seg = 16) { const d = b.clone().sub(a), o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), seg), m); o.position.copy(a.clone().add(b).multiplyScalar(0.5)); o.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize()); parent.add(o); return o; }
const group = (parent = world) => { const g = new THREE.Group(); parent.add(g); return g; };
function localBox(obj) { const b = new THREE.Box3().setFromObject(obj), out = new THREE.Box3(); for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) out.expandByPoint(world.worldToLocal(V(x, y, z))); return out; }

// ------------------------------------------------------------------------------------------------ loading
const RB = {}, GP = {};
async function init() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const prog = (e) => { if (e.total) $("loading").textContent = `Loading model ... ${Math.round(100 * e.loaded / e.total)} %`; };
  const [st, t3, ports] = await Promise.all([loader.loadAsync("./assets/station.glb", prog), loader.loadAsync("./assets/t3.glb"), fetch("./assets/ports.json").then((r) => r.json())]);
  S.ports = ports; scene.add(st.scene); world = st.scene.getObjectByName("ZupToYup");
  const jn = st.parser.json.nodes;
  for (const o of [...world.children]) {
    const a = st.parser.associations.get(o), name = a && a.nodes !== undefined ? jn[a.nodes].name : o.name;
    o.userData.name = name; S.named.set(name, o); o.traverse((m) => { if (m.isMesh) m.castShadow = true; });
    let inst = name.replace(/\/.*$/, "");
    if (/^[FN]\d{3}_/.test(inst)) inst = "fastener:" + inst;
    if (/^(leg|railX|railY)/.test(inst)) inst = "table";
    if (/^(belt[FB]|bleg)/.test(inst)) inst = "belt";
    if (/^fl1/.test(inst)) inst = "flap1"; if (/^fl2/.test(inst)) inst = "flap2";
    if (/^gAf/.test(inst)) inst = "gA"; if (/^gBf/.test(inst)) inst = "gB";
    if (inst === "camArm") inst = "camPost"; if (inst === "qp") inst = "frl"; if (/^(sil|blank\d)$/.test(inst)) inst = "mv";
    register(o, inst);
  }
  buildPivots(); for (const id of ["A", "B"]) buildRobot(t3, id); buildAdditions(); findLamps(); buildLines();
  for (const m of S.ghost) m.userData.mat0 = m.material;
  S.iso = createIso($("iso"), { onPick: (i) => select(i) }); $("pidBody").innerHTML = pidSvg();
  setupUI(); setPreset("overview"); $("loading").classList.add("hidden");
  await loadRun(RUNS[0].id); requestAnimationFrame(loop);
}

// ------------------------------------------------------------------------------------------------ pivots
function buildPivots() {
  GP.toolA = group(); GP.toolB = group(); GP.flaps = [];
  for (const [i, F] of FLAPS.entries()) {
    const n = i + 1, yc = group(); yc.position.set(F.R[0], F.R[1], FLAPGEO.z); GP[`fl${n}`] = yc;
    const arm = group(); arm.position.set(F.hinge[0], F.hinge[1], FLAPGEO.z); GP.flaps.push({ F, n, yc, arm });
  }
  world.updateMatrixWorld(true);
  const wq = world.getWorldQuaternion(new THREE.Quaternion()).invert(), ax = {}, nodes = [...world.children];
  for (const o of nodes) {
    const e = o.userData, n = e.name || ""; if (!n.includes("/") || !e.axis || n === "cab/door") continue;
    const parent = GP[e.group] || world, p = new THREE.Group(), pq = wq.clone().multiply(parent.getWorldQuaternion(new THREE.Quaternion()));
    p.userData.axis = V(...e.axis).applyQuaternion(pq.invert()); parent.add(p); ax[n] = p;
  }
  const JAWS = { toolA_jl: "gA/jaw_l", toolA_jr: "gA/jaw_r", toolB_jl: "gB/jaw_l", toolB_jr: "gB/jaw_r" };
  for (const o of nodes) {
    const e = o.userData, n = e.name || ""; let parent = null;
    if (ax[n]) parent = ax[n]; else if (JAWS[e.group]) parent = ax[JAWS[e.group]]; else if (/^fl\drod$/.test(e.group || "")) parent = ax[`${e.group.slice(0, 3)}cyl/rod`];
    else if (e.group && GP[e.group]) parent = GP[e.group];
    if (parent) parent.attach(o);
  }
  GP.ax = ax;
}
const setAxis = (name, v) => { const p = GP.ax[name]; if (p) p.position.copy(p.userData.axis).multiplyScalar(v); };

// ------------------------------------------------------------------------------------------------ robots
function buildRobot(gltf, id) {
  const R = ROBOTS[id], root = group(); root.position.set(R.x, R.y, R.riser); root.rotation.z = R.face;
  const j1 = new THREE.Group(); root.add(j1); const j2 = new THREE.Group(); j2.position.set(R.L1, 0, 0); j1.add(j2);
  const quill = group(); quill.add(GP[`tool${id}`]);
  const mats = { mat_0: M.t3White, mat_1: M.led, mat_2: M.t3Grey, mat_3: M.t3Dark, mat_4: M.t3Blue, mat_5: M.chrome };
  for (const [name, parent, pos] of [["NAUO1", root, [-0.145, 0, 0]], ["NAUO2", j1, [0, 0, 0.1923]], ["NAUO3", j2, [0.175, 0, 0.2392]], ["NAUO4", quill, [0, 0, 0.32]], ["NAUO5", j1, [0, 0, 0.4103]]]) {
    const o = gltf.scene.getObjectByName(name).clone(); o.traverse((m) => { if (m.isMesh) { m.material = mats[m.material.name] || m.material; m.castShadow = true; } });
    o.position.set(...pos); o.quaternion.setFromAxisAngle(V(1, 0, 0), Math.PI / 2); o.scale.set(1, 1, 1); parent.add(o);
  }
  const riser = group(root); const Rz = R.riser, cx = -0.05;
  box(0.23, 0.18, 0.012, M.alu, cx, 0, -Rz + 0.006, riser); box(0.23, 0.18, 0.012, M.alu, cx, 0, -0.006, riser);
  for (const x of [cx - 0.095, cx + 0.095]) for (const y of [-0.07, 0.07]) box(0.04, 0.04, Rz - 0.024, M.alu, x, y, -Rz / 2, riser);
  register(riser, `riser${id}`);
  const ad = group(GP[`tool${id}`]); cyl(0.016, -0.025, 0, M.aluDark, 0, 0, ad); cyl(0.010, -0.125, -0.025, M.steel, 0, 0, ad); cyl(0.018, -0.131, -0.119, M.aluDark, 0, 0, ad);   // clamp, 100 mm extension, flange
  for (const o of [root, j1, j2, quill]) o.traverse((m) => { if (m.isMesh && !m.userData.inst) { m.userData.inst = `robot${id}`; S.pick.push(m); S.ghost.add(m); } });
  S.objs.set(`robot${id}`, [root, quill]); RB[id] = { root, j1, j2, quill };
}
function setRobot(id, q) { const r = RB[id], k = fk(q, ROBOTS[id]); r.j1.rotation.z = q[0]; r.j2.rotation.z = q[1]; r.quill.position.set(k.tcp[0], k.tcp[1], k.tcp[2]); r.quill.rotation.z = k.yaw; }

// ------------------------------------------------------------------------------------------------ procedural parts
function partMesh(type, ng) {
  const g = new THREE.Group(), r = PART.d / 2, h = PART.h;
  if (type === "pom") { const sh = new THREE.Shape(); sh.absarc(0, 0, r, 0, Math.PI * 2); const hole = new THREE.Path(); hole.absarc(0, 0, r * 0.55, 0, Math.PI * 2, true); sh.holes.push(hole); g.add(new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: h * 0.7, bevelEnabled: false, curveSegments: 28 }), M.pomPart)); }
  else if (type === "brass") { const sh = new THREE.Shape(); sh.absarc(0, 0, r, 0, Math.PI * 2); const hole = new THREE.Path(); hole.absarc(0, 0, r * 0.45, 0, Math.PI * 2, true); sh.holes.push(hole); g.add(new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: true, bevelThickness: 0.001, bevelSize: 0.001, bevelSegments: 1, curveSegments: 28 }), M.brass)); }
  else { const lathe = new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(r, 0), new THREE.Vector2(r, h * 0.8), new THREE.Vector2(r * 0.85, h), new THREE.Vector2(0, h)], 32); lathe.rotateX(Math.PI / 2); g.add(new THREE.Mesh(lathe, M.aluPart)); }
  if (ng) { const d = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.002, 12), M.red); d.rotation.x = Math.PI / 2; d.position.set(r * 0.72, 0, type === "pom" ? h * 0.7 + 0.001 : h + 0.001); g.add(d); }
  return g;
}
function buildAdditions() {
  // plate with holes for the two recessed bins (M1 tote and reject bin, rim at plate level)
  const holes = [];
  for (const t of ["tote", "bin_r"]) {
    const node = S.named.get(`${t}/base`); if (!node) continue; const b = localBox(node), dz = 0.008 - b.max.z;
    for (const o of world.children) { const n = o.userData.name || ""; if (!(n.startsWith(t + "/") || /^F\d{3}_/.test(n))) continue; const c = localBox(o).getCenter(V()); if (c.x < b.min.x - 0.005 || c.x > b.max.x + 0.005 || c.y < b.min.y - 0.005 || c.y > b.max.y + 0.005) continue; o.position.z += dz; }
    holes.push([b.min.x - 0.003, b.min.y - 0.003, b.max.x + 0.003, b.max.y + 0.003]);
  }
  const sh = new THREE.Shape(); sh.moveTo(-PLATE.w / 2, -PLATE.d / 2); sh.lineTo(PLATE.w / 2, -PLATE.d / 2); sh.lineTo(PLATE.w / 2, PLATE.d / 2); sh.lineTo(-PLATE.w / 2, PLATE.d / 2);
  for (const [x0, y0, x1, y1] of holes) { const h = new THREE.Path(); h.moveTo(x0, y0); h.lineTo(x0, y1); h.lineTo(x1, y1); h.lineTo(x1, y0); h.lineTo(x0, y0); sh.holes.push(h); }
  const pg = group(); const pm = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: PLATE.t, bevelEnabled: false }), M.plate); pm.position.z = -PLATE.t; pg.add(pm); register(pg, "plate");
  // belt: moving surface (striped texture scrolled by the encoder position), end rollers, gearmotor, encoder
  const cv = document.createElement("canvas"); cv.width = 256; cv.height = 32; const g2 = cv.getContext("2d"); g2.fillStyle = "#2a2c30"; g2.fillRect(0, 0, 256, 32);
  g2.fillStyle = "#34373c"; for (let x = 0; x < 256; x += 16) g2.fillRect(x, 0, 6, 32);
  const tex = new THREE.CanvasTexture(cv); tex.wrapS = THREE.RepeatWrapping; tex.repeat.set((BELT.x1 - BELT.x0) / 0.12, 1); S.beltTex = tex;
  const bg = group(); const bs = new THREE.Mesh(new THREE.PlaneGeometry(BELT.x1 - BELT.x0, BELT.w), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 })); bs.position.set((BELT.x0 + BELT.x1) / 2, 0, BELT.top); bg.add(bs);
  boxZ(BELT.x0, -BELT.w / 2, BELT.top - 0.012, BELT.x1, BELT.w / 2, BELT.top - 0.002, M.rubber, bg);
  for (const x of [BELT.x0, BELT.x1]) { const r = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, BELT.w + 0.01, 24), M.rubber); r.position.set(x, 0, BELT.top - 0.012); bg.add(r); }
  register(bg, "belt");
  const mo = group(); cyl(0.035, 0, 0, M.motor, 0, 0, mo); mo.children[0].geometry = new THREE.CylinderGeometry(0.035, 0.035, 0.12, 24); mo.children[0].rotation.set(Math.PI / 2, 0, 0); mo.children[0].position.set(MOTOR.x, MOTOR.y - 0.03, MOTOR.z);
  boxZ(MOTOR.x - 0.045, MOTOR.y + 0.03, MOTOR.z - 0.045, MOTOR.x + 0.045, -BELT.w / 2 - 0.04, MOTOR.z + 0.045, M.motor, mo); register(mo, "motor");
  const en = group(); cyl(0.018, 0, 0, M.aluDark, 0, 0, en); en.children[0].geometry = new THREE.CylinderGeometry(0.018, 0.018, 0.035, 20); en.children[0].position.set(BELT.x0, BELT.w / 2 + 0.06, BELT.top - 0.012); register(en, "encoder");
  // trays on stands, chutes to the bins, overflow box at the belt end
  for (const id of ["A", "B"]) {
    const T = TRAYS[id], tg = group(), w = T.cols * T.pitch + 0.02, d = T.rows * T.pitch + 0.02;
    boxZ(T.x - w / 2 + 0.01, T.y - d / 2 + 0.01, 0, T.x + w / 2 - 0.01, T.y + d / 2 - 0.01, T.z - 0.012, M.aluDark, tg); boxZ(T.x - w / 2, T.y - d / 2, T.z - 0.012, T.x + w / 2, T.y + d / 2, T.z, M.pom, tg);
    for (let k = 0; k < T.cols * T.rows; k++) { const [x, y] = traySlot(id, k); const rg = new THREE.Mesh(new THREE.TorusGeometry(PART.d / 2 + 0.002, 0.0015, 6, 28), M.aluDark); rg.position.set(x, y, T.z + 0.001); tg.add(rg); }
    register(tg, `tray${id}`);
  }
  for (const [key, bin] of [["pom", BINS.pom], ["ng", BINS.ng]]) {
    const cg = group(), x0 = key === "pom" ? FLAPS[0].hinge[0] + 0.07 : FLAPS[1].hinge[0] + 0.07, deck = new THREE.Group();
    const a = V(x0, -BELT.w / 2 - 0.04, BELT.top - 0.01), b = V(bin[0], bin[1] + 0.06, 0.02), dir = b.clone().sub(a);
    deck.position.copy(a.clone().add(b).multiplyScalar(0.5)); deck.rotation.z = Math.atan2(dir.y, dir.x) - Math.PI / 2; deck.rotation.x = -Math.atan2(dir.z, Math.hypot(dir.x, dir.y)); cg.add(deck);
    box(0.09, dir.length(), 0.003, M.steel, 0, 0, 0, deck); for (const s of [-1, 1]) box(0.003, dir.length(), 0.025, M.steel, s * 0.045, 0, 0.012, deck);
    register(cg, key === "pom" ? "binC" : "bin_r");
  }
  const ob = group(); boxZ(BINS.over[0] - 0.05, -0.07, BELT.top - 0.20, BINS.over[0] + 0.05, 0.07, BELT.top - 0.19, M.aluDark, ob);
  for (const [x0, x1, y0, y1] of [[-0.05, -0.046, -0.07, 0.07], [0.046, 0.05, -0.07, 0.07], [-0.05, 0.05, -0.07, -0.066], [-0.05, 0.05, 0.066, 0.07]]) boxZ(BINS.over[0] + x0, y0, BELT.top - 0.19, BINS.over[0] + x1, y1, BELT.top - 0.10, M.aluDark, ob);
  boxZ(BELT.x1 - 0.01, -0.02, BELT.top - 0.21, BELT.x1 + 0.03, 0.02, BELT.top - 0.012, M.aluDark, ob); register(ob, "over");
  // flap arms + levers on their hinges
  for (const fl of GP.flaps) {
    const arm = group(fl.arm); boxZ(0, -0.004, -0.010, fl.F.armL, 0.004, 0.026, M.steel, arm); boxZ(0.01, -0.006, -0.012, fl.F.armL, 0.006, -0.010, M.rubber, arm);
    const lv = new THREE.Group(); arm.add(lv); lv.rotation.z = -fl.F.side * Math.PI / 2; boxZ(0, -0.006, -0.006, FLAPGEO.b, 0.006, 0.006, M.aluDark, lv);
    cyl(0.008, -0.03, 0.03, M.chrome, 0, 0, arm); register(arm, `flap${fl.n}`);
    const hb = group(); boxZ(fl.F.hinge[0] - 0.015, fl.F.hinge[1] - 0.015 + (fl.F.side < 0 ? 0.03 : -0.03), 0, fl.F.hinge[0] + 0.015, fl.F.hinge[1] + 0.015 + (fl.F.side < 0 ? 0.03 : -0.03), FLAPGEO.z - 0.01, M.aluDark, hb);
    boxZ(fl.F.R[0] - 0.02, fl.F.R[1] - 0.02, 0, fl.F.R[0] + 0.02, fl.F.R[1] + 0.02, FLAPGEO.z - 0.02, M.aluDark, hb); register(hb, `flap${fl.n}`);
  }
  // camera flash cone
  const top = V(CAMERA.x, CAMERA.y, CAMERA.z - 0.06), bot = V(CAMERA.x, 0, BELT.top), cone = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.06, top.z - bot.z, 32, 1, true), M.flash);
  cone.position.copy(top.clone().add(bot).multiplyScalar(0.5)); world.add(cone); cone.rotation.x = Math.PI / 2; GP.flash = cone; cone.visible = false;
}
function buildParts(meta) {
  for (const g of S.parts) { world.remove(g); g.traverse((m) => { if (m.isMesh) { const i = S.pick.indexOf(m); if (i >= 0) S.pick.splice(i, 1); S.ghost.delete(m); } }); }
  S.objs.set("part", []);
  S.parts = meta.parts.map((p) => { const g = group(); g.add(partMesh(p.type, p.ng)); register(g, "part"); g.traverse((m) => { if (m.isMesh) m.userData.mat0 = m.material; }); return g; });
}

// ------------------------------------------------------------------------------------------------ lamps
function findLamps() {
  S.named.get("stack/base")?.traverse((m) => {
    if (!m.isMesh) return; const nm = m.material.name; const sig = /green/.test(nm) ? "H_GREEN" : /amber|orange/.test(nm) ? "H_AMBER" : /red/.test(nm) ? "H_RED" : null; if (!sig) return;
    m.material = m.material.clone(); m.material.emissive = new THREE.Color(sig === "H_GREEN" ? 0x22ff66 : sig === "H_AMBER" ? 0xffb020 : 0xff3030); S.lamps.push({ m, sig, k: /lamp|led/.test(nm) ? 3 : 1.2 });
  });
}

// ------------------------------------------------------------------------------------------------ tubes and cables
const nodeCentre = (name) => { const o = S.named.get(name); return o ? localBox(o).getCenter(V()) : null; };
function portPos(key) {
  if (key.startsWith("node:")) return nodeCentre(key.slice(5));
  if (key.startsWith("rb")) { const id = key[2], [x, y, z] = key.slice(4).split(",").map(Number); return wpos(RB[id].root, V(x, y, z)); }
  if (key.startsWith("xyz:")) return V(...key.slice(4).split(",").map(Number));
  const p = S.ports[key]; return p ? V(...p.p) : null;
}
function route(a, b, { z = 0.006, mid = null, out = 0.02 } = {}) {
  if (!a || !b) return null;
  const pts = [a, V(a.x, a.y, Math.max(z, Math.min(a.z, a.z - out))), V(a.x, a.y, z)];
  if (mid) for (const m of mid) pts.push(m.length === 3 ? V(...m) : V(m[0], m[1], z));
  pts.push(V(b.x, b.y, z), V(b.x, b.y, Math.max(z, b.z - out)), b);
  return pts.filter((p, i, arr) => !i || p.distanceTo(arr[i - 1]) > 0.002);
}
function curveMesh(pts, r) { const c = new THREE.CatmullRomCurve3(pts, false, "centripetal"); return new THREE.TubeGeometry(c, Math.max(24, pts.length * 10), r, 6, false); }
function stationPort(v, port) {
  const vx = S.named.get(`${v.id}/base`) ? localBox(S.named.get(`${v.id}/base`)).getCenter(V()).x : 0;
  let best = null; for (let k = 1; k <= 6; k++) { const p = S.ports[`mv.st${k}_${port}`]; if (p && (!best || Math.abs(p.p[0] - vx) < Math.abs(best.p[0] - vx))) best = { key: `mv.st${k}_${port}`, p: p.p }; }
  return best?.key;
}
function addTube(id, pts, r = 0.002) { if (!pts) return; const m = new THREE.Mesh(curveMesh(pts, r), M.pu.clone()); m.userData.base = M.pu; world.add(m); register(m, `line:${id}`); (S.tubes[id] ||= []).push(m); return m; }
function buildLines() {
  const P = (k) => portPos(k), v = (id) => VALVES.find((x) => x.id === id);
  addTube("T00", route(V(-PLATE.w / 2 + 0.01, FRL.y, 0.09), P("qp.supply") || V(FRL.x - 0.08, FRL.y, 0.09), { z: 0.09 }), 0.003);
  addTube("T01", route(P("frl.out"), P("mv.p"), { mid: [[FRL.x + 0.13, 0.388], [MANIFOLD[0] - 0.10, 0.388]] }), 0.003);
  for (const [i, F] of FLAPS.entries()) for (const [j, port] of ["port_a", "port_b"].entries()) {
    const a = P(stationPort(v(`qm${i + 1}`), j ? "2" : "4")), dd = 0.004 * (2 * i + j);
    addTube(VALVES[i][j ? "out2" : "out4"], route(a, P(`fl${i + 1}cyl.${port}`), { mid: [[a.x, 0.30 - dd], [F.R[0] - 0.02 - dd, 0.30 - dd]] }));
  }
  for (const [id, vk] of [["A", "qm3"], ["B", "qm4"]]) for (const [j, tube] of [VALVES.find((x) => x.id === vk).out2, VALVES.find((x) => x.id === vk).out4].entries()) {
    const a = P(stationPort(v(vk), j ? "4" : "2")), dy = j ? 0.012 : -0.012, R = ROBOTS[id];
    const mid = id === "A" ? [[a.x, 0.382 + dy * 0.2], [R.x + dy, 0.382 + dy * 0.2]] : [[a.x, 0.30 + dy * 0.2], [-0.78, 0.30 + dy * 0.2], [-0.78, -0.39 - dy * 0.2], [R.x + dy, -0.39 - dy * 0.2]];
    addTube(tube, route(a, P(`rb${id}:-0.175,${dy},0.085`), { mid }));
    const m = new THREE.Mesh(new THREE.BufferGeometry(), M.pu.clone()); m.userData.base = M.pu; world.add(m); register(m, `line:${tube}`); (S.tubes[tube] ||= []).push(m); S.dyn.push({ m, id, dy, port: `g${id}.port_${j ? "open" : "close"}` });
  }
  // cables into the cabinet roof (right of the table)
  const roofZ = CABINET.z + 1.0, gl = (i) => V(CABINET.x - 0.22 + 0.04 * (i % 10), CABINET.y + 0.06, roofZ);
  const down = (y, i) => [[0.79, y], [0.79, CABINET.y + 0.06 - 0.004 * i, 0.006], [0.84, CABINET.y + 0.06 - 0.004 * i, roofZ + 0.10], [CABINET.x - 0.22 + 0.04 * i, CABINET.y + 0.06, roofZ + 0.08]];
  const cables = [
    ["W20", "rbA:-0.19,0,0.05", 0, [[ROBOTS.A.x, 0.397], [0.79, 0.397], ...down(0.397, 0).slice(1)]], ["W21", "rbB:-0.19,0,0.05", 1, [[ROBOTS.B.x, -0.398], [0.79, -0.398], ...down(-0.398, 1).slice(1)]],
    ["W22", "cam.m12", 2, [[CAMERA.post[0], CAMERA.post[1]], [CAMERA.post[0], -0.392], [0.79, -0.392], ...down(-0.392, 2).slice(1)]],
    ["W23", "lcTX.m12", 3, [[-0.13, -0.394], [0.79, -0.394], ...down(-0.394, 3).slice(1)]], ["W24", "lcRX.m12", 4, [[0.13, -0.396], [0.79, -0.396], ...down(-0.396, 4).slice(1)]],
    ["W25", "node:estop/base", 5, [[-0.72, -0.39], [0.79, -0.39], ...down(-0.39, 5).slice(1)]], ["W26", "node:buttons/base", 6, [[-0.62, -0.388], [0.79, -0.388], ...down(-0.388, 6).slice(1)]],
    ["W27", "mv.multipole", 7, [[MANIFOLD[0], 0.395], [0.79, 0.395], ...down(0.395, 7).slice(1)]], ["W28", `xyz:${MOTOR.x},${MOTOR.y - 0.09},${MOTOR.z}`, 8, [[MOTOR.x, -0.30], [0.79, -0.30], ...down(-0.30, 8).slice(1)]],
    ["W29", `xyz:${BELT.x0},${BELT.w / 2 + 0.08},${BELT.top - 0.012}`, 9, [[BELT.x0, 0.393], [0.79, 0.393], ...down(0.393, 9).slice(1)]],
  ];
  for (const [id, a, gi, mid] of cables) {
    const pts = route(portPos(a), gl(gi), { mid }); if (!pts) continue;
    const m = new THREE.Mesh(curveMesh(pts, id === "W28" ? 0.005 : 0.003), M.cable.clone()); m.userData.base = M.cable; world.add(m); register(m, `line:${id}`); (S.cables[id] ||= []).push(m);
  }
}
function updateLines() {
  for (const d of S.dyn) {
    const r = RB[d.id], top = (x, y, z) => wpos(r.j2, V(x, y, z)), tl = (x, y, z) => wpos(GP[`tool${d.id}`], V(x, y, z)), end = portPos(d.port);
    const pts = [wpos(r.root, V(-0.175, d.dy, 0.085)), wpos(r.root, V(-0.12, d.dy, 0.30)), top(0.05, d.dy, 0.418), top(0.06, d.dy, 0.47), top(0.16, d.dy * 1.5, 0.48), tl(0, 0.03 + d.dy, 0.05), tl(0, 0.025 + d.dy, -0.08), end ? wpos(GP[`tool${d.id}`], end) : tl(0.03, 0, -0.15)];
    d.m.geometry.dispose(); d.m.geometry = curveMesh(pts, 0.002);
  }
}

// ------------------------------------------------------------------------------------------------ explode, views, selection
function applyExplode() {
  const k = S.explode;
  if (!S.exBase) { S.exBase = []; for (const o of world.children) { const n = o.userData.name || ""; if (!n || /^(leg|railX|railY|line_)/.test(n) || o.isGroup) continue; const b = new THREE.Box3().setFromObject(o); if (b.isEmpty()) continue; const c = world.worldToLocal(b.getCenter(V())); S.exBase.push({ o, p0: o.position.clone(), d: c.sub(V(0, 0, 0.1)).multiplyScalar(0.8) }); } }
  for (const e of S.exBase) e.o.position.copy(e.p0).addScaledVector(e.d, k);
  for (const list of [...Object.values(S.tubes), ...Object.values(S.cables)]) for (const o of list) o.visible = k < 0.01;
}
const keepAir = /^(mv|qm\d+|dv|frl|flap|gA|gB|line:T)/;
const keepElec = /^(cab|plc|isolator|mcb|mpcb|contactor|psu|stack|estop|buttons|con_|line:W|lc|cam$|motor|encoder|robot)/;
function applyViewMode() {
  const on = S.air || S.elec;
  for (const m of S.ghost) { const i = m.userData.inst || ""; const keep = (S.air && keepAir.test(i)) || (S.elec && keepElec.test(i)); m.material = on && !keep ? ghostOf(m.userData.mat0) : m.userData.mat0; }
  if (S.sel) highlight(S.sel);
}
function colourLines(f, io) {
  const st = f.lines.split(","), byId = Object.fromEntries(TUBES.map((k, i) => [k, st[i]]));
  for (const [id, list] of Object.entries(S.tubes)) for (const o of list) { const s = byId[id] || "vent"; if (S.air) { const c = COL[s] ?? COL.vent; o.material.color.setHex(c); o.material.emissive.setHex(s === "vent" ? 0 : c); o.material.emissiveIntensity = 0.7; } else { o.material.color.copy(o.userData.base.color); o.material.emissive.setHex(0); } }
  const sigOf = { W20: io("A_READY"), W21: io("B_READY"), W22: io("CAM_TRIG") || io("CAM_OK") || io("CAM_NG"), W23: io("LC_CLEAR"), W24: io("LC_CLEAR"), W25: io("ESTOP_OK"), W26: io("START") || io("RESET"), W27: io("Y_FLAP1") || io("Y_FLAP2"), W28: io("MOTOR_RUN"), W29: f.v > 0.005 };
  for (const [id, list] of Object.entries(S.cables)) { const c = !S.elec ? null : sigOf[id] ? COL.sig : COL.off; for (const o of list) { if (c !== null) { o.material.color.setHex(c); o.material.emissive.setHex(c === COL.off ? 0 : c); o.material.emissiveIntensity = 0.6; } else { o.material.color.copy(o.userData.base.color); o.material.emissive.setHex(0); } } }
}
function highlight(inst) {
  for (const m of S.pick) { const sel = m.userData.inst === inst;
    if (sel && !m.userData.hl) { m.userData.hl = m.material; m.material = m.material.clone(); m.material.emissive = new THREE.Color(0xb08a00); m.material.emissiveIntensity = 0.9; m.material.opacity = 1; m.material.transparent = false; m.material.depthWrite = true; }
    else if (!sel && m.userData.hl) { m.material = m.userData.hl; m.userData.hl = null; } }
}
function select(inst) {
  for (const m of S.pick) if (m.userData.hl) { m.material = m.userData.hl; m.userData.hl = null; }
  S.sel = inst; highlight(inst); S.iso.highlight(inst);
  if ($("tab-quiz").dataset.active === "1") { checkQuiz(inst); return; }
  showTab("part"); $("tab-part").innerHTML = partHtml(inst);
}
function partHtml(inst) {
  if (inst.startsWith("line:")) { const id = inst.slice(5), v = VALVES.find((x) => x.out2 === id || x.out4 === id);
    return `<h3>${esc(id)}</h3><p>${esc(SUPPLY_INFO[id] || (v ? `${id}: ${v.tag} port ${v.out2 === id ? 2 : 4} -> ${ACTUATORS[v.act]?.tag} (${v.desc})` : `${id}: cable into the control cabinet`))}</p>`; }
  if (inst.startsWith("fastener:")) return `<h3>${esc(inst.slice(9))}</h3><p>Fastener (FabKit M1).</p>`;
  const v = VALVES.find((x) => x.id === inst);
  if (v) return `<h3><span class="tag">${esc(v.tag)}</span> ${esc(v.type === "D" ? "5/2 bistable valve" : "5/2 valve, spring return")}</h3><p>${esc(v.desc)}</p><p class="dim">coils: ${esc(Object.values(v.coils).join(", "))}</p>`;
  const p = PARTS[inst]; if (!p) return `<h3>${esc(inst)}</h3><p class="dim">FabKit component.</p>`;
  return `<h3>${p[0] ? `<span class="tag">${esc(p[0])}</span> ` : ""}${esc(p[1])}</h3><p>${esc(p[2])}</p><p class="dim">instance: ${esc(inst)}</p>`;
}
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(); let down = null;
canvas.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
canvas.addEventListener("pointerup", (e) => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || e.button !== 0) return;
  const r = canvas.getBoundingClientRect(); mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(mouse, camera);
  const hits = ray.intersectObjects(S.pick.filter((m) => m.visible && m.isMesh && !(m.material.transparent && m.material.opacity < 0.2)), false); if (hits.length) select(hits[0].object.userData.inst);
});

// ------------------------------------------------------------------------------------------------ frames
async function loadRun(id) {
  S.run = RUNS.find((r) => r.id === id);
  const res = simulate(id); S.frames = res.frames; S.events = res.events; S.meta = res.meta;
  S.t = 0; S.playing = false; $("play").textContent = "Play"; $("runSel").value = id;
  $("bannerLabel").textContent = S.run.label; $("bannerLabel").classList.toggle("fault", !!S.run.fault); $("bannerText").textContent = S.run.explain;
  buildParts(res.meta); applyViewMode(); renderRunLog(); renderSeq(); applyFrame(0);
}
function frameAt(t) {
  const n = S.frames.length, u = Math.min(n - 1, Math.max(0, t / FRAME_DT)), i = Math.min(n - 2, Math.floor(u)), s = u - i, a = S.frames[i], b = S.frames[i + 1] || a;
  if (s <= 0) return a;
  const L = (x, y) => x + (y - x) * s, LP = (A, B) => A.map((p, k) => (Math.abs(p[0] - B[k][0]) + Math.abs(p[1] - B[k][1]) > 0.05 ? p : p.map((v, j) => L(v, B[k][j]))));
  return { ...a, qA: a.qA.map((v, k) => L(v, b.qA[k])), qB: a.qB.map((v, k) => L(v, b.qB[k])), act: Object.fromEntries(Object.entries(a.act).map(([k, v]) => [k, L(v, b.act[k])])), PR: LP(a.PR, b.PR), belt: L(a.belt, b.belt) };
}
const ioOf = (f) => (n) => f.io[IOI[n]] === "1";
function applyFrame(t) {
  S.t = Math.max(0, Math.min(t, S.meta.duration));
  const f = frameAt(S.t), io = ioOf(f), A = f.act;
  setRobot("A", f.qA); setRobot("B", f.qB);
  for (const [g, s] of [["gA", 0.006 * (1 - A.gA)], ["gB", 0.006 * (1 - A.gB)]]) { setAxis(`${g}/jaw_l`, s); setAxis(`${g}/jaw_r`, s); }   // the model shows closed jaws
  for (const fl of GP.flaps) { const p = flapPose(fl.F, A[fl.F.id]); fl.arm.rotation.z = p.a; fl.yc.rotation.z = p.yaw - flapPose(fl.F, 0).yaw; setAxis(`fl${fl.n}cyl/rod`, FLAPGEO.stroke * A[fl.F.id]); }
  S.beltTex.offset.x = -(f.belt / 0.12) % 1;
  f.PR.forEach((p, i) => { const g = S.parts[i]; if (!g) return; g.visible = f.st[i] !== "w"; g.position.set(p[0], p[1], p[2]); g.rotation.set(0, 0, p[3]); });
  GP.flash.visible = !!f.flash;
  for (const L of S.lamps) L.m.material.emissiveIntensity = io(L.sig) ? L.k : 0.02;
  M.led.emissiveIntensity = io("R_RUN") && !f.err ? 2 : 0;
  const door = S.named.get("cab/door"); if (door) door.visible = !S.door;
  updateLines(); colourLines(f, io);
  S.iso.update({ lines: Object.fromEntries(TUBES.map((k, i) => [k, f.lines.split(",")[i]])), spool: f.spool, io, act: A });
  updateUI(f, io);
}

// ------------------------------------------------------------------------------------------------ UI
const PRESETS = {
  overview: [[-0.35, -2.10, 1.40], [0.0, 0.0, 0.05]], robotA: [[-0.55, -0.85, 0.80], [-0.15, 0.10, 0.12]], robotB: [[0.85, -0.90, 0.80], [0.40, 0.10, 0.12]],
  camera: [[-1.05, -0.55, 0.55], [-0.70, 0.0, 0.15]], flaps: [[-1.00, -0.70, 0.62], [-0.56, 0.02, 0.10]], bins: [[-0.80, -0.95, 0.55], [-0.45, -0.25, 0.0]],
  trays: [[0.10, -0.85, 0.95], [0.15, 0.25, 0.08]], cabinet: [[1.05, -1.75, 0.45], [1.15, 0.0, -0.38]], valves: [[0.30, -0.80, 0.45], [0.30, -0.355, 0.05]],
};
const LABEL = { robotA: "Robot A", robotB: "Robot B" };
function setPreset(name) { const p = PRESETS[name]; camera.position.copy(Z2Y(p[0])); controls.target.copy(Z2Y(p[1])); controls.update(); }
function showTab(name) { document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name)); document.querySelectorAll(".tab").forEach((d) => d.classList.toggle("on", d.id === `tab-${name}`)); $("tab-quiz").dataset.active = name === "quiz" ? "1" : "0"; }
function setupUI() {
  for (const r of RUNS) $("runSel").add(new Option(r.label, r.id));
  $("runSel").onchange = () => loadRun($("runSel").value);
  const tog = (id, key) => { $(id).onclick = () => { S[key] = !S[key]; $(id).classList.toggle("on", S[key]); applyViewMode(); applyFrame(S.t); }; };
  tog("tAir", "air"); tog("tElec", "elec");
  $("tDoor").onclick = () => { S.door = !S.door; $("tDoor").classList.toggle("on", S.door); $("tDoor").textContent = S.door ? "Show cabinet door" : "Hide cabinet door"; applyFrame(S.t); };
  $("tPid").onclick = () => $("pid").classList.toggle("hidden"); $("pidClose").onclick = () => $("pid").classList.add("hidden");
  $("explode").oninput = (e) => { S.explode = +e.target.value; applyExplode(); };
  for (const name of Object.keys(PRESETS)) { const b = document.createElement("button"); b.textContent = LABEL[name] || name[0].toUpperCase() + name.slice(1); b.onclick = () => setPreset(name); $("presets").append(b); }
  document.querySelectorAll("#tabs button").forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });
  $("play").onclick = togglePlay;
  $("nextStep").onclick = () => { const i0 = Math.round(S.t / FRAME_DT); const st0 = S.frames[Math.min(i0, S.frames.length - 1)].st; const j = S.frames.findIndex((f, i) => i > i0 && f.st !== st0); applyFrame(j < 0 ? S.meta.duration : S.frames[j].t); };
  $("speed").onchange = (e) => { S.speed = +e.target.value; };
  $("scrub").oninput = (e) => { S.playing = false; $("play").textContent = "Play"; applyFrame(+e.target.value / 1000 * S.meta.duration); };
  $("isoFit").onclick = () => S.iso.fit();
  $("isoBig").onclick = () => { $("dock").classList.toggle("big"); $("isoBig").textContent = $("dock").classList.contains("big") ? "Shrink" : "Enlarge"; };
  window.addEventListener("keydown", (e) => { if (e.code === "Space" && e.target.tagName !== "SELECT") { e.preventDefault(); togglePlay(); } });
  buildIoTab(); buildRobotTab(); renderQuiz();
  $("tab-sort").innerHTML = `<h4>Where the parts went</h4><div class="counters" id="counters"></div><div class="sub">Belt <span id="beltV"></span> · camera at x = ${CAMERA.x * 1000} mm · robot windows A ${ROBOTS.A.window.map((v) => v * 1000).join("…")} mm, B ${ROBOTS.B.window.map((v) => v * 1000).join("…")} mm</div>
    <h4>Parts</h4><div id="partTab"></div>`;
}
function togglePlay() { if (S.t >= S.meta.duration - 1e-6) S.t = 0; S.playing = !S.playing; $("play").textContent = S.playing ? "Pause" : "Play"; }
function buildIoTab() {
  const cell = (r, out) => `<div class="io ${out ? "out" : ""}" data-io="${r[0]}" title="${esc(IO_INFO[r[0]] || "")}"><span>${r[0]}</span><span class="a">${r[1]}</span></div>`;
  $("tab-io").innerHTML = `<h4>PLC -KF1 inputs</h4><div class="iogrid">${PLC_IO.filter((r) => r[1].startsWith("DI")).map((r) => cell(r)).join("")}</div>
    <h4>PLC -KF1 outputs</h4><div class="iogrid">${PLC_IO.filter((r) => r[1].startsWith("DO")).map((r) => cell(r, true)).join("")}</div>
    <h4>Robot A controller</h4><div class="iogrid">${ROBOT_IO.filter((r) => r[1].startsWith("A")).map((r) => cell(r, r[1].includes("Out"))).join("")}</div>
    <h4>Robot B controller</h4><div class="iogrid">${ROBOT_IO.filter((r) => r[1].startsWith("B")).map((r) => cell(r, r[1].includes("Out"))).join("")}</div>
    <div class="sub">Encoder -BG3 on the tail pulley and the camera data go to both robot controllers over Ethernet (conveyor queues).</div>`;
  S.ioCells = [...document.querySelectorAll("[data-io]")];
}
function buildRobotTab() {
  const prog = (id, P) => `<div class="sub" id="rdisp${id}"></div><div class="prog" id="prog${id}">${P.map(([, s], i) => `<div data-l="${i}">${esc(s)}</div>`).join("")}</div>
    <div class="joints">${["J1", "J2", "J3", "J4"].map((j) => `<span>${j}</span><div class="bar"><i id="bar${id}${j}"></i></div><span class="mono" id="val${id}${j}"></span>`).join("")}</div>`;
  $("tab-robot").innerHTML = `<h4>Robot A -MR1: brass bushings (SPEL+, illustrative)</h4>${prog("A", PROGRAM_A)}<h4>Robot B -MR2: aluminium caps</h4>${prog("B", PROGRAM_B)}`;
  S.progLines = { A: [...document.querySelectorAll("#progA div")], B: [...document.querySelectorAll("#progB div")] };
}
function renderSeq() {
  $("tab-seq").innerHTML = `<h4>Belt state (timeline)</h4><table class="seq">${STEPS.map((s) => `<tr data-s="${s.split(" ")[0]}"><td class="tag">${s.split(" ")[0]}</td><td>${esc(s.split(" ").slice(1).join(" "))}</td></tr>`).join("")}</table>
    <h4>In parallel</h4><div class="kv"><span class="k">Robot A</span><span id="seqA"></span><span class="k">Robot B</span><span id="seqB"></span><span class="k">Flap 1</span><span id="seqF1"></span><span class="k">Flap 2</span><span id="seqF2"></span></div>`;
  S.seqRows = [...document.querySelectorAll("#tab-seq tr")];
}
function renderRunLog() {
  const m = S.meta;
  $("tab-run").innerHTML = `<h3>${esc(m.label)}</h3><p>${esc(m.explain)}</p><div class="kv"><span class="k">Completed</span><span>${m.completed ? `yes, ${m.parts.length} parts` : "no"}</span>
    <span class="k">Sorted</span><span>tray A ${m.counts.A}, tray B ${m.counts.B}, bin C ${m.counts.pom}, reject ${m.counts.ng}, overflow ${m.counts.over}</span>${m.hold ? `<span class="k">Stop</span><span>${esc(m.hold)}</span>` : ""}</div>
    <h4>Events</h4><div class="events">${S.events.map((e) => `<div data-t="${e.t}" class="${e.kind}"><span class="t">${e.t.toFixed(2)} s</span>${esc(e.text)}</div>`).join("")}</div>`;
  $("tab-run").querySelectorAll(".events div").forEach((d) => { d.onclick = () => applyFrame(+d.dataset.t); });
}
function renderQuiz() {
  const q = QUIZ[S.quiz];
  $("tab-quiz").innerHTML = `<p class="dim">Answer by clicking in the 3D view or the ISO diagram. ${S.quizDone.size} / ${QUIZ.length} solved.</p><div class="quizq ${S.quizDone.has(S.quiz) ? "ok" : ""}"><b>Q${S.quiz + 1}.</b> ${esc(q.q)}<div id="quizFb" class="dim"></div><div class="quizbtns"><button id="qHint">Hint</button><button id="qNext">Next question</button></div></div>`;
  $("qHint").onclick = () => { $("quizFb").textContent = q.hint; }; $("qNext").onclick = () => { S.quiz = (S.quiz + 1) % QUIZ.length; renderQuiz(); showTab("quiz"); };
}
function checkQuiz(inst) { const q = QUIZ[S.quiz]; if (q.answer.includes(inst)) { S.quizDone.add(S.quiz); renderQuiz(); $("quizFb").innerHTML = `<span style="color:var(--sig)">Correct.</span> ${esc(q.explain)}`; } else $("quizFb").textContent = `Not ${PARTS[inst]?.[0] || inst}. Try again or take a hint.`; }
const STATE_TXT = { w: "upstream", b: "on the belt", h: "in a gripper", t: "tray", k: "kicked", n: "bin", f: "falling", o: "overflow box" };
function updateUI(f, io) {
  $("time").textContent = `${S.t.toFixed(2)} s`; $("scrub").value = String(Math.round(S.t / S.meta.duration * 1000));
  $("stepName").textContent = f.hold ? `${STEPS[f.step]}  ·  ${f.hold}` : STEPS[f.step]; $("stepName").style.color = f.hold ? "#ff8a8a" : "";
  for (const c of S.ioCells) c.classList.toggle("on", io(c.dataset.io));
  for (const id of ["A", "B"]) {
    const line = f[`line${id}`], q = f[`q${id}`], R = ROBOTS[id];
    S.progLines[id].forEach((d, i) => { d.classList.toggle("cur", i === line && !f.err); d.classList.toggle("err", i === line && !!f.err); });
    ["J1", "J2", "J3", "J4"].forEach((j, i) => { const v = q[i], fr = i === 2 ? -v / R.lim[2] : (v / R.lim[i] + 1) / 2; $(`bar${id}${j}`).style.left = `calc(${(fr * 100).toFixed(1)}% - 1px)`; $(`val${id}${j}`).textContent = i === 2 ? `${(v * 1000).toFixed(1)} mm` : `${(v / deg).toFixed(1)}°`; });
    $(`rdisp${id}`).textContent = f[`disp${id}`] || ""; $(`seq${id}`).textContent = f[`disp${id}`] || "";
  }
  $("seqF1").textContent = `${io("FLAP1_EXT") ? "out" : io("FLAP1_RET") ? "back" : "moving"}`; $("seqF2").textContent = `${io("FLAP2_EXT") ? "out" : io("FLAP2_RET") ? "back" : "moving"}`;
  S.seqRows.forEach((r) => r.classList.toggle("cur", r.dataset.s === f.plc));
  const c = f.counts;
  $("counters").innerHTML = [["tray A", c.A, M.brass], ["tray B", c.B, M.aluPart], ["bin C", c.pom, M.pomPart], ["reject", c.ng, M.red], ["overflow", c.over, M.steel]].map(([l, n]) => `<div><b>${n}</b>${l}</div>`).join("");
  $("beltV").textContent = `${(f.v * 1000).toFixed(0)} mm/s`;
  const dest = { A: "tray A", B: "tray B", pom: "bin C", ng: "reject bin", over: "overflow" };
  $("partTab").innerHTML = `<table class="sorttab"><tr><th>#</th><th>type</th><th>camera</th><th>now</th><th>to</th></tr>${S.meta.parts.map((p, i) => { const s = f.st[i], seen = s !== "w" && S.events.some((e) => e.t <= S.t && e.text.startsWith(`camera -BF1: part ${p.id + 1} `));
    return s === "w" ? "" : `<tr><td>${p.id + 1}</td><td><span class="dot" style="background:#${new THREE.Color(TYPES[p.type].color).getHexString()}"></span>${esc(TYPES[p.type].label)}</td><td class="${seen ? (p.ng ? "ng" : "ok") : ""}">${seen ? (p.ng ? "NG" : "OK") : "-"}</td><td class="${s === "b" || s === "h" ? "run" : ""}">${STATE_TXT[s] || s}</td><td>${["t", "o", "n", "k", "f"].includes(s) ? esc(dest[p.dest] || "") : ""}</td></tr>`; }).join("")}</table>`;
  $("hud").innerHTML = `<span class="lamp g ${io("H_GREEN") ? "on" : ""}"></span><span class="lamp a ${io("H_AMBER") ? "on" : ""}"></span><span class="lamp r ${io("H_RED") ? "on" : ""}"></span>
    &nbsp;A <b>${c.A}</b> · B <b>${c.B}</b> · C <b>${c.pom}</b> · reject <b>${c.ng}</b> · overflow <b>${c.over}</b><br>belt ${(f.v * 1000).toFixed(0)} mm/s · air ${(f.pSup * 6).toFixed(1)} bar${io("LC_CLEAR") ? "" : ` · <span style="color:#ff8a8a">light curtain</span>`}${io("MOTOR_OK") ? "" : ` · <span style="color:#ff8a8a">motor tripped</span>`}`;
  $("tab-run").querySelectorAll(".events div").forEach((d) => d.classList.toggle("past", +d.dataset.t > S.t));
}
let last = performance.now();
function loop(now) { const dt = Math.min(0.1, (now - last) / 1000); last = now; if (S.playing && S.meta) { let t = S.t + dt * S.speed; if (t >= S.meta.duration) { t = S.meta.duration; S.playing = false; $("play").textContent = "Play"; } applyFrame(t); } controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); }
window.__demo = { S, applyFrame, loadRun, setPreset, select, RB, GP, camera, controls, frameAt };
init().catch((e) => { console.error(e); $("loading").textContent = "Failed to load: " + e.message; });
