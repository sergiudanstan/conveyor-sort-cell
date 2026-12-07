// Epson T3-401S kinematics and point-to-point profiles for a robot R (see ROBOTS in layout.js).
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// q = [j1, j2 (rad), j3 (m, 0 at the top, negative down), j4 (rad)]; tcp = shaft end
export function fk(q, R) {
  const p1 = R.face + q[0], p2 = p1 + q[1];
  const j2 = [R.x + R.L1 * Math.cos(p1), R.y + R.L1 * Math.sin(p1)];
  const j3 = [j2[0] + R.L2 * Math.cos(p2), j2[1] + R.L2 * Math.sin(p2)];
  return { j2, tcp: [j3[0], j3[1], R.zTop + q[2]], yaw: p2 + q[3], p1, p2 };
}
export function ik([x, y, z, yaw], elbow, R) {
  const dx = x - R.x, dy = y - R.y;
  const c2 = (dx * dx + dy * dy - R.L1 ** 2 - R.L2 ** 2) / (2 * R.L1 * R.L2);
  if (Math.abs(c2) > 1) return null;
  const q2 = elbow * Math.acos(c2);
  const p1 = Math.atan2(dy, dx) - Math.atan2(R.L2 * Math.sin(q2), R.L1 + R.L2 * Math.cos(q2));
  return [wrap(p1 - R.face), q2, z - R.zTop, wrap(yaw - p1 - q2)];
}
export function withinLimits(q, R, eps = 1e-9) {
  return Math.abs(q[0]) <= R.lim[0] + eps && Math.abs(q[1]) <= R.lim[1] + eps && q[2] <= eps && q[2] >= -R.lim[2] - eps && Math.abs(q[3]) <= R.lim[3] + eps;
}
// tool centre point for joint vector q, and joint target for a TCP + tool yaw
export function tcpOf(q, R) {
  const k = fk(q, R), o = R.tool.off, c = Math.cos(k.yaw), s = Math.sin(k.yaw);
  return [k.tcp[0] + o[0] * c - o[1] * s, k.tcp[1] + o[0] * s + o[1] * c, k.tcp[2] + o[2], k.yaw];
}
export function ikTool([x, y, z], yaw, elbow, R) {
  const o = R.tool.off, c = Math.cos(yaw), s = Math.sin(yaw);
  return ik([x - (o[0] * c - o[1] * s), y - (o[0] * s + o[1] * c), z - o[2], yaw], elbow, R);
}

// Joint speed / acceleration at Speed 60, Accel 60 (illustrative, below the T3-401S maxima).
export const JOINT = { v: [250 * Math.PI / 180, 350 * Math.PI / 180, 0.60, 1200 * Math.PI / 180], a: [1500 * Math.PI / 180, 2000 * Math.PI / 180, 6.0, 6000 * Math.PI / 180] };
function trap(d, v, a) {
  d = Math.abs(d); if (d < 1e-12) return { T: 0, ta: 0 };
  const ta = v / a; if (a * ta * ta >= d) { const t = Math.sqrt(d / a); return { T: 2 * t, ta: t }; }
  return { T: 2 * ta + (d - a * ta * ta) / v, ta };
}
function sOf(t, T, ta) {
  if (T <= 0) return 1; t = Math.min(Math.max(t, 0), T); const vp = 1 / (T - ta);
  if (t < ta) return 0.5 * vp / ta * t * t;
  if (t > T - ta) { const r = T - t; return 1 - 0.5 * vp / ta * r * r; }
  return 0.5 * vp * ta + vp * (t - ta);
}
export function ptp(q0, q1, joints = [0, 1, 2, 3]) {
  let best = { T: 0, ta: 0 };
  for (const i of joints) { const p = trap(q1[i] - q0[i], JOINT.v[i], JOINT.a[i]); if (p.T > best.T) best = p; }
  return { q0: q0.slice(), q1: q0.map((v, i) => (joints.includes(i) ? q1[i] : v)), T: best.T, ta: best.ta };
}
export function evalSeg(seg, t) { const s = sOf(t, seg.T, seg.ta); return seg.q0.map((v, i) => v + (seg.q1[i] - v) * s); }
