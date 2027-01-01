import assert from "node:assert/strict";

const ROOT_URL = new URL("../", import.meta.url);
const BUILD_SH_URL = new URL("build.sh", ROOT_URL);
const BUILD_EXT_SH_URL = new URL("build-extension.sh", ROOT_URL);

Deno.test("build.sh exists, is executable, and uses bash strict mode", async () => {
  const stat = await Deno.stat(BUILD_SH_URL);
  assert.equal(stat.isFile, true);
  assert.ok(stat.mode !== null && (stat.mode & 0o111) !== 0, "build.sh must be executable");

  const script = await Deno.readTextFile(BUILD_SH_URL);
  assert.ok(script.startsWith("#!/usr/bin/env bash\n"), "build.sh must use bash shebang");
  assert.match(script, /^set -euo pipefail$/m, "build.sh must enable strict mode");
});

Deno.test("build.sh documents --serve, --port, --subpath, ./build-safari.sh, and forwarding examples", async () => {
  const script = await Deno.readTextFile(BUILD_SH_URL);

  assert.match(script, /Options \(forwarded to \.\/build-pwa\.sh\):/);
  assert.match(script, /--serve\s+Build targets and serve dist\/pwa\/ locally/);
  assert.match(script, /--port <port>\s+Port to serve on with --serve/);
  assert.match(script, /--subpath <path>\s+Mount dist\/pwa\/ at \/<path>\/ when used with --serve/);
  assert.match(script, /Options \(forwarded to \.\/build-safari\.sh\):/);
  assert.match(script, /\.\/build-pwa\.sh \[options\]/);
  assert.match(script, /\.\/build-extension\.sh \[options\] \[target \.\.\.\]/);
  assert.match(script, /\.\/build-safari\.sh \[options\] \[target \.\.\.\]/);
  assert.match(script, /without Safari/i);
  assert.match(script, /\.\/build\.sh --serve$/m);
  assert.match(script, /\.\/build\.sh --serve --port 4173$/m);
});

Deno.test("build.sh parses and forwards PWA options and builds extensions and Safari before serving", async () => {
  const script = await Deno.readTextFile(BUILD_SH_URL);

  assert.match(script, /--serve\)/);
  assert.match(script, /--port\)/);
  assert.match(script, /--port=\*\)/);
  assert.match(script, /--subpath\)/);
  assert.match(script, /--subpath=\*\)/);

  const serveBlockStart = script.indexOf('if [[ "$SERVE" -eq 1 ]]; then');
  assert.ok(serveBlockStart !== -1, "Must branch on SERVE=1");
  const serveBlock = script.slice(serveBlockStart);
  const elseIdx = serveBlock.indexOf("\nelse\n");
  assert.ok(elseIdx !== -1, "SERVE=1 branch must have an else branch");

  const servingPath = serveBlock.slice(0, elseIdx);
  const extIdx = servingPath.indexOf("run_extensions");
  const safariIdx = servingPath.indexOf("run_safari");
  const pwaIdx = servingPath.indexOf('exec "$ROOT_DIR/build-pwa.sh" "${PWA_OPTS[@]}"');
  assert.ok(extIdx !== -1, "Serving path must run extension builds");
  assert.ok(safariIdx !== -1, "Serving path must run explicit Safari builds");
  assert.ok(pwaIdx !== -1, "Serving path must exec build-pwa.sh with PWA_OPTS");
  assert.ok(extIdx < pwaIdx, "Extensions must finish building before build-pwa.sh --serve runs");
  assert.ok(safariIdx < pwaIdx, "Safari must finish building before build-pwa.sh --serve runs");
});

Deno.test("build.sh excludes Safari from all/extensions and delegates explicit safari targets to build-safari.sh", async () => {
  const script = await Deno.readTextFile(BUILD_SH_URL);

  const allCase = script.match(/\ball\)\n([\s\S]*?)\n\s*;;/);
  assert.ok(allCase, "Must handle all target");
  assert.equal(/RUN_SAFARI=1/.test(allCase[1]), false, "all target must not enable RUN_SAFARI");

  const extensionsCase = script.match(/\bextensions\)\n([\s\S]*?)\n\s*;;/);
  assert.ok(extensionsCase, "Must handle extensions target");
  assert.equal(
    /RUN_SAFARI=1/.test(extensionsCase[1]),
    false,
    "extensions target must not enable RUN_SAFARI",
  );

  const defaultBlock = script.match(/if \[\[ "\$TARGETS_SET" -eq 0 \]\]; then\n([\s\S]*?)\nfi/);
  assert.ok(defaultBlock, "Must set default targets when none specified");
  assert.equal(
    /RUN_SAFARI=1/.test(defaultBlock[1]),
    false,
    "Default target must not enable RUN_SAFARI",
  );

  assert.match(
    script,
    /safari\|safari-xcode\|safari-app\)\n[\s\S]*?RUN_SAFARI=1\n[\s\S]*?SAFARI_TARGETS\+=\("\$1"\)/,
    "Explicit Safari targets must set RUN_SAFARI=1 and populate SAFARI_TARGETS",
  );
  assert.match(script, /--no-xcode\|--safari-app\)\n\s*SAFARI_OPTS\+=\("\$1"\)/);
  assert.match(script, /--derived-data\)/);
  assert.match(script, /--derived-data=\*\)/);
  assert.match(script, /--bundle-id\)/);
  assert.match(script, /--bundle-id=\*\)/);
  assert.match(script, /"\$ROOT_DIR\/build-safari\.sh"/);
});

Deno.test("build.sh guards empty array expansions safely for macOS Bash 3.2", async () => {
  const script = await Deno.readTextFile(BUILD_SH_URL);

  assert.match(script, /if \[\[ \$\{#PWA_OPTS\[@\]\} -gt 0 \]\]; then/);
  assert.match(script, /if \[\[ \$\{#EXT_OPTS\[@\]\} -gt 0 \]\]; then/);
  assert.match(script, /elif \[\[ \$\{#EXT_TARGETS\[@\]\} -gt 0 \]\]; then/);
  assert.match(script, /if \[\[ \$\{#ext_args\[@\]\} -gt 0 \]\]; then/);
  assert.match(script, /if \[\[ \$\{#SAFARI_OPTS\[@\]\} -gt 0 \]\]; then/);
  assert.match(script, /if \[\[ \$\{#SAFARI_TARGETS\[@\]\} -gt 0 \]\]; then/);
  assert.match(script, /if \[\[ \$\{#safari_args\[@\]\} -gt 0 \]\]; then/);
});

Deno.test("build.sh validates incompatible target/option combinations and bad option values", async () => {
  const script = await Deno.readTextFile(BUILD_SH_URL);

  assert.match(
    script,
    /if \[\[ "\$RUN_EXT" -eq 0 && \$\{#EXT_OPTS\[@\]\} -gt 0 \]\]; then/,
    "Must reject extension options when no extension target is requested",
  );
  assert.match(
    script,
    /if \[\[ "\$RUN_PWA" -eq 0 && \$\{#PWA_OPTS\[@\]\} -gt 0 \]\]; then/,
    "Must reject PWA options when pwa target is not requested",
  );
  assert.match(
    script,
    /if \[\[ "\$RUN_SAFARI" -eq 0 && \$\{#SAFARI_OPTS\[@\]\} -gt 0 \]\]; then/,
    "Must reject Safari options when no explicit Safari target is requested",
  );
  assert.match(script, /Error: --bundle-id requires a non-empty bundle identifier\./);
  assert.match(script, /Error: --derived-data requires a directory path\./);
  assert.match(script, /Error: Safari options .*\.\/build-safari\.sh/);
  assert.match(script, /Error: --port requires an integer between 1 and 65535\./);
  assert.match(script, /Error: --subpath requires a non-empty relative path\./);
  assert.match(
    script,
    /if \[\[ "\$PWA_SUBPATH_SET" -eq 1 && "\$SERVE" -ne 1 \]\]; then/,
    "Must reject --subpath without --serve",
  );
  assert.match(script, /Error: --subpath requires --serve\./);
  assert.match(
    script,
    /effective_port="\$\{PWA_PORT:-\$\{PORT:-8123\}\}"/,
    "Must validate explicit --port or inherited PORT env var",
  );
  assert.match(
    script,
    /\^\[1-9\]\[0-9\]\*\$/,
    "Port regex must reject 0, non-numeric, and leading-zero values",
  );
  assert.match(
    script,
    /\(\( effective_port < 1 \|\| effective_port > 65535 \)\)/,
    "Must reject out-of-range port numbers",
  );
});

Deno.test("build-extension.sh excludes Safari and directs legacy Safari targets/flags to build-safari.sh", async () => {
  const script = await Deno.readTextFile(BUILD_EXT_SH_URL);

  assert.equal(/scripts\/build-safari\.js/.test(script), false, "Must not invoke build-safari.js");
  assert.equal(/\bxcrun\b/.test(script), false, "Must not invoke xcrun");
  assert.equal(/\bxcodebuild\b/.test(script), false, "Must not invoke xcodebuild");
  assert.equal(/\bXCODE_PROJECT\b/.test(script), false, "Must not define XCODE_PROJECT");
  assert.equal(/\bSAFARI_BUNDLE_ID\b/.test(script), false, "Must not reference SAFARI_BUNDLE_ID");

  const allCase = script.match(/\ball\)\n([\s\S]*?)\n\s*;;/);
  assert.ok(allCase, "Must handle all target");
  assert.match(allCase[1], /DO_CWS=1/);
  assert.match(allCase[1], /DO_FIREFOX=1/);
  assert.equal(/DO_SAFARI/.test(allCase[1]), false, "all must not enable DO_SAFARI");

  const defaultBlock = script.match(/if \[\[ "\$TARGETS_SET" -eq 0 \]\]; then\n([\s\S]*?)\nfi/);
  assert.ok(defaultBlock, "Must set default targets when none specified");
  assert.match(defaultBlock[1], /DO_CWS=1/);
  assert.match(defaultBlock[1], /DO_FIREFOX=1/);
  assert.equal(/DO_SAFARI/.test(defaultBlock[1]), false, "default must not enable DO_SAFARI");

  assert.match(
    script,
    /\.\/build-safari\.sh/,
    "usage() and errors must reference ./build-safari.sh",
  );
  assert.match(
    script,
    /safari\|safari-xcode\|safari-app\)\n[\s\S]*?\.\/build-safari\.sh[\s\S]*?exit 1/,
    "Must reject legacy Safari targets with migration message",
  );
  assert.match(
    script,
    /--no-xcode\|--safari-app\|--derived-data\|--derived-data=\*\)\n[\s\S]*?\.\/build-safari\.sh[\s\S]*?exit 1/,
    "Must reject legacy Safari flags with migration message",
  );
});
