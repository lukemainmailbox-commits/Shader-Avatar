#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: ./build-safari.sh [options] [target ...]

Targets (defaults to 'safari' when none specified):
  all           Build Safari Web Extension bundle (+ Xcode project unless --no-xcode)
  safari        Build Safari Web Extension bundle (+ Xcode project unless --no-xcode)
  safari-xcode  Alias for safari (generates safari/Shader Avatar/ Xcode project)
  app           Build unsigned macOS Debug Shader Avatar.app via xcodebuild
  safari-app    Alias for app

Options:
  --no-xcode             Skip xcrun safari-web-extension-converter (works cross-platform)
  --safari-app           Also build unsigned macOS Debug .app after building the bundle
  --derived-data <path>  Override xcodebuild -derivedDataPath
                         (default: $DERIVED_DATA_PATH or /tmp/shader-avatar-xcode-derived)
  --bundle-id <id>       Override bundle identifier for safari / safari-xcode
                         (default: $SAFARI_BUNDLE_ID or com.shaderavatar.extension)
  -h, --help             Show this help message and exit

Environment:
  SAFARI_BUNDLE_ID       Optional bundle identifier for safari / safari-xcode
                         (default: com.shaderavatar.extension)

Examples:
  ./build-safari.sh
  ./build-safari.sh --no-xcode
  ./build-safari.sh --bundle-id com.example.shaderavatar
  ./build-safari.sh safari --safari-app
  ./build-safari.sh app --derived-data /tmp/my-derived
EOF
}

require_cmd() {
  local cmd="$1"
  local hint="${2:-}"
  if ! command -v "$cmd" >/dev/null 2>&1; then
    if [[ -n "$hint" ]]; then
      echo "Error: '$cmd' is required ($hint)." >&2
    else
      echo "Error: '$cmd' is required but not installed or not on PATH." >&2
    fi
    exit 1
  fi
}

DO_SAFARI=0
DO_SAFARI_APP=0
NO_XCODE=0
WITH_SAFARI_APP=0
TARGETS_SET=0
DERIVED_DATA_PATH="${DERIVED_DATA_PATH:-/tmp/shader-avatar-xcode-derived}"
BUNDLE_ID="${SAFARI_BUNDLE_ID:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --no-xcode)
      NO_XCODE=1
      shift
      ;;
    --safari-app)
      WITH_SAFARI_APP=1
      shift
      ;;
    --derived-data)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "Error: --derived-data requires a directory path." >&2
        exit 1
      fi
      DERIVED_DATA_PATH="$2"
      shift 2
      ;;
    --derived-data=*)
      val="${1#--derived-data=}"
      if [[ -z "$val" ]]; then
        echo "Error: --derived-data requires a directory path." >&2
        exit 1
      fi
      DERIVED_DATA_PATH="$val"
      shift
      ;;
    --bundle-id)
      if [[ $# -lt 2 || -z "$2" ]]; then
        echo "Error: --bundle-id requires a non-empty bundle identifier." >&2
        exit 1
      fi
      BUNDLE_ID="$2"
      shift 2
      ;;
    --bundle-id=*)
      val="${1#--bundle-id=}"
      if [[ -z "$val" ]]; then
        echo "Error: --bundle-id requires a non-empty bundle identifier." >&2
        exit 1
      fi
      BUNDLE_ID="$val"
      shift
      ;;
    -*)
      echo "Error: unknown option '$1'." >&2
      echo "Run '$0 --help' for usage." >&2
      exit 1
      ;;
    all|safari|safari-xcode)
      TARGETS_SET=1
      DO_SAFARI=1
      shift
      ;;
    app|safari-app)
      TARGETS_SET=1
      DO_SAFARI_APP=1
      shift
      ;;
    *)
      echo "Error: unknown target '$1'." >&2
      echo "Run '$0 --help' for usage." >&2
      exit 1
      ;;
  esac
done

if [[ "$TARGETS_SET" -eq 0 ]]; then
  DO_SAFARI=1
fi

if [[ "$WITH_SAFARI_APP" -eq 1 ]]; then
  DO_SAFARI_APP=1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

XCODE_PROJECT="safari/Shader Avatar/Shader Avatar.xcodeproj"

if [[ "$DO_SAFARI" -eq 1 ]]; then
  require_cmd deno "install from https://deno.com/"
fi

if [[ "$DO_SAFARI" -eq 1 && "$NO_XCODE" -eq 0 ]]; then
  require_cmd xcrun "install Xcode command line tools or pass --no-xcode"
fi

if [[ "$DO_SAFARI_APP" -eq 1 ]]; then
  require_cmd xcodebuild "install Xcode on macOS to build Shader Avatar.app"
  if [[ ( "$DO_SAFARI" -eq 0 || "$NO_XCODE" -eq 1 ) && ! -d "$XCODE_PROJECT" ]]; then
    echo "Error: '$XCODE_PROJECT' does not exist yet. Run '$0' without --no-xcode first." >&2
    exit 1
  fi
fi

if [[ "$DO_SAFARI" -eq 1 ]]; then
  if [[ "$NO_XCODE" -eq 1 ]]; then
    echo "==> Building Safari Web Extension bundle (dist/safari/web-extension/, --no-xcode)..."
    deno run --allow-read --allow-write scripts/build-safari.js --no-xcode
  else
    echo "==> Building Safari Web Extension bundle and Xcode project..."
    if [[ -n "$BUNDLE_ID" ]]; then
      deno run --allow-read --allow-write --allow-run scripts/build-safari.js --bundle-id "$BUNDLE_ID"
    else
      deno run --allow-read --allow-write --allow-run scripts/build-safari.js
    fi
  fi
fi

if [[ "$DO_SAFARI_APP" -eq 1 ]]; then
  echo "==> Building unsigned macOS Debug app (derivedData: $DERIVED_DATA_PATH)..."
  xcodebuild -project "$XCODE_PROJECT" \
    -scheme "Shader Avatar (macOS)" \
    -configuration Debug \
    -derivedDataPath "$DERIVED_DATA_PATH" \
    CODE_SIGNING_ALLOWED=NO \
    build
  echo "Built app: $DERIVED_DATA_PATH/Build/Products/Debug/Shader Avatar.app"
fi

echo "Done."
