// Downloads the FabKit catalogue parts this cell uses (GLB + JSON spec) into assets/components/.
// FabKit parts are CC BY 4.0 (attribution: FabKit, https://fabkit.dev); the licence of every file is
// copied from the catalogue into assets/components/SOURCES.json.
// Usage: node tools/fetch_components.mjs
import { mkdirSync, writeFileSync, existsSync } from "node:fs";

const BASE = "https://fabkit.dev/";
export const PARTS = [
  ["smart_camera", "VC1"],                  // vision sensor over the belt -BF1
  ["camera_bracket_v2", "S"],
  ["parallel_gripper_v2", "20"],            // robot grippers
  ["gripper_finger_v2", "20-v_groove"],     // V-groove fingers for the discs
  ["cylinder_iso15552", "32_S50"],          // diverter flaps on a rear pivot -MM1 / -MM2
  ["rod_clevis_iso8140_v2", "M10x1.25"],
  ["valve_52_iso15407_v2", "18-S"],
  ["valve_52_iso15407_v2", "18-D"],
  ["valve_manifold_iso15407_v2", "18_S6"],
  ["valve_blank_plate_v2", "18"],
  ["flow_control_elbow_v2", "G1-8-6"],
  ["silencer_v2", "G1-8"],
  ["frl_unit_v2", "G1-4"],
  ["quick_plug_iso6150_v2", "G1-4"],
  ["safety_light_curtain_v2", "TX-450"],
  ["safety_light_curtain_v2", "RX-450"],
  ["profile_slot8_v2", "40x80_L1000"],      // conveyor side frames
  ["profile_slot8_v2", "40x40_L1000"],      // table frame, camera post
  ["control_cabinet_v2", "600x1000x350"],   // floor-standing cabinet +UC1
  ["main_isolator_v2", "3P-25A"],
  ["mcb_3p_v2", "C16"],
  ["mpcb_v2", "1-1.6A"],                    // conveyor motor -MA1
  ["contactor_v2", "9A-24VDC"],             // conveyor motor contactor -QA1
  ["psu_24v_3ph_v2", "10A"],
  ["plc_compact_v2", "16DI-16DO-8DI"],
];

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = new URL("../assets/components/", import.meta.url);
  mkdirSync(out, { recursive: true });
  const cat = await (await fetch(BASE + "data/components.json")).json();
  const sources = [];
  for (const [id, v] of PARTS) {
    const fam = cat.families.find((f) => f.id === id);
    const variant = fam?.variants.find((x) => x.id === v);
    if (!variant) throw new Error(`not in the FabKit catalogue: ${id} ${v}`);
    const name = `${id}_${v}`;
    for (const [kind, ext] of [["glb", "glb"], ["json", "json"]]) {
      const file = new URL(`${name}.${ext}`, out);
      if (existsSync(file)) continue;
      const r = await fetch(BASE + variant.files[kind].href);
      if (!r.ok) throw new Error(`${r.status} ${variant.files[kind].href}`);
      writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    }
    sources.push({ file: `${name}.glb`, title: fam.title, variant: v, standard: fam.standard_short, licence: fam.licence,
      url: `${BASE}component.html?id=${id}&v=${encodeURIComponent(v)}` });
    console.log("ok", name);
  }
  writeFileSync(new URL("SOURCES.json", out), JSON.stringify(sources, null, 2) + "\n");
}
