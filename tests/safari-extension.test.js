import assert from "node:assert/strict";
import {
  convertSafariXcodeProject,
  createSafariManifest,
  SAFARI_EXTENSION_VERSION,
} from "../scripts/build-safari.js";

const ROOT = new URL("../", import.meta.url);

function pathExists(url) {
  try {
    Deno.statSync(url);
    return true;
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) return false;
    throw err;
  }
}

async function sha256Hex(bytes) {
  const buf = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.test("createSafariManifest strips Chrome-only keys and adds Safari 16.4+ settings, Retina icons, and web_accessible_resources", () => {
  const chromeManifest = {
    manifest_version: 3,
    name: "Shader Avatar: Real-time Video Avatar",
    short_name: "ShaderAvatar",
    description:
      "Audio-reactive shader avatars for Google Meet, Zoom, Slack, Microsoft Teams, and all WebRTC-compatible calls (100% local WebGL2).",
    version: "1.0.4",
    version_name: "1.0.4",
    minimum_chrome_version: "111",
    action: { default_title: "Shader Avatar" },
    icons: { "16": "icons/icon-16.png", "128": "icons/icon-128.png" },
  };
  const snapshot = structuredClone(chromeManifest);

  const safari = createSafariManifest(chromeManifest);
  assert.deepEqual(chromeManifest, snapshot, "Input manifest must not be mutated");
  assert.equal(safari.name, chromeManifest.name);
  assert.equal(safari.description, chromeManifest.description);
  assert.equal(safari.short_name, chromeManifest.short_name);
  assert.equal(safari.action?.default_title, chromeManifest.action.default_title);
  assert.equal(safari.minimum_chrome_version, undefined);
  assert.equal(safari.version, SAFARI_EXTENSION_VERSION);
  assert.equal(safari.version, "1.0.0");
  assert.equal(safari.version_name, undefined);
  assert.equal(createSafariManifest(chromeManifest, { version: "1.2.3" }).version, "1.2.3");
  for (const badVersion of ["", "1.0.0-beta", 100]) {
    assert.throws(
      () => createSafariManifest(chromeManifest, { version: badVersion }),
      /Invalid Safari extension version/,
    );
  }
  assert.equal(safari.icons["256"], "icons/icon-256.png");
  assert.equal(safari.icons["512"], "icons/icon-512.png");
  assert.equal(safari.browser_specific_settings?.safari?.strict_min_version, "16.4");
  assert.deepEqual(safari.web_accessible_resources, [
    {
      resources: ["page-bridge.js"],
      matches: ["https://*/*", "http://localhost/*", "http://127.0.0.1/*"],
    },
  ]);
});

Deno.test({
  name: "dist/safari/web-extension/ and release-manifest.json are complete and SHA-256 verified",
  ignore: !pathExists(new URL("dist/safari", ROOT)),
  async fn() {
    const releaseManifest = JSON.parse(
      await Deno.readTextFile(new URL("dist/safari/release-manifest.json", ROOT)),
    );
    const manifest = JSON.parse(
      await Deno.readTextFile(new URL("dist/safari/web-extension/manifest.json", ROOT)),
    );

    assert.equal(releaseManifest.version, "1.0.0");
    assert.equal(manifest.version, "1.0.0");
    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.name, "Shader Avatar: Real-time Video Avatar");
    assert.equal(manifest.short_name, "ShaderAvatar");
    assert.equal(manifest.action?.default_title, "Shader Avatar");
    assert.ok(
      manifest.description.length <= 132,
      `manifest.description exceeds 132 chars (${manifest.description.length})`,
    );
    assert.match(manifest.description, /Google Meet/i);
    assert.match(manifest.description, /Zoom/i);
    assert.match(manifest.description, /Slack/i);
    assert.match(manifest.description, /Microsoft Teams/i);
    assert.match(manifest.description, /WebRTC/i);
    assert.equal(manifest.minimum_chrome_version, undefined);
    assert.equal(manifest.browser_specific_settings?.safari?.strict_min_version, "16.4");
    assert.equal(releaseManifest.entryCount, releaseManifest.entries.length);

    for (const size of [16, 32, 48, 128, 256, 512]) {
      const iconBytes = await Deno.readFile(
        new URL(`dist/safari/web-extension/icons/icon-${size}.png`, ROOT),
      );
      assert.deepEqual(
        Array.from(iconBytes.slice(0, 8)),
        [137, 80, 78, 71, 13, 10, 26, 10],
        `Safari icon-${size}.png must be valid PNG`,
      );
    }

    for (const entry of releaseManifest.entries) {
      const data = await Deno.readFile(new URL(`dist/safari/web-extension/${entry.path}`, ROOT));
      assert.equal(data.length, entry.sizeBytes, `Size mismatch for ${entry.path}`);
      assert.equal(await sha256Hex(data), entry.sha256, `SHA-256 mismatch for ${entry.path}`);
    }
  },
});

Deno.test("content-script.js supports browser || chrome and Safari 16.4-17.x BRIDGE_PING script fallback", async () => {
  const cs = await Deno.readTextFile(new URL("extension/content-script.js", ROOT));
  assert.match(cs, /globalThis\.browser\s*\|\|\s*globalThis\.chrome/);
  assert.match(cs, /BRIDGE_PING/);
  assert.match(cs, /BRIDGE_PONG/);
  assert.match(cs, /ext\.runtime\.getURL\(\s*["']page-bridge\.js["']\s*\)/);
});

Deno.test({
  name: "generated Safari Xcode project exists with macOS & iOS extension targets",
  ignore: !pathExists(new URL("safari", ROOT)),
  async fn() {
    const pbxproj = await Deno.readTextFile(
      new URL("safari/Shader Avatar/Shader Avatar.xcodeproj/project.pbxproj", ROOT),
    );
    assert.match(pbxproj, /Shader Avatar Extension/);
    assert.match(pbxproj, /com\.shaderavatar\.extension/);
  },
});

Deno.test("convertSafariXcodeProject decodes percent-encoded spaces from rootUrl", async () => {
  const mkdirCalls = [];
  const commandCalls = [];

  await convertSafariXcodeProject({
    rootUrl: new URL("file:///tmp/Shader%20Avatar%20Manager/"),
    mkdir: async (path) => {
      mkdirCalls.push(path);
    },
    runCommand: async (command, args) => {
      commandCalls.push({ command, args });
      return { success: true, code: 0, stdout: "", stderr: "" };
    },
  });

  assert.deepEqual(mkdirCalls, ["/tmp/Shader Avatar Manager/safari"]);
  assert.equal(commandCalls.length, 1);
  assert.equal(commandCalls[0].command, "xcrun");
  assert.deepEqual(commandCalls[0].args, [
    "safari-web-extension-converter",
    "/tmp/Shader Avatar Manager/dist/safari/web-extension",
    "--project-location",
    "/tmp/Shader Avatar Manager/safari",
    "--app-name",
    "Shader Avatar",
    "--bundle-identifier",
    "com.shaderavatar.extension",
    "--swift",
    "--copy-resources",
    "--no-open",
    "--no-prompt",
    "--force",
  ]);
});

Deno.test("convertSafariXcodeProject resolves default workspace paths without percent-encoding", async () => {
  const mkdirCalls = [];
  const commandCalls = [];

  await convertSafariXcodeProject({
    mkdir: async (path) => {
      mkdirCalls.push(path);
    },
    runCommand: async (command, args) => {
      commandCalls.push({ command, args });
      return { success: true, code: 0, stdout: "", stderr: "" };
    },
  });

  assert.equal(mkdirCalls.length, 1);
  assert.ok(!mkdirCalls[0].includes("%20"));
  assert.ok(mkdirCalls[0].endsWith("/safari"));
  assert.equal(commandCalls.length, 1);
  assert.equal(commandCalls[0].command, "xcrun");
  assert.ok(!commandCalls[0].args[1].includes("%20"));
  assert.ok(commandCalls[0].args[1].endsWith("/dist/safari/web-extension"));
  assert.equal(commandCalls[0].args[3], mkdirCalls[0]);
});

Deno.test("convertSafariXcodeProject forwards custom overrides and creates custom projectLocation", async () => {
  const mkdirCalls = [];
  const commandCalls = [];

  await convertSafariXcodeProject({
    webExtDir: "/custom/my ext",
    projectLocation: "/custom/xcode out",
    appName: "Custom Avatar",
    bundleIdentifier: "com.example.custom",
    mkdir: async (path) => {
      mkdirCalls.push(path);
    },
    runCommand: async (command, args) => {
      commandCalls.push({ command, args });
      return { success: true, code: 0, stdout: "", stderr: "" };
    },
  });

  assert.deepEqual(mkdirCalls, ["/custom/xcode out"]);
  assert.equal(commandCalls.length, 1);
  assert.deepEqual(commandCalls[0].args, [
    "safari-web-extension-converter",
    "/custom/my ext",
    "--project-location",
    "/custom/xcode out",
    "--app-name",
    "Custom Avatar",
    "--bundle-identifier",
    "com.example.custom",
    "--swift",
    "--copy-resources",
    "--no-open",
    "--no-prompt",
    "--force",
  ]);
});

Deno.test("convertSafariXcodeProject throws with exit code and stderr when converter fails", async () => {
  await assert.rejects(
    () =>
      convertSafariXcodeProject({
        rootUrl: new URL("file:///tmp/Shader%20Avatar%20Manager/"),
        mkdir: async () => {},
        runCommand: async () => ({
          success: false,
          code: 64,
          stdout: "",
          stderr: "Could not find extension",
        }),
      }),
    (err) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /exit 64/);
      assert.match(err.message, /Could not find extension/);
      return true;
    },
  );
});

const BUILD_SAFARI_SH_URL = new URL("build-safari.sh", ROOT);

Deno.test("build-safari.sh exists, is executable, uses bash strict mode, and has no header comment", async () => {
  const stat = await Deno.stat(BUILD_SAFARI_SH_URL);
  assert.equal(stat.isFile, true);
  assert.ok(stat.mode !== null && (stat.mode & 0o111) !== 0, "build-safari.sh must be executable");

  const script = await Deno.readTextFile(BUILD_SAFARI_SH_URL);
  assert.ok(
    script.startsWith("#!/usr/bin/env bash\nset -euo pipefail\n"),
    "build-safari.sh must start with bash shebang and strict mode with no header comment",
  );
});

Deno.test("build-safari.sh documents targets, options, and SAFARI_BUNDLE_ID in usage()", async () => {
  const script = await Deno.readTextFile(BUILD_SAFARI_SH_URL);
  assert.match(script, /usage\(\)\s*\{/);

  for (
    const token of [
      "safari",
      "safari-xcode",
      "app",
      "safari-app",
      "all",
      "--no-xcode",
      "--safari-app",
      "--derived-data",
      "--bundle-id",
      "SAFARI_BUNDLE_ID",
      "-h, --help",
    ]
  ) {
    assert.ok(script.includes(token), `build-safari.sh usage must document ${token}`);
  }
});

Deno.test("build-safari.sh supports --no-xcode, --bundle-id, and --safari-app/--derived-data", async () => {
  const script = await Deno.readTextFile(BUILD_SAFARI_SH_URL);

  assert.match(
    script,
    /deno run --allow-read --allow-write scripts\/build-safari\.js --no-xcode/,
    "--no-xcode must omit --allow-run",
  );
  assert.match(
    script,
    /BUNDLE_ID="\$\{SAFARI_BUNDLE_ID:-\}"/,
    "Must read SAFARI_BUNDLE_ID default",
  );
  assert.match(script, /--bundle-id\)/);
  assert.match(script, /--bundle-id=\*\)/);
  assert.match(
    script,
    /deno run --allow-read --allow-write --allow-run scripts\/build-safari\.js --bundle-id "\$BUNDLE_ID"/,
    "Must forward --bundle-id to scripts/build-safari.js",
  );
  assert.match(
    script,
    /DERIVED_DATA_PATH="\$\{DERIVED_DATA_PATH:-\/tmp\/shader-avatar-xcode-derived\}"/,
  );
  assert.match(script, /--derived-data\)/);
  assert.match(script, /--derived-data=\*\)/);
  assert.match(script, /--safari-app\)/);
  assert.match(script, /app\|safari-app\)/);
  assert.match(
    script,
    /xcodebuild -project "\$XCODE_PROJECT"[\s\S]*?-derivedDataPath "\$DERIVED_DATA_PATH"/,
  );
});

Deno.test("build-safari.sh guards required commands, missing Xcode project, and invalid arguments", async () => {
  const script = await Deno.readTextFile(BUILD_SAFARI_SH_URL);

  assert.match(
    script,
    /if \[\[ "\$DO_SAFARI" -eq 1 \]\]; then\s*\n\s*require_cmd deno/,
    "Must require deno when building Safari bundle",
  );
  assert.match(
    script,
    /if \[\[ "\$DO_SAFARI" -eq 1 && "\$NO_XCODE" -eq 0 \]\]; then\s*\n\s*require_cmd xcrun/,
    "Must require xcrun only when DO_SAFARI=1 and NO_XCODE=0",
  );
  assert.match(
    script,
    /if \[\[ "\$DO_SAFARI_APP" -eq 1 \]\]; then\s*\n\s*require_cmd xcodebuild/,
    "Must require xcodebuild only when DO_SAFARI_APP=1",
  );
  assert.match(
    script,
    /if \[\[ \( "\$DO_SAFARI" -eq 0 \|\| "\$NO_XCODE" -eq 1 \) && ! -d "\$XCODE_PROJECT" \]\]; then/,
    "Must fail when xcodebuild is requested and Xcode project does not exist",
  );
  assert.match(script, /Error: --derived-data requires a directory path\."\s*>&2/);
  assert.match(script, /Error: --bundle-id requires a non-empty bundle identifier\."\s*>&2/);
  assert.match(script, /Error: unknown option '\$1'\."\s*>&2/);
  assert.match(script, /Error: unknown target '\$1'\."\s*>&2/);
});
