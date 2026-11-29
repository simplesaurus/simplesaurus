# `nix-build nix`, with the nixpkgs on this computer.
{
  pkgs ? import <nixpkgs> { },
}:
pkgs.callPackage ./package.nix { }
