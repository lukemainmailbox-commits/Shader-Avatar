# Automate Firefox AMO Source ZIP — TDD Implementation Plan

> Specification plan: [automate-firefox-amo-source-zip.plan.md](./automate-firefox-amo-source-zip.plan.md)

## Goal

Implement [automate-firefox-amo-source-zip.plan.md](./automate-firefox-amo-source-zip.plan.md) using strict **Red -> Green -> Refactor** Test-Driven Development so `scripts/build-firefox.js` / `./build-extension.sh firefox` automatically produces a clean, deterministic, audited AMO source archive (`dist/firefox/shader-avatar-firefox-v<version>-source.zip`) with embedded reproducible build instructions and SHA-256 verification metadata.

## Scope

### In Scope

- Export `PAGE_BRIDGE_GRAPH` and `LIB_FILES` from `scripts/build-extension.js`.
- Add `AMO_SOURCE_REQUIRED_SCRIPTS`, `AMO_SOURCE_ROOT_FILES`, `AMO_SOURCE_README_NAME`, `collectAmoSourceFiles`, `generateAmoBuildReadme`, `auditAmoSourceEntries`, and `buildFirefoxAmoSourceArchive` in `scripts/build-firefox.js`, wired into `buildFirefoxExtension()` and `dist/firefox/release-manifest.json`.
- Update `build-extension.sh` help text, `PUBLISHING.md`, and `README.md` to reference `dist/firefox/shader-avatar-firefox-v1.0.1-source.zip`.
- Add read-only Deno unit and artifact-integrity tests (happy and sad paths) in `tests/firefox-extension.test.js`.

### Out of Scope

- Uploading automatically to AMO via `web-ext sign` / AMO REST API or storing Mozilla API credentials.
- Changing Chrome Web Store (`dist/cws/`), Safari (`dist/safari/`), or PWA (`dist/pwa/`) packaging.
- Adding third-party npm/Deno packages or changing `extension/manifest.json` runtime behavior.
- Bumping `FIREFOX_EXTENSION_VERSION` (keep `1.0.1`).

---

## Requirements Traceability Matrix

| ID | Requirement / Behavior | TDD Phase | Source File(s) | Target Test File(s) |
| --- | --- | --- | --- | --- |
| `AMO-1` | Exported build-graph constants (`PAGE_BRIDGE_GRAPH`, `LIB_FILES`) | Phase 1 | `scripts/build-extension.js` | `tests/firefox-extension.test.js` |
| `AMO-2` | Pure source entry audit (`auditAmoSourceEntries`) rejecting generated, extraneous, missing, duplicate, and traversal paths | Phase 1 | `scripts/build-firefox.js` | `tests/firefox-extension.test.js` |
| `AMO-3` | Deterministic AMO reviewer `README.md` generation (`generateAmoBuildReadme`) with input validation | Phase 2 | `scripts/build-firefox.js` | `tests/firefox-extension.test.js` |
| `AMO-4` | Clean repo source collection (`collectAmoSourceFiles`) excluding generated `extension/` artifacts & `src/pwa/`, failing clearly on missing required files | Phase 3 | `scripts/build-firefox.js` | `tests/firefox-extension.test.js` |
| `AMO-5` | End-to-end `buildFirefoxExtension()` source ZIP packaging (`dist/firefox/shader-avatar-firefox-v1.0.1-source.zip`) & `dist/firefox/release-manifest.json` SHA-256 integrity + embedded `README.md` verification | Phase 4 | `scripts/build-firefox.js` | `tests/firefox-extension.test.js` |
| `AMO-6` | CLI help and publishing docs (`build-extension.sh`, `PUBLISHING.md`, `README.md`) | Phase 5 | `build-extension.sh`, `PUBLISHING.md`, `README.md` | `tests/firefox-extension.test.js`, `tests/open-source-docs.test.js` |

---

## TDD Workflow & Harness Rules

1. **Red**: Write failing `Deno.test` cases (happy paths and realistic sad/edge paths) in `tests/firefox-extension.test.js` first.
2. **Green**: Implement the smallest production change needed to satisfy the tested behavior without refactoring unrelated code.
3. **Refactor**: Keep comments minimal and intent-focused; do not add file header comments to new files, and remove any existing top-of-file header comment if a modified file has one.
4. **Read-only test constraint**: Both `./test.sh` and `.github/workflows/pr-checks.yml` execute `deno test --allow-read` only (no `--allow-write` or `--allow-run`). Tests must not write temp files or spawn subprocesses.
5. **Manual test gate**: Per Luke's Coding Harness, do NOT run tests automatically; report which test files were updated so Luke runs `deno test --allow-read` and `deno check` manually.

---

## Ordered Phased TDD Implementation Steps

### Phase 1: Export Build-Graph Constants & Audit Source Entries (`AMO-1`, `AMO-2`)
**Target Source**: `scripts/build-extension.js`, `scripts/build-firefox.js`
**Target Tests**: `tests/firefox-extension.test.js`

#### Red — Tests to Write First
- **Happy path**: Pass a complete valid entry list containing `README.md`, `deno.json`, `LICENSE`, `build-extension.sh`, `extension/manifest.json`, all 3 required scripts (`scripts/build-extension.js`, `scripts/build-firefox.js`, `scripts/package-cws.js`), and every `src/` path from `PAGE_BRIDGE_GRAPH` and `LIB_FILES`; assert `auditAmoSourceEntries()` succeeds without throwing.
- **Sad paths**: Assert `auditAmoSourceEntries()` throws a clear error for:
  - Empty array or non-array input.
  - Duplicate entry paths.
  - Missing any required file: `README.md`, `deno.json`, `LICENSE`, `extension/manifest.json`, any script in `AMO_SOURCE_REQUIRED_SCRIPTS`, or any `src/` module in `PAGE_BRIDGE_GRAPH` / `LIB_FILES`.
  - Forbidden generated or extraneous paths:
    - `extension/page-bridge.js`
    - `extension/lib/avatar-engine.js`
    - `extension/icons/icon-128.png`
    - `src/pwa/index.html`
    - `dist/firefox/shader-avatar-firefox-v1.0.1.xpi`
    - `safari/Shader Avatar/Shader Avatar.xcodeproj`
    - `store/STORE_LISTING.md`
    - `tests/firefox-extension.test.js`
    - `.git/config`
    - `.agents/plans/automate-firefox-amo-source-zip.plan.md`
    - `extension/.DS_Store`
    - `src/Thumbs.db`
    - `src/foo.js.map`
    - `../secret`
    - `/etc/passwd`

#### Green — Implementation Changes
- Export `PAGE_BRIDGE_GRAPH` and `LIB_FILES` from `scripts/build-extension.js`.
- Export `AMO_SOURCE_REQUIRED_SCRIPTS`, `AMO_SOURCE_ROOT_FILES`, `AMO_SOURCE_README_NAME`, and `auditAmoSourceEntries(entryNames)` from `scripts/build-firefox.js`.

---

### Phase 2: Deterministic AMO Reviewer `README.md` Generation (`AMO-3`)
**Target Source**: `scripts/build-firefox.js`
**Target Tests**: `tests/firefox-extension.test.js`

#### Red — Tests to Write First
- **Happy path**: Call `generateAmoBuildReadme({ version, geckoId, minFirefoxVersion, denoVersion, xpiFile, xpiSha256 })` twice with identical inputs and assert:
  - Output strings are strictly identical (no wall-clock timestamps or machine-specific paths).
  - Output includes the add-on version, Gecko ID, minimum Firefox version, Deno version, zero external npm dependencies note, exact build command (`deno run --allow-read --allow-write scripts/build-firefox.js`), expected output `.xpi` path, expected `xpiSha256`, and a brief summary of what the build generates.
- **Sad paths**: Assert `generateAmoBuildReadme()` throws for:
  - Invalid `version` (`""`, `"1.0-beta"`, `123`).
  - Blank or non-string `denoVersion`.

#### Green — Implementation Changes
- Export `generateAmoBuildReadme()` in `scripts/build-firefox.js`, validating required inputs and formatting deterministic Markdown without timestamps or local paths.

---

### Phase 3: Clean Repository Source Collection (`AMO-4`)
**Target Source**: `scripts/build-firefox.js`
**Target Tests**: `tests/firefox-extension.test.js`

#### Red — Tests to Write First
- **Happy path**: Call `collectAmoSourceFiles()` against the repo root and assert it returns a sorted list containing:
  - `extension/manifest.json`, `deno.json`, `LICENSE`, `build-extension.sh`, all 3 required scripts, and every `src/` path from `PAGE_BRIDGE_GRAPH` and `LIB_FILES`.
  - Zero excluded generated/PWA/hidden paths even when `extension/page-bridge.js`, `extension/lib/`, and `extension/icons/` exist on disk.
- **Sad path**: Call `collectAmoSourceFiles(new URL("scripts/", ROOT))` (a directory missing required root/extension files) and assert it rejects with a `Firefox AMO Source:` error message.

#### Green — Implementation Changes
- Export `collectAmoSourceFiles(rootDirUrl = ROOT_URL)` in `scripts/build-firefox.js` to collect sorted, clean repo-relative paths and reject clearly when any required file is missing.

---

### Phase 4: Source ZIP Packaging & `release-manifest.json` Integration (`AMO-5`)
**Target Source**: `scripts/build-firefox.js`
**Target Tests**: `tests/firefox-extension.test.js`

#### Red — Tests to Write First
- Add a small read-only ZIP entry reader helper in `tests/firefox-extension.test.js` supporting both store (method `0`) and deflate (method `8` via `DecompressionStream("deflate-raw")`).
- Read `dist/firefox/release-manifest.json` and `dist/firefox/shader-avatar-firefox-v1.0.1-source.zip` and assert:
  - `releaseManifest.denoVersion`, `sourceZipFile` (`dist/firefox/shader-avatar-firefox-v1.0.1-source.zip`), `sourceZipSizeBytes`, `sourceZipSha256`, `sourceEntryCount`, and `sourceEntries` are present and valid.
  - The source ZIP starts with PKZIP signature (`PK\x03\x04`), matches `sourceZipSizeBytes` and `sourceZipSha256`, and its central directory entry count equals `sourceEntryCount`.
  - Central directory names pass `auditAmoSourceEntries()`.
  - Every non-`README.md` entry matches exact byte size and SHA-256 of the corresponding file on disk.
  - Extracted `README.md` matches its `sourceEntries` SHA-256 and contains `deno run --allow-read --allow-write scripts/build-firefox.js`, `releaseManifest.denoVersion`, and `releaseManifest.xpiSha256`.

#### Green — Implementation Changes
- Export `buildFirefoxAmoSourceArchive({ version, geckoId, minFirefoxVersion, xpiFile, xpiSha256, denoVersion, rootDirUrl })` in `scripts/build-firefox.js`, calling `collectAmoSourceFiles()`, `generateAmoBuildReadme()`, `auditAmoSourceEntries()`, and `buildZipArchive()`.
- Wire it into `buildFirefoxExtension()` to write `dist/firefox/shader-avatar-firefox-v<version>-source.zip`, extend `dist/firefox/release-manifest.json` additively, extend the return object with `sourceZipFile` and `sourceEntryCount`, and log both outputs.
- Run `deno run --allow-read --allow-write scripts/build-firefox.js` to regenerate `dist/firefox/`.

---

### Phase 5: CLI Help & Publishing Documentation (`AMO-6`)
**Target Source**: `build-extension.sh`, `PUBLISHING.md`, `README.md`
**Target Tests**: `tests/firefox-extension.test.js`, `tests/open-source-docs.test.js`

#### Red — Tests to Write First
- Assert `PUBLISHING.md` references `shader-avatar-firefox-v1.0.1-source.zip` (while keeping existing `MIT License` check in `tests/open-source-docs.test.js` intact).
- Assert `build-extension.sh` help output text notes that the `firefox` target also builds the AMO source ZIP.

#### Green — Implementation Changes
- Update `build-extension.sh` usage description for the `firefox` target.
- Update `PUBLISHING.md` (Marketplace Summary table and Firefox AMO Steps 4 & 6) to reference the automatically generated `dist/firefox/shader-avatar-firefox-v1.0.1-source.zip`.
- Update `README.md` Firefox build command description to mention the source ZIP.

---

## Files / Areas Likely to Be Touched

- **Modified source, doc & test files**:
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

## Edge Cases, Risks & Pitfalls

1. **Read-only test environment**: `deno test --allow-read` forbids `Deno.makeTempDir()` and `Deno.writeFile()` inside tests — use in-memory ZIP decompression (`DecompressionStream("deflate-raw")`) and read-only checks.
2. **ZIP compression methods**: `buildZipArchive()` picks store (method `0`) when deflate is not smaller and deflate (method `8`) otherwise; the test ZIP reader for `README.md` must support both.
3. **Self-contained rebuild inside extracted source ZIP**: Re-running `scripts/build-firefox.js` after extracting the source ZIP must succeed without `src/pwa/`, `scripts/build-safari.js`, `scripts/build-pwa.js`, or pre-existing generated `extension/page-bridge.js`, `extension/lib/`, or `extension/icons/`.
4. **CI quality gates**: Changes must satisfy `deno fmt --check`, `deno lint`, and `deno check src/*.js src/pwa/*.js src/shaders/*.js src/llm/*.js src/extension/*.js scripts/*.js` as configured in `.github/workflows/pr-checks.yml`.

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

and verify that the SHA-256 checksum of the newly built `dist/firefox/shader-avatar-firefox-v1.0.1.xpi` matches the workspace's `.xpi` byte-for-byte.
