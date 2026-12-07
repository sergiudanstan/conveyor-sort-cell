// Layout of the conveyor + vision sorting cell. Metres, Z up. Origin: centre of the 1.6 x 0.8 m plate top,
// +x = belt direction, -y to the operator.
export const deg = Math.PI / 180;
export const PLATE = { w: 1.6, d: 0.8, t: 0.015, legH: 0.85 };

// belt conveyor along x, driven at the downstream end by a gearmotor (contactor + MPCB in the cabinet)
export const BELT = { x0: -0.78, x1: 0.78, w: 0.16, top: 0.100, speed: 0.08, ramp: 0.4, entry: -0.80 };
export const PART = { d: 0.032, h: 0.016 };
export const TYPES = { brass: { label: "brass bushing", color: 0xc9a13b }, alu: { label: "aluminium cap", color: 0xc5ccd4 }, pom: { label: "black POM ring", color: 0x1e1f22 } };
export const CAMERA = { x: -0.70, y: 0.0, z: 0.31, post: [-0.70, -0.17] };       // looks straight down at the belt

// two Epson T3-401S behind the belt on 300 mm pedestals (arms clear the light curtain), 100 mm tool extension:
// A (left) picks brass bushings, B (right) aluminium caps (conveyor tracking); each tray lies on the robot's outer side
const T3BASE = { L1: 0.225, L2: 0.175, stroke: 0.150, lim: [132 * deg, 141 * deg, 0.150, 360 * deg],
  shaftEnd0: 0.1607, shaftLen: 0.330, arm1: [0.1923, 0.2273], arm2: [0.2362, 0.4127] };
export const ROBOTS = {
  A: { ...T3BASE, id: "A", x: -0.12, y: 0.23, face: -90 * deg, riser: 0.300, tool: { off: [0, 0, -0.244], grip: 0.008 }, window: [-0.26, 0.04], type: "brass" },
  B: { ...T3BASE, id: "B", x: 0.38, y: 0.23, face: -90 * deg, riser: 0.300, tool: { off: [0, 0, -0.244], grip: 0.008 }, window: [0.22, 0.52], type: "alu" },
};
for (const r of Object.values(ROBOTS)) { r.zTop = r.riser + r.shaftEnd0; r.zSafe = BELT.top + 0.075; }
// part trays (3 x 4 nests) for each robot
export const TRAYS = { A: { x: -0.37, y: 0.31, cols: 4, rows: 3, pitch: 0.042, z: 0.080 }, B: { x: 0.68, y: 0.28, cols: 4, rows: 3, pitch: 0.042, z: 0.080 } };
export const traySlot = (id, k) => { const T = TRAYS[id], c = k % T.cols, r = Math.floor(k / T.cols); return [T.x + (c - (T.cols - 1) / 2) * T.pitch, T.y + ((T.rows - 1) / 2 - r) * T.pitch]; };

// kicker flaps right after the camera (POM rings and rejects leave before the robots): an arm hinged at one belt edge, swung 85 deg across the belt by an ISO 15552 32x50 on a rear
// pivot with an ISO 8140 rod clevis on a short lever (four-bar in the horizontal plane); fire = part distance past the hinge
export const FLAPS = [
  { id: "flap1", hinge: [-0.62, 0.088], side: -1, armL: 0.17, open: -85 * deg, to: "pom", fire: 0.115 },   // kicks towards -y: POM rings into bin C
  { id: "flap2", hinge: [-0.50, 0.088], side: -1, armL: 0.17, open: -85 * deg, to: "ng", fire: 0.115 },     // kicks towards -y: rejects into the reject bin
];
export const FLAPGEO = { b: 0.037, rodEndRet: 0.177, clevis: 0.030, stroke: 0.05, z: BELT.top + 0.022 };
FLAPGEO.Lr = FLAPGEO.rodEndRet + FLAPGEO.clevis;
const leverPt = (F, a) => { const d = a - F.side * Math.PI / 2; return [F.hinge[0] + FLAPGEO.b * Math.cos(d), F.hinge[1] + FLAPGEO.b * Math.sin(d)]; };   // lever points away from the belt
for (const F of FLAPS) {                                         // rear pivot R behind the hinge, outside the belt: retracted = arm along the edge, extended = open
  let best = null; const s = -F.side;
  for (let dx = 0.10; dx <= 0.32; dx += 0.0025) for (let dy = 0.0; dy <= 0.20; dy += 0.0025) {
    const R = [F.hinge[0] - dx, F.hinge[1] + s * dy], d0 = Math.hypot(...leverPt(F, 0).map((v, i) => v - R[i])), d1 = Math.hypot(...leverPt(F, F.open).map((v, i) => v - R[i]));
    const e = Math.abs(d0 - FLAPGEO.Lr) + Math.abs(d1 - FLAPGEO.Lr - FLAPGEO.stroke); if (!best || e < best.e) best = { e, R };
  }
  F.R = best.R;
}
export function flapPose(F, s) {                                 // s = rod extension fraction -> arm angle (0 = along the belt edge), cylinder yaw
  const L = FLAPGEO.Lr + FLAPGEO.stroke * s, f = (a) => Math.hypot(leverPt(F, a)[0] - F.R[0], leverPt(F, a)[1] - F.R[1]) - L;
  let lo = 0, hi = F.open;                                       // f(lo) <= 0 <= f(hi)
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (f(m) < 0) lo = m; else hi = m; }
  const a = (lo + hi) / 2, D = leverPt(F, a);
  return { a, yaw: Math.atan2(D[1] - F.R[1], D[0] - F.R[0]), D };
}
export const BINS = { pom: [-0.53, -0.29], ng: [-0.37, -0.29], over: [0.86, 0.0] };   // both bins in front of the belt, cylinders behind it   // bin C (front), reject (back), overflow box at the belt end
export const CURTAIN = { y: 0.385, x0: 0.53, x1: 0.79 };         // guards tray B from the back
export const MANIFOLD = [0.30, -0.355];
export const FRL = { x: 0.60, y: -0.36 };
export const CABINET = { x: 1.15, y: 0.02, z: -(PLATE.legH + PLATE.t) };
export const MOTOR = { x: 0.74, y: -0.15, z: 0.05 };              // gearmotor at the drive pulley, front side
