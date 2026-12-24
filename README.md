# Conveyor sorting cell — two Epson T3 robots, conveyor tracking, vision and pneumatic kickers

[![CI](https://github.com/sergiudanstan/conveyor-sort-cell/actions/workflows/ci.yml/badge.svg)](https://github.com/sergiudanstan/conveyor-sort-cell/actions/workflows/ci.yml)
[![CodeQL](https://github.com/sergiudanstan/conveyor-sort-cell/actions/workflows/codeql.yml/badge.svg)](https://github.com/sergiudanstan/conveyor-sort-cell/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/sergiudanstan/conveyor-sort-cell/badge)](https://scorecard.dev/viewer/?uri=github.com/sergiudanstan/conveyor-sort-cell)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)


Interactive browser demo of a sorting cell on a 1.6 × 0.8 m table: mixed parts (brass bushings, aluminium caps, black POM rings, some
with a defect) arrive on a **belt conveyor**; a **smart camera** classifies each one and measures its position; two pneumatic
**kicker flaps** (ISO 15552 Ø32 × 50 on a rear pivot with an ISO 8140 rod clevis) send the POM rings and the rejects into their bins;
two **Epson T3-401S** robots pick the brass bushings and the aluminium caps **from the moving belt** (conveyor tracking with the belt
encoder) into their trays. Air and electrical views, live ISO 1219 diagram, P&ID, PLC / robot I/O, two SPEL+ listings with Epson
conveyor-tracking commands, Sort tab, quiz, run log and five runs with faults.

**[Launch the conveyor sorting demo](https://sergiudanstan.github.io/conveyor-sort-cell/)** · [Releases](https://github.com/sergiudanstan/conveyor-sort-cell/releases)

> Educational browser simulation. The virtual machine vision, robot tracking, pneumatic/electrical drawings and PLC examples are model demonstrations, not physical commissioning or safety specifications.

## Sorting workflow

```mermaid
flowchart LR
  A[Mixed parts infeed] --> B[Simulated vision classification]
  B --> C[Brass robot tray]
  B --> D[Aluminium robot tray]
  B --> E[POM bin]
  B --> F[Rejects]
  B --> G[Overflow]
```

## Quick start

Locally: open `Open demo.command` (macOS), or run `python3 -m http.server 8799 --bind 127.0.0.1` in this folder and visit
http://127.0.0.1:8799/. Tests: `npm ci --ignore-scripts && npm test && npm run test:smoke` (see CONTRIBUTING.md).

## The cell

1. **Belt conveyor**: 1.56 m, 160 mm belt on two slot-8 40 × 80 side frames, gearmotor switched by a contactor and protected by a
   motor protection breaker in a floor-standing cabinet; an encoder on the tail pulley gives one belt position to the camera, the
   flaps and both robots. The upstream line keeps at least 190 mm between parts.
2. **Smart camera** (FabKit VC1) right after the entry: type, defect and position of every part; the data go into the robots'
   conveyor queues and the PLC's flap queues.
3. **Kicker flaps**: an arm hinged at the belt edge swings 85° across the belt and throws the part into a chute: flap 1 for the
   POM rings (bin C), flap 2 for the rejects. The PLC does not fire a kicker if another part is inside its sweep (it would throw both),
   and stops the belt if a flap does not reach its end position within 0.4 s.
4. **Two T3s behind the belt**: robot A (brass) and robot B (aluminium) each pick inside their window: they predict where the part will
   be when the jump lands, follow the belt while the jaws close (parallel gripper bore 20, V fingers, 100 mm extension) and place into a
   3 × 4 tray on their outer side. Paths are planned offline against the station and against the other robot (`tools/plan_paths.mjs`).
5. **Overflow box** at the belt end for parts the robots could not reach; **light curtain** guarding tray B; E-stop, dump valve.

## Runs

Normal (20 parts) · brass batch too fast: robot A misses parts into the overflow box · reject flap jammed: belt stopped, the defective
part stays on the belt · belt motor trips: belt stops, robots abort their picks · light curtain broken at tray B: belt and robots hold,
continue after RESET without missing a part.

## Files

- `js/sim.js` — simulator: belt and encoder, parts, camera, conveyor queues, two T3 programs (intercept, track, place), kicker flaps,
  PLC belt states and watchdogs, generic valve and cylinder model. `js/data.js` — valves, actuators, I/O, steps, programs, runs, part info, quiz.
- `js/kin.js`, `js/layout.js` (incl. the flap four-bar), `js/routes.js` (generated) — kinematics, layout, planned paths.
- `js/clearance.js` — coarse clearance model (robots vs station, robot vs robot). `js/iso.js` — ISO 1219 diagram and P&ID.
- `tools/fetch_components.mjs` downloads the FabKit catalogue parts; `tools/build_station.mjs` builds `assets/station.glb` and
  `assets/ports.json`; `tools/plan_paths.mjs` writes `js/routes.js`.
- `tests/run.mjs` — 34 checks (reach, joint limits, clearance ≥ 10 mm incl. robot vs robot, fail-safe sorting, tracking accuracy
  under 2 mm, every fault run); `--perturb` ignores the camera's defect verdict and must fail. `tests/smoke.mjs` — headless Chrome test.

## FabKit catalogue parts used

| Part | Size | Standard | Source |
|---|---|---|---|
| Smart camera | VC1 | IEC 61131-2 I/O | [catalogue](https://fabkit.dev/component.html?id=smart_camera&v=VC1) |
| Adjustable camera bracket | S | Catalogue (generic) | [catalogue](https://fabkit.dev/component.html?id=camera_bracket_v2&v=S) |
| Pneumatic parallel gripper | 20 | Catalogue pattern | [catalogue](https://fabkit.dev/component.html?id=parallel_gripper_v2&v=20) |
| Gripper finger | 20-v_groove | Custom tooling | [catalogue](https://fabkit.dev/component.html?id=gripper_finger_v2&v=20-v_groove) |
| ISO 15552 cylinder | 32_S50 | ISO 15552 | [catalogue](https://fabkit.dev/component.html?id=cylinder_iso15552&v=32_S50) |
| Rod clevis ISO 8140 | M10x1.25 | ISO 8140 | [catalogue](https://fabkit.dev/component.html?id=rod_clevis_iso8140_v2&v=M10x1.25) |
| ISO 15407 5/2 valve | 18-S | ISO 15407-1 | [catalogue](https://fabkit.dev/component.html?id=valve_52_iso15407_v2&v=18-S) |
| ISO 15407 5/2 valve | 18-D | ISO 15407-1 | [catalogue](https://fabkit.dev/component.html?id=valve_52_iso15407_v2&v=18-D) |
| ISO 15407 valve manifold | 18_S6 | ISO 15407-1 | [catalogue](https://fabkit.dev/component.html?id=valve_manifold_iso15407_v2&v=18_S6) |
| ISO 15407 blanking plate | 18 | ISO 15407-1 | [catalogue](https://fabkit.dev/component.html?id=valve_blank_plate_v2&v=18) |
| Flow control valve, elbow | G1-8-6 | ISO 228-1 | [catalogue](https://fabkit.dev/component.html?id=flow_control_elbow_v2&v=G1-8-6) |
| Exhaust silencer | G1-8 | ISO 228-1 | [catalogue](https://fabkit.dev/component.html?id=silencer_v2&v=G1-8) |
| FRL unit | G1-4 | ISO 228-1 | [catalogue](https://fabkit.dev/component.html?id=frl_unit_v2&v=G1-4) |
| Quick-coupling plug ISO 6150 B | G1-4 | ISO 6150 B | [catalogue](https://fabkit.dev/component.html?id=quick_plug_iso6150_v2&v=G1-4) |
| Safety light curtain Type 4 | TX-450 | IEC 61496 | [catalogue](https://fabkit.dev/component.html?id=safety_light_curtain_v2&v=TX-450) |
| Safety light curtain Type 4 | RX-450 | IEC 61496 | [catalogue](https://fabkit.dev/component.html?id=safety_light_curtain_v2&v=RX-450) |
| Slot-8 aluminium profile | 40x80_L1000 | Slot 8 series (industry) | [catalogue](https://fabkit.dev/component.html?id=profile_slot8_v2&v=40x80_L1000) |
| Slot-8 aluminium profile | 40x40_L1000 | Slot 8 series (industry) | [catalogue](https://fabkit.dev/component.html?id=profile_slot8_v2&v=40x40_L1000) |
| Floor-standing control cabinet | 600x1000x350 | IEC 62208 | [catalogue](https://fabkit.dev/component.html?id=control_cabinet_v2&v=600x1000x350) |
| Main switch-disconnector 3P 25 A | 3P-25A | IEC 60947-3 | [catalogue](https://fabkit.dev/component.html?id=main_isolator_v2&v=3P-25A) |
| Miniature circuit breaker 3P | C16 | IEC 60898-1 | [catalogue](https://fabkit.dev/component.html?id=mcb_3p_v2&v=C16) |
| Motor protection circuit breaker | 1-1.6A | IEC 60947-2 | [catalogue](https://fabkit.dev/component.html?id=mpcb_v2&v=1-1.6A) |
| Motor contactor | 9A-24VDC | IEC 60947-4-1 | [catalogue](https://fabkit.dev/component.html?id=contactor_v2&v=9A-24VDC) |
| 24 V DC power supply, 3-phase | 10A | IEC 61204-7 | [catalogue](https://fabkit.dev/component.html?id=psu_24v_3ph_v2&v=10A) |
| Compact PLC | 16DI-16DO-8DI | IEC 61131-2 | [catalogue](https://fabkit.dev/component.html?id=plc_compact_v2&v=16DI-16DO-8DI) |

From the FabKit M1 machine model: stack light, E-stop, START / RESET box, dump valve, bin C (tote) and reject bin.
Procedural (drawn in code): belt surface and rollers, gearmotor, encoder, flap arms and levers, chutes, overflow box, trays, parts.

## Credits and limits

FabKit M1 machine model and the catalogue parts above: © FabKit, https://fabkit.dev, CC BY 4.0, modified and assembled as described
(see THIRD_PARTY_NOTICES.md). Robot model: Epson T3-401S CAD, Seiko Epson retains all rights. Three.js (MIT). Code: MIT.
This is a teaching model, not a validated machine design: cycle times, the kicker dynamics, the conveyor-tracking timing, clearances
(coarse envelopes) and the safety concept need checking on real equipment and in Epson RC+ (conveyor tracking option).
