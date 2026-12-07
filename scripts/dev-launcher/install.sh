#!/usr/bin/env bash
# Install the dash launcher on this computer (Linux): the `simplesaurus-app`
# command in ~/.local/bin and a Simplesaurus entry in the applications menu
# that runs it. The launcher builds GitHub's main plus the branches being
# tried, and opens that build (its header says how; MAINTENANCE.md, "The
# dash launcher"). It expects this repository at ~/repos/simplesaurus/app
# (REPO at the top of the script).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
mkdir -p ~/.local/bin ~/.local/share/applications ~/.config/simplesaurus-dev
install -m 755 "$here/simplesaurus-app" ~/.local/bin/simplesaurus-app
cat >~/.local/share/applications/simplesaurus.desktop <<DESKTOP
[Desktop Entry]
Type=Application
Name=Simplesaurus
Comment=Markdown documents that look like Google Docs
Exec=$HOME/.local/bin/simplesaurus-app %F
MimeType=text/markdown;text/x-markdown;
Icon=$repo/src-tauri/icons/128x128@2x.png
Terminal=false
Categories=Office;WordProcessor;
StartupWMClass=simplesaurus
Keywords=markdown;documents;writing;
DESKTOP
update-desktop-database ~/.local/share/applications 2>/dev/null || true
echo "Installed. Start Simplesaurus from the applications menu, or run: simplesaurus-app --status"
