# Contributing

Contributions are welcome. This is a single-maintainer project, so please open an issue
before starting anything substantial.

**Security problems do not belong in issues.** Follow [SECURITY.md](SECURITY.md).

## Branches, pull requests and releases

- `main` is the only long-lived branch and is protected: changes land through a pull
  request with the required checks green, commits on `main` are signed, and force-pushes
  are refused. Pull requests are squash-merged; GitHub deletes the branch on merge.
- Branch names: `<type>/<topic>` (`feat/`, `fix/`, `docs/`, `chore/`, `release/`);
  agents use `agent/<name>/<topic>`.
- A release is a pull request that bumps `version` in `package.json` and moves
  `[Unreleased]` in [CHANGELOG.md](CHANGELOG.md) to a dated version. After it merges, a
  signed `vX.Y.Z` tag on that commit triggers `release.yml`, which refuses to run if the
  tag, `package.json` and the changelog disagree. Tags are never moved or deleted.
- GitHub Pages serves the repository as is: `index.html`, `js/`, `css/`, `assets/` and the vendored three.js in `vendor/`. There is no build step for the page.
- `assets/station.glb` and `assets/ports.json` are generated: `npm run components` (downloads the FabKit parts), then `npm run station -- <FabKit_M1_machine.glb>`; `node tools/plan_paths.mjs` regenerates `js/routes.js`. Commit the results.

## Running it locally

```bash
npm ci --ignore-scripts    # test tooling
npm test                   # joint limits, clearance, fail-safe sorting, fixture interlock, fault runs (no browser)
npm run test:perturb       # ignores the camera defect verdict: must fail
npm run test:smoke         # headless page smoke test (needs Google Chrome installed)
python3 -m http.server     # then open http://localhost:8000/
```

Use `PW_CHANNEL=chromium` if you installed Playwright's own Chromium instead of Chrome.
