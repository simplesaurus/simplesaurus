#!/bin/sh
# Install Simplesaurus on Linux or macOS:
#
#   curl -fsSL <address>/install.sh | sh
#   curl -fsSL <address>/install.sh | sh -s -- --appimage
#
# It reads latest.json (written by `npm run release`, beside this script)
# for the newest version's packages, then installs one:
#
#   .deb       on Debian, Ubuntu, Mint and others with apt: installed with
#              apt (asks for your password), into the system's menus
#   AppImage   on other Linux systems, or with --appimage: into
#              ~/Applications, with a menu entry and icon for you alone
#   the app    on a Mac: Simplesaurus.app into /Applications (or
#              ~/Applications if you can't write there); no password
#
# Either way the app updates itself after that (Settings → Updates).
#
#   --appimage    the AppImage even where the .deb would do
#   --deb         the .deb (needs apt)
#   --uninstall   remove the AppImage, or the Mac app, this script installed
#
# `npm run release` writes this file into the release folder with the
# address of latest.json filled in. SIMPLESAURUS_LATEST names another.

set -eu

usage() {
  cat <<'USAGE'
Install Simplesaurus on Linux or macOS:

  curl -fsSL <address>/install.sh | sh
  curl -fsSL <address>/install.sh | sh -s -- --appimage

It reads latest.json (written by `npm run release`, beside this script)
for the newest version's packages, then installs one:

  .deb       on Debian, Ubuntu, Mint and others with apt: installed with
             apt (asks for your password), into the system's menus
  AppImage   on other Linux systems, or with --appimage: into
             ~/Applications, with a menu entry and icon for you alone
  the app    on a Mac: Simplesaurus.app into /Applications (or
             ~/Applications if you can't write there); no password

Either way the app updates itself after that (Settings → Updates).

  --appimage    the AppImage even where the .deb would do
  --deb         the .deb (needs apt)
  --uninstall   remove the AppImage, or the Mac app, this script installed
USAGE
}

# Everything runs from `main`, called on the last line: `sh` runs a piped
# script as it arrives, so a download cut off part way would otherwise run
# the half that came (removing an old copy, say, and never putting the new
# one in its place). A function is only run once all of it is here.
main() {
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
# (Not `for arg in "$@"`: with set -u, the bash 3.2 that macOS runs as sh
# calls "$@" unbound when there are no arguments, and stops.)
for arg do
  case "$arg" in
    --appimage) kind=appimage ;;
    --deb) kind=deb ;;
    --uninstall) kind=uninstall ;;
    -h|--help) usage; exit 0 ;;
    *) fail "unknown option $arg (try --help)" ;;
  esac
done

system="$(uname -s)"

# Where the Mac app is, if this script (or anyone) installed it.
mac_app() {
  for d in /Applications "$HOME/Applications"; do
    if [ -d "$d/Simplesaurus.app" ]; then printf '%s\n' "$d/Simplesaurus.app"; return 0; fi
  done
  return 1
}

if [ "$kind" = uninstall ] && [ "$system" = Darwin ]; then
  app="$(mac_app)" || fail "Simplesaurus isn't in /Applications or ~/Applications."
  rm -rf "$app" || fail "couldn't remove $app."
  say "Removed $app. Your documents are kept."
  exit 0
fi

if [ "$kind" = uninstall ]; then
  rm -f "$APPIMAGE" "$DESKTOP" "$ICON"
  has update-desktop-database && update-desktop-database "$DATA/applications" >/dev/null 2>&1 || true
  say "Removed the Simplesaurus AppImage and its menu entry. Your documents are kept."
  if has dpkg && dpkg -s simplesaurus >/dev/null 2>&1; then say "The .deb is installed too: remove it with  sudo apt remove simplesaurus"; fi
  exit 0
fi

case "$system" in
  Linux|Darwin) ;;
  *) fail "this script is for Linux and macOS. For Windows, download the installer from the website." ;;
esac
if [ "$system" = Darwin ] && [ -n "$kind" ]; then fail "--$kind is for Linux: on a Mac, run it without options."; fi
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
# A Terminal running under Rosetta says x86_64 on Apple silicon: ask the Mac.
if [ "$system" = Darwin ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then arch=aarch64; fi

if has curl; then fetch() { curl -fsSL --proto '=https' --tlsv1.2 -o "$2" "$1"; }
elif has wget; then fetch() { wget -q --https-only -O "$2" "$1"; }
else fail "needs curl or wget to download: install one, then run this again."
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM

fetch "$LATEST" "$tmp/latest.json" || fail "couldn't download $LATEST. Check your connection and try again."

# The address of a package in latest.json (pretty-printed by release.mjs):
#   "linux-x86_64-deb": { "signature": "…", "url": "https://…" }
# by its name there (linux-x86_64-deb, darwin-aarch64).
url_of() {
  awk -v key="\"$1\"" '
    index($0, key) { inside = 1 }
    inside && /"url"/ { sub(/.*"url"[ \t]*:[ \t]*"/, ""); sub(/".*/, ""); print; exit }
    inside && /}/ { inside = 0 }
  ' "$tmp/latest.json"
}
version="$(sed -n 's/.*"version"[ \t]*:[ \t]*"\([^"]*\)".*/\1/p' "$tmp/latest.json" | head -n 1)"

if [ "$system" = Darwin ]; then
  url="$(url_of "darwin-$arch")"
  [ -n "$url" ] || fail "version ${version:-?} has no macOS app for $arch processors yet."
  case "$url" in https://*) ;; *) fail "latest.json gives a download that isn't https: $url" ;; esac
  say "Downloading Simplesaurus ${version}…"
  fetch "$url" "$tmp/app.tar.gz" || fail "couldn't download $url."
  mkdir "$tmp/app"
  tar -xzf "$tmp/app.tar.gz" -C "$tmp/app" || fail "the download isn't a Simplesaurus app (it didn't unpack)."
  [ -d "$tmp/app/Simplesaurus.app" ] || fail "the download isn't a Simplesaurus app."
  # Where it already is, else /Applications if you may write there, else your own.
  if app="$(mac_app)"; then dest="$(dirname "$app")"
  elif [ -w /Applications ]; then dest=/Applications
  else dest="$HOME/Applications"
  fi
  if pgrep -x simplesaurus >/dev/null 2>&1 || pgrep -x Simplesaurus >/dev/null 2>&1; then
    fail "Simplesaurus is open: quit it (Simplesaurus → Quit), then run this again."
  fi
  mkdir -p "$dest"
  # The new one in beside the old, then swapped, so a failure leaves the old one.
  rm -rf "$dest/.Simplesaurus.app.new"
  mv "$tmp/app/Simplesaurus.app" "$dest/.Simplesaurus.app.new" || fail "couldn't write to $dest."
  rm -rf "$dest/Simplesaurus.app"
  mv "$dest/.Simplesaurus.app.new" "$dest/Simplesaurus.app"
  # Nothing downloaded this way is marked as "from the Internet"; cleared
  # all the same, in case a tool on the way marked it.
  xattr -dr com.apple.quarantine "$dest/Simplesaurus.app" >/dev/null 2>&1 || true
  say "Simplesaurus $version is installed: $dest/Simplesaurus.app"
  say "Open it from Launchpad or Spotlight, or with:  open -a Simplesaurus"
  exit 0
fi

if [ -z "$kind" ]; then
  if has apt-get && has dpkg && [ -n "$(url_of "linux-$arch-deb")" ]; then kind=deb; else kind=appimage; fi
fi
url="$(url_of "linux-$arch-$kind")"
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
# The top one is a link into usr/share/icons, so that is taken out too, and
# only a real file is copied. No icon is no reason to stop: the menu entry
# still opens it.
( cd "$tmp" && "$APPIMAGE" --appimage-extract '*.png' >/dev/null 2>&1; "$APPIMAGE" --appimage-extract 'usr/share/icons/*' >/dev/null 2>&1 ) || true
icon="$(find "$tmp/squashfs-root" -path '*128x128/apps/*.png' -type f 2>/dev/null | head -n 1)"
[ -n "$icon" ] || icon="$(find "$tmp/squashfs-root" -name '*.png' -type f 2>/dev/null | head -n 1)"
if [ -n "$icon" ]; then cp -f "$icon" "$ICON" || true; fi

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
}

# (${1+"$@"}: bash 3.2, macOS's sh, calls a bare "$@" unbound under set -u when
# there are no arguments.)
main ${1+"$@"}
