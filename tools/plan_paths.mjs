// Offline path planner for the two T3s of the sorting cell. Pick window: one tool yaw + elbow valid over the whole window
// (the pick point moves with the belt). Tray nests and home: yaw + elbow per target. Jumps: up to one via point at travel
// height, checked against the station and against the other robot parked at home. Writes js/routes.js.
// Usage: node tools/plan_paths.mjs
import { writeFileSync } from "node:fs";
const root = new URL("../js/", import.meta.url).href;
const K = await import(root + "kin.js"), L = await import(root + "layout.js"), C = await import(root + "clearance.js"), S = await import(root + "sim.js");
const { ROBOTS } = L, D2R = Math.PI / 180, YAWS = Array.from({ length: 24 }, (_, i) => (i * 15 - 165) * D2R);
const workZone = (pr) => pr.low;
const clr = (id, q, other = null, held = false) => (id === "A" ? C.clearanceAt(q, other, { heldA: held, workZone }) : C.clearanceAt(other, q, { heldB: held, workZone })).mm;
const zEnd = (R) => R.zSafe - R.tool.off[2];
const atZ = (R, q) => { const v = q.slice(); v[2] = Math.min(0, zEnd(R) - R.zTop); return v; };
const vertical = (R, q) => { const out = [], top = atZ(R, q)[2]; for (let k = 0; k <= 6; k++) { const v = q.slice(); v[2] = q[2] + (top - q[2]) * k / 6; out.push(v); } return out; };
const horiz = (qa, qb) => { const seg = K.ptp(qa, qb, [0, 1, 3]); const out = []; for (let k = 0; k <= 24; k++) out.push(K.evalSeg(seg, seg.T * k / 24)); return out; };
const minOver = (id, qs, other, held) => Math.min(...qs.map((q) => clr(id, q, other, held)));
const out = { A: { pts: {}, vias: {} }, B: { pts: {}, vias: {} } }, Q = { A: {}, B: {} };
for (const id of ["A", "B"]) {
  const R = ROBOTS[id], T = S.targets(id), picks = Object.keys(T).filter((k) => k.startsWith("pick"));
  // pick window: one yaw / elbow for every pick point
  let best = null;
  for (const e of [-1, 1]) for (const yaw of YAWS) {
    const qs = picks.map((k) => K.ikTool(T[k], yaw, e, R)); if (qs.some((q) => !q || !K.withinLimits(q, R, 1e-6))) continue;
    const c = Math.min(...qs.map((q) => minOver(id, vertical(R, q), null, false)));
    if (!best || c > best.c + 0.5) best = { c, yaw, e, q: qs[Math.floor(qs.length / 2)] };
  }
  if (!best) throw new Error(`${id}: no single yaw / elbow covers the pick window`);
  out[id].pick = [+best.yaw.toFixed(4), best.e]; Q[id].pick = best.q;
  console.log(`${id} pick window: elbow ${best.e} yaw ${(best.yaw / D2R).toFixed(0)} deg, ${best.c.toFixed(1)} mm`);
}
// the other robot's working configurations (pick window ends and middle, at travel height and down at the belt)
const work = { A: [], B: [] };
for (const id of ["A", "B"]) { const R = ROBOTS[id], T = S.targets(id); for (const k of ["pick0c", "pick1c", "pick2c", "pick0n", "pick2p"]) { const q = K.ikTool(T[k], out[id].pick[0], out[id].pick[1], R); work[id].push(q, atZ(R, q)); } }
for (const id of ["A", "B"]) {
  const R = ROBOTS[id], T = S.targets(id), others = work[id === "A" ? "B" : "A"];
  for (const key of Object.keys(T).filter((k) => k.startsWith("tray"))) {
    let b = null;
    for (const e of [-1, 1]) for (const yaw of YAWS) { const q = K.ikTool(T[key], yaw, e, R); if (!q || !K.withinLimits(q, R, 1e-6)) continue;
      const path = horiz(atZ(R, Q[id].pick), atZ(R, q)), c = Math.min(minOver(id, vertical(R, q), null, true), ...others.map((o) => minOver(id, path, o, true)));
      if (!b || c > b.c + 0.5) b = { c, q, yaw, e }; }
    if (!b) throw new Error(`${id} ${key} unreachable`);
    out[id].pts[key] = [+b.yaw.toFixed(4), b.e]; Q[id][key] = b.q;
  }
  console.log(`${id} trays: worst ${Math.min(...Object.keys(Q[id]).filter((k) => k.startsWith("tray")).map((k) => minOver(id, vertical(R, Q[id][k]), null, true))).toFixed(1)} mm (descent)`);
}
// home: clear of the belt (the robot waits there) and of the other robot's work points
for (const id of ["A", "B"]) {
  const R = ROBOTS[id], oid = id === "A" ? "B" : "A";
  let b = null;
  for (let x = -0.70; x <= 0.70; x += 0.02) for (let y = -0.36; y <= 0.36; y += 0.02) {
    const d = Math.hypot(x - R.x, y - R.y); if (d > 0.39 || d < 0.17) continue;
    if (id === "A" ? x > R.x - 0.05 : x < R.x + 0.05) continue;                     // home on the robot's outer side
    for (const yaw of YAWS) for (const e of [-1, 1]) {
      const q = K.ikTool([x, y, R.zSafe], yaw, e, R); if (!q || !K.withinLimits(q, R, 1e-6)) continue;
      const c = Math.min(clr(id, q), ...work[oid].map((o) => clr(id, q, o)));
      if (!b || c > b.c + 0.5) b = { c, q, x, y, yaw, e };
    }
  }
  out[id].pts.home = [+b.yaw.toFixed(4), b.e]; out[id].wait = [+b.x.toFixed(3), +b.y.toFixed(3)]; Q[id].home = b.q;
  console.log(`${id} home (${b.x.toFixed(2)}, ${b.y.toFixed(2)}) elbow ${b.e}: ${b.c.toFixed(1)} mm`);
}
// jumps between the pick window, the tray nests and home, with the other robot at its home
for (const id of ["A", "B"]) {
  const R = ROBOTS[id], oid = id === "A" ? "B" : "A", others = [Q[oid].home, ...work[oid].filter((_, i) => i % 2 === 1)], trays = Object.keys(Q[id]).filter((k) => k.startsWith("tray"));
  const mo = (qs, held) => Math.min(...others.map((o) => minOver(id, qs, o, held)));
  const moves = [["home", "pick"], ["pick", "home"], ...trays.flatMap((k) => [["pick", k], [k, "pick"]])];
  let worst = Infinity;
  for (const [a, b] of moves) {
    const qa = atZ(R, Q[id][a]), qb = atZ(R, Q[id][b]); qb[3] += 2 * Math.PI * Math.round((qa[3] - qb[3]) / (2 * Math.PI));
    const held = a === "pick" && b.startsWith("tray");
    let pick = { c: mo(horiz(qa, qb), held), via: [] };
    if (pick.c < 15) for (let x = -0.70; x <= 0.70; x += 0.04) for (let y = -0.36; y <= 0.36; y += 0.04) {
      if (Math.hypot(x - R.x, y - R.y) > 0.39 || Math.hypot(x - R.x, y - R.y) < 0.17) continue;
      for (const yo of [0, 1.2, -1.2, Math.PI]) for (const e of [-1, 1]) {
        const v = [+x.toFixed(3), +y.toFixed(3), +(Math.atan2(y - R.y, x - R.x) + yo).toFixed(3), e], q = S.qVia(id, v);
        if (!q || !K.withinLimits(q, R, 1e-6)) continue;
        const c1 = mo(horiz(qa, q), held); if (c1 <= pick.c + 0.5) continue;
        const c = Math.min(c1, mo(horiz(q, qb), held)); if (c > pick.c + 0.5) pick = { c, via: [v] };
      }
    }
    if (pick.via.length) out[id].vias[`${a}>${b}`] = pick.via;
    worst = Math.min(worst, pick.c);
    if (pick.c < 12) console.log(`  ${id} ${a} > ${b}: ${pick.c.toFixed(1)} mm${pick.via.length ? " via " + JSON.stringify(pick.via) : ""}`);
  }
  console.log(`robot ${id}: ${moves.length} jumps, worst ${worst.toFixed(1)} mm`);
}
writeFileSync(new URL("../js/routes.js", import.meta.url), `// Generated by tools/plan_paths.mjs - do not edit by hand.
// pick: [tool yaw, elbow] for the whole pick window; pts: target -> [yaw, elbow]; vias: "from>to" -> [[x, y, yaw, elbow]]; wait: home.
export const ROUTES = ${JSON.stringify(out)};
`);
console.log("wrote js/routes.js");
