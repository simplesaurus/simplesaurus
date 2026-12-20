# Releasing a new version

Installed copies of Simplesaurus (the AppImage, the .deb, the Windows
install and the Mac app) update themselves: once a day, after opening, they read `latest.json` at the
update address, and offer to download, install and restart. Settings →
Updates has Check now. The code is in `src-tauri/src/updates.rs` and
`src/updates.ts`.

## Publishing (the usual way)

```sh
npm run publish-release              # pick the version, then build and upload it
npm run publish-release -- status    # what's published, built and waiting
npm run publish-release -- --dry-run # every step, without changing anything
npm run publish-release -- builds    # do Windows and macOS still build? (publishes nothing)
```

`scripts/publish.mjs` shows the versions (this checkout's, the published
`latest.json`'s, those built in `release/`, the git tags) and the changes
under **Unreleased** in `CHANGELOG.md`, asks for the next version (patch,
minor or major) and which steps to run, then: raises the version in every
file that has it, dates the changelog, commits and tags `vX.Y.Z` and pushes
both (GitHub then builds Windows and macOS), builds and signs the Linux
packages here (the steps below), fetches and signs GitHub's packages,
uploads everything to the R2 bucket and `latest.json` last, reads
`latest.json` back from the live address, uploads the advert video if it
changed, and deploys the website. A run that stopped part way offers
**Finish publishing** next time.

- **From main, as on GitHub.** Publishing (and `-- site`) first checks the
  app repository, and the website's (the media repository, `site.dir`), are
  on `main` with nothing uncommitted, offering to pull what's on GitHub and
  to push what isn't. So every release is built from public source (the
  GPL's promise, with the `vX.Y.Z` tag) and nothing uncommitted goes live.
  The version files and `CHANGELOG.md` may be uncommitted: a run that
  stopped part way leaves them so.
- **Checked before the tag.** Publishing runs `npx tsc` and `npm test`
  before it commits the version, so a type error or failing test stops it
  before a tag is public. GitHub's Windows and macOS builds run `npm test`
  on those systems after building, and the macOS builds the backend's
  tests too, and leave no package if one fails. (On Windows the backend's
  test program doesn't start yet: `windows.yml` says why and what is to do.) The other Rust suites and `npm run perf` are run
  by hand (MAINTENANCE.md).
- **Open-source licences.** `npm run build` first runs `scripts/notices.mjs`,
  which writes `public/licences.txt` (not committed): Simplesaurus's notice
  and licence, and every npm package, Rust crate, font and runtime the app
  ships, with each licence text once. The app shows it in Settings → Help
  → Open-source licences. A new dependency is picked up by itself; one the
  simplesaurus command bundles from devDependencies goes in `BUNDLED` there.

- **The changelog.** Add a line under `## Unreleased` in `CHANGELOG.md`
  for each change people will notice, as you make it. Publishing makes it
  the version's section; those lines are the release's notes (the update
  notice shows the first three) and Settings → What's new shows every
  version's (`src/whats-new.ts`, from the copy built into the app).
- **Settings** are in `scripts/publish.config.json`: `downloads` (the
  bucket's custom domain; `latest.json` is served from there, so it is the
  update address and never changes once a release is out), `bucket`,
  `site` (`dir` and Pages `project`; `dir` empty for none) and `video`
  (`file` empty for none). Uploads go through wrangler (one exact version, `WRANGLER` in the script, raised on purpose; by
  npx). Publishing checks the Cloudflare sign-in before building and, if
  there's none or it's an account without the bucket, offers to sign in
  then and there in the browser; `npm run publish-release -- login` does
  only that.
- **Caching.** Packages carry the version in their names and are cached for
  a year; `latest.json` for five minutes, so copies see a release within
  minutes of it going up. Never upload different files under a published
  version's names: build a new version.
- `release/published.json` (not committed) records what was uploaded, and
  the advert's hash, so an unchanged video isn't sent again.

## Every system at once

A release is one version for Linux, Windows and macOS: `publish-release`
uploads nothing until it has every package, so a copy on any system is
offered the same version at the same time. `latest.json` then lists
`linux-x86_64-appimage`, `linux-x86_64-deb`, `windows-x86_64`,
`darwin-aarch64` and `darwin-x86_64` (and `linux-x86_64`, the AppImage
again, for a copy that doesn't say which kind it is).

- **Linux is built here; Windows and macOS on GitHub**, which has those
  systems: `.github/workflows/windows.yml` (the NSIS installer,
  `Simplesaurus_X.Y.Z_x64-setup.exe`) and `macos.yml` (the app for Apple
  silicon and for Intel, `Simplesaurus_X.Y.Z_<arch>.app.tar.gz`, packed as
  the updater takes it; no .dmg). Both run for a pushed tag `v*`, or by
  hand from the Actions page, hold no secrets, and keep their packages for
  30 days.
- **So publishing pushes.** After the version commit it tags `vX.Y.Z` and
  pushes `main` and the tag, which starts GitHub's builds; the Linux build
  runs here meanwhile. It then waits for GitHub, downloads the packages
  (`gh`), signs each with the release key on this computer, checks the
  signature against the public key in `tauri.conf.json`, and adds them to
  `release/X.Y.Z/latest.json`.
- **If a build on GitHub fails**, publishing stops with its address, and
  nothing has been uploaded. A passing fault: Re-run jobs there, then
  `publish-release` again (**Finish publishing**). A real fault: fix it,
  commit and push, then **Finish publishing**, which offers to move the tag
  to the fix and builds every system again from that commit.
- **The install script is tried on each system:** `check.yml` installs and removes the published AppImage with Ubuntu's `sh` and with bash, and `macos.yml`, on both Macs, the published app with macOS's own `sh` (bash 3.2), so a release with a script that fails there isn't built. `tests/install-script.test.ts` runs it here under each shell this computer has.
- **Installing on a Mac** is the Linux command, `curl -fsSL
  <address>/install.sh | sh`: it downloads the package for the Mac's
  processor and puts `Simplesaurus.app` in `/Applications`
  (`~/Applications` if that can't be written), replacing an older copy. It
  refuses while Simplesaurus is open; `--uninstall` removes the app.
- **Installing on Windows** is the installer, from the website's button. It
  installs for the current user, without an administrator password; an
  update runs the new installer with a small progress window. The
  installer ends the running app, so on Windows **Update** only downloads
  and the installer runs from **Restart**, after the unsaved-document
  question (`INSTALL_EXITS` in `updates.rs`). Not yet run on Windows: try
  it with the local update test below before the first Windows release.
- **Try it on each system before the first release there**, and after a
  change to anything a system does its own way. The builds prove the app
  compiles and its tests pass on Windows and macOS; nothing automated
  starts it there. By hand, on each:
  - open a cited web page beside a document (Live), resize, switch to Copy,
    close; **Open in a Simplesaurus window** (Windows: neither may freeze
    the app);
  - set a remote and **Sync now**; turn a Local AI tool on (Windows: no
    console window appears, and none flashes on later syncs);
  - **Settings → Claude → Connect to Claude**, then `simplesaurus new
    --title Test`: it appears on the home page (the command and the app
    use the same library);
  - open a `.md` file with Simplesaurus from the file manager, with the
    app closed and with it open;
  - update from an older build with the local update test below, typing
    while it downloads (Windows: nothing closes until **Restart**, and
    Restart asks about a document that isn't saved);
  - in the Live view, a page that asks for the camera or location gets a
    refusal and no prompt.
- **Not signed with Apple or Microsoft yet.** Every package has the
  updater's signature, but:
  - macOS: an ad-hoc signature only (Apple silicon runs nothing without
    one), no Developer ID, no notarisation. A copy downloaded in a browser
    is marked as from the Internet and macOS refuses it; one fetched by
    `curl` isn't marked, which is why the script is the only way offered.
    A Homebrew cask, or a .dmg on the website, needs the Apple Developer
    Program ($99 a year) and notarisation first.
  - Windows: no Authenticode signature, so SmartScreen warns on first
    install (More info → Run anyway) and Windows 11's Smart App Control
    blocks it. The website says so beside the button.

## The Neovim plugin

The plugin is written and tested in `nvim/` (`tests/nvim-plugin.test.ts`).
Plugin managers install a repository's top folder, so people install it
from a repository of its own, `simplesaurus/simplesaurus.nvim` (`plugin.repo`
in `scripts/publish.config.json`), which holds a copy of `nvim/` and the
licence and nothing else.

- **Copied at each release.** After the upload, publishing copies `nvim/`
  as it is at the version's tag to that repository's `main`, as one commit
  named for the version, and tags it `vX.Y.Z`
  (`scripts/plugin-mirror.ts`, `tests/plugin-mirror.test.ts`). A release
  that didn't change the plugin leaves it alone. So the plugin people
  install is the one that goes with the published app, and never has a
  command the app's `simplesaurus` lacks.
- **Never edited there.** A change made in that repository is overwritten
  by the next release. Its issues are off: problems go to this repository.
- `npm run publish-release -- plugin` does only this, from the published
  version's tag: for when the step failed, or was left off.

## Nix

`nix/package.nix` wraps the released AppImage for Nix and NixOS. It names
one version and that file's hash, so after publishing a release raise both:

```sh
v=0.2.0
curl -fsSL -o /tmp/s.AppImage "https://download.simplesaurus.app/Simplesaurus_${v}_amd64.AppImage"
echo "sha256-$(openssl dgst -sha256 -binary /tmp/s.AppImage | base64)"   # or: nix store prefetch-file <the address>
```

Put `version` and `hash` in the file, and commit. The package sets
`SIMPLESAURUS_NO_UPDATE`, which tells the app its copy is updated by a
package manager (`updates_itself` in `updates.rs`): it then never checks,
and Settings → Updates says where updates come from. Version 0.1.0 doesn't
read it, and offers an update it can't install into the read-only store.
The package has not been built or run on NixOS yet: when it first is, add
whatever library the window turns out to want to `extraPkgs`, and take the
"not yet tried" line out of the README.

## Steps by hand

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
