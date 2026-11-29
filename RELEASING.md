# Releasing a new version

Installed copies of Simplesaurus (the AppImage and the .deb) update
themselves: once a day, after opening, they read `latest.json` at the
update address, and offer to download, install and restart. Settings →
Updates has Check now. The code is in `src-tauri/src/updates.rs` and
`src/updates.ts`.

## Steps

1. Raise `"version"` in `src-tauri/tauri.conf.json` (and `package.json`,
   `src-tauri/Cargo.toml` to match). Copies only update to a higher version.
2. Build the release, with the address `latest.json` will be served from:

   ```sh
   SIMPLESAURUS_UPDATE_URL=https://example.org/simplesaurus/latest.json \
     npm run release -- --notes "What's new in this version"
   ```

   This builds the AppImage and .deb with that address built in, signs them,
   and writes `release/<version>/`: the packages, their `.sig` files and
   `latest.json`. It refuses a version already in `release/`; `--again`
   builds it again.
3. Upload that folder's files to the same place as `latest.json`,
   **`latest.json` last**, so nobody is offered a file that isn't there yet.

## Installing for the first time

The release folder also has `install.sh` (from `scripts/install.sh`, with
the address of `latest.json` filled in). Uploaded with the rest, it installs
the newest version for someone who hasn't got Simplesaurus:

```sh
curl -fsSL https://example.org/simplesaurus/install.sh | sh
```

With apt (Debian, Ubuntu, Mint) it installs the .deb, asking for the
password; elsewhere, or with `--appimage`, the AppImage goes in
`~/Applications` with a menu entry and icon, and no password. `--uninstall`
removes that AppImage. Either way the copy then updates itself. It refuses
an address that isn't `https://`; `SIMPLESAURUS_LATEST` points it at another
`latest.json`.

The address must be `https://`; installed copies refuse anything else. A
copy built without an address (`npm run tauri dev`, `tauri build` by hand,
the dash launcher's build) never checks for updates, and Settings → Updates
says so. Keep the address the same from one release to the next: it's built
into each copy, so moving it means older copies stop finding updates.

## The signing key

Releases are signed, and installed copies only install an update signed with
the release key, for the same version `latest.json` names
(`requireSignedVersion`, so an old release can't be passed off as new).

- Private key: `~/.tauri/simplesaurus-updater.key` (no password), or set
  `TAURI_SIGNING_PRIVATE_KEY` to the key or its path and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` to its password.
- Public key: `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`.

**Back the private key up and never commit it.** Lose it and installed copies
can never update again: a new key means people reinstall by hand. Anyone who
has it can ship an update to every copy.

## Testing an update locally

`--insecure-for-testing` allows an `http://` address (a copy built that way
accepts unencrypted updates, so never publish it):

```sh
export SIMPLESAURUS_UPDATE_URL=http://127.0.0.1:8765/latest.json
npm run release -- --insecure-for-testing      # the old version; keep its AppImage
# raise the version, then build the new one
npm run release -- --insecure-for-testing
cd release/<new version> && python3 -m http.server 8765 --bind 127.0.0.1
```

Run the old AppImage with a scratch library (`XDG_CONFIG_HOME` and
`XDG_DATA_HOME` pointing at empty folders): it checks four seconds after
opening and shows the update.

## How a .deb copy updates

The updater installs the new .deb with `dpkg -i`, asking for the
administrator password (pkexec). An AppImage replaces itself in place.
