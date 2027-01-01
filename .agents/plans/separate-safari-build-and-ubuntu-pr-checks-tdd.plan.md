# Separate Safari Build & Ubuntu PR Checks — TDD Implementation Plan

> Specification plan: [separate-safari-build-and-ubuntu-pr-checks.plan.md](./separate-safari-build-and-ubuntu-pr-checks.plan.md)

## Goal

Implement [separate-safari-build-and-ubuntu-pr-checks.plan.md](./separate-safari-build-and-ubuntu-pr-checks.plan.md) using strict **Red -> Green -> Refactor** Test-Driven Development to extract Safari builds into `./build-safari.sh`, decouple `./build.sh` and `./build-extension.sh` defaults from Safari, switch `.github/workflows/pr-checks.yml` to `ubuntu-latest`, and gate Safari artifact assertions cleanly under `deno test --allow-read`.

## Scope

### In Scope

- Create standalone executable `./build-safari.sh` mirroring `./build-pwa.sh`.
- Remove Safari build logic from `./build-extension.sh` and reject legacy Safari targets/flags with migration messages pointing to `./build-safari.sh`.
- Update `./build.sh` to exclude Safari from default `all` and `extensions`, delegate explicit `safari*` targets to `./build-safari.sh`, and validate `SAFARI_OPTS`.
- Switch `.github/workflows/pr-checks.yml` from `macos-latest` to `ubuntu-latest`.
- Gate `dist/safari` and `safari` artifact checks in `tests/safari-extension.test.js` and `tests/extension-package.test.js` while keeping all pure Safari unit tests unconditional.
- Rebuild `dist/firefox/` artifacts after editing `build-extension.sh` and update docs (`README.md`, `INSTALL.md`, `PUBLISHING.md`, `CONTRIBUTING.md`, `PRODUCT_VISION.md`).

### Out of Scope

- Adding a separate GitHub Actions macOS workflow for Safari.
- Modifying `scripts/build-safari.js`, `.github/workflows/deploy-pages.yml`, `.githooks/pre-push`, `.github/PULL_REQUEST_TEMPLATE.md`, `test.sh`, or `deno.json`.
- Bumping extension versions (`extension/manifest.json`, `FIREFOX_EXTENSION_VERSION`, `SAFARI_EXTENSION_VERSION`).

---

## Requirements Traceability Matrix

| ID | Requirement / Behavior | TDD Phase | Source File(s) | Target Test File(s) |
| --- | --- | --- | --- | --- |
| `SAF-1` | Standalone executable `./build-safari.sh` with `--no-xcode`, `--bundle-id`/`SAFARI_BUNDLE_ID`, `app`/`safari-app`/`--safari-app`, `--derived-data`, tool & error guards | Phase 1 | `build-safari.sh` | `tests/safari-extension.test.js` |
| `SAF-2` | Decouple `./build-extension.sh` from Safari (`all` builds CWS + Firefox only) and emit migration errors for legacy Safari targets/flags | Phase 2 | `build-extension.sh` | `tests/build-script.test.js`, `tests/firefox-extension.test.js` |
| `SAF-3` | Update `./build.sh` orchestration to omit Safari from `all`/`extensions`, delegate explicit `safari*` targets to `./build-safari.sh`, guard `SAFARI_OPTS` for Bash 3.2, and reject misplaced Safari options | Phase 3 | `build.sh` | `tests/build-script.test.js` |
| `SAF-4` | Switch `.github/workflows/pr-checks.yml` from `macos-latest` to `ubuntu-latest` while preserving all workflow invariants | Phase 4 | `.github/workflows/pr-checks.yml` | `tests/pr-checks.test.js`, `tests/githooks.test.js` |
| `SAF-5` | Directory-level `dist/safari` and `safari` gating in read-only tests so clean Linux CI checkouts skip gracefully while partial builds fail loudly | Phase 5 | `tests/safari-extension.test.js`, `tests/extension-package.test.js` | `tests/safari-extension.test.js`, `tests/extension-package.test.js` |
| `SAF-6` | Rebuild `dist/firefox/` AMO source archive for updated `build-extension.sh` and update documentation | Phase 6 | `README.md`, `INSTALL.md`, `PUBLISHING.md`, `CONTRIBUTING.md`, `PRODUCT_VISION.md`, regenerated `dist/firefox/` | `tests/firefox-extension.test.js`, `tests/open-source-docs.test.js` |

---

## TDD Workflow & Harness Rules

1. **Red**: Write failing `Deno.test` cases (happy paths and realistic sad/edge paths) in the target test file before editing production scripts/workflows.
2. **Green**: Make the smallest change needed to satisfy the tested behavior without refactoring unrelated code.
3. **Refactor**: Keep comments minimal and intent-focused; do not add file header comments to new files (including `build-safari.sh`), and remove any existing header comment if a modified file has one.
4. **Read-only test constraint**: Both `./test.sh` and `.github/workflows/pr-checks.yml` execute `deno test --allow-read` only (no `--allow-write` or `--allow-run`). Tests must inspect files and metadata read-only without spawning subprocesses or creating temp files.
5. **Manual test gate**: Per Luke's Coding Harness, do **not** run unit tests automatically; tell Luke which test files were written/updated so he runs them manually.

---

## Ordered Phased TDD Implementation Steps

### Phase 1: Standalone `./build-safari.sh` Script (`SAF-1`)
**Target Source**: `build-safari.sh`
**Target Tests**: `tests/safari-extension.test.js`

#### Red — Tests to Write First
- **Happy paths**:
  - `build-safari.sh` exists, is executable (`mode & 0o111`), uses `#!/usr/bin/env bash`, and enables `set -euo pipefail`.
  - Defines `usage()` documenting `safari`, `safari-xcode`, `app`, `safari-app`, `all`, `--no-xcode`, `--safari-app`, `--derived-data`, `--bundle-id`, `SAFARI_BUNDLE_ID`, and `-h` / `--help`.
  - `--no-xcode` invokes `deno run --allow-read --allow-write scripts/build-safari.js --no-xcode` without `--allow-run` and without requiring `xcrun`.
  - Supports `--bundle-id <id>`, `--bundle-id=<id>`, and `SAFARI_BUNDLE_ID` forwarding to `scripts/build-safari.js`.
  - Supports `--safari-app`, `app`, and `safari-app` invoking `xcodebuild` with `-derivedDataPath` (supporting `--derived-data <path>`, `--derived-data=<path>`, and `$DERIVED_DATA_PATH` defaulting to `/tmp/shader-avatar-xcode-derived`).
- **Sad / edge paths**:
  - Guards `deno` unconditionally when building Safari bundle, `xcrun` only when `DO_SAFARI=1 && NO_XCODE=0`, and `xcodebuild` only when `DO_SAFARI_APP=1`.
  - Rejects running `xcodebuild` when `safari/Shader Avatar/Shader Avatar.xcodeproj` does not exist (both `app`/`safari-app` without prior conversion and `--no-xcode --safari-app` when project is missing).
  - Rejects missing/empty values for `--derived-data` and `--bundle-id`, plus unknown options and unknown targets, writing clear errors to stderr and exiting `1`.

#### Green — Implementation Changes
- Create executable `build-safari.sh` implementing the CLI, option parsing, validation guards, Deno invocations, and `xcodebuild` step (no file header comment; Bash 3.2 safe).

---

### Phase 2: Decouple `./build-extension.sh` from Safari (`SAF-2`)
**Target Source**: `build-extension.sh`
**Target Tests**: `tests/build-script.test.js`, `tests/firefox-extension.test.js`

#### Red — Tests to Write First
- **Happy paths**:
  - `build-extension.sh` default `all` runs `DO_CWS=1` and `DO_FIREFOX=1` only.
  - Does not invoke `scripts/build-safari.js`, `xcrun`, `xcodebuild`, or reference `XCODE_PROJECT` / `SAFARI_BUNDLE_ID`.
  - `usage()` references `./build-safari.sh` and retains the `firefox` source ZIP description required by `tests/firefox-extension.test.js`.
- **Sad / edge paths**:
  - Rejects legacy Safari targets (`safari`, `safari-xcode`, `safari-app`) with a clear stderr error directing users to `./build-safari.sh` and exit code `1`.
  - Rejects legacy Safari flags (`--no-xcode`, `--safari-app`, `--derived-data`, `--derived-data=*`) with a clear stderr error directing users to `./build-safari.sh` and exit code `1`.

#### Green — Implementation Changes
- Update `build-extension.sh` to remove Safari build variables/execution/tool checks, add explicit migration errors for legacy Safari targets/flags, and update `usage()`.

---

### Phase 3: Update `./build.sh` Orchestration (`SAF-3`)
**Target Source**: `build.sh`
**Target Tests**: `tests/build-script.test.js`

#### Red — Tests to Write First
- **Happy paths**:
  - Default `all` (no arguments) and `extensions` set `RUN_SAFARI=0` (do not run `./build-safari.sh`).
  - Explicit `safari`, `safari-xcode`, and `safari-app` targets set `RUN_SAFARI=1` and delegate to `$ROOT_DIR/build-safari.sh`.
  - Forwarding options (`--no-xcode`, `--safari-app`, `--derived-data`, `--derived-data=*`, `--bundle-id`, `--bundle-id=*`) populate `SAFARI_OPTS` and guard empty expansions (`if [[ ${#SAFARI_OPTS[@]} -gt 0 ]]; then`, `if [[ ${#SAFARI_TARGETS[@]} -gt 0 ]]; then`, `if [[ ${#safari_args[@]} -gt 0 ]]; then`) for macOS Bash 3.2.
  - When `--serve` is combined with extension and/or Safari targets, both `run_extensions` and `run_safari` run before `exec "$ROOT_DIR/build-pwa.sh" "${PWA_OPTS[@]}"`.
  - `usage()` documents `./build-safari.sh` alongside `./build-pwa.sh` and `./build-extension.sh`, and notes that `all` builds cross-platform targets without Safari.
- **Sad / edge paths**:
  - Rejects Safari options when `RUN_SAFARI` is `0` (e.g., `./build.sh --no-xcode`, `./build.sh pwa --no-xcode`, `./build.sh extensions --no-xcode`) with a clear stderr error directing to `./build.sh safari ...` or `./build-safari.sh`.
  - Preserves existing validation rejecting extension options with `pwa`-only and PWA options with non-PWA targets (including Safari-only targets).
  - Rejects missing/empty values for `--bundle-id` and `--derived-data`.

#### Green — Implementation Changes
- Update `build.sh` to add `RUN_SAFARI`, `SAFARI_OPTS`, `SAFARI_TARGETS`, `run_safari()`, Safari option parsing/validation, `--serve` ordering, and updated `usage()`.

---

### Phase 4: Switch `.github/workflows/pr-checks.yml` to `ubuntu-latest` (`SAF-4`)
**Target Source**: `.github/workflows/pr-checks.yml`
**Target Tests**: `tests/pr-checks.test.js`, `tests/githooks.test.js`

#### Red — Tests to Write First
- Update `tests/pr-checks.test.js` `build-and-test` test to assert:
  - `runs-on: ubuntu-latest`.
  - Does **not** contain `macos-latest`.
  - Preserves `timeout-minutes`, `actions/checkout@v4`, `denoland/setup-deno@v2` (`v2.x`), step order (`deno fmt --check`, `deno lint`, `./build.sh`, `deno check`, `deno test --allow-read`), full `deno test --allow-read` command, and absence of `--no-xcode`.
  - Existing trigger, least-privilege permission, and concurrency tests remain intact (and `tests/githooks.test.js` parity remains intact without edits).

#### Green — Implementation Changes
- Change `runs-on: macos-latest` to `runs-on: ubuntu-latest` in `.github/workflows/pr-checks.yml` and update the comment explaining that `./build.sh` builds cross-platform targets while Safari builds use `./build-safari.sh`.

---

### Phase 5: Cross-Platform Artifact Gating (`SAF-5`)
**Target Source**: `tests/safari-extension.test.js`, `tests/extension-package.test.js`
**Target Tests**: `tests/safari-extension.test.js`, `tests/extension-package.test.js`

#### Red — Tests to Write First
- **`tests/safari-extension.test.js`**:
  - Add a small read-only helper:
    ```js
    function pathExists(url) {
      try {
        Deno.statSync(url);
        return true;
      } catch (err) {
        if (err instanceof Deno.errors.NotFound) return false;
        throw err;
      }
    }
    ```
  - Pass `{ ignore: !pathExists(new URL("dist/safari", ROOT)) }` to the `dist/safari/web-extension/ and release-manifest.json are complete and SHA-256 verified` test.
  - Pass `{ ignore: !pathExists(new URL("safari", ROOT)) }` to the `generated Safari Xcode project exists with macOS & iOS extension targets` test.
  - Leave `createSafariManifest`, `content-script.js` Safari fallback, all 4 `convertSafariXcodeProject` tests, and the new `build-safari.sh` contract tests **unconditional**.
- **`tests/extension-package.test.js`**:
  - In `extension manifest name stays identical across all distributions and within Firefox AMO's 45-character limit`, keep `createSafariManifest(manifest)` assertions unconditional and gate only the `dist/safari/web-extension/manifest.json` read on whether `dist/safari` exists (catching only `Deno.errors.NotFound` on `Deno.stat(new URL("dist/safari", ROOT))`).

#### Green — Implementation Changes
- Apply the gating changes directly in `tests/safari-extension.test.js` and `tests/extension-package.test.js` so clean Linux CI checkouts pass cleanly while partial/corrupt `dist/safari/` or `safari/` directories still fail loudly.

---

### Phase 6: Rebuild `dist/firefox/` & Update Documentation (`SAF-6`)
**Target Source**: `README.md`, `INSTALL.md`, `PUBLISHING.md`, `CONTRIBUTING.md`, `PRODUCT_VISION.md`, regenerated `dist/firefox/`
**Target Tests**: `tests/firefox-extension.test.js`, `tests/open-source-docs.test.js`

#### Documentation Updates
- Update `README.md`: list `./build-safari.sh` in project structure and build commands, clarify `./build.sh` and `./build-extension.sh` omit Safari, and change `pr-checks.yml` description from macOS to Ubuntu.
- Update `INSTALL.md`: update the Build Commands table and Safari (macOS) section to use `./build-safari.sh` (`--no-xcode`, `safari-xcode`, `app` / `safari-app`).
- Update `PUBLISHING.md`: update Marketplace Summary table, shared pre-flight checklist, Safari Steps 2 & overwrite warning, and Releasing Future Updates to use `./build-safari.sh`.
- Update `CONTRIBUTING.md`: clarify `./build.sh` builds PWA + Chrome/Firefox extensions and note `./build-safari.sh` for Safari (macOS).
- Update `PRODUCT_VISION.md`: update build command examples and `pr-checks.yml` runner notes from macOS to Ubuntu.
- Ensure `tests/open-source-docs.test.js` and `tests/firefox-extension.test.js` doc assertions remain satisfied.

#### Artifact Rebuild
- Run `./build.sh` so `dist/firefox/shader-avatar-firefox-v1.0.2-source.zip` and `dist/firefox/release-manifest.json` are refreshed with the new SHA-256 of `build-extension.sh` (listed in `AMO_SOURCE_ROOT_FILES`).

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

---

## Edge Cases, Risks & Pitfalls

1. **`tests/extension-package.test.js` hidden dependency**: Line 505 reads `dist/safari/web-extension/manifest.json` directly. Without gating on `dist/safari`, `ubuntu-latest` CI would fail even after gating `tests/safari-extension.test.js`.
2. **`AMO_SOURCE_ROOT_FILES` SHA-256 drift**: `scripts/build-firefox.js` embeds `build-extension.sh` in the Firefox AMO source ZIP. Editing `build-extension.sh` without rebuilding `dist/firefox/` causes `tests/firefox-extension.test.js` checksum checks to fail.
3. **Catching only `Deno.errors.NotFound`**: Both `pathExists()` and the `Deno.stat()` guard in `tests/extension-package.test.js` must rethrow non-`NotFound` errors so real I/O or permission problems are never swallowed.
4. **Bash 3.2 empty arrays under `set -u`**: All new/updated shell scripts must guard every `"${arr[@]}"` expansion with `[[ ${#arr[@]} -gt 0 ]]`.
5. **Read-only test sandbox**: `deno test --allow-read` forbids `--allow-write` and `--allow-run`; keep all tests purely read-only (static script inspection and artifact checks).
6. **Preserving `tests/firefox-extension.test.js` doc check**: Keep `firefox` source ZIP wording in `build-extension.sh` usage text.

---

## Verification

### Automated Checks (for Luke to run manually)

- `deno fmt --check`
- `deno lint`
- `deno check src/*.js src/pwa/*.js src/shaders/*.js src/llm/*.js src/extension/*.js scripts/*.js`
- `deno test --allow-read tests/pr-checks.test.js tests/build-script.test.js tests/safari-extension.test.js tests/extension-package.test.js tests/firefox-extension.test.js tests/githooks.test.js tests/open-source-docs.test.js`
- `deno test --allow-read` (or `./test.sh --check`)

### Clean-Checkout CI Simulation (manual)

1. Remove `dist/safari/` and `safari/`, run `./build.sh`, then run `deno test --allow-read` — verify 0 failures and only the 2 Safari artifact tests ignored in `tests/safari-extension.test.js`.
2. Run `./build-safari.sh --no-xcode` and confirm the `dist/safari/` test executes and passes.
3. Run `./build-safari.sh` on macOS (with Xcode) and confirm both Safari artifact tests execute and pass.
4. Run `./build-extension.sh safari` and `./build.sh --no-xcode` and confirm both exit non-zero pointing to `./build-safari.sh`.
