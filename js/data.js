// Static content of the conveyor + vision sorting cell: valves, actuators, tubes, I/O, steps, robot programs, runs, part info, quiz.

// Valve types: S = 5/2 single solenoid spring return, D = 5/2 bistable.
export const VALVES = [
  { id: "qm1", tag: "-QM1", mf: "A", type: "S", coils: { c14: "Y_FLAP1" }, out4: "T02", out2: "T03", act: "flap1", desc: "diverter flap 1 (POM rings to bin C): 14 = swing across the belt, spring = back along the edge" },
  { id: "qm2", tag: "-QM2", mf: "A", type: "S", coils: { c14: "Y_FLAP2" }, out4: "T04", out2: "T05", act: "flap2", desc: "diverter flap 2 (rejects to the reject bin): 14 = swing across the belt" },
  { id: "qm3", tag: "-QM3", mf: "A", type: "D", coils: { c12: "GA_CLOSE", c14: "GA_OPEN" }, out2: "T06", out4: "T07", act: "gA", desc: "robot A gripper: 12 = close, 14 = open (robot A outputs)" },
  { id: "qm4", tag: "-QM4", mf: "A", type: "D", coils: { c12: "GB_CLOSE", c14: "GB_OPEN" }, out2: "T08", out4: "T09", act: "gB", desc: "robot B gripper: 12 = close, 14 = open (robot B outputs)" },
];
export const ACTUATORS = {
  flap1: { tag: "-MM1", title: "Flap 1: ISO 15552 Ø32 × 50 on a rear pivot, clevis", stroke: 0.05, t: [0.18, 0.18], sensors: { ret: "FLAP1_RET", ext: "FLAP1_EXT" } },
  flap2: { tag: "-MM2", title: "Flap 2: ISO 15552 Ø32 × 50 on a rear pivot, clevis", stroke: 0.05, t: [0.18, 0.18], sensors: { ret: "FLAP2_RET", ext: "FLAP2_EXT" } },
  gA: { tag: "-MM3", title: "Robot A gripper: parallel gripper bore 20, V fingers", stroke: 0.006, t: [0.05, 0.05], sensors: { part: "GA_PART", ret: "GA_IS_OPEN" } },
  gB: { tag: "-MM4", title: "Robot B gripper: parallel gripper bore 20, V fingers", stroke: 0.006, t: [0.05, 0.05], sensors: { part: "GB_PART", ret: "GB_IS_OPEN" } },
};
export const TUBES = ["T00", "T01", ...VALVES.flatMap((v) => [v.out4, v.out2].filter(Boolean))];
export const SUPPLY_INFO = { T00: "T00 supply: shop air (ISO 6150 coupling) -> FRL -> -QM0 soft-start / dump valve", T01: "T01 supply: -QM0 -> valve manifold (6 stations, 2 blanks)" };

// ---------------------------------------------------------------- I/O
export const PLC_IO = [
  ["MOTOR_OK", "DI0"], ["MOTOR_RUN", "DI1"], ["PART_IN", "DI2"], ["PART_END", "DI3"], ["FLAP1_RET", "DI4"], ["FLAP1_EXT", "DI5"], ["FLAP2_RET", "DI6"], ["FLAP2_EXT", "DI7"],
  ["CAM_OK", "DI8"], ["CAM_NG", "DI9"], ["LC_CLEAR", "DI10"], ["ESTOP_OK", "DI11"], ["AIR_OK", "DI12"], ["START", "DI13"], ["RESET", "DI14"], ["R_ERROR", "DI15"],
  ["Y_MOTOR", "DO0"], ["Y_FLAP1", "DO1"], ["Y_FLAP2", "DO2"], ["CAM_TRIG", "DO3"], ["Y_AIR", "DO4"], ["H_GREEN", "DO5"], ["H_AMBER", "DO6"], ["H_RED", "DO7"], ["R_RUN", "DO8"], ["R_HOLD", "DO9"],
];
export const ROBOT_IO = [
  ["GA_PART", "A In 8"], ["GA_IS_OPEN", "A In 9"], ["A_READY", "A Out 0"], ["GA_CLOSE", "A Out 8"], ["GA_OPEN", "A Out 9"],
  ["GB_PART", "B In 8"], ["GB_IS_OPEN", "B In 9"], ["B_READY", "B Out 0"], ["GB_CLOSE", "B Out 8"], ["GB_OPEN", "B Out 9"],
];
export const IO_NAMES = [...PLC_IO.map((r) => r[0]), ...ROBOT_IO.map((r) => r[0])];
export const IO_INFO = {
  MOTOR_OK: "-QA0 motor protection breaker not tripped", MOTOR_RUN: "-QA1 contactor aux: belt motor running", PART_IN: "-BG1 light barrier at the belt entry",
  PART_END: "-BG2 light barrier at the belt end: a part goes into the overflow box", CAM_OK: "-BF1 last part: known type, no defect", CAM_NG: "-BF1 last part: defect found",
  LC_CLEAR: "-BF2 light curtain at tray B clear", R_HOLD: "PLC -> both robots: protective hold (belt stopped)",
};
export const ENCODER = "-BG3 incremental encoder on the tail pulley: belt position for the camera, the flaps and conveyor tracking in both robots";

// ---------------------------------------------------------------- steps (belt state = the timeline)
export const STEPS = [
  "S0 init: air on, start both robot programs",
  "S1 belt motor on (contactor -QA1)",
  "S2 running: parts arrive, camera, conveyor tracking, flaps",
  "S3 belt stopped by a fault",
  "S4 batch complete, belt off",
];
export const STEP_INDEX = Object.fromEntries(STEPS.map((s, i) => [s.split(" ")[0], i]));
export const PLC_SEQ = [
  ["S0", "set Y_AIR H_AMBER", "AIR_OK & START", "then R_RUN"],
  ["S1", "set Y_MOTOR", "MOTOR_RUN & MOTOR_OK", "ramp 0.4 s"],
  ["S2", "camera trigger by encoder, flaps by encoder position", "", "robots track with the same encoder"],
  ["flap", "Y_FLAPn on 60 mm before the part reaches the arm, off when it is past", "FLAPn_EXT within 0.4 s", "no EXT -> belt stop (red)"],
  ["S3", "reset Y_MOTOR, set R_HOLD", "fault cleared & RESET", "motor trip, flap jam, light curtain"],
  ["count", "PART_END counts parts the robots missed (overflow box)", "", ""],
];

// ---------------------------------------------------------------- robot programs (SPEL+ with Epson conveyor tracking, illustrative)
const prog = (id, type, tag) => [
  ["fn", `Function main             ' robot ${id}: ${type} from the belt`],
  ["motor", "  Motor On : Power High : Speed 80 : Accel 80, 80"],
  ["open0", `  On G${id}_OPEN : n = 0`],
  ["do", "  Do"],
  ["wque", `    Wait Cnv_QueLen(${id === "A" ? 1 : 2}, CNV_QUELEN_PICKUPAREA) > 0   ' a ${type} part in my window`],
  ["get", `    P_pick = Cnv_QueGet(${id === "A" ? 1 : 2})                          ' tracked with the encoder`],
  ["jump", "    Jump P_pick LimZ Z_SAFE                  ' moves with the belt"],
  ["grip", `    Off G${id}_OPEN : On G${id}_CLOSE : Wait Sw(G${id}_PART), 0.3 : If TW Then Error ${tag}`],
  ["rem", `    Cnv_QueRemove ${id === "A" ? 1 : 2}`],
  ["jtray", "    Jump P_tray(n) LimZ Z_SAFE"],
  ["rel", `    Off G${id}_CLOSE : On G${id}_OPEN : Wait Sw(G${id}_IS_OPEN), 0.3`],
  ["inc", "    n = n + 1"],
  ["loop", "  Loop"],
  ["fend", "Fend"],
];
export const PROGRAM_A = prog("A", "brass bushings", 8101);
export const PROGRAM_B = prog("B", "aluminium caps", 8201);
export const LNA = Object.fromEntries(PROGRAM_A.map(([k], i) => [k, i]));
export const LNB = Object.fromEntries(PROGRAM_B.map(([k], i) => [k, i]));

// ---------------------------------------------------------------- runs
export const RUNS = [
  { id: "normal", label: "Normal run", fault: null,
    explain: "Normal run: 20 mixed parts arrive on the belt. The camera classifies each one; robot A tracks and picks the brass bushings, robot B the aluminium caps, flap 1 sends the black POM rings into bin C and flap 2 sends the parts with a defect into the reject bin." },
  { id: "overload", label: "Brass batch too fast: robot A misses parts", fault: { speed: 0.17, rate: 0.32, stream: ["brass", "brass", "brass", "alu", "brass", "brass", "brass", "brass", "pom", "alu", "brass", "brass", "brass", "alu", "brass", "brass"] },
    explain: "The upstream machine sends a batch of mostly brass bushings three times faster than normal and the belt runs at 170 mm/s. Robot A needs about 2 s per pick and cannot take them all; the parts it misses ride to the end of the belt, PART_END counts them into the overflow box. One POM ring rides on as well: the next part is too close behind it, so the PLC does not fire the kicker (it would throw both into bin C). Nothing ends up in a wrong tray or bin." },
  { id: "flapjam", label: "Reject flap jammed", fault: { flapJam: "flap2" },
    explain: "Flap 2 does not move although -QM2 switches. FLAP2_EXT does not come within 0.4 s: the PLC stops the belt (red lamp) before the rejected part can go further. Fail-safe: the defective part never reaches a good tray." },
  { id: "motor", label: "Belt motor trips", fault: { motorTrip: 30 },
    explain: "After 30 s the motor protection breaker -QA0 trips. MOTOR_OK drops, the belt coasts to a stop, the PLC sets R_HOLD: the robots stop tracking and go home, the red lamp asks for maintenance." },
  { id: "curtain", label: "Light curtain broken at tray B", fault: { curtain: 24 },
    explain: "At 24 s the operator reaches into tray B. LC_CLEAR drops: the PLC stops the belt and holds both robots, so no part is missed. When the hand is out and RESET is pressed, belt and robots continue." },
];

// ---------------------------------------------------------------- component info (Part tab)
export const PARTS = {
  robotA: ["-MR1", "Epson T3-401S, robot A", "Conveyor tracking: picks brass bushings from the moving belt into tray A. Gripper valve -QM3 on robot A outputs."],
  robotB: ["-MR2", "Epson T3-401S, robot B", "Picks aluminium caps into tray B. Gripper valve -QM4 on robot B outputs."],
  riserA: ["", "Robot A pedestal, 200 mm", ""], riserB: ["", "Robot B pedestal, 200 mm", ""],
  cam: ["-BF1", "Smart camera VC1 over the belt", "Triggered by the encoder; classifies brass / aluminium / POM, finds defects and measures the position on the belt for the robots."], camBr: ["", "Adjustable camera bracket", ""], camPost: ["", "Camera post, slot-8 40 × 40", ""],
  belt: ["-WC1", "Belt conveyor 1.56 m, belt 160 mm", "Procedural belt on two slot-8 40 × 80 side frames."], motor: ["-MA1", "Gearmotor 0.25 kW (procedural)", "Switched by contactor -QA1, protected by MPCB -QA0."],
  encoder: ["-BG3", "Incremental encoder on the tail pulley (procedural)", "One belt position for camera, flaps and both robots."],
  flap1: ["-MM1", "Diverter flap 1, ISO 15552 Ø32 × 50 on a rear pivot", "The cylinder swings about its rear pivot; the ISO 8140 rod clevis turns the arm across the belt."], flap2: ["-MM2", "Diverter flap 2", "Rejects."],
  arm1: ["", "Flap arm 1", ""], arm2: ["", "Flap arm 2", ""], binC: ["-WB3", "Bin C: POM rings (FabKit M1 tote)", ""], tote: ["-WB3", "Bin C: POM rings (FabKit M1 tote)", ""], bin_r: ["-WB2", "Reject bin (FabKit M1)", ""], over: ["-WB4", "Overflow box", "Parts the robots missed."],
  trayA: ["-WB1", "Tray A, 3 × 4 nests", ""], trayB: ["-WB2", "Tray B, 3 × 4 nests", ""], gA: ["-MM3", "Robot A gripper, parallel, bore 20", ""], gB: ["-MM4", "Robot B gripper, parallel, bore 20", ""],
  lcTX: ["-BF2", "Safety light curtain type 4, emitter", "Guards tray B from the back."], lcRX: ["-BF2", "Safety light curtain type 4, receiver", ""],
  mv: ["-QM0A", "Valve manifold ISO 15407-1, 6 stations", "4 valves + 2 blanking plates."], frl: ["-AZ1", "Air service unit G1/4 with ISO 6150 coupling", ""], dv: ["-QM0", "Soft-start / dump valve (FabKit M1)", ""],
  cab: ["+UC1", "Floor-standing cabinet 600 × 1000 × 350", "Main isolator -QB1, MCB 3P -FC1, MPCB -QA0, contactor -QA1, PSU -TB2, PLC -KF1."],
  plc: ["-KF1", "Compact PLC 16 DI / 16 DO + 8 DI", ""], isolator: ["-QB1", "Main switch 3P 25 A", ""], mcb: ["-FC1", "MCB 3P C16", ""], mpcb: ["-QA0", "Motor protection breaker 1-1.6 A", "Belt motor; aux contact MOTOR_OK."],
  contactor: ["-QA1", "Contactor 9 A, 24 V DC coil", "Switches the belt motor; aux contact MOTOR_RUN."], psu: ["-TB2", "24 V DC power supply, 3-phase, 10 A", ""],
  stack: ["-PF1", "Stack light (FabKit M1)", ""], estop: ["-SF1", "E-stop (FabKit M1)", ""], buttons: ["-SF2", "START / RESET (FabKit M1)", ""],
  part: ["", "Part on the belt", "Brass bushing, aluminium cap or black POM ring, Ø32 × 16; a red mark is a defect the camera finds."],
};

// ---------------------------------------------------------------- quiz
export const QUIZ = [
  { q: "Which device tells the robots where a part lies on the belt?", answer: ["cam"], hint: "It looks down at the belt.", explain: "The smart camera -BF1 measures each part; with the encoder position the robots' conveyor queues know where it is at any moment." },
  { q: "Which cylinder sends rejected parts into the reject bin?", answer: ["flap2"], hint: "Near the belt end.", explain: "-MM2 swings flap 2 across the belt; it sits on a rear pivot and drives the arm through an ISO 8140 rod clevis." },
  { q: "Which device switches the belt motor?", answer: ["contactor"], hint: "In the cabinet, 24 V DC coil.", explain: "Contactor -QA1; the MPCB -QA0 protects the motor and reports MOTOR_OK." },
  { q: "Which robot picks the aluminium caps?", answer: ["robotB"], hint: "The one downstream.", explain: "Robot B (-MR2); robot A, upstream, takes the brass bushings." },
  { q: "Which safety device stops the belt when the operator reaches into tray B?", answer: ["lcTX", "lcRX"], hint: "Two yellow posts.", explain: "The light curtain -BF2: the PLC stops the belt and holds both robots until RESET." },
];
