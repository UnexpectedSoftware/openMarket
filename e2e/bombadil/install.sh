#!/bin/sh
# Download Bombadil 0.8.1 and refuse the file unless its SHA-256 matches.
# The binary is installed under e2e/bombadil/bin/ (gitignored).
set -eu

VERSION=0.8.1
ROOT=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
DEST=${BOMBADIL_INSTALL_DEST:-$ROOT/bin/bombadil}

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)
    ASSET=bombadil-x86_64-linux
    SHA=5a776ff47bf7408dda3878abd13b8e7757bdf05ec3a7249fcb95b9764181023f
    ;;
  Linux-aarch64)
    ASSET=bombadil-aarch64-linux
    SHA=9290b443aa2bb179187a936974c9314dc00319b87c140d6de0f2127d5e41051c
    ;;
  Darwin-arm64)
    ASSET=bombadil-aarch64-darwin
    SHA=9ecba2e924612e403701975580e1f61b4cae1e2c1521aaa3a4d65c2ffda78d89
    ;;
  *)
    echo "No Bombadil ${VERSION} binary is pinned for $(uname -s)-$(uname -m)." >&2
    exit 1
    ;;
esac

checksum() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

mkdir -p "$(dirname "$DEST")"
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT

url="https://github.com/antithesishq/bombadil/releases/download/v${VERSION}/${ASSET}"
curl -fsSL -o "$tmp" "$url"
actual=$(checksum "$tmp")
if [ "$actual" != "$SHA" ]; then
  echo "Bombadil checksum mismatch for ${ASSET}." >&2
  echo "expected ${SHA}" >&2
  echo "actual   ${actual}" >&2
  exit 1
fi

mv "$tmp" "$DEST"
trap - EXIT
chmod 755 "$DEST"

version=$("$DEST" --version 2>&1 || true)
printf '%s\n' "$version"
printf '%s\n' "$version" | grep -q "${VERSION}" || {
  echo "Bombadil --version did not report ${VERSION}." >&2
  exit 1
}
echo "Installed ${DEST}"
