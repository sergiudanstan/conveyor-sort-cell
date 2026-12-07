// Tests of the conveyor + vision sorting cell simulation. Usage: node tests/run.mjs [--perturb]
// --perturb makes the cell ignore the camera's defect verdict; the fail-safe check must then fail (exit 1).
import { simulate, qTarget, targets } from "../js/sim.js";
import { withinLimits, tcpOf } from "../js/kin.js";
import { clearanceAt } from "../js/clearance.js";
import { ROBOTS } from "../js/layout.js";
import { IO_NAMES } from "../js/data.js";

const perturb = process.argv.includes("--perturb"), IOI = Object.fromEntries(IO_NAMES.map((n, i) => [n, i]));
let fails = 0, n = 0;
const ok = (cond, msg) => { n++; if (!cond) { fails++; console.log("FAIL", msg); } else console.log("ok  ", msg); };
const io = (f, name) => f.io[IOI[name]] === "1";

for (const id of ["A", "B"]) {
  const T = targets(id); let good = 0, total = 0;
  for (const [key, p] of Object.entries(T)) { total++; const q = qTarget(id, key), t = q && tcpOf(q, ROBOTS[id]); if (q && withinLimits(q, ROBOTS[id]) && Math.hypot(t[0] - p[0], t[1] - p[1]) < 1e-9 && Math.abs(t[2] - p[2]) < 1e-9) good++; }
  ok(good === total, `robot ${id}: IK/FK round trip and joint limits at all ${total} targets (pick window grid, 12 tray nests, home)`);
}
const ids = ["normal", "overload", "flapjam", "motor", "curtain"];
const runs = Object.fromEntries(ids.map((id) => [id, simulate(id, { perturb })]));
const DEST = { A: (p) => p.type === "brass" && !p.ng, B: (p) => p.type === "alu" && !p.ng, pom: (p) => p.type === "pom" && !p.ng, ng: (p) => p.ng };
for (const [id, r] of Object.entries(runs)) {
  ok(r.frames.every((f) => withinLimits(f.qA, ROBOTS.A, 1e-6) && withinLimits(f.qB, ROBOTS.B, 1e-6)), `${id}: every frame within both robots' joint limits`);
  let worst = { mm: Infinity };
  r.frames.forEach((f, i) => { if (i % 3) return; const c = clearanceAt(f.qA, f.qB, { heldA: f.heldA, heldB: f.heldB, workZone: (pr) => pr.low }); if (c.mm < worst.mm) worst = { ...c, t: f.t }; });
  ok(worst.mm >= 10, `${id}: minimum clearance ${worst.mm.toFixed(1)} mm >= 10 mm, robots vs station and robot vs robot (${worst.where}, t = ${worst.t})`);
  const wrong = r.meta.parts.filter((p) => p.dest && p.dest !== "over" && ["tray", "bin"].includes(p.state) && !DEST[p.dest](p));
  ok(!wrong.length, `${id}: fail-safe sorting, every part in a tray or bin belongs there${wrong.length ? ` (wrong: ${wrong.map((p) => `${p.id + 1} ${p.type}${p.ng ? " NG" : ""} -> ${p.dest}`).join(", ")})` : ""}`);
  ok(r.meta.parts.filter((p) => p.ng).every((p) => p.dest !== "A" && p.dest !== "B" && p.dest !== "pom"), `${id}: no part with a defect in a tray or bin C`);
  const grips = r.meta.parts.filter((p) => p.gripErr !== null);
  ok(grips.every((p) => p.gripErr < 0.002), `${id}: conveyor tracking, every part gripped within 2 mm of its centre (worst ${(Math.max(0, ...grips.map((p) => p.gripErr)) * 1000).toFixed(2)} mm, ${grips.length} picks)`);
}
const N = runs.normal.meta;
ok(N.completed && N.counts.A === 7 && N.counts.B === 6 && N.counts.pom === 5 && N.counts.ng === 2 && N.counts.over === 0, `normal: all 20 parts sorted (A ${N.counts.A}, B ${N.counts.B}, C ${N.counts.pom}, reject ${N.counts.ng}, overflow ${N.counts.over})`);
const O = runs.overload.meta;
const skipped = runs.overload.events.map((e) => e.text.match(/not fired - part \d+ too close to part (\d+)/)).filter(Boolean).map((m) => +m[1] - 1);
ok(O.counts.over > 0 && O.parts.filter((p) => p.dest === "over").every((p) => p.type === "brass" || skipped.includes(p.id)), `overload: ${O.counts.over} parts into the overflow box (brass parts robot A could not reach${skipped.length ? `, ${skipped.length} kick skipped because parts were too close` : ""})`);
const Fj = runs.flapjam;
const ngOnBelt = Fj.meta.parts.find((p) => p.ng);
ok(/flap 2 did not swing out/.test(Fj.meta.hold || "") && ngOnBelt.state === "belt" && Fj.frames.at(-1).v === 0, `flapjam: belt stopped (${Fj.meta.hold}), the defective part stays on the belt`);
const Mo = runs.motor, tTrip = Mo.events.find((e) => /trips/.test(e.text)).t;
ok(/motor protection/.test(Mo.meta.hold || "") && Mo.frames.at(-1).v === 0 && !Mo.events.some((e) => /gripped/.test(e.text) && e.t > tTrip + 0.3), "motor: belt stops after the MPCB trip, no pick afterwards");
const Cu = runs.curtain, tLc = Cu.events.find((e) => /LC_CLEAR off/.test(e.text)).t, still = Cu.frames.filter((f) => f.t > tLc + 0.6 && f.t < tLc + 1.4);
ok(still.length > 50 && still.every((f) => f.v === 0 && ["qA", "qB"].every((k) => f[k].every((v, j) => Math.abs(v - still[0][k][j]) < 1e-6))), "curtain: belt and both robots stand still while the light curtain is broken");
ok(Cu.meta.completed && Cu.meta.counts.over === 0 && Cu.meta.counts.A === 7 && Cu.meta.counts.B === 6, `curtain: resumes after RESET, nothing missed (A ${Cu.meta.counts.A}, B ${Cu.meta.counts.B}, overflow ${Cu.meta.counts.over})`);
const tB = runs.normal.frames.filter((f, i) => i && f.v > 0.05);
ok(tB.length > 1000 && runs.normal.frames.some((f) => io(f, "Y_FLAP1")) && runs.normal.frames.some((f) => io(f, "Y_FLAP2")), "normal: belt ran and both flaps fired (the checks above are not vacuous)");

console.log(`\n${n - fails}/${n} checks passed${perturb ? " (perturbed: defect verdict ignored)" : ""}`);
process.exit(fails ? 1 : 0);
