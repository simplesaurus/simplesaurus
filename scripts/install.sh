#!/bin/sh
# Install Simplesaurus on Linux:
#
#   curl -fsSL <address>/install.sh | sh
#   curl -fsSL <address>/install.sh | sh -s -- --appimage
#
# It reads latest.json (written by `npm run release`, beside this script)
# for the newest version's packages, then installs one:
#
#   .deb       on Debian, Ubuntu, Mint and others with apt: installed with
#              apt (asks for your password), into the system's menus
#   AppImage   anywhere else, or with --appimage: into ~/Applications, with
#              a menu entry and icon for you alone; no password
#
# Either way the app updates itself after that (Settings → Updates).
#
#   --appimage    the AppImage even where the .deb would do
#   --deb         the .deb (needs apt)
#   --uninstall   remove the AppImage this script installed
#
# `npm run release` writes this file into the release folder with the
# address of latest.json filled in. SIMPLESAURUS_LATEST names another.

set -eu

LATEST="${SIMPLESAURUS_LATEST:-@LATEST_URL@}"
APP_DIR="$HOME/Applications"
APPIMAGE="$APP_DIR/Simplesaurus.AppImage"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
DESKTOP="$DATA/applications/simplesaurus.desktop"
ICON="$DATA/icons/hicolor/128x128/apps/simplesaurus.png"

say() { printf '%s\n' "$*"; }
fail() { printf 'Simplesaurus install: %s\n' "$*" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

kind=""
for arg in "$@"; do
  case "$arg" in
    --appimage) kind=appimage ;;
    --deb) kind=deb ;;
    --uninstall) kind=uninstall ;;
    -h|--help) sed -n '2,22p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fail "unknown option $arg (try --help)" ;;
  esac
done

if [ "$kind" = uninstall ]; then
  rm -f "$APPIMAGE" "$DESKTOP" "$ICON"
  has update-desktop-database && update-desktop-database "$DATA/applications" >/dev/null 2>&1 || true
  say "Removed the Simplesaurus AppImage and its menu entry. Your documents are kept."
  if has dpkg && dpkg -s simplesaurus >/dev/null 2>&1; then say "The .deb is installed too: remove it with  sudo apt remove simplesaurus"; fi
  exit 0
fi

[ "$(uname -s)" = Linux ] || fail "this script is for Linux."
case "$LATEST" in
  @*) fail "no download address: set SIMPLESAURUS_LATEST to the address of latest.json." ;;
  https://*) ;;
  *) fail "the download address must start with https:// ($LATEST)." ;;
esac
case "$(uname -m)" in
  x86_64|amd64) arch=x86_64 ;;
  aarch64|arm64) arch=aarch64 ;;
  *) fail "there is no Simplesaurus for $(uname -m) processors yet." ;;
esac

if has curl; then fetch() { curl -fsSL --proto '=https' --tlsv1.2 -o "$2" "$1"; }
elif has wget; then fetch() { wget -q --https-only -O "$2" "$1"; }
else fail "needs curl or wget to download: install one, then run this again."
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM

fetch "$LATEST" "$tmp/latest.json" || fail "couldn't download $LATEST. Check your connection and try again."

# The address of a package in latest.json (pretty-printed by release.mjs):
#   "linux-x86_64-deb": { "signature": "…", "url": "https://…" }
url_of() {
  awk -v key="\"linux-$arch-$1\"" '
    index($0, key) { inside = 1 }
    inside && /"url"/ { sub(/.*"url"[ \t]*:[ \t]*"/, ""); sub(/".*/, ""); print; exit }
    inside && /}/ { inside = 0 }
  ' "$tmp/latest.json"
}
version="$(sed -n 's/.*"version"[ \t]*:[ \t]*"\([^"]*\)".*/\1/p' "$tmp/latest.json" | head -n 1)"

if [ -z "$kind" ]; then
  if has apt-get && has dpkg && [ -n "$(url_of deb)" ]; then kind=deb; else kind=appimage; fi
fi
url="$(url_of "$kind")"
[ -n "$url" ] || fail "version ${version:-?} has no $kind for $arch processors."
case "$url" in https://*) ;; *) fail "latest.json gives a download that isn't https: $url" ;; esac

sudo_() { if [ "$(id -u)" = 0 ]; then "$@"; else has sudo || fail "needs sudo to install the .deb (or use --appimage)."; sudo "$@"; fi; }

if [ "$kind" = deb ]; then
  has apt-get || fail "the .deb needs apt: use --appimage instead."
  say "Downloading Simplesaurus $version (.deb)…"
  fetch "$url" "$tmp/simplesaurus.deb" || fail "couldn't download $url."
  # apt reads the file as its own user: let it into the folder.
  chmod 755 "$tmp"
  chmod 644 "$tmp/simplesaurus.deb"
  say "Installing (this asks for your password)…"
  sudo_ apt-get install -y "$tmp/simplesaurus.deb"
  say "Simplesaurus $version is installed. Open it from your applications menu."
  exit 0
fi

say "Downloading Simplesaurus $version (AppImage)…"
fetch "$url" "$tmp/Simplesaurus.AppImage" || fail "couldn't download $url."
chmod 755 "$tmp/Simplesaurus.AppImage"
mkdir -p "$APP_DIR" "$(dirname "$DESKTOP")" "$(dirname "$ICON")"
mv -f "$tmp/Simplesaurus.AppImage" "$APPIMAGE"

# The icon, from inside the AppImage (no FUSE needed to extract).
( cd "$tmp" && "$APPIMAGE" --appimage-extract '*.png' >/dev/null 2>&1 ) || true
icon="$(find "$tmp/squashfs-root" -maxdepth 1 -name '*.png' 2>/dev/null | head -n 1)"
[ -z "$icon" ] && icon="$(find "$tmp/squashfs-root" -path '*128x128/apps/*.png' 2>/dev/null | head -n 1)"
[ -n "$icon" ] && cp -f "$icon" "$ICON"

cat > "$DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Name=Simplesaurus
Comment=Write documents with citations, diagrams and notes
Exec="$APPIMAGE" %F
Icon=simplesaurus
Terminal=false
Categories=Office;WordProcessor;
MimeType=text/markdown;
StartupWMClass=simplesaurus
EOF
has update-desktop-database && update-desktop-database "$DATA/applications" >/dev/null 2>&1 || true

say "Simplesaurus $version is installed: $APPIMAGE"
say "Open it from your applications menu."
# AppImages run through FUSE 2, which newer systems (Ubuntu 22.04 and later)
# don't have unless asked.
if ! { ldconfig -p 2>/dev/null | grep -q 'libfuse\.so\.2'; } && ! [ -e /usr/lib/x86_64-linux-gnu/libfuse.so.2 ] && ! [ -e /usr/lib/libfuse.so.2 ]; then
  say ""
  say "It needs FUSE 2, which this computer may not have. If it doesn't open, install it:"
  if has apt-get; then say "  sudo apt install libfuse2   (libfuse2t64 on Ubuntu 24.04 and later)"
  elif has dnf; then say "  sudo dnf install fuse-libs"
  elif has pacman; then say "  sudo pacman -S fuse2"
  elif has zypper; then say "  sudo zypper install libfuse2"
  else say "  your system's FUSE 2 package (libfuse.so.2)"
  fi
fi
