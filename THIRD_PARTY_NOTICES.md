# Third-party content

The MIT license in `LICENSE` covers the original code in this repository. It does not cover the files below, which remain under their owners' terms:

- `assets/station.glb` — assembled from parts of the FabKit M1 pick-and-place machine model (stack light, E-stop, START / RESET box, dump valve, tote, reject bin) and FabKit catalogue parts (listed in `assets/components/SOURCES.json` and in the README), © FabKit, https://fabkit.dev, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: the M1 parts were moved onto a new plate, the rest of the M1 was left out, and catalogue parts were placed, scaled (profiles) and merged; the result was recompressed. Textures named `cc0_*` derive from CC0 scans (ambientCG, Poly Haven). `assets/ports.json` lists port positions computed from the FabKit part specifications.
- `assets/t3.glb` — Epson T3-401S SCARA model, derived from Epson CAD data; Seiko Epson retains all rights. Used for both robots.
- `vendor/three/` — three.js r181, MIT License, see `vendor/three/LICENSE`.
