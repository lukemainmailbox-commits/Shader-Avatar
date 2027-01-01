# Separate Safari Build & Ubuntu PR Checks Plan

## Goal

Extract Safari Web Extension and Xcode project building into a dedicated standalone `./build-safari.sh` script (mirroring `./build-pwa.sh`) so default `./build.sh` and `./build-extension.sh` builds only cross-platform targets (PWA, Chrome/CWS, Firefox). This lets `.github/workflows/pr-checks.yml` switch from `macos-latest` to `ubuntu-latest` for free GitHub Actions hosted runners while keeping Safari tooling type-checked, unit-tested, and ready for future App Store publishing.

## Scope

### In Scope

- **New standalone `./build-safari.sh` script** (executable, `#!/usr/bin/env bash`, `set -euo pipefail`, no file header comment, macOS Bash 3.2 safe):
  - Default target (`safari`, `safari-xcode`, or `all` when omitted): builds `dist/safari/web-extension/` and `dist/safari/release-manifest.json`, plus generates `safari/Shader Avatar/Shader Avatar.xcodeproj` via `xcrun safari-web-extension-converter` (unless `--no-xcode` is passed).
  - Supports `app` / `safari-app` targets and the `--safari-app` flag to build the unsigned macOS Debug `Shader Avatar.app` via `xcodebuild`.
  - Supports `--no-xcode` (runs `deno run --allow-read --allow-write scripts/build-safari.js --no-xcode` without `--allow-run` or `xcrun`, so it works cross-platform), `--derived-data <path>` / `--derived-data=<path>` (default `$DERIVED_DATA_PATH` or `/tmp/shader-avatar-xcode-derived`), `--bundle-id <id>` / `--bundle-id=<id>` (default `$SAFARI_BUNDLE_ID` or `com.shaderavatar.extension`), and `-h` / `--help`.
  - Validates required commands (`deno`; `xcrun` only when `DO_SAFARI=1 && NO_XCODE=0`; `xcodebuild` only when `DO_SAFARI_APP=1`), missing or empty option values, unknown options/targets, and verifies `safari/Shader Avatar/Shader Avatar.xcodeproj` exists before invoking `xcodebuild` when Xcode conversion is skipped or omitted.
- **Update `./build-extension.sh`**:
  - Default `all` builds Chrome/CWS (`package-cws.js`) and Firefox (`build-firefox.js`) only — remove Safari build execution, `xcrun`, `xcodebuild`, `XCODE_PROJECT`, and `SAFARI_BUNDLE_ID`.
  - Reject legacy Safari targets (`safari`, `safari-xcode`, `safari-app`) and Safari-only flags (`--no-xcode`, `--safari-app`, `--derived-data`, `--derived-data=*`) with exit code `1` and a clear stderr migration message pointing to `./build-safari.sh`.
  - Update `usage()` to document Chrome/CWS and Firefox targets (preserving the `firefox` source ZIP wording checked by `tests/firefox-extension.test.js`) and reference `./build-safari.sh`.
- **Update `./build.sh`**:
  - Default `all` (no arguments) and `extensions` build PWA (`./build-pwa.sh`) and Chrome/CWS + Firefox (`./build-extension.sh`) only — do **not** run `./build-safari.sh` by default.
  - Delegate explicit `safari`, `safari-xcode`, and `safari-app` targets to `./build-safari.sh`, forwarding Safari options (`--no-xcode`, `--safari-app`, `--derived-data`, `--bundle-id`) with Bash 3.2-safe empty array guards.
  - Reject Safari options when no explicit Safari target is requested (e.g., `./build.sh --no-xcode`, `./build.sh pwa --no-xcode`, `./build.sh extensions --no-xcode`) with a clear error directing users to `./build.sh safari ...` or `./build-safari.sh`.
  - When `--serve` is combined with extension and/or Safari targets, finish those builds before `exec "$ROOT_DIR/build-pwa.sh" "${PWA_OPTS[@]}"`.
  - Update `usage()` to list all three dedicated scripts (`./build-pwa.sh`, `./build-extension.sh`, `./build-safari.sh`) and clarify that `all` omits Safari.
- **Update `.github/workflows/pr-checks.yml`**:
  - Change `runs-on: macos-latest` to `runs-on: ubuntu-latest` and update the explanatory comment above `runs-on`.
  - Preserve all triggers (`pull_request` to `main`), least-privilege `permissions: contents: read`, `concurrency` with `cancel-in-progress: true`, `timeout-minutes: 15`, and step order (`actions/checkout@v4`, `denoland/setup-deno@v2`, `deno fmt --check`, `deno lint`, `./build.sh`, `deno check src/*.js src/pwa/*.js src/shaders/*.js src/llm/*.js src/extension/*.js scripts/*.js`, `deno test --allow-read`).
- **Update read-only Deno tests (`deno test --allow-read`)**:
  - `tests/pr-checks.test.js`: assert `runs-on: ubuntu-latest` and forbid `macos-latest`; keep all other workflow invariants intact.
  - `tests/safari-extension.test.js`:
    - Keep all pure unit tests (`createSafariManifest`, `content-script.js` Safari fallback, and all 4 `convertSafariXcodeProject` tests) running unconditionally on all platforms.
    - Gate the `dist/safari/` integrity test with `ignore: !pathExists(new URL("dist/safari", ROOT))` and the Xcode project test with `ignore: !pathExists(new URL("safari", ROOT))` using a read-only `pathExists()` helper (`Deno.statSync` catching only `Deno.errors.NotFound`).
    - Add contract tests for `./build-safari.sh` (executable bit, strict mode, options/targets, `require_cmd` guards, missing Xcode project error, `--no-xcode` omitting `--allow-run`, invalid argument rejections).
  - `tests/extension-package.test.js`: keep unconditional `createSafariManifest(manifest)` verification; check `dist/safari/web-extension/manifest.json` only when `dist/safari` exists (catching only `Deno.errors.NotFound` on `Deno.stat(new URL("dist/safari", ROOT))`).
  - `tests/build-script.test.js`: add tests verifying `./build.sh` excludes Safari from `all`/`extensions`, delegates explicit `safari*` targets to `./build-safari.sh`, guards `SAFARI_OPTS` for Bash 3.2, and rejects misplaced Safari options; also verify `./build-extension.sh` excludes Safari and directs legacy Safari targets/flags to `./build-safari.sh`.
- **Rebuild `dist/firefox/` artifacts after editing `build-extension.sh`**:
  - `scripts/build-firefox.js` includes `build-extension.sh` in `AMO_SOURCE_ROOT_FILES`, so running `./build-extension.sh firefox` (or `./build.sh`) regenerates `dist/firefox/shader-avatar-firefox-v1.0.2-source.zip` and `dist/firefox/release-manifest.json` with the updated SHA-256 of `build-extension.sh`.
- **Update documentation**:
  - Update `README.md`, `INSTALL.md`, `PUBLISHING.md`, `CONTRIBUTING.md`, and `PRODUCT_VISION.md` to reference `./build-safari.sh` for Safari builds, clarify that `./build.sh` and `./build-extension.sh` target Chrome/CWS + Firefox (plus PWA for `./build.sh`), and update `pr-checks.yml` runner notes from macOS to Ubuntu.

### Out of Scope

- Adding a separate GitHub Actions macOS workflow for Safari (free hosted runners fail on `macos-latest` and Safari App Store publishing is deferred).
- Modifying `scripts/build-safari.js` manifest generation or `xcrun` conversion behavior.
- Modifying `.github/workflows/deploy-pages.yml`, `.githooks/pre-push`, `.github/PULL_REQUEST_TEMPLATE.md`, `test.sh`, or `deno.json` (`.githooks/pre-push` and `PULL_REQUEST_TEMPLATE.md` already match `pr-checks.yml` via `./build.sh`).
- Bumping extension versions (`extension/manifest.json`, `FIREFOX_EXTENSION_VERSION`, `SAFARI_EXTENSION_VERSION`).

---

## Key Technical Decisions & Edge Cases

- **Keeping Safari code healthy on `ubuntu-latest`**: Although `./build-safari.sh` will not run in `pr-checks.yml`, `scripts/build-safari.js` remains formatted (`deno fmt --check`), linted (`deno lint`), type-checked (`deno check ... scripts/*.js`), and covered by unconditional unit tests in `tests/safari-extension.test.js` and `tests/extension-package.test.js`.
- **Directory-level `pathExists()` gating for Safari artifacts**: Gating on the output directories (`dist/safari` and `safari`) rather than individual leaf files ensures clean Linux CI checkouts skip gracefully while partial or corrupt Safari builds still fail loudly. Catching only `Deno.errors.NotFound` avoids masking permission or I/O errors.
- **Hidden `dist/safari/` assertion in `tests/extension-package.test.js`**: Line 505 currently reads `dist/safari/web-extension/manifest.json` unconditionally. Gating that single assertion on the existence of `dist/safari` prevents CI failures on `ubuntu-latest` while keeping the `createSafariManifest(manifest)` contract check unconditional and verifying the built manifest whenever Safari has been built.
- **Firefox AMO source ZIP SHA-256 sync**: `scripts/build-firefox.js` lists `build-extension.sh` in `AMO_SOURCE_ROOT_FILES`. After editing `build-extension.sh`, `dist/firefox/shader-avatar-firefox-v1.0.2-source.zip` and `dist/firefox/release-manifest.json` must be rebuilt so `tests/firefox-extension.test.js` passes SHA-256 verification.
- **macOS Bash 3.2 empty-array safety**: Under `set -euo pipefail`, Bash 3.2 treats expanding an empty array (`"${arr[@]}"`) as an unbound variable error. Guard `SAFARI_OPTS`, `EXT_OPTS`, `EXT_TARGETS`, `PWA_OPTS`, and local arg arrays with `[[ ${#arr[@]} -gt 0 ]]` in `build-safari.sh`, `build-extension.sh`, and `build.sh`.
- **Pre-push hook & PR template parity**: `.githooks/pre-push`, `.github/PULL_REQUEST_TEMPLATE.md`, and `tests/githooks.test.js` invoke `./build.sh` and match `pr-checks.yml` automatically, so they require no edits.

---

## Ordered Implementation Steps

1. Create executable `./build-safari.sh` supporting web-extension packaging, `--no-xcode`, Xcode project generation, `--bundle-id` / `SAFARI_BUNDLE_ID`, `app` / `safari-app` / `--safari-app`, and `--derived-data` with strict argument and tool validation.
2. Remove Safari build logic from `./build-extension.sh` and reject legacy Safari targets/flags with clear stderr guidance pointing to `./build-safari.sh`.
3. Update `./build.sh` so default `all` and `extensions` omit Safari, while explicit `safari`, `safari-xcode`, and `safari-app` targets delegate to `./build-safari.sh` with validated `SAFARI_OPTS` (and finish before `build-pwa.sh --serve` when `--serve` is passed).
4. Switch `.github/workflows/pr-checks.yml` from `macos-latest` to `ubuntu-latest` and update the comment above `runs-on`.
5. Update `tests/pr-checks.test.js`, `tests/safari-extension.test.js`, `tests/extension-package.test.js`, and `tests/build-script.test.js` to cover happy paths, sad paths, and directory-level Safari artifact gating under `deno test --allow-read`.
6. Update documentation (`README.md`, `INSTALL.md`, `PUBLISHING.md`, `CONTRIBUTING.md`, `PRODUCT_VISION.md`) to reference `./build-safari.sh` and Ubuntu PR checks.
7. Rebuild cross-platform artifacts via `./build.sh` (refreshing `dist/firefox/` AMO source ZIP checksum for the edited `build-extension.sh`), and verify formatting/lint/type-check.

---

## Files / Areas Likely to Be Touched

- **New file**:
  - `build-safari.sh`
- **Modified files**:
  - `build-extension.sh`
  - `build.sh`
  - `.github/workflows/pr-checks.yml`
  - `tests/pr-checks.test.js`
  - `tests/safari-extension.test.js`
  - `tests/extension-package.test.js`
  - `tests/build-script.test.js`
  - `README.md`
  - `INSTALL.md`
  - `PUBLISHING.md`
  - `CONTRIBUTING.md`
  - `PRODUCT_VISION.md`
- **Regenerated artifacts (gitignored)**:
  - `dist/firefox/shader-avatar-firefox-v1.0.2-source.zip`
  - `dist/firefox/release-manifest.json`
  - Standard `./build.sh` outputs (`src/pwa/icons/`, `dist/pwa/`, `extension/`, `dist/cws/`, `dist/firefox/`)

---

## Verification

### Automated Checks (for Luke to run manually)

- `deno fmt --check`
- `deno lint`
- `deno check src/*.js src/pwa/*.js src/shaders/*.js src/llm/*.js src/extension/*.js scripts/*.js`
- `deno test --allow-read tests/pr-checks.test.js tests/build-script.test.js tests/safari-extension.test.js tests/extension-package.test.js tests/firefox-extension.test.js tests/githooks.test.js tests/open-source-docs.test.js`
- `deno test --allow-read` (or `./test.sh --check`)

### Manual Checks

1. **Simulate a fresh Linux CI checkout**: remove `dist/safari/` and `safari/`, run `./build.sh`, then run `deno test --allow-read` — confirm all tests pass with 0 failures and only the 2 Safari artifact tests ignored in `tests/safari-extension.test.js`.
2. **Cross-platform Safari bundle**: run `./build-safari.sh --no-xcode` and confirm `dist/safari/web-extension/` and `dist/safari/release-manifest.json` build cleanly and the `dist/safari/` integrity test executes and passes.
3. **macOS Safari Xcode build**: run `./build-safari.sh` on macOS (with Xcode) and confirm `safari/Shader Avatar/Shader Avatar.xcodeproj` regenerates and both Safari artifact tests execute and pass.
4. **Legacy migration errors**: verify `./build-extension.sh safari` and `./build.sh --no-xcode` exit non-zero with clear stderr messages pointing to `./build-safari.sh`.
5. **CI run**: open or update a PR targeting `main` and confirm the `Pull Request Checks` GitHub Actions job runs on `ubuntu-latest` and passes.
