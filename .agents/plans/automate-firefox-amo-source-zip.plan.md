# Automate Firefox AMO Source ZIP Plan

## Goal

Automate building a clean, deterministic, self-contained Mozilla Add-ons (AMO) source archive (`dist/firefox/shader-avatar-firefox-v<version>-source.zip`) inside the existing zero-dependency Deno Firefox build pipeline (`scripts/build-firefox.js` / `./build-extension.sh firefox`) so every Firefox release automatically produces both the audited `.xpi` and an AMO-ready source ZIP with embedded reproducible build instructions and SHA-256 verification metadata.

## Scope

### In Scope

- Exporting `PAGE_BRIDGE_GRAPH` and `LIB_FILES` from `scripts/build-extension.js` so the AMO source packager and audit can programmatically verify that every `src/` module required to build `extension/page-bridge.js` and `extension/lib/` is included in the source archive (preventing drift when new modules are added).
- Adding AMO source collection, reviewer `README.md` generation, audit validation, and deterministic ZIP packaging to `scripts/build-firefox.js`:
  - `AMO_SOURCE_REQUIRED_SCRIPTS = Object.freeze(["scripts/build-extension.js", "scripts/build-firefox.js", "scripts/package-cws.js"])`
  - `AMO_SOURCE_ROOT_FILES = Object.freeze(["deno.json", "LICENSE", "build-extension.sh"])`
  - `AMO_SOURCE_README_NAME = "README.md"`
  - `collectAmoSourceFiles(rootDirUrl = ROOT_URL)`: collects sorted, clean repo-relative paths:
    - All source files under `src/` excluding `src/pwa/` (unrelated PWA site files), dotfiles, `Thumbs.db`, `*.map`, and `tests/`.
    - All hand-authored source files under `extension/` excluding generated artifacts (`extension/page-bridge.js`, `extension/lib/`, `extension/icons/`), dotfiles, `Thumbs.db`, `*.map`, and `tests/`.
    - Required build scripts (`scripts/build-extension.js`, `scripts/build-firefox.js`, `scripts/package-cws.js`) and root files (`deno.json`, `LICENSE`, `build-extension.sh`), throwing a clear error if any required file is missing.
  - `generateAmoBuildReadme({ version, geckoId, minFirefoxVersion, denoVersion, xpiFile, xpiSha256 })`: generates deterministic top-level `README.md` content (in memory for the ZIP, never modifying the repo's `README.md`) documenting the add-on version, Gecko ID, minimum Firefox version, exact Deno version (`Deno.version.deno` by default), zero external npm dependencies, exact build command (`deno run --allow-read --allow-write scripts/build-firefox.js`), expected output `.xpi` path and SHA-256, and what the build step generates. Contains no wall-clock timestamps or machine-specific paths.
  - `auditAmoSourceEntries(entryNames)`: pure validator verifying non-empty unique entries, presence of all required files (`README.md`, `deno.json`, `LICENSE`, `extension/manifest.json`, required scripts, and every `src/` path referenced by `PAGE_BRIDGE_GRAPH` and `LIB_FILES`), and absence of forbidden/generated/extraneous paths (`extension/page-bridge.js`, `extension/lib/`, `extension/icons/`, `src/pwa/`, `dist/`, `safari/`, `store/`, `node_modules/`, `tests/`, `.git/`, `.agents/`, dotfiles such as `.DS_Store`/`.env`, `Thumbs.db`, `*.map`, absolute paths, or `..` traversal).
  - `buildFirefoxAmoSourceArchive({ version, geckoId, minFirefoxVersion, xpiFile, xpiSha256, denoVersion, rootDirUrl })`: collects files, generates in-memory `README.md`, runs `auditAmoSourceEntries()`, builds deterministic PKZIP bytes via `buildZipArchive()` from `scripts/package-cws.js` (fixed DOS timestamp), and returns `{ sourceZipBytes, sourceZipRelPath, sourceZipSha256, entryCount, entriesMeta }`.
- Integrating `buildFirefoxAmoSourceArchive()` into `buildFirefoxExtension()`:
  - Writes `dist/firefox/shader-avatar-firefox-v<version>-source.zip` alongside `dist/firefox/shader-avatar-firefox-v<version>.xpi`.
  - Extends `dist/firefox/release-manifest.json` additively (preserving all existing fields) with `denoVersion`, `sourceZipFile`, `sourceZipSizeBytes`, `sourceZipSha256`, `sourceEntryCount`, and `sourceEntries` (`[{ path, sizeBytes, sha256 }]`).
  - Extends the return value of `buildFirefoxExtension()` additively with `sourceZipFile` and `sourceEntryCount`, and logs both the `.xpi` and `-source.zip` summary.
- Updating `build-extension.sh` usage text for the `firefox` target to note that it also produces the clean AMO source ZIP in `dist/firefox/`.
- Updating `PUBLISHING.md` (Marketplace Summary table and Firefox AMO Steps 4 & 6) and `README.md` (Firefox build command description) to point to the automatically generated `dist/firefox/shader-avatar-firefox-v1.0.1-source.zip`.
- Adding deterministic read-only Deno unit and artifact-integrity tests in `tests/firefox-extension.test.js` (compatible with `deno test --allow-read` — no `--allow-write` or `--allow-run` required).

### Out of Scope

- Uploading automatically to AMO via `web-ext sign` / AMO REST API or storing Mozilla API credentials.
- Changing Chrome Web Store (`dist/cws/`), Safari (`dist/safari/`), or PWA (`dist/pwa/`) packaging.
- Adding third-party npm/Deno packages or changing `extension/manifest.json` runtime behavior.
- Bumping `FIREFOX_EXTENSION_VERSION` (keep `1.0.1` unless Luke requests a version bump).

---

## Key Technical Decisions & Edge Cases

- **Why exclude generated files from `extension/`**: After running `buildExtension()`, the working tree contains generated `extension/page-bridge.js`, `extension/lib/`, and `extension/icons/`. Excluding them ensures AMO reviewers receive only original unbundled source files and can verify that `scripts/build-firefox.js` regenerates them cleanly from scratch.
- **Re-running `scripts/build-firefox.js` inside the extracted source ZIP**: Because AMO reviewers unzip the source archive and run `deno run --allow-read --allow-write scripts/build-firefox.js`, all files read by `build-firefox.js` (including `scripts/package-cws.js` for `buildZipArchive`, `deno.json`, `LICENSE`, `build-extension.sh`, `src/` excluding `src/pwa/`, and source files in `extension/`) are present in the source ZIP, and `README.md` is generated in memory rather than read from disk, so rebuilding inside the extracted archive succeeds cleanly and reproduces the `.xpi` byte-for-byte.
- **Read-only test constraint**: Both `./test.sh` and `.github/workflows/pr-checks.yml` execute `deno test --allow-read` (without `--allow-write` or `--allow-run`), so tests must validate `auditAmoSourceEntries()`, `generateAmoBuildReadme()`, `collectAmoSourceFiles()`, and the built `dist/firefox/shader-avatar-firefox-v1.0.1-source.zip` + `dist/firefox/release-manifest.json` using read-only operations and in-memory ZIP inspection.
- **Formatting, linting, and type checking**: All changes must pass `deno fmt --check`, `deno lint`, and `deno check src/*.js src/pwa/*.js src/shaders/*.js src/llm/*.js src/extension/*.js scripts/*.js`.

---

## Ordered Implementation Steps

1. Export `PAGE_BRIDGE_GRAPH` and `LIB_FILES` from `scripts/build-extension.js`.
2. Implement `collectAmoSourceFiles`, `generateAmoBuildReadme`, `auditAmoSourceEntries`, and `buildFirefoxAmoSourceArchive` in `scripts/build-firefox.js`, and wire them into `buildFirefoxExtension()` and `dist/firefox/release-manifest.json`.
3. Update `build-extension.sh` help text, `PUBLISHING.md`, and `README.md` to document the automated AMO source ZIP output.
4. Rebuild the Firefox artifacts (`deno run --allow-read --allow-write scripts/build-firefox.js`) and verify `deno fmt --check`, `deno lint`, and `deno check`.
5. Add unit and artifact-integrity tests (happy and sad paths) to `tests/firefox-extension.test.js`.

---

## Files / Areas Likely to Be Touched

- **Modified files**:
  - `scripts/build-extension.js`
  - `scripts/build-firefox.js`
  - `build-extension.sh`
  - `PUBLISHING.md`
  - `README.md`
  - `tests/firefox-extension.test.js`
- **Regenerated artifacts (gitignored)**:
  - `dist/firefox/shader-avatar-firefox-v1.0.1-source.zip`
  - `dist/firefox/shader-avatar-firefox-v1.0.1.xpi`
  - `dist/firefox/web-extension/*`
  - `dist/firefox/release-manifest.json`

---

## Verification

### Automated Checks (for Luke to run manually)

- `deno test --allow-read tests/firefox-extension.test.js`
- `deno test --allow-read`
- `deno check src/*.js src/pwa/*.js src/shaders/*.js src/llm/*.js src/extension/*.js scripts/*.js`
- `deno fmt --check`
- `deno lint`

### Manual Reproducibility Check

Extract `dist/firefox/shader-avatar-firefox-v1.0.1-source.zip` into a clean temporary directory, run:

```bash
deno run --allow-read --allow-write scripts/build-firefox.js
```

and confirm that `shasum -a 256 dist/firefox/shader-avatar-firefox-v1.0.1.xpi` in the temporary directory matches `dist/firefox/shader-avatar-firefox-v1.0.1.xpi` in the workspace byte-for-byte.
