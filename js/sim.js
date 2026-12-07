// Deterministic simulator of the conveyor + vision sorting cell: belt with encoder, parts from the upstream line, smart camera,
// conveyor queues and two T3s picking from the moving belt (SPEL+ conveyor tracking semantics), kicker flaps, PLC, faults.
// Runs in the browser and in Node (tests). Frames every 10 ms plus an event log.
import { ROBOTS, BELT, PART, TYPES, CAMERA, TRAYS, traySlot, FLAPS, flapPose, BINS } from "./layout.js";
import { ik, ptp, evalSeg, ikTool, tcpOf, withinLimits } from "./kin.js";
import { RUNS, LNA, LNB, IO_NAMES, STEP_INDEX, VALVES, ACTUATORS, TUBES } from "./data.js";
import { ROUTES } from "./routes.js";

export const DT = 0.001, FRAME_DT = 0.01;
export const CODE = { wait: "w", belt: "b", held: "h", tray: "t", kick: "k", bin: "n", fall: "f", over: "o" };   // part state letters in the frames
const lerp = (a, b, s) => a + (b - a) * s;
const unwrap = (a, ref) => a + 2 * Math.PI * Math.round((ref - a) / (2 * Math.PI));
// part stream of the normal run: type, defect
export const STREAM = ["brass", "alu", "pom", "alu", "brass", "pom", "brass*", "alu", "brass", "pom", "alu", "brass", "alu*", "pom", "brass", "alu", "brass", "pom", "alu", "brass"];

// ---------------------------------------------------------------- robot targets
export const pickZ = (id) => BELT.top + ROBOTS[id].tool.grip;
export const trayZ = (id) => TRAYS[id].z + ROBOTS[id].tool.grip;
export function targets(id) {
  const R = ROBOTS[id], w = ROUTES[id]?.wait || [R.x + (id === "A" ? -0.12 : 0.12), R.y + (id === "A" ? -0.12 : 0.12)], t = { home: [w[0], w[1], R.zSafe] };
  for (let k = 0; k < TRAYS[id].cols * TRAYS[id].rows; k++) t[`tray${k}`] = [...traySlot(id, k), trayZ(id)];
  for (const [i, x] of [R.window[0], (R.window[0] + R.window[1]) / 2, R.window[1]].entries()) for (const y of [-0.045, 0, 0.045]) t[`pick${i}${y < 0 ? "n" : y > 0 ? "p" : "c"}`] = [x, y, pickZ(id)];
  return t;
}
export const yawOf = (id, key) => ROUTES[id]?.pts?.[key]?.[0] ?? ROUTES[id]?.pick?.[0] ?? 0;
export const elbowOf = (id, key) => ROUTES[id]?.pts?.[key]?.[1] ?? ROUTES[id]?.pick?.[1] ?? -1;
export function qTarget(id, key, p = targets(id)[key]) { return ikTool(p, key.startsWith("pick") || !ROUTES[id]?.pts?.[key] ? (ROUTES[id]?.pick?.[0] ?? 0) : yawOf(id, key), key.startsWith("pick") || !ROUTES[id]?.pts?.[key] ? (ROUTES[id]?.pick?.[1] ?? -1) : elbowOf(id, key), ROBOTS[id]); }
export const qVia = (id, v) => { const R = ROBOTS[id]; return ik([v[0], v[1], R.zSafe - R.tool.off[2], v[2]], v[3], R); };

export function simulate(runId = "normal", opts = {}) {
  const run = RUNS.find((r) => r.id === runId) || RUNS[0], F = run.fault || {};
  const io = Object.fromEntries(IO_NAMES.map((n) => [n, false]));
  io.ESTOP_OK = true; io.LC_CLEAR = true; io.MOTOR_OK = true;
  const events = [], frames = [];
  let t = 0, hold = null;
  const log = (text, kind = "") => events.push({ t: +t.toFixed(3), text, kind });

  // ------------------------------------------------------------ belt, parts
  const belt = { s: 0, v: 0, target: F.speed || BELT.speed };
  let seed = 4242; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let tNext = 2.0;
  const PRT = (F.stream || STREAM).map((code, i) => { const type = code.replace("*", ""), ng = code.endsWith("*"); const p = { id: i, type, ng, y: (rnd() - 0.5) * 0.09, yaw: rnd() * Math.PI * 2, tSpawn: tNext, state: "wait", pose: [BELT.entry - 0.1, 0, BELT.top, 0], dest: null };
    tNext += (2.2 + rnd() * 1.0) * (F.rate || 1); return p; });
  const xOf = (p, s = belt.s) => BELT.entry + (s - p.sEntry);
  const queue = { A: [], B: [] }, flapQ = { flap1: [], flap2: [] };
  const counts = { A: 0, B: 0, pom: 0, ng: 0, over: 0 };

  // ------------------------------------------------------------ pneumatics
  const pn = { pSup: 0, spool: {}, pend: {}, p: {}, toP: {}, closed: {} };
  for (const v of VALVES) pn.spool[v.id] = v.type === "D" ? "b" : "a";
  for (const k of TUBES) { pn.p[k] = 0; pn.toP[k] = false; }
  const A = Object.fromEntries(Object.keys(ACTUATORS).map((k) => [k, 0]));

  // ------------------------------------------------------------ robots
  const RB = {};
  for (const id of ["A", "B"]) RB[id] = { id, R: ROBOTS[id], q: qTarget(id, "home"), at: "home", segs: [], lin: null, tm: 0, rate: 1, line: -1, disp: "", err: null, prog: null, held: null, tEnd: 0, slot: 0 };
  function qAt(r, time) {
    if (r.lin) { const L = r.lin, s = Math.min(1, time / L.T), p = L.p0.map((v, i) => lerp(v, L.p1[i], s)), q = ikTool(p, L.yaw, L.elbow, r.R); if (!q) return r.q.slice(); q[3] = unwrap(q[3], r.q[3]); return q; }
    const q = r.q.slice();
    for (let j = 0; j < 4; j++) { let s = null; for (const g of r.segs) if (g.joints.includes(j) && g.t0 <= time && (!s || g.t0 >= s.t0)) s = g; if (s) q[j] = evalSeg(s.seg, time - s.t0)[j]; }
    return q;
  }
  const tcp = (r) => tcpOf(qAt(r, r.tm), r.R);
  function planJump(r, toKey, qt) {                                   // Jump with LimZ arch and the planned via points
    const R = r.R, q0 = r.q.slice(); qt = qt.slice(); qt[3] = unwrap(qt[3], q0[3]); if (Math.abs(qt[3]) > R.lim[3]) qt[3] -= Math.sign(qt[3]) * 2 * Math.PI;
    const up = Math.max(Math.min(0, R.zSafe - R.tool.off[2] - R.zTop), q0[2]);
    const A_ = ptp(q0, [q0[0], q0[1], up, q0[3]], [2]);
    let t0 = 0; if (A_.T > 0) { t0 = A_.T; for (let s = 0; s <= A_.T; s += 0.002) if (evalSeg(A_, s)[2] >= Math.min(up, q0[2] + 0.015)) { t0 = s; break; } }
    const segs = [{ joints: [2], t0: 0, seg: A_ }]; let prev = [q0[0], q0[1], up, q0[3]];
    const vk = `${r.at.startsWith("pick") ? "pick" : r.at}>${toKey.startsWith("pick") ? "pick" : toKey}`;
    const vias = (ROUTES[r.id]?.vias?.[vk] || []).map((v) => qVia(r.id, v)).filter(Boolean);
    for (const qv of [...vias, qt]) { qv[3] = unwrap(qv[3], prev[3]); const H = ptp(prev, [qv[0], qv[1], up, qv[3]], [0, 1, 3]); segs.push({ joints: [0, 1, 3], t0, seg: H }); t0 += H.T; prev = [qv[0], qv[1], up, qv[3]]; }
    const tC = Math.max(A_.T, t0 - (vias.length ? 0 : 0.15 * segs[segs.length - 1].seg.T));
    segs.push({ joints: [2], t0: tC, seg: ptp([qt[0], qt[1], up, qt[3]], qt, [2]) });
    return { segs, tEnd: Math.max(...segs.map((g) => g.t0 + g.seg.T)) };
  }
  function* waitMotion(r) { while ((r.segs.length || r.lin) && r.tm < r.tEnd) { if (r.abort) break; yield; } r.q = qAt(r, Math.min(r.tm, r.tEnd)); r.segs = []; r.lin = null; }
  function* jump(r, key, label, p = null) {
    const qt = p ? ikTool(p, ROUTES[r.id]?.pick?.[0] ?? 0, ROUTES[r.id]?.pick?.[1] ?? -1, r.R) : qTarget(r.id, key);
    if (!qt || !withinLimits(qt, r.R, 1e-6)) throw new Error(`robot ${r.id}: target ${key} unreachable`);
    const P = planJump(r, key, qt); r.segs = P.segs; r.lin = null; r.tm = 0; r.tEnd = P.tEnd; r.disp = label;
    yield* waitMotion(r); r.at = key;
  }
  function* waitSw(name, timeout = Infinity, want = true) { let w = 0; while (io[name] !== want) { if (w >= timeout) return false; w += DT; yield; } return true; }
  function error(r, code, text) { r.err = { code, text }; r.prog = null; log(`robot ${r.id}: error ${code} - ${text}`, "fault"); }
  // intercept: where will the part be when the jump lands? (iterate on the jump time; tracking uses the encoder position)
  function intercept(r, p) {
    let tHit = 1.2, pt = null;
    for (let k = 0; k < 4; k++) {
      const x = xOf(p) + belt.v * tHit; pt = [x, p.y, pickZ(r.id)];
      const qt = ikTool(pt, ROUTES[r.id]?.pick?.[0] ?? 0, ROUTES[r.id]?.pick?.[1] ?? -1, r.R); if (!qt || !withinLimits(qt, r.R, 1e-6)) return null;
      tHit = planJump(r, "pick", qt).tEnd;
    }
    return pt[0] >= r.R.window[0] - 0.01 && pt[0] <= r.R.window[1] + 0.01 ? pt : null;
  }
  function* program(r) {
    const LN = r.id === "A" ? LNA : LNB, g = `G${r.id}`;
    r.line = LN.motor; log(`robot ${r.id}: program main started`); yield;
    r.line = LN.open0; io[`${g}_OPEN`] = true; yield;
    for (;;) {
      r.line = LN.wque; io[`${r.id}_READY`] = true; r.disp = `robot ${r.id}: waiting for a ${TYPES[r.R.type].label} in the window`;
      let p = null, pt = null;
      while (!p) {
        queue[r.id] = queue[r.id].filter((q) => q.state === "belt" && xOf(q) < r.R.window[1] - 0.005);
        if (io.R_HOLD) { yield; continue; }
        for (const q of queue[r.id]) { const c = intercept(r, q); if (c) { p = q; pt = c; break; } }
        if (!p) yield;
      }
      io[`${r.id}_READY`] = false;
      r.line = LN.get; yield;
      r.line = LN.jump; r.abort = false; yield* jump(r, "pick", `robot ${r.id}: tracking part ${p.id + 1} (${TYPES[p.type].label})`, pt);
      if (io.R_HOLD || r.abort) { r.abort = false; r.disp = `robot ${r.id}: belt stopped, pick aborted`; yield* jump(r, "home", `robot ${r.id}: back home`); continue; }
      // follow the belt while the jaws close
      r.line = LN.grip; const T = 0.16, p0 = tcp(r).slice(0, 3);
      r.lin = { p0, p1: [p0[0] + belt.v * T, p0[1], p0[2]], yaw: ROUTES[r.id]?.pick?.[0] ?? 0, elbow: ROUTES[r.id]?.pick?.[1] ?? -1, T }; r.segs = []; r.tm = 0; r.tEnd = T;
      io[`${g}_OPEN`] = false; io[`${g}_CLOSE`] = true;
      yield* waitMotion(r);
      if (!(yield* waitSw(`${g}_PART`, 0.3))) { error(r, r.id === "A" ? 8101 : 8201, "no part between the jaws"); return; }
      r.line = LN.rem; yield;
      r.line = LN.jtray; yield* jump(r, `tray${r.slot}`, `robot ${r.id}: part ${p.id + 1} into tray ${r.id}, nest ${r.slot + 1}`);
      r.line = LN.rel; io[`${g}_CLOSE`] = false; io[`${g}_OPEN`] = true; yield* waitSw(`${g}_IS_OPEN`, 0.3);
      r.line = LN.inc; r.slot++; yield;
    }
  }

  // ------------------------------------------------------------ PLC
  const P = { M: "S0", MIn: 0, MEnt: false, resetAt: null };
  const MS = {
    S0: { enter: () => { io.Y_AIR = true; io.H_AMBER = true; }, wait: () => io.AIR_OK && t > 0.8, next: () => { io.R_RUN = true; io.H_AMBER = false; io.H_GREEN = true; return "S1"; } },
    S1: { enter: () => { io.Y_MOTOR = true; log("PLC: belt motor on"); }, wait: () => io.MOTOR_RUN, timeout: 1.0, next: "S2" },
    S2: { wait: () => P.stop || P.done, next: () => (P.done ? "S4" : "S3") },
    S3: { enter: () => { io.Y_MOTOR = false; io.R_HOLD = true; io.H_GREEN = false; if (!P.soft) io.H_RED = true; log(`PLC: belt stopped - ${P.stop}`, "fault"); },
      wait: () => P.soft && io.LC_CLEAR && io.RESET, next: () => { P.stop = null; P.soft = false; io.R_HOLD = false; io.H_GREEN = true; io.Y_MOTOR = true; log("operator presses RESET: belt and robots continue"); return "S2"; } },
    S4: { enter: () => { io.Y_MOTOR = false; io.H_GREEN = false; io.H_AMBER = true; log("PLC: batch complete, belt off"); P.batchDone = true; }, wait: () => false },
  };
  function runSM() {
    const st = MS[P.M];
    if (!P.MEnt) { P.MEnt = true; P.MIn = t; if (st.enter) st.enter(); return; }
    if (st.wait && !st.wait()) { if (st.timeout && t - P.MIn > st.timeout && !hold) { hold = `step timeout in ${P.M}`; log(`PLC: ${hold}`, "fault"); } return; }
    P.M = typeof st.next === "function" ? st.next() : st.next; P.MEnt = false;
  }
  // flaps: fire when the head part of the flap's queue is 'fire' past the hinge, retract after the kick; check FLAPn_EXT
  const FS = Object.fromEntries(FLAPS.map((f) => [f.id, { st: "idle", t0: 0, part: null }]));
  function flapsScan() {
    for (const f of FLAPS) {
      const S_ = FS[f.id], n = f.id.slice(-1), Q = flapQ[f.id];
      if (S_.st === "idle") {
        const p = Q.find((q) => q.state === "belt"); if (!p) continue;
        if (xOf(p) >= f.hinge[0] + f.fire - belt.v * 0.06) {
          // another part inside the sweep during the kick (about 0.55 s)? then no kick: the part rides on to the overflow box
          const lo = f.hinge[0] - 0.02 - belt.v * 0.55, hi = f.hinge[0] + f.armL + 0.02, other = PRT.find((q) => q !== p && q.state === "belt" && xOf(q) >= lo && xOf(q) <= hi);
          if (other) { flapQ[f.id] = Q.filter((q) => q !== p); log(`PLC: flap ${n} not fired - part ${other.id + 1} too close to part ${p.id + 1}`, "fault"); continue; }
          S_.st = "fire"; S_.t0 = t; S_.part = p; io[`Y_FLAP${n}`] = true;
        }
      } else if (S_.st === "fire") {
        if (io[`FLAP${n}_EXT`]) { S_.st = "hold"; S_.t0 = t; }
        else if (t - S_.t0 > 0.4 && !P.stop) { P.stop = `flap ${n} did not swing out (FLAP${n}_EXT missing)`; hold = P.stop; io[`Y_FLAP${n}`] = false; S_.st = "idle"; flapQ[f.id] = Q.filter((q) => q !== S_.part); }
      } else if (S_.st === "hold" && t - S_.t0 > 0.18) { io[`Y_FLAP${n}`] = false; S_.st = "back"; S_.t0 = t; }
      else if (S_.st === "back" && io[`FLAP${n}_RET`]) { S_.st = "idle"; flapQ[f.id] = Q.filter((q) => q !== S_.part); }
    }
  }
  function plcScan() {
    io.START = t >= 0.4 && t < 0.6;
    io.RESET = P.resetAt !== null && t >= P.resetAt && t < P.resetAt + 0.2;
    if ((RB.A.err || RB.B.err) && !P.stop) P.stop = `robot error`;
    if (!io.MOTOR_OK && !P.stop) P.stop = "motor protection breaker -QA0 tripped";
    if (!io.LC_CLEAR && !P.stop && P.M === "S2") { P.stop = "light curtain at tray B broken"; P.soft = true; }
    if (P.stop && P.M === "S2") { hold = P.soft ? null : P.stop; }
    runSM(); flapsScan();
    io.R_ERROR = !!(RB.A.err || RB.B.err);
    if (!P.done && PRT.every((p) => ["tray", "bin", "over"].includes(p.state))) P.done = true;
  }

  // ------------------------------------------------------------ physics
  function valvesTick() {
    pn.pSup += ((io.Y_AIR ? 1 : 0) - pn.pSup) * Math.min(1, DT / (io.Y_AIR ? 0.15 : 0.04));
    const ok = pn.pSup > 0.68; if (ok !== io.AIR_OK) { io.AIR_OK = ok; log(`AIR_OK ${ok ? "on" : "off"}`); }
    for (const v of VALVES) {
      const c14 = v.coils.c14 ? io[v.coils.c14] : false, c12 = v.coils.c12 ? io[v.coils.c12] : false;
      let want = pn.spool[v.id];
      if (v.type === "S") want = c14 ? "b" : "a"; else want = c14 && !c12 ? "b" : c12 && !c14 ? "a" : want;
      if (want !== pn.spool[v.id]) { pn.pend[v.id] ??= t + 0.010; if (t >= pn.pend[v.id]) { pn.spool[v.id] = want; delete pn.pend[v.id]; } } else delete pn.pend[v.id];
      const sp = pn.spool[v.id];
      for (const port of ["4", "2"]) {
        const k = v[`out${port}`]; if (!k) continue;
        pn.toP[k] = port === "4" ? sp === "b" : sp === "a";
        pn.p[k] += ((pn.toP[k] ? pn.pSup : 0) - pn.p[k]) * Math.min(1, DT / (pn.toP[k] ? 0.012 : 0.04));
      }
    }
  }
  const drive = (act) => { const v = VALVES.find((x) => x.act === act), e = ["gA", "gB"].includes(act) ? "2" : "4"; const pe = pn.p[v[`out${e}`]] ?? 0, pr = pn.p[v[`out${e === "4" ? "2" : "4"}`]] ?? 0; return pe - pr > 0.25 ? 1 : pr - pe > 0.25 ? -1 : 0; };
  function actuatorsTick() {
    for (const [k, a] of Object.entries(ACTUATORS)) {
      const d = drive(k); if (!d) continue;
      if (F.flapJam === k) continue;
      let lim = 1; if (d > 0 && (k === "gA" || k === "gB") && (RB[k[1]].held || partAtJaws(RB[k[1]]))) lim = 0.6;
      const rate = DT / a.t[d > 0 ? 0 : 1] * Math.sqrt(Math.max(0.05, pn.pSup));
      A[k] = d > 0 ? Math.min(lim, A[k] + rate) : Math.max(0, A[k] - rate);
    }
    for (const n of ["1", "2"]) { io[`FLAP${n}_RET`] = A[`flap${n}`] < 0.03; io[`FLAP${n}_EXT`] = A[`flap${n}`] > 0.97; }
    for (const id of ["A", "B"]) {
      const r = RB[id], g = `g${id}`;
      io[`G${id}_IS_OPEN`] = A[g] < 0.03; io[`G${id}_PART`] = A[g] > 0.55 && !!r.held;
      if (A[g] >= 0.6 - 1e-9 && !r.held) { const p = partAtJaws(r); if (p) { p.state = "held"; p.by = id; r.held = p; queue[id] = queue[id].filter((q) => q !== p); const c = tcp(r); p.gripErr = Math.hypot(c[0] - xOf(p), c[1] - p.y); log(`robot ${id}: part ${p.id + 1} gripped on the moving belt (${(p.gripErr * 1000).toFixed(1)} mm off centre)`); } }
      if (A[g] < 0.45 && r.held) { const p = r.held; r.held = null; const c = tcp(r); p.state = "tray"; p.dest = id; p.pose = [c[0], c[1], TRAYS[id].z, p.yaw]; counts[id]++; }
    }
  }
  function partAtJaws(r) { const c = tcp(r); return PRT.find((p) => p.state === "belt" && Math.hypot(c[0] - xOf(p), c[1] - p.y) < 0.006 && Math.abs(c[2] - r.R.tool.grip - BELT.top) < 0.005); }
  function beltTick() {
    if (F.motorTrip && t >= F.motorTrip && io.MOTOR_OK) { io.MOTOR_OK = false; log("motor protection breaker -QA0 trips: MOTOR_OK off", "fault"); }
    const on = io.Y_MOTOR && io.MOTOR_OK && io.ESTOP_OK; io.MOTOR_RUN = on;
    const vt = on ? belt.target : 0; belt.v += Math.sign(vt - belt.v) * Math.min(Math.abs(vt - belt.v), DT * belt.target / (on ? BELT.ramp : 0.25));
    belt.s += belt.v * DT;
  }
  function partsTick() {
    for (const p of PRT) {
      const prev = PRT[p.id - 1];                                       // upstream keeps at least 190 mm between parts (a kick needs ~175 mm)
      if (p.state === "wait" && t >= p.tSpawn && belt.v > 0.01 && !P.stop && (!prev || prev.state !== "wait" && (prev.state !== "belt" || xOf(prev) - BELT.entry >= 0.19))) { p.state = "belt"; p.sEntry = belt.s; log(`part ${p.id + 1} arrives on the belt`); }
      if (p.state === "belt") {
        const x = xOf(p); p.pose = [x, p.y, BELT.top, p.yaw + 0.0];
        if (!p.seen && x >= CAMERA.x) {
          p.seen = true; io.CAM_TRIG = true; P.camOff = t + 0.05; io.CAM_OK = !p.ng; io.CAM_NG = p.ng; P.flash = t + 0.08;
          log(`camera -BF1: part ${p.id + 1} ${TYPES[p.type].label}${p.ng ? ", defect: NG" : ", OK"} at y ${(p.y * 1000).toFixed(0)} mm`, p.ng ? "fault" : "");
          const reject = p.ng && !opts.perturb;                          // --perturb: the defect verdict is ignored
          if (reject) flapQ.flap2.push(p); else if (p.type === "pom") flapQ.flap1.push(p); else queue[p.type === "brass" ? "A" : "B"].push(p);
        }
        // kicker flaps: an extended arm sweeps the part off the belt into its bin
        for (const f of FLAPS) {
          const a = flapPose(f, A[f.id]).a, dx = x - f.hinge[0], dy = p.y - f.hinge[1], r = Math.hypot(dx, dy), ang = Math.atan2(dy, dx);
          if (r < f.armL + 0.012 && dx > -0.01 && Math.abs(a) > 0.2 && ang >= a - 0.08 && ang <= 0.05) { p.state = "kick"; p.flap = f; p.t0 = t; p.r0 = Math.max(r, 0.10); p.dest = f.to; log(`${f.id}: part ${p.id + 1} kicked into ${f.to === "pom" ? "bin C" : "the reject bin"}`, f.to === "ng" ? "fault" : ""); break; }
        }
        if (p.state === "belt" && x >= BELT.x1) { p.state = "fall"; p.t0 = t; p.dest = "over"; io.PART_END = true; P.endOff = t + 0.1; log(`part ${p.id + 1} reaches the belt end: overflow box`, "fault"); }
      } else if (p.state === "kick") {
        const f = p.flap, u = Math.min(1, (t - p.t0) / 0.5), a = flapPose(f, A[f.id]).a, rr = p.r0 + 0.10 * u, bin = BINS[f.to];
        if (u < 0.5) p.pose = [f.hinge[0] + rr * Math.cos(a), f.hinge[1] + rr * Math.sin(a), BELT.top, p.yaw];
        else { const k = (u - 0.5) * 2; p.pose = [lerp(p.pose[0], bin[0], k * 0.3), lerp(p.pose[1], bin[1], k * 0.3), lerp(BELT.top, 0.0 - 0.09 + 0.012 * counts[f.to], k * k), p.yaw]; }
        if (u >= 1) { p.state = "bin"; counts[f.to]++; p.pose = [bin[0] + (rnd() - 0.5) * 0.08, bin[1] + (rnd() - 0.5) * 0.1, -0.09 + 0.004 * counts[f.to], p.yaw]; }
      } else if (p.state === "fall") {
        const u = Math.min(1, (t - p.t0) / 0.4); p.pose = [BELT.x1 + 0.08 * u, p.y, BELT.top - 0.12 * u * u, p.yaw];
        if (u >= 1) { p.state = "over"; counts.over++; p.pose = [BINS.over[0] + (rnd() - 0.5) * 0.06, BINS.over[1] + (rnd() - 0.5) * 0.08, BELT.top - 0.16 + 0.006 * counts.over, p.yaw]; }
      } else if (p.state === "held") { const c = tcp(RB[p.by]); p.pose = [c[0], c[1], c[2] - RB[p.by].R.tool.grip, p.yaw]; }
    }
    if (P.camOff && t >= P.camOff) { io.CAM_TRIG = false; P.camOff = 0; }
    if (P.endOff && t >= P.endOff) { io.PART_END = false; P.endOff = 0; }
  }
  function robotsTick() {
    if (F.curtain && !P.lcDone && t >= F.curtain) { P.lcDone = true; io.LC_CLEAR = false; P.lcAt = t; log("operator reaches into tray B: LC_CLEAR off", "fault"); }
    if (P.lcAt !== undefined && !io.LC_CLEAR && t > P.lcAt + 1.5) { io.LC_CLEAR = true; P.resetAt = t + 0.8; log("hand out of the light curtain: waiting for RESET"); }
    for (const r of Object.values(RB)) {
      const stop = io.R_HOLD && (P.soft || !io.LC_CLEAR);                    // light curtain: protective stop; other faults: robots finish the move and go home
      r.rate = stop ? Math.max(0, r.rate - DT / 0.06) : Math.min(1, r.rate + DT / 0.12);
      if (io.R_HOLD && !P.soft && r.at === "pick" && !r.held) r.abort = true;
      if (r.segs.length || r.lin) r.tm += DT * r.rate;
      if (!r.prog && !r.started && io.R_RUN) { r.started = true; r.prog = program(r); }
      if (r.prog && r.rate > 0.5) { const s = r.prog.next(); if (s.done) r.prog = null; }
    }
  }
  function lineState(k) {
    if (k === "T00") return "air";
    if (k === "T01") return pn.pSup > 0.05 ? (io.Y_AIR ? "air" : "exh") : "vent";
    if (pn.toP[k]) return pn.pSup > 0.1 ? "air" : "vent";
    return pn.p[k] > 0.08 ? "exh" : "vent";
  }
  const r5 = (a) => a.map((v) => +v.toFixed(4));
  function record() {
    frames.push({
      t: +t.toFixed(3), step: STEP_INDEX[P.M] ?? 0, plc: P.M, qA: qAt(RB.A, RB.A.tm), qB: qAt(RB.B, RB.B.tm), lineA: RB.A.line, lineB: RB.B.line, dispA: RB.A.disp, dispB: RB.B.disp,
      act: { ...A }, pSup: pn.pSup, spool: { ...pn.spool }, lines: TUBES.map(lineState).join(","), io: IO_NAMES.map((n) => (io[n] ? 1 : 0)).join(""),
      PR: PRT.map((p) => r5(p.pose)), st: PRT.map((p) => CODE[p.state]).join(""), belt: +belt.s.toFixed(5), v: +belt.v.toFixed(4), flash: t < (P.flash || 0),
      counts: { ...counts }, hold, err: RB.A.err?.code || RB.B.err?.code || 0, heldA: !!RB.A.held, heldB: !!RB.B.held,
    });
  }
  let nextFrame = 0, endAt = null, lastSig = "", lastProgress = 0;
  for (let n = 0; n < 400000; n++) {
    plcScan(); robotsTick(); valvesTick(); actuatorsTick(); beltTick(); partsTick();
    if (t >= nextFrame - 1e-9) { record(); nextFrame += FRAME_DT; }
    const sig = `${P.M}|${RB.A.line}|${RB.B.line}|${Math.floor(belt.s * 20)}|${PRT.map((p) => CODE[p.state]).join("")}`;
    if (sig !== lastSig) { lastSig = sig; lastProgress = t; }
    if (endAt === null) {
      if (P.batchDone) endAt = t + 1.5;
      else if (P.M === "S3" && !P.soft && t - lastProgress > 2.5) endAt = t + 0.5;
      else if (t - lastProgress > 8 && t > 3) { endAt = t + 0.3; if (!hold) { hold = "sequence waiting"; log(`PLC: ${hold}`, "fault"); } }
    }
    if (endAt !== null && t >= endAt) break;
    t += DT;
  }
  return { frames, events, meta: {
    id: run.id, label: run.label, explain: run.explain, duration: +t.toFixed(3), completed: !!P.batchDone, hold, robotError: RB.A.err || RB.B.err, counts: { ...counts },
    parts: PRT.map((p) => ({ id: p.id, type: p.type, ng: p.ng, state: p.state, dest: p.dest, gripErr: p.gripErr ?? null })),
  } };
}
