# Simplesaurus for Nix and NixOS: the released AppImage, wrapped (nothing is
# built from source), with a menu entry and icon.
#
#   nix-build nix            # ./result/bin/simplesaurus
#   nix-env -f nix -i        # or, in a configuration:
#   environment.systemPackages = [ (pkgs.callPackage ./nix/package.nix { }) ];
#
# The copy lives in the read-only store, so it can't update itself: the
# wrapper tells it so (SIMPLESAURUS_NO_UPDATE, read by versions after 0.1.0;
# 0.1.0 offers an update it then can't install). To update, raise `version`
# and `hash` here to those of the new release (RELEASING.md: Nix).
#
# Not built or run on NixOS by anyone yet: written from nixpkgs' usual way
# of wrapping an AppImage. If the window doesn't open, the AppImage wants a
# library the wrapper's environment lacks: add its package to `extraPkgs`.
{
  lib,
  appimageTools,
  fetchurl,
  makeDesktopItem,
}:

let
  pname = "simplesaurus";
  version = "0.1.0";

  src = fetchurl {
    # As latest.json at the same address names it.
    url = "https://download.simplesaurus.app/Simplesaurus_${version}_amd64.AppImage";
    hash = "sha256-7HGKd+LMBvbqrFdHPIFXn25El6NWBwoigoQxSAnMeVI=";
  };

  # Unpacked, for its icon.
  contents = appimageTools.extractType2 { inherit pname version src; };

  desktopItem = makeDesktopItem {
    name = pname;
    desktopName = "Simplesaurus";
    comment = "Write documents in Markdown, with citations, diagrams and version history";
    exec = "${pname} %F";
    icon = pname;
    categories = [
      "Office"
      "TextEditor"
    ];
    mimeTypes = [ "text/markdown" ];
    startupWMClass = pname;
  };
in
appimageTools.wrapType2 {
  inherit pname version src;

  # Syncing (a git remote, an organisation's folder) runs the system's git.
  extraPkgs = pkgs: [ pkgs.git ];

  # Updated by raising the version here, not by the app.
  profile = ''
    export SIMPLESAURUS_NO_UPDATE=1
  '';

  extraInstallCommands = ''
    install -Dm444 ${desktopItem}/share/applications/*.desktop -t $out/share/applications
    icon=$(find ${contents} -path '*128x128/apps/*.png' | head -n 1)
    [ -n "$icon" ] || icon=$(find ${contents} -maxdepth 1 -name '*.png' | head -n 1)
    [ -z "$icon" ] || install -Dm444 "$icon" $out/share/icons/hicolor/128x128/apps/${pname}.png
  '';

  meta = {
    description = "A Markdown document app: plain files, citations, diagrams, version history";
    homepage = "https://simplesaurus.app";
    license = lib.licenses.gpl3Plus;
    platforms = [ "x86_64-linux" ];
    sourceProvenance = [ lib.sourceTypes.binaryNativeCode ];
    mainProgram = pname;
  };
}
