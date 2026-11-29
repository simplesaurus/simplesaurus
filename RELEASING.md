# Releasing a new version

Installed copies of Simplesaurus (the AppImage, the .deb and the Windows
install) update themselves: once a day, after opening, they read `latest.json` at the
update address, and offer to download, install and restart. Settings →
Updates has Check now. The code is in `src-tauri/src/updates.rs` and
`src/updates.ts`.

## Publishing (the usual way)

```sh
npm run publish-release              # pick the version, then build and upload it
npm run publish-release -- status    # what's published, built and waiting
npm run publish-release -- --dry-run # every step, without changing anything
```

`scripts/publish.mjs` shows the versions (this checkout's, the published
`latest.json`'s, those built in `release/`, the git tags) and the changes
under **Unreleased** in `CHANGELOG.md`, asks for the next version (patch,
minor or major) and which steps to run, then: raises the version in every
file that has it, dates the changelog, builds and signs (the steps below),
uploads the packages to the R2 bucket and `latest.json` last, reads
`latest.json` back from the live address, uploads the advert video if it
changed, deploys the website, and commits and tags `vX.Y.Z` (never pushes).
A run that stopped part way offers **Finish publishing** next time.

- **From main, as on GitHub.** Publishing (and `-- site`) first checks the
  app repository, and the website's (the media repository, `site.dir`), are
  on `main` with nothing uncommitted, offering to pull what's on GitHub and
  to push what isn't. So every release is built from public source (the
  GPL's promise, with the `vX.Y.Z` tag) and nothing uncommitted goes live.
  The version files and `CHANGELOG.md` may be uncommitted: a run that
  stopped part way leaves them so.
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
  (`file` empty for none). Uploads go through wrangler (`wrangler@4`, by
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

## Windows

Windows packages can only be built on Windows, so GitHub builds the
installer and this computer signs and publishes it:

```sh
git push --follow-tags               # the release commit and its tag vX.Y.Z
# wait for "Windows installer" to finish (the repository's Actions page)
npm run publish-release -- windows   # add it to the published version
```

- **The build** is `.github/workflows/windows.yml`: for a pushed tag `v*`,
  or run by hand from the Actions page for any branch or tag. It builds the
  NSIS installer (`Simplesaurus_X.Y.Z_x64-setup.exe`) with the update
  address from `scripts/publish.config.json` built in, and keeps it as the
  run's `windows-installer` artifact for 30 days. It holds no secrets.
- **`-- windows`** takes the version `latest.json` names. It downloads the
  installer with `gh` (the build for that version's tag, else the newest
  that succeeded; `--run <id>` for a particular one), refuses one whose
  name carries another version, signs it with the release key on this
  computer, checks the signature against the public key in
  `tauri.conf.json`, uploads the installer and its `.sig`, and then adds
  `windows-x86_64` to the live `latest.json`, leaving the other systems'
  entries as they are. `--dry-run` shows the steps.
- **`windows.json`** goes up beside `latest.json`: the newest Windows
  installer's version and address. The website's Windows button reads it,
  so the button keeps working while a newer version has only its Linux
  packages.
- **Between the two steps** `latest.json` has no Windows entry for the new
  version. Windows copies then find nothing to update to (not an error) and
  see the version once `-- windows` has run.
- **Not signed for Windows yet.** The installer has the updater's signature
  but no Authenticode one, so SmartScreen warns on first install (More
  info → Run anyway), and Windows 11's Smart App Control blocks it. The
  website says so beside the button. Signing it needs a certificate
  (the hosting plan: Azure Artifact Signing).
- It installs for the current user, without an administrator password, and
  an update runs the new installer with a small progress window.

## macOS

The same two steps as Windows, with `macos` for `windows`:

```sh
git push --follow-tags               # the release commit and its tag vX.Y.Z
# wait for "macOS app" to finish (the repository's Actions page)
npm run publish-release -- macos     # add it to the published version
```

- **The build** is `.github/workflows/macos.yml`: one job for Apple silicon
  and one for Intel, each leaving `Simplesaurus_X.Y.Z_<arch>.app.tar.gz`
  (the app, packed as the updater takes it) as the artifact `macos-<arch>`.
  No .dmg is made: nothing installs from one. It holds no secrets.
- **`-- macos`** does for both packages what `-- windows` does for the
  installer, adding `darwin-aarch64` and `darwin-x86_64` to the live
  `latest.json`. It also writes `macos.json` (the newest version with a
  macOS app, in `latest.json`'s form) and uploads `install.sh` from this
  checkout, since that script is how a Mac gets its first copy.
- **Installing** is the Linux command: `curl -fsSL <address>/install.sh |
  sh`. On a Mac the script reads `macos.json`, downloads the package for
  the Mac's processor, and puts `Simplesaurus.app` in `/Applications`
  (`~/Applications` if that can't be written), replacing an older copy. It
  refuses while Simplesaurus is open. `--uninstall` removes the app.
- **Not signed with Apple.** The app has an ad-hoc signature (Apple silicon
  runs nothing without one) but no Developer ID and no notarisation. A
  copy downloaded in a browser is marked as from the Internet and macOS
  refuses to open it; one fetched by `curl` isn't marked, which is why the
  script is the only way offered. The app's own updates aren't marked
  either. A Homebrew cask, or a .dmg on the website, needs the Apple
  Developer Program ($99 a year) and notarisation first.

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
