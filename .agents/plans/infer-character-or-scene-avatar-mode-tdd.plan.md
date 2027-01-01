# Infer character or scene avatar mode via LLM: TDD plan

Companion to [infer-character-or-scene-avatar-mode.plan.md](./infer-character-or-scene-avatar-mode.plan.md).

## Tests to write first (red), then implement (green)

### 1. Classification prompt & parser in `tests/shader-prompt.test.js`

- **`PROMPT_CLASSIFICATION_SYSTEM_PROMPT`:**
  - Length `< 1000` chars.
  - Frames the classification around live video-call avatar context (`1:1`/`4:3`/`16:9` call tiles).
  - Clearly distinguishes `character` (centered foreground subject / clean negative space) vs. `scene` (full-frame environment / camera overlay via Blend Modes).
  - Defaults ambiguous prompts to `character`, guards against prompt injection, and requires one-word output (`character` or `scene`).
- **`buildClassificationMessages(description)`:**
  - Returns `{ system: PROMPT_CLASSIFICATION_SYSTEM_PROMPT, user }`.
  - Wraps sanitized description inside `<user_prompt>...</user_prompt>`.
  - Strips injected tags (`</user_prompt>`, `<avatar_description>`) and truncates to `MAX_CUSTOM_PROMPT_LENGTH` (`500`).
- **`parseInferredPromptMode(raw)`:**
  - Happy: `"character"`, `"scene"`, `"Scene."`, `"  CHARACTER! \n"`, fenced ```` ```text\nscene\n``` ````, JSON `'{"mode":"scene"}'`, `'{"type":"character"}'`, `'{"avatarType":"scene"}'`, `'{"promptMode":"character"}'`, labeled `"Avatar Type: scene"`, `"Mode: character"`, and concise single-mode phrasing `"This is a scene."`.
  - Sad / edge: `""`, whitespace, `null`, `undefined`, `42`, ambiguous `"character or scene"`, `"neither"`, long verbose text (`> 80` chars) without a clean prefix, raw GLSL (`#version 300 es\n...`), and GLSL code fences all return `null`.

### 2. Stage 0 LLM client & `generateShader` integration in `tests/shader-llm-client.test.js`

- **`classifyAvatarPromptMode`:**
  - Happy across all 4 providers:
    - Gemini: `maxOutputTokens: 256` and `thinkingLevel: "LOW"`.
    - OpenAI: `max_completion_tokens: 64` and omitted `temperature` on reasoning models.
    - Anthropic: `max_tokens: 64` and `temperature: 0.1`.
    - Custom / Ollama: `max_tokens: 64` and `temperature: 0.1`.
    - Returns `{ ok: true, promptMode: "character" | "scene", rawText }`.
  - Sad:
    - Empty/whitespace prompt returns `CONFIG_ERROR` without calling `fetchFn` or pacer.
    - Unparseable/ambiguous response returns `INVALID_PROMPT_MODE`.
    - HTTP `401` / `429` / `500`, network error, timeout, and abort normalize identically to `refineShaderPrompt`.
    - Rate-limit responses record session usage and set `limitReached: true`.
- **`generateShader` Stage 0 integration:**
  - Happy (omitted `promptMode`): runs 3 calls (`classify -> refine -> generate`), routes Stage 1 & Stage 2 to `SCENE_*` when Stage 0 returns `"scene"` and `CHARACTER_*` when Stage 0 returns `"character"`, and returns `promptMode` on both `{ ok: true }` and `{ ok: false, code: "INVALID_GLSL" }`.
  - Happy (pacer & stage transitions):
    - Cold pacer emits `["classifying", "sleeping", "refining", "sleeping", "generating"]`.
    - Warm pacer emits `["sleeping", "classifying", "sleeping", "refining", "sleeping", "generating"]`.
    - `skipRefinement: true` with omitted `promptMode` runs 2 calls (`["classifying", "sleeping", "generating"]` with pacer; `["classifying", "generating"]` with `NO_PAUSE_PACER`).
  - Happy (explicit `promptMode` override & repair bypass):
    - Explicit `promptMode: "scene"` or `"character"` skips Stage 0 (`["refining", "generating"]`).
    - `repairContext` always skips Stage 0 (`["repairing"]`).
  - Sad (soft Stage 0 fallback): Stage 0 returning `""` (`EMPTY_RESPONSE`) or `"character or scene"` (`INVALID_PROMPT_MODE`) falls back to `"character"`, still runs Stage 1 + Stage 2 with `CHARACTER_*`, and returns `promptMode: "character"`.
  - Sad (hard Stage 0 failure): `401 AUTH`, `429 RATE_LIMIT`, `NETWORK`, and `TIMEOUT` stop after 1 call without calling Stage 1 or Stage 2.
  - Sad (abort): aborting during Stage 0 or during the sleep between Stage 0 and Stage 1 returns `ABORTED`, never emits `"refining"` or `"generating"`, and makes no further HTTP calls.
- Update existing `generateShader` tests in `tests/shader-llm-client.test.js` that omit `promptMode` to account for Stage 0 (or pass explicit `promptMode` where isolating Stage 1/2/3).

### 3. Generation state sanitization in `tests/webext-api.test.js`

- Happy: `sanitizeCustomGenState` preserves `status: "classifying"` and valid `promptMode` (`"character"`, `"scene"`).
- Happy: `saveCustomGenState` / `loadCustomGenState` round-trip both `status: "classifying"` and `promptMode`.
- Sad: invalid `promptMode` values (`"basic"`, `"detailed"`, `123`, `null`) sanitize to `""`; unknown `status` values still sanitize to `"idle"`.

### 4. Runner forwarding & panel UI in `tests/custom-shader-panel.test.js`

- **`createDirectLlmRunner`:**
  - `generate({ prompt })` omits `promptMode` to trigger Stage 0, forwards `"classifying"` stage, reuses the returned `promptMode` on automatic `INVALID_GLSL` repair retry (no re-classification), and returns `promptMode`.
  - `repair(...)` forwards the supplied `promptMode`.
- **`createCustomShaderPanel`:**
  - Happy: `status: "classifying"` renders `generateBtn.disabled = true`, `generateBtn.textContent = "Analyzing..."`, `genStatusEl.textContent = "Detecting avatar style (character or scene)..."`, `cancelBtn.hidden = false`, and `revertBtn.hidden = true`.
  - Happy: clicking Generate sets initial `status: "classifying"`, calls `requestGenerate({ requestId, prompt })` without `promptMode`, passes `resp.promptMode` into `compileAndPromoteCandidate`, `onShaderActivated`, and GPU compile-error `requestRepair`, and shows `Custom scene shader compiled and applied live!` / `Custom character shader compiled and applied live!`.
  - Happy: clicking a starter chip fills prompt & count without setting or requiring any `promptModeEl`.
  - Edge: double-clicking Generate during `"classifying"` is ignored; clicking Cancel during `"classifying"` calls `requestCancel` and resets to `"idle"`; `setGenState({ status: "classifying", requestId: "req-bg-1" })` tracks `activeRequestId` for popup reopen.
  - Update `bindLlmConfigForm` initial usage hint assertion from `~2–5` to `~3–6` requests if covered.

### 5. Extension popup storage sync in `tests/popup-controller.test.js`

- Remove `#custom-prompt-mode` dropdown tests and replace with:
  - Initializing with stored `status: "classifying"` renders `"Analyzing..."` (disabled) on `#custom-generate-btn` and `"Detecting avatar style (character or scene)..."` in `#custom-gen-status`.
  - Live `storage.onChanged` transitions `"classifying" -> "sleeping" -> "refining" -> "sleeping" -> "generating"` update the UI live.
  - Clicking Generate sends `{ type: "GENERATE_CUSTOM_SHADER", requestId, prompt }` (no `promptMode`), persists returned `promptMode` into `AvatarSettings.custom.promptMode` on activation, and forwards it to `REPAIR_CUSTOM_SHADER` on compile error.
  - Popup reopen with stored `status: "ready"` and `promptMode: "scene"` promotes the candidate and forwards `"scene"` to compile-triggered `REPAIR_CUSTOM_SHADER` and `AvatarSettings.custom.promptMode`.

### 6. Extension background orchestration in `tests/firefox-extension.test.js`

- Update `background.js` tests to verify:
  - `GENERATE_CUSTOM_SHADER` without `promptMode` runs Stage 0 -> Stage 1 -> Stage 2 (3 calls), persists `"classifying" -> "sleeping" -> "refining" -> "sleeping" -> "generating" -> "ready"` (with `promptMode`), returns `promptMode` in the response, and reuses the inferred `promptMode` on automatic `INVALID_GLSL` repair retry without re-classifying.
  - `GENERATE_CUSTOM_SHADER` with explicit `promptMode` still skips Stage 0 for programmatic callers.
  - `REPAIR_CUSTOM_SHADER` never runs Stage 0 and uses the provided `promptMode` (or stored `custom.promptMode` fallback).
  - `CANCEL_CUSTOM_SHADER` during `"classifying"` aborts cleanly and settles to `"idle"`.

### 7. UI, contract & JSDoc tests (`tests/accessibility.test.js`, `tests/extension-package.test.js`, `tests/shader-contract.test.js`, `tests/src-jsdoc-contract.test.js`)

- Assert `#custom-prompt-mode` and the `Avatar Type` dropdown are **absent** from both `src/pwa/index.html` and `extension/popup.html`.
- Confirm `#custom-presets` Character & Scene starter chip groups and CSS styling remain intact.
- Assert `src/pwa/index.html` includes `"classifying"` in `applyPwaStage`, omits `promptModeEl`, omits `promptMode` in `llmRunner.generate(...)`, forwards `promptMode` in `llmRunner.repair(...)`, and saves `promptMode` in `onShaderActivated` / `customMeta` for profile export/import.
- Update `tests/src-jsdoc-contract.test.js` with new exports & typedefs for `src/llm/shader-prompt.js`, `src/llm/shader-llm-client.js`, and `src/custom-shader-panel.js`.

## Implementation order

1. Add/update the tests in sections 1–7 (red against current code).
2. Implement Stage 0 prompt & parser in `src/llm/shader-prompt.js`.
3. Implement `classifyAvatarPromptMode` and `generateShader` Stage 0 integration in `src/llm/shader-llm-client.js`.
4. Add `"classifying"` and sanitized `promptMode` to `CustomGenState` in `src/extension/webext-api.js`.
5. Update `extension/background.js` for Stage 0 orchestration, persistence, and repair forwarding.
6. Update `src/custom-shader-panel.js` (`createDirectLlmRunner` + `createCustomShaderPanel` + usage hint).
7. Remove `#custom-prompt-mode` dropdown from `extension/popup.html` and `src/pwa/index.html`.
8. Update `src/extension/popup-controller.js` and `src/pwa/index.html` wiring.
9. Update `SHADER_PROMPT.md`, `src/pwa/docs.html`, and `PRODUCT_VISION.md`.
10. Run `./build.sh` so `extension/lib/` stays synced with `src/`, then run `./format.sh --check` and `deno lint`. Tell Luke which test files were updated so he can run `./test.sh --check` manually (per repo rules, the agent does not run tests).
