#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: ./build-extension.sh [options] [target ...]

Targets (defaults to 'all' when none specified):
  all           Build cws and firefox (rebuilds extension/ automatically)
  extension     Rebuild unpacked Chrome/Edge/Brave/Arc extension/ bundle (alias: chrome)
  cws           Package Chrome Web Store release zip + store assets (dist/cws/)
  firefox       Build Firefox 140+ MV3 bundle, AMO-audited .xpi + source ZIP (dist/firefox/)
  firefox-lint  Lint dist/firefox/web-extension with web-ext via npx

Options:
  --lint        Also run web-ext lint after firefox/all
  -h, --help    Show this help message and exit

Note: Safari builds are handled by ./build-safari.sh.

Examples:
  ./build-extension.sh
  ./build-extension.sh extension
  ./build-extension.sh cws
  ./build-extension.sh firefox --lint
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

DO_EXTENSION=0
DO_CWS=0
DO_FIREFOX=0
DO_FIREFOX_LINT=0

WITH_LINT=0

TARGETS_SET=0
SAW_ALL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --lint)
      WITH_LINT=1
      shift
      ;;
    --no-xcode|--safari-app|--derived-data|--derived-data=*)
      echo "Error: '$1' moved to ./build-safari.sh. Run './build-safari.sh --help' for usage." >&2
      exit 1
      ;;
    -*)
      echo "Error: unknown option '$1'." >&2
      echo "Run '$0 --help' for usage." >&2
      exit 1
      ;;
    all)
      TARGETS_SET=1
      SAW_ALL=1
      DO_CWS=1
      DO_FIREFOX=1
      shift
      ;;
    extension|chrome)
      TARGETS_SET=1
      DO_EXTENSION=1
      shift
      ;;
    cws)
      TARGETS_SET=1
      DO_CWS=1
      shift
      ;;
    firefox)
      TARGETS_SET=1
      DO_FIREFOX=1
      shift
      ;;
    firefox-lint)
      TARGETS_SET=1
      DO_FIREFOX_LINT=1
      shift
      ;;
    safari|safari-xcode|safari-app)
      echo "Error: target '$1' moved to ./build-safari.sh. Run './build-safari.sh' instead." >&2
      exit 1
      ;;
    *)
      echo "Error: unknown target '$1'." >&2
      echo "Run '$0 --help' for usage." >&2
      exit 1
      ;;
  esac
done

if [[ "$TARGETS_SET" -eq 0 ]]; then
  SAW_ALL=1
  DO_CWS=1
  DO_FIREFOX=1
fi

if [[ "$WITH_LINT" -eq 1 && ( "$DO_FIREFOX" -eq 1 || "$SAW_ALL" -eq 1 ) ]]; then
  DO_FIREFOX_LINT=1
fi

# Skip standalone extension rebuild when another Deno packager already calls buildExtension()
if [[ "$DO_CWS" -eq 1 || "$DO_FIREFOX" -eq 1 ]]; then
  DO_EXTENSION=0
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [[ "$DO_EXTENSION" -eq 1 || "$DO_CWS" -eq 1 || "$DO_FIREFOX" -eq 1 ]]; then
  require_cmd deno "install from https://deno.com/"
fi

if [[ "$DO_FIREFOX_LINT" -eq 1 ]]; then
  require_cmd npx "install Node.js/npm to run web-ext lint"
  if [[ "$DO_FIREFOX" -eq 0 && ! -d "dist/firefox/web-extension" ]]; then
    echo "Error: 'dist/firefox/web-extension' does not exist. Run '$0 firefox' first." >&2
    exit 1
  fi
fi

if [[ "$DO_EXTENSION" -eq 1 ]]; then
  echo "==> Building unpacked extension bundle (extension/)..."
  deno run --allow-read --allow-write scripts/build-extension.js
fi

if [[ "$DO_CWS" -eq 1 ]]; then
  echo "==> Packaging Chrome Web Store release (dist/cws/)..."
  deno run --allow-read --allow-write scripts/package-cws.js
fi

if [[ "$DO_FIREFOX" -eq 1 ]]; then
  echo "==> Building and auditing Firefox MV3 extension (dist/firefox/)..."
  deno run --allow-read --allow-write scripts/build-firefox.js
fi

if [[ "$DO_FIREFOX_LINT" -eq 1 ]]; then
  echo "==> Linting Firefox extension with web-ext..."
  npx --yes web-ext lint -s dist/firefox/web-extension
fi

echo "Done."
