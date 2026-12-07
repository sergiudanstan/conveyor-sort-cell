// Coarse clearance model: the two T3s (links, gripper, held part) as vertical prisms, against station boxes and each other.
import { ROBOTS, BELT, CAMERA, TRAYS, FLAPS, CURTAIN, MANIFOLD, FRL } from "./layout.js";
import { fk } from "./kin.js";

const bx = (name, x0, y0, z0, x1, y1, z1) => [name, [x0, y0, z0], [x1, y1, z1]];
export const OBSTACLES = [
  bx("belt frame back", BELT.x0, BELT.w / 2, 0, BELT.x1, BELT.w / 2 + 0.04, BELT.top + 0.012),
  bx("belt frame front", BELT.x0, -BELT.w / 2 - 0.04, 0, BELT.x1, -BELT.w / 2, BELT.top + 0.012),
  bx("camera and arm", CAMERA.x - 0.04, Math.min(-0.04, CAMERA.post[1]) - 0.01, CAMERA.z - 0.035, CAMERA.x + 0.04, Math.max(0.04, CAMERA.post[1]) + 0.01, CAMERA.z + 0.05),
  bx("camera post", CAMERA.post[0] - 0.02, CAMERA.post[1] - 0.02, 0, CAMERA.post[0] + 0.02, CAMERA.post[1] + 0.02, CAMERA.z + 0.05),
  ...Object.entries(TRAYS).map(([id, T]) => bx(`tray ${id}`, T.x - (T.cols / 2) * T.pitch - 0.01, T.y - (T.rows / 2) * T.pitch - 0.01, 0, T.x + (T.cols / 2) * T.pitch + 0.01, T.y + (T.rows / 2) * T.pitch + 0.01, T.z)),
  ...FLAPS.map((f) => bx(`${f.id} cylinder`, f.R[0] - 0.03, f.hinge[1] + 0.02, 0, f.hinge[0] + 0.012, f.R[1] + 0.03, BELT.top + 0.05)),
  bx("light curtain left", CURTAIN.x0 - 0.02, CURTAIN.y - 0.025, 0, CURTAIN.x0 + 0.02, CURTAIN.y + 0.025, 0.52),
  bx("light curtain right", CURTAIN.x1 - 0.02, CURTAIN.y - 0.025, 0, CURTAIN.x1 + 0.02, CURTAIN.y + 0.025, 0.52),
  bx("manifold", MANIFOLD[0] - 0.10, MANIFOLD[1] - 0.05, 0, MANIFOLD[0] + 0.10, MANIFOLD[1] + 0.05, 0.09),
  bx("FRL", FRL.x - 0.06, FRL.y - 0.04, 0, FRL.x + 0.20, FRL.y + 0.04, 0.16),
  ...Object.values(ROBOTS).map((R) => {
    const c = Math.cos(R.face), s = Math.sin(R.face), pts = [[-0.165, -0.09], [0.065, -0.09], [-0.165, 0.09], [0.065, 0.09]].map(([u, v]) => [R.x + u * c - v * s, R.y + u * s + v * c]);
    return bx(`riser ${R.id}`, Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), 0, Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1])), R.riser);
  }),
];
function segRect(a, b, lo, hi) {
  let best = Infinity;
  for (let i = 0; i <= 16; i++) { const s = i / 16, p = [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]; best = Math.min(best, Math.hypot(Math.max(lo[0] - p[0], 0, p[0] - hi[0]), Math.max(lo[1] - p[1], 0, p[1] - hi[1]))); }
  return best;
}
function segSeg(a, b, c, d) {
  let best = Infinity;
  for (let i = 0; i <= 12; i++) { const s = i / 12, p = [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]; const dx = d[0] - c[0], dy = d[1] - c[1], L = dx * dx + dy * dy;
    const u = L ? Math.max(0, Math.min(1, ((p[0] - c[0]) * dx + (p[1] - c[1]) * dy) / L)) : 0; best = Math.min(best, Math.hypot(p[0] - c[0] - u * dx, p[1] - c[1] - u * dy)); }
  return best;
}
const vgap = (a, b) => Math.max(0, a.z0 - b.z1, b.z0 - a.z1);
// held: true when a part is between the jaws
export function prisms(q, R, held = null) {
  const k = fk(q, R), Rz = R.riser, j3 = k.tcp, ze = k.tcp[2];
  const u = [(j3[0] - k.j2[0]) / R.L2, (j3[1] - k.j2[1]) / R.L2], z2 = [Rz + R.arm2[0], Rz + R.arm2[1]];
  const tcpZ = ze + R.tool.off[2];
  const list = [
    { name: `${R.id} arm 1`, a: [R.x, R.y], b: k.j2, r: 0.039, z0: Rz + R.arm1[0], z1: Rz + R.arm1[1] },
    { name: `${R.id} arm 2 rear`, a: [k.j2[0] - u[0] * 0.048, k.j2[1] - u[1] * 0.048], b: [k.j2[0] + u[0] * 0.066, k.j2[1] + u[1] * 0.066], r: 0.0647, z0: z2[0], z1: z2[1] },
    { name: `${R.id} arm 2 front`, a: [k.j2[0] + u[0] * 0.066, k.j2[1] + u[1] * 0.066], b: j3, r: 0.048, z0: z2[0], z1: z2[1] },
    { name: `${R.id} shaft`, a: j3, b: j3, r: 0.010, z0: ze, z1: ze + R.shaftLen },
    { name: `${R.id} gripper`, a: j3, b: j3, r: 0.034, z0: tcpZ + 0.03, z1: ze, tool: true },
    { name: `${R.id} fingers`, a: j3, b: j3, r: 0.030, z0: tcpZ - 0.008, z1: tcpZ + 0.03, tool: true, low: true },
  ];
  if (held) list.push({ name: `${R.id} part`, a: j3, b: j3, r: 0.017, z0: tcpZ - 0.008, z1: tcpZ + 0.008, tool: true, low: true });
  return list;
}
// near a work point (pick / place) the tool may touch the fixture there: such pairs are skipped
export function clearanceAt(qA, qB, opt = {}) {
  let best = { mm: Infinity, where: "" };
  const lists = [];
  if (qA) lists.push(prisms(qA, ROBOTS.A, opt.heldA));
  if (qB) lists.push(prisms(qB, ROBOTS.B, opt.heldB));
  for (const L of lists) for (const pr of L) for (const b of OBSTACLES) {
    if (pr.tool && opt.workZone && opt.workZone(pr, b)) continue;
    if (b[0].startsWith("riser") && b[0].endsWith(pr.name[0])) continue;
    const d = Math.hypot(Math.max(0, segRect(pr.a, pr.b, b[1], b[2]) - pr.r), Math.max(0, b[1][2] - pr.z1, pr.z0 - b[2][2])) * 1000;
    if (d < best.mm) best = { mm: d, where: `${pr.name} - ${b[0]}` };
  }
  if (lists.length === 2) for (const a of lists[0]) for (const b of lists[1]) {
    const d = Math.hypot(Math.max(0, segSeg(a.a, a.b, b.a, b.b) - a.r - b.r), vgap(a, b)) * 1000;
    if (d < best.mm) best = { mm: d, where: `${a.name} - ${b.name}` };
  }
  return best;
}
