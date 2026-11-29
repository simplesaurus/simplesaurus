# Project plan: installing and hosting Simplesaurus

**Date:** 2026-11-29 · **Status:** Draft · **Owner:** Ollie Lynas · **Sponsor:** People who will download Simplesaurus from simplesaurus.app

## Summary

Simplesaurus can already be packaged for Linux, macOS and Windows, but nothing is published yet: there is no public download, and only the Linux packages have a release script and an install script. This plan sets up one download address on simplesaurus.app that serves every system, a website download page, builds for all three systems from one release run, and code signing for macOS and Windows so that people aren't warned away from the app. Installed copies on all three then update themselves from the same `latest.json`. Linux can ship first, in about a week; macOS and Windows follow once Apple and Microsoft have confirmed the signing identities, aiming at a release on all three in about six weeks. It needs an Apple Developer membership, a Windows signing service, and a small static file host.

## Goals

- **One click to install.** From simplesaurus.app, someone on any of the three systems has the app open within two minutes, without a security warning they have to click past. Measured by installing on a clean computer of each kind before each release.
- **Copies update themselves.** Every installed copy, on every system, finds and installs a new version within a day of its release. Measured by updating last release's copy on each system.
- **One release, every system.** A single release run builds, signs and publishes the packages for all three systems, so no system falls behind. Measured by the release folder having every package listed in its `latest.json`.
- **The address never moves.** The address installed copies check is set once and is still answering years later.

## Scope

**In scope**

- The download address and the files behind it (`latest.json`, the packages, `install.sh`).
- A download page on simplesaurus.app that offers the right package for the visitor's system.
- Linux: the .deb and the AppImage for x86-64 processors, and the install script.
- macOS: a signed and notarised .dmg for Apple silicon and for Intel Macs.
- Windows: a signed installer (.exe) for x86-64 processors.
- Self-updating on all three, from one `latest.json`.
- Building all three in continuous integration (GitHub Actions), since macOS packages can only be built on a Mac and Windows ones on Windows.

**Out of scope (for now)**

- App stores: the Mac App Store, the Microsoft Store, Flathub and the Snap Store.
- Package managers: Homebrew, winget, an apt repository. Each can come later, pointing at the same files.
- Linux and Windows on ARM processors, and an .rpm for Fedora (the AppImage covers Fedora meanwhile).
- Beta channels: there is one channel, the newest version.
- Changing where documents are kept: the library folder stays as it is, and uninstalling never touches it.

## How it will be hosted

**One address, fixed forever.** Installed copies have the address of `latest.json` built in when they are built, and checking a new address means every older copy stops finding updates. So the address must be on a domain we own, not a provider's: `https://download.simplesaurus.app/latest.json`. The packages sit in the same folder, as `npm run release` expects.

Decided 29 November 2026: `download.simplesaurus.app`, a subdomain of its own rather than a `/download/` folder on the website. On Cloudflare (where the domain is registered) an R2 bucket attaches straight to a hostname, so nothing runs between a download and the files, and the website can move without installed copies noticing. A `/download/` folder on the website would need a Worker in front of the bucket for good.

**Files behind it can move.** The repository is private, so its GitHub Releases can't be downloaded by the public. The files go on a static file host (a storage bucket with a CDN in front) under the simplesaurus.app domain. Because the address is ours, the host can be changed later by moving the files and pointing the domain elsewhere, without any installed copy noticing.

The folder on the server (file names are examples):

```text
simplesaurus.app/          the website (Cloudflare Pages)
  install.sh               redirects to download.simplesaurus.app/install.sh
download.simplesaurus.app/ the R2 bucket
    latest.json            the newest version, and a package for each system
    install.sh             written by npm run release
    Simplesaurus_1.0.0_amd64.AppImage    and its .sig
    Simplesaurus_1.0.0_amd64.deb         and its .sig
    Simplesaurus_1.0.0_aarch64.dmg       for a first install on a Mac
    Simplesaurus_aarch64.app.tar.gz      the Mac update, and its .sig
    Simplesaurus_1.0.0_x64-setup.exe     and its .sig
```

**Upload order.** Packages first, `latest.json` last, so no copy is ever offered a file that isn't there yet. Old versions stay for a few releases, so a download that started just before a release still finishes.

**One manifest for every system.** `latest.json` lists a package and a signature for each system and processor (`linux-x86_64`, `darwin-aarch64`, `darwin-x86_64`, `windows-x86_64`) (Tauri, 2026a)[^v2-tauri-updater]. The updater checks the whole file before it looks at the version, so a broken entry for one system stops updates on all of them (Tauri, 2026a)[^v2-tauri-updater]: the release only writes `latest.json` once every system's package is built and signed.

**The download page.** simplesaurus.app/download reads `latest.json`, shows the version, and offers the package for the visitor's system, with the others listed underneath. On Linux it shows the install command as well as the two packages.

## How it will work on Linux

**Installing.** The download page shows one command:

```text
curl -fsSL https://simplesaurus.app/install.sh | sh
```

The script (`scripts/install.sh`, written into each release by `npm run release`) reads `latest.json` and:

- On Debian, Ubuntu, Mint and other systems with apt, installs the .deb with apt, asking for the password once. The app goes in the system's menus.
- Anywhere else, or with `--appimage`, puts the AppImage in `~/Applications` with a menu entry and icon, with no password. If the computer lacks FUSE 2, which AppImages need, it says which package to install.

People who would rather not run a script download the .deb or the AppImage from the page instead.

**Updating.** Once a day the app reads `latest.json` and offers the update. The AppImage replaces itself; the .deb is installed with `dpkg -i`, asking for the password. Both are already built (RELEASING.md).

**Removing.** `sudo apt remove simplesaurus` for the .deb, or `install.sh --uninstall` for the AppImage.

**Signing.** Linux packages need no signing to install. The updater's own signature (below) still protects updates.

## How it will work on macOS

**Installing.** The page offers the .dmg for the visitor's Mac (Apple silicon or Intel). The person opens it and drags Simplesaurus to Applications, as with most Mac apps. The app carries its own Node.js and the local AI helper inside it, so nothing else is needed.

**Signing and notarising.** An app downloaded from the web must be signed with an Apple Developer ID and notarised by Apple, or macOS says it is broken and can't be opened (Tauri, 2026b)[^v2-tauri-macos]. This needs a paid Apple Developer membership and a Mac, or a macOS machine in CI, to sign on (Tauri, 2026b)[^v2-tauri-macos]. Signing and notarising run as part of the Tauri build, from the certificate and an App Store Connect API key held as CI secrets (Tauri, 2026b)[^v2-tauri-macos].

**Builds.** Two builds, one for each kind of processor, so each download is smaller than a universal app holding both. Each makes the .dmg for installing and the `.app.tar.gz` with its signature for updating.

**Updating.** The app downloads the `.app.tar.gz` for its processor, checks its signature and replaces itself in Applications (Tauri, 2026a)[^v2-tauri-updater].

**Removing.** Drag Simplesaurus from Applications to the Bin. Documents stay where they are.

**Before signing is in place.** For testing only, builds use an ad-hoc signature, which Apple silicon needs to run anything from the Internet (Tauri, 2026b)[^v2-tauri-macos]. Testers open the app with right-click → Open. These builds are never put on the download page.

## How it will work on Windows

**Installing.** The page offers `Simplesaurus_x.y.z_x64-setup.exe`. It is set to install for the current user, so no administrator password is needed, adds Simplesaurus to the Start menu, and registers it for `.md` files. Like the Mac app, it carries its own Node.js and the AI helper.

**Signing.** Without a code signature Windows SmartScreen warns that the app isn't trusted, and Windows 11 with Smart App Control turned on blocks it outright (Tauri, 2026c)[^v2-tauri-windows]. Signing uses Azure Artifact Signing (Microsoft's managed signing service, which keeps the key in Microsoft's hardware so we never hold a certificate file) (TacoTechSharma, n.d.)[^learn-microsoft-overview], called from the Tauri build through its sign command (Tauri, 2026c)[^v2-tauri-windows]. An OV certificate from a certificate authority is the fallback if identity validation for Artifact Signing fails.

**Updating.** The app downloads the new installer, checks its signature, closes itself (Windows can't replace a running app) and runs the installer with a small progress window, then opens again (Tauri, 2026a)[^v2-tauri-updater].

**Removing.** Settings → Apps → Simplesaurus → Uninstall. Documents stay where they are.

**Connecting to Claude.** Connect to Claude already writes a `.cmd` launcher on Windows; it is tested on a clean Windows install before the first release.

## The release run

`npm run release` today builds the Linux packages on the computer it runs on. It becomes a GitHub Actions workflow, started by a version tag:

```text
                                           ┌─────────────┐
                                           │ Version tag │
                                           └──────┬──────┘
           ┌─────────────────────────┬────────────┴────────────┬─────────────────────────┐
           ▼                         ▼                         ▼                         ▼
┌────────────────────┐ ┌───────────────────────────┐ ┌───────────────────┐   ┌──────────────────────┐
│ Build Linux x86-64 │ │ Build macOS Apple silicon │ │ Build macOS Intel │   │ Build Windows x86-64 │
└──────────┬─────────┘ └─────────────┬─────────────┘ └─────────┬─────────┘   └───────────┬──────────┘
           │                         │ signed,                 │ signed,                 │
           │ signed                  │ notarised               │ notarised               │ signed
           └─────────────────────────┴────────────┬────────────┴─────────────────────────┘
                                                  ▼
                                         ┌─────────────────┐
                                         │ Gather packages │
                                         └────────┬────────┘
                                                  │
                                                  ▼
                                         ┌─────────────────┐
                                         │ Upload packages │
                                         └────────┬────────┘
                                                  │
                                                  ▼
                                     ┌─────────────────────────┐
                                     │ Upload latest.json last │
                                     └─────────────────────────┘
```

1. Three jobs build at once: Linux and Windows for x86-64, and macOS for each processor. Each signs its packages for its system (macOS and Windows) and for the updater (all), with the keys held as repository secrets.
2. A last job runs only if all of them succeeded. It gathers the packages, writes `latest.json` and `install.sh`, and uploads them: packages first, `latest.json` last.

The updater's private key is the one secret that can never be replaced: if it is lost, every installed copy has to be reinstalled by hand (Tauri, 2026a)[^v2-tauri-updater]. It stays backed up offline as well as in the repository's secrets.

## Deliverables and milestones

Dates are estimates, counted from the start of the work.

| Milestone                | What is delivered                                                                                     | Date                                         | Owner       |
| ------------------------ | ----------------------------------------------------------------------------------------------------- | -------------------------------------------- | ----------- |
| Address and host         | simplesaurus.app/download answering, from a static file host                                          | Week 1                                       | Ollie Lynas |
| Linux release            | First signed Linux release, `install.sh`, tested on Ubuntu and Fedora                                 | Week 1                                       | Ollie Lynas |
| Download page            | simplesaurus.app/download picks the visitor's system                                                  | Week 2                                       | Ollie Lynas |
| Release workflow         | All three systems built in GitHub Actions, unsigned for macOS and Windows, published to a test folder | Week 3                                       | Ollie Lynas |
| Signing accounts         | Apple Developer membership and Artifact Signing identity confirmed                                    | Week 3 to 4 (depends on Apple and Microsoft) | Ollie Lynas |
| Signed macOS and Windows | Notarised .dmg and signed installer, installed and updated on clean machines                          | Week 5                                       | Ollie Lynas |
| Release on all three     | One tagged release published for Linux, macOS and Windows                                             | Week 6                                       | Ollie Lynas |

## People

- **Does the work and decides:** Ollie Lynas.
- **Accounts in the project's name:** the Apple Developer membership and the Azure subscription for signing, so the signing identity is Simplesaurus's, not a personal one.
- **Testers:** one person on each system, ideally one who has never used Simplesaurus, installing from the download page before the release on all three.
- **Kept informed:** people who reported problems (<reporting@simplesaurus.app>), when their system's download is ready.

## Risks

| Risk                                                          | Likelihood | Impact                               | What we will do                                                                                                     |
| ------------------------------------------------------------- | ---------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| The update address has to change after release                | Low        | High: older copies stop updating     | Use our own domain, never a provider's, and check it before the first build                                         |
| The updater's private key is lost                             | Low        | High: every copy reinstalled by hand | Back it up offline in two places before the first release                                                           |
| Apple or Microsoft identity checks take weeks                 | Medium     | Medium: macOS and Windows slip       | Start both in week 1; ship Linux meanwhile                                                                          |
| A broken entry in `latest.json` stops updates on every system | Medium     | High                                 | Write it only after every build succeeds; install last release's copy and update it on each system before uploading |
| Older Linux systems lack FUSE 2 for the AppImage              | High       | Low                                  | The install script prefers the .deb with apt, and says which package to install otherwise                           |
| macOS minutes in CI cost more than Linux ones                 | Medium     | Low                                  | Build macOS only for tagged releases                                                                                |
| SmartScreen may still warn about a newly signed app at first  | Medium     | Medium                               | Sign from the first release; say on the download page what the warning looks like                                   |

## Budget and resources

- **Apple Developer Program:** $99 a year (Tauri, 2026b)[^v2-tauri-macos].
- **Windows signing:** Azure Artifact Signing's monthly fee, on its Basic plan (TacoTechSharma, n.d.)[^learn-microsoft-overview]. \[NEEDS INPUT: check the current price on Azure's pricing page and approve it]
- **File hosting and bandwidth:** a static host with a CDN; small while downloads are few.
- **CI:** GitHub Actions minutes for the private repository, macOS ones mostly.
- **Machines:** a Mac and a Windows PC (or virtual machines) for testing clean installs.

[^v2-tauri-updater]: Tauri (2026a). *Updater*. <https://v2.tauri.app/plugin/updater/> (accessed 29 Nov 2026)

[^v2-tauri-macos]: Tauri (2026b). *macOS Code Signing*. <https://v2.tauri.app/distribute/sign/macos/> (accessed 29 Nov 2026)

[^v2-tauri-windows]: Tauri (2026c). *Windows Code Signing*. <https://v2.tauri.app/distribute/sign/windows/> (accessed 29 Nov 2026)

[^learn-microsoft-overview]: TacoTechSharma (n.d.). *What is Artifact Signing?*. learn.microsoft.com. <https://learn.microsoft.com/en-us/azure/artifact-signing/overview> (accessed 29 Nov 2026)
