// Builds assets/station.glb + assets/ports.json for the conveyor + vision sorting cell from FabKit catalogue parts
// (assets/components, CC BY 4.0) and a few nodes of the FabKit M1 machine model (stack light, E-stop,
// buttons, dump valve, totes; CC BY 4.0). Usage: node tools/build_station.mjs <FabKit_M1_machine.glb>
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, meshopt, weld, mergeDocuments, unpartition } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptDecoder } from "meshoptimizer";
import { writeFileSync, readFileSync } from "node:fs";
import { PLATE, BELT, CAMERA, ROBOTS, FLAPS, FLAPGEO, flapPose, BINS, CURTAIN, MANIFOLD, FRL, CABINET, deg } from "../js/layout.js";

const src = process.argv[2];
if (!src) { console.error("usage: node tools/build_station.mjs <FabKit_M1_machine.glb>"); process.exit(2); }
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
const doc = await io.read(src);
const zup = doc.getRoot().listNodes().find((n) => n.getName() === "ZupToYup");
const inst = (n) => n.getName().replace(/\/.*$/, "");
const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const qRot = (q, v) => { const p = qMul(qMul(q, [...v, 0]), [-q[0], -q[1], -q[2], q[3]]); return [p[0], p[1], p[2]]; };
const qAx = (ax, d) => { const h = d * deg / 2, s = Math.sin(h); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(h)]; };
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const I = [0, 0, 0, 1];

// ---------------------------------------------------------------- 1. FabKit M1 nodes we keep, and where they go
// rigid move per instance: [rotation about z (deg), pivot, translation]
const KEEP = {
  stack: [0, [-0.38, 0.146, 0.44], [CAMERA.post[0], CAMERA.post[1], CAMERA.z + 0.06]],           // on top of the camera post
  dv: [0, [-0.406, 0.10, 0.325], [FRL.x + 0.13, FRL.y, 0.07]],
  estop: [0, [0.33, -0.2, 0], [0.02, -0.33, 0]], buttons: [0, [0.2, -0.2, 0], [0.13, -0.33, 0]],
  tote: [0, [-0.27, -0.04, 0], [BINS.pom[0], BINS.pom[1], 0]], bin_r: [0, [-0.434, -0.04, 0], [BINS.ng[0], BINS.ng[1], 0]],
};
const isFastener = (s) => /^(F\d{3}_|N\d{3}_|tie_)/.test(s);
function aabb(n) {
  const mesh = n.getMesh(); if (!mesh) return null; const m = n.getMatrix(), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (const prim of mesh.listPrimitives()) { const a = prim.getAttribute("POSITION"), mn = a.getMin([]), mx = a.getMax([]);
    for (const x of [mn[0], mx[0]]) for (const y of [mn[1], mx[1]]) for (const z of [mn[2], mx[2]]) { const w = [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], w[k]); hi[k] = Math.max(hi[k], w[k]); } } }
  return { lo, hi, vol: (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]) };
}
const boxes = [];
for (const n of zup.listChildren()) { const s = n.getName(); if (isFastener(s) || s.startsWith("line_") || ["plate", "table"].includes(inst(n))) continue; const b = aabb(n); if (b) boxes.push({ inst: inst(n), ...b }); }
const owner = (n) => { const c = n.getTranslation(); let best = null; for (const b of boxes) if ([0, 1, 2].every((k) => c[k] >= b.lo[k] - 0.004 && c[k] <= b.hi[k] + 0.004) && (!best || b.vol < best.vol)) best = b; return best; };
let kept = 0;
for (const n of [...zup.listChildren()]) {
  const s = n.getName(); let i = inst(n);
  if (isFastener(s)) { const o = owner(n); i = o ? o.inst : null; }
  if (s === "con_W12/base") i = "stack"; if (s === "con_W16/base") i = "dv";
  if (!i || !KEEP[i] || s.startsWith("line_")) { n.dispose(); continue; }
  const [rz, pivot, to] = KEEP[i], q = qAx([0, 0, 1], rz), p = n.getTranslation(), rel = [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]];
  n.setTranslation(add(qRot(q, rel), to)); n.setRotation(qMul(q, n.getRotation())); kept++;
}

// ---------------------------------------------------------------- 2. catalogue parts
const COMP = new URL("../assets/components/", import.meta.url), PORTS = {}, placed = [];
async function part(name, file, pos, q = I, opts = {}) {
  const pdoc = await io.read(new URL(`${file}.glb`, COMP).pathname);
  const spec = JSON.parse(readFileSync(new URL(`${file}.json`, COMP), "utf8"));
  const map = mergeDocuments(doc, pdoc);
  const pz = pdoc.getRoot().listNodes().find((n) => n.getName() === "ZupToYup");
  for (const pn of pz.listChildren()) {
    const n = map.get(pn), link = pn.getName(), sc = opts.scale || [1, 1, 1];
    n.setTranslation(add(pos, qRot(q, pn.getTranslation()))); n.setRotation(qMul(q, pn.getRotation())); if (opts.scale) n.setScale(sc);
    const joint = (spec.joints || []).find((j) => j.child === link);
    n.setName(`${name}/${link}`);
    n.setExtras({ comp: file, link, ...(opts.group ? { group: opts.group } : {}), ...(joint ? { axis: qRot(q, joint.axis), lim: joint.limits } : {}) });
    zup.addChild(n);
  }
  for (const pt of spec.ports || []) if (["pneumatic", "signal"].includes(pt.kind)) {
    const pp = pt.position_m || pt.frame?.origin_m; if (!pp) continue; const sc = opts.scale || [1, 1, 1];
    PORTS[`${name}.${pt.name}`] = { p: add(pos, qRot(q, [pp[0] * sc[0], pp[1] * sc[1], pp[2] * sc[2]])).map((v) => +v.toFixed(5)), ...(opts.group ? { group: opts.group } : {}) };
  }
  map.get(pz).dispose(); map.get(pdoc.getRoot().listScenes()[0]).dispose();
  placed.push(name);
}
const toX = I, toNegY = qAx([0, 0, 1], -90), down = qAx([1, 0, 0], 180);
// belt conveyor: two slot-8 40x80 side frames along x, short legs
const BL = BELT.x1 - BELT.x0;
for (const [k, y] of [["beltF", -BELT.w / 2 - 0.02], ["beltB", BELT.w / 2 + 0.02]]) await part(k, "profile_slot8_v2_40x80_L1000", [BELT.x0, y, BELT.top - 0.044], qMul(qAx([0, 1, 0], 90), qAx([0, 0, 1], 90)), { scale: [1, 1, BL] });
let lg = 0; for (const x of [BELT.x0 + 0.06, 0, BELT.x1 - 0.06]) for (const y of [-BELT.w / 2 - 0.02, BELT.w / 2 + 0.02]) await part(`bleg${lg++}`, "profile_slot8_v2_40x40_L1000", [x, y, 0], I, { scale: [1, 1, BELT.top - 0.084] });
// camera post at the front, horizontal arm over the belt, VC1 looking down
await part("camPost", "profile_slot8_v2_40x40_L1000", [CAMERA.post[0], CAMERA.post[1], 0], I, { scale: [1, 1, CAMERA.z + 0.06] });
await part("camArm", "profile_slot8_v2_40x40_L1000", [CAMERA.post[0], CAMERA.post[1], CAMERA.z + 0.04], qAx([1, 0, 0], -90), { scale: [1, 1, CAMERA.y - CAMERA.post[1] + 0.02] });
await part("camBr", "camera_bracket_v2_S", [CAMERA.x, CAMERA.y - 0.02, CAMERA.z + 0.02], qAx([0, 0, 1], 0));
await part("cam", "smart_camera_VC1", [CAMERA.x, CAMERA.y, CAMERA.z], down);
// kicker flaps: cylinder on its rear pivot (group flN), rod clevis on the rod (group flNrod)
for (const [i, F] of FLAPS.entries()) {
  const n = i + 1, P0 = flapPose(F, 0), q = qAx([0, 0, 1], P0.yaw / deg), c = Math.cos(P0.yaw), s_ = Math.sin(P0.yaw);
  await part(`fl${n}cyl`, "cylinder_iso15552_32_S50", [F.R[0], F.R[1], FLAPGEO.z], q, { group: `fl${n}` });
  await part(`fl${n}clv`, "rod_clevis_iso8140_v2_M10x1.25", [F.R[0] + c * FLAPGEO.rodEndRet, F.R[1] + s_ * FLAPGEO.rodEndRet, FLAPGEO.z], qMul(q, qAx([0, 1, 0], 90)), { group: `fl${n}rod` });
}
// safety light curtain in front of tray B
await part("lcTX", "safety_light_curtain_v2_TX-450", [CURTAIN.x0, CURTAIN.y, 0], qAx([0, 0, 1], -90));   // posts face each other along x
await part("lcRX", "safety_light_curtain_v2_RX-450", [CURTAIN.x1, CURTAIN.y, 0], qAx([0, 0, 1], 90));
// air: FRL with coupling, manifold with 4 valves + 2 blanking plates
await part("frl", "frl_unit_v2_G1-4", [FRL.x, FRL.y, 0.09], I);
await part("qp", "quick_plug_iso6150_v2_G1-4", [FRL.x - 0.054, FRL.y, 0.09], qAx([0, 1, 0], -90));
const VA = ["18-S", "18-S", "18-D", "18-D"];
await part("mv", "valve_manifold_iso15407_v2_18_S6", [MANIFOLD[0], MANIFOLD[1], 0.006], qAx([0, 0, 1], 180));
for (let k = 0; k < 4; k++) await part(`qm${k + 1}`, `valve_52_iso15407_v2_${VA[k]}`, [MANIFOLD[0] + 0.048 - 0.019 * k, MANIFOLD[1], 0.042], qAx([0, 0, 1], 180));
for (let k = 4; k < 6; k++) await part(`blank${k - 3}`, "valve_blank_plate_v2_18", [MANIFOLD[0] + 0.048 - 0.019 * k, MANIFOLD[1], 0.042], qAx([0, 0, 1], 180));
await part("sil", "silencer_v2_G1-8", [MANIFOLD[0] + 0.08, MANIFOLD[1] + 0.013, 0.014], qAx([0, 0, 1], -90));
// floor-standing cabinet right of the table
await part("cab", "control_cabinet_v2_600x1000x350", [CABINET.x, CABINET.y, CABINET.z], I);
const dev = (name, file, dx, dz) => part(name, file, [CABINET.x + dx, CABINET.y + 0.11, CABINET.z + dz], I);
await dev("isolator", "main_isolator_v2_3P-25A", -0.20, 0.86); await dev("mcb", "mcb_3p_v2_C16", -0.12, 0.86); await dev("mpcb", "mpcb_v2_1-1.6A", -0.05, 0.86);
await dev("contactor", "contactor_v2_9A-24VDC", 0.02, 0.86); await dev("psu", "psu_24v_3ph_v2_10A", 0.14, 0.86); await dev("plc", "plc_compact_v2_16DI-16DO-8DI", -0.10, 0.62);
// robot tools in tool coordinates: 100 mm extension, gripper 20, V fingers (centres for a 32 mm part at 60 % closing)
for (const id of ["A", "B"]) {
  await part(`g${id}`, "parallel_gripper_v2_20", [0, 0, -0.125], down, { group: `tool${id}` });
  for (const s2 of [-1, 1]) await part(`g${id}f${s2 > 0 ? "R" : "L"}`, "gripper_finger_v2_20-v_groove", [s2 * 0.0266, 0, -0.125 - 0.082], qMul(down, qAx([0, 0, 1], s2 > 0 ? 180 : 0)), { group: `tool${id}_j${s2 > 0 ? "r" : "l"}` });
}
// table frame: slot-8 40x40 profiles
const L = PLATE.legH, hx = PLATE.w / 2 - 0.02, hy = PLATE.d / 2 - 0.02; let t = 0;
for (const x of [-hx, hx]) for (const y of [-hy, hy]) await part(`leg${t++}`, "profile_slot8_v2_40x40_L1000", [x, y, -PLATE.t - L], I, { scale: [1, 1, L] });
for (const [i, z] of [-0.02 - PLATE.t, -0.75].entries()) {
  for (const y of [-hy, hy]) await part(`railX${i}${y > 0 ? "b" : "f"}`, "profile_slot8_v2_40x40_L1000", [-hx + 0.02, y, z], qAx([0, 1, 0], 90), { scale: [1, 1, 2 * hx - 0.04] });
  for (const x of [-hx, hx]) await part(`railY${i}${x > 0 ? "r" : "l"}`, "profile_slot8_v2_40x40_L1000", [x, -hy + 0.02, z], qAx([1, 0, 0], -90), { scale: [1, 1, 2 * hy - 0.04] });
}
// ---------------------------------------------------------------- 3. compress and write
await doc.transform(unpartition(), prune(), dedup(), weld(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
writeFileSync(new URL("../assets/station.glb", import.meta.url), await io.writeBinary(doc));
writeFileSync(new URL("../assets/ports.json", import.meta.url), JSON.stringify(PORTS) + "\n");
console.log(`station.glb: ${kept} FabKit M1 nodes kept, ${placed.length} catalogue instances`);
