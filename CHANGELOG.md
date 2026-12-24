# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1] - 2026-12-24

### Changed
- Added CI and license badges, sorting flow and simulation boundaries to the README.
- Updated Playwright Core to 1.66.1.
- Station model, robot paths, pneumatic/electrical examples and control logic unchanged.

## [0.1.0] - 2026-12-07

First release: a conveyor + vision sorting cell with a belt conveyor (contactor, MPCB, encoder), a smart camera, two pneumatic kicker flaps on rear pivots with rod clevises and two Epson T3-401S robots picking from the moving belt, on a 1.6 × 0.8 m table. Published at https://sergiudanstan.github.io/conveyor-sort-cell/.

### Added
- Simulator of the belt, parts, camera, conveyor queues, the two robot programs (intercept, track, place), the kicker flaps and the PLC with its watchdogs; five runs (normal, overload, flap jam, motor trip, light curtain).
- 3D replay with a moving belt, air and electrical views, ISO 1219 diagram and P&ID, PLC / robot I/O, two SPEL+ listings, Sort tab, quiz and run log.
- Tools that fetch the FabKit parts, build the station model and plan both robots' paths against each other; 34 checks, a perturbed run that must fail and a headless page test; CI, CodeQL, OpenSSF Scorecard, a tag-triggered release with build provenance and Dependabot.

[Unreleased]: https://github.com/sergiudanstan/conveyor-sort-cell/compare/v0.1.1...HEAD
[0.1.0]: https://github.com/sergiudanstan/conveyor-sort-cell/releases/tag/v0.1.0

[0.1.1]: https://github.com/sergiudanstan/conveyor-sort-cell/compare/v0.1.0...v0.1.1
