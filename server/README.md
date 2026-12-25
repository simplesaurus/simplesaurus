# Simplesaurus Server

One small program that lets people work together in Simplesaurus, for any number of organisations:

- **An organisation's shared folder.** Each organisation has one folder of documents (`data/orgs/<id>/org.git`) that every member has in their own Simplesaurus, kept in step through the server. Members edit (the default), suggest or view. Two people with a document open edit it together live; the server holds the live document in memory only, and each person's Simplesaurus saves its own copy. Offline edits sync when people are back, and clashes go to the app's conflict editor.
- **Backing up libraries.** Each member's own library history can be kept here as a private git repository (`data/libraries/…/library.git`): backup, full version history, and the same library on every computer the member uses.
- **Administration** from the app: **Settings → Organisation → Administer** for server admins and organisation admins (health, storage, members, roles, keys, live documents), without seeing what documents say.

It serves no web pages: only the Simplesaurus app talks to it. It needs `git` installed (the Docker image has it). Pushes can only add history, never rewrite or delete it.

## Run it

```sh
cargo build --release
./target/release/simplesaurus-server setup "Acme" "Ollie" --data ./data     # the first organisation and its admin; prints the access key, once
./target/release/simplesaurus-server serve --data ./data --listen 127.0.0.1:8080 --public-url https://simplesaurus.example.nz
```

Or with Docker: see the comments at the top of `Dockerfile`.

In Simplesaurus: **Settings → Organisation**, enter the address and the access key in **Server**, and **Connect**.

## HTTPS and reaching it from outside

The server speaks plain HTTP; put something in front that provides HTTPS, and let only that reach the server (`--listen 127.0.0.1:8080`; with Docker, `-p 127.0.0.1:8080:8080`). At home, **Cloudflare Tunnel** does it without opening router ports:

```sh
cloudflared tunnel --url http://localhost:8080      # quick test address
```

For a lasting address, create a named tunnel for a hostname on your domain (Cloudflare's docs), and start the server with `--public-url https://that-hostname`.

### Post-quantum

Use a front that agrees TLS keys post-quantum (the hybrid X25519MLKEM768), so traffic recorded now can't be decrypted later by a quantum computer. Cloudflare (tunnels included) and Caddy 2.10 or later do it by default; nginx does with OpenSSL 3.5 or later. The app offers it first on every HTTPS request, and falls back to X25519 for a front that doesn't. Access keys are 256 random bits, which stays 128 bits against a quantum search.

What isn't post-quantum yet, and isn't the server's to change: live editing's WebSocket goes through the system's web view (on Linux, WebKitGTK's GnuTLS, which doesn't offer ML-KEM yet), and app updates are signed with Ed25519.

## Organisations and members

The **suggest** role is kept by the app, not by the server: someone who changes the app, or uses git with their key, can edit. Give **view** to anyone you wouldn't let edit.

One server holds any number of organisations. Each member belongs to one, and has a role in its shared folder: **edit** (the default), **suggest** or **view**. An organisation admin manages its members; a server admin manages everything.

| Command | |
| --- | --- |
| `simplesaurus-server setup "Organisation" "Name"` | The first organisation, and its first member as admin of it and of the server |
| `simplesaurus-server add-org "Name"` | Another organisation |
| `simplesaurus-server add-member "Name" [--org "Organisation"] [--role edit\|suggest\|view] [--admin] [--label "Laptop"]` | Adds a member and prints their first access key (shown once; only its SHA-256 is stored), labelled "Key 1" or `--label`. `--admin` makes them an admin of their organisation |
| `simplesaurus-server invite "Name" [--org "Organisation"] [--role edit\|suggest\|view] [--admin]` | Prints an invitation link for someone new, or for another computer of a member (see Invitations) |
| `simplesaurus-server add-key "Name" [--label "Phone"] [--agent]` | Another key for a member; their other keys keep working. `--agent`: a key for an agent or script (see Keys) |
| `simplesaurus-server disable-key "Name" "Label"` | Switches a key off: refused until `enable-key` switches it on again |
| `simplesaurus-server remove-key "Name" "Label"` | Deletes a key for good |
| `simplesaurus-server new-key "Name" [--label "Laptop"]` | One new key in place of all of theirs (a key lost or leaked) |
| `simplesaurus-server remove-member "Name"` | Their keys stop working |
| `simplesaurus-server members` | Lists organisations, their members, and each member's keys: label, on or off, last used |

### Invitations

The usual way to add someone is a link. An admin presses **Invite** in **Administer → Members** (or runs `simplesaurus-server invite "Sam"`) and sends Sam the link. Sam pastes it in **Settings → Organisation**, and that computer gets a key of its own, labelled with the computer's name. Nobody types or sees a key.

- A link works **once**, for **7 days**. Waiting invitations are listed in **Administer → Members**, where they can be cancelled.
- **Another computer** for a member is a link too (**⋯ → Link for another computer**): every computer is one an admin approved, and a lost one has its key switched off or removed without touching the others.
- The link is the server's address, `/join#`, and a token. Only the token's SHA-256 is stored. The part after `#` is never sent by a browser, so it isn't in a proxy's log; opened in a browser, the link shows how to use it in the app.
- Set `SIMPLESAURUS_PUBLIC_URL` so links carry the address members reach the server at.

**Administer → Activity** lists who invited, joined, changed a role, added, switched or removed a key, moved or removed a member, and when (the newest 1,000).

### Keys

Each member has their own keys, as many as they need, each labelled so you know whose it is and where it's used ("Laptop", "Sam's phone"). The key `setup` prints is labelled **Admin key**. A key switched off stops working at once and can be switched on again; a removed one is gone. Either way, the invitation links waiting for that member or made by them are cancelled, and the organisation's live documents close for a moment, so everyone's app joins them again with the access it has now.

An organisation admin who gives a member a key could keep a copy. So when a member becomes a server admin, or moves to another organisation, the keys an organisation admin gave them are switched off: make them a new link. The server knows this only for keys made since 0.2.1; before promoting a member from earlier, replace their keys (`new-key`). Admins manage keys in **Administer → Members → Keys**. Nobody can switch off or remove the key they're using, and the server always keeps a server admin with a key that works.

A key for **an agent or a script** (**Add key** with **For an agent or script** ticked, or `add-key --agent`) reads and writes documents as its member does, with their role, and is never an admin's key: the admin API refuses it whoever the member is. So a script that syncs or writes documents doesn't carry the right to add members or make keys, and its key is switched off or removed without touching anyone's computer.

A server from before keys had labels keeps every key working: each member's key becomes their first, the first server admin's labelled "Admin key".

All take `--data <folder>` (or `SIMPLESAURUS_DATA`). A server from before organisations has its members moved into one called "Members" on first start, the first of them its admin.

## Backups

The server backs up its own data once a day while it runs, and keeps the newest 7. **Administer → Overview** shows the last one and has **Back up now**; `simplesaurus-server backup [--to <folder>]` makes one from the console.

- A backup is a folder `backup-<time>` holding `state.json` (organisations, members, hashed keys), the documents kept open live, and each repository (every organisation's shared folder, every member's library backup) as one git bundle, which is whole and consistent even while someone is syncing.
- They go in `SIMPLESAURUS_BACKUPS`, else `backups/` inside the data folder. **Set `SIMPLESAURUS_BACKUPS` to a folder on another disk** (or copy `data/backups` elsewhere regularly): a backup beside the data guards against a mistake or a damaged file, not against losing the disk. The admin window says which you have.
- **To restore:** `simplesaurus-server restore <a backup's folder> --data <an empty folder>`, then start the server on that folder. It refuses a folder that already holds a server.
- A daily backup that fails is written to the server's log and to **Activity**; the overview warns when the last backup is more than three days old, or when there has never been one.

## Versions

The server has its own version, apart from the app's: it changes only when the server does. `server/CHANGELOG.md` lists what each version changed. A release is the tag `server-v<version>` on the commit whose `server/Cargo.toml` has that version; the tag builds the Docker image and publishes it as `ghcr.io/simplesaurus/simplesaurus-server:<version>` and `:latest` (`.github/workflows/server-image.yml`).

**Administer → Overview** shows the version a server runs. The admin API has a version in its path (`/api/v1/admin/…`); `GET /api/version` answers `{ "server": "simplesaurus", "version", "api" }` without a key. A newer app works with an older server, without the parts that server lacks, and says which. The paths from before the version (`/api/admin/…`) still answer, for apps older than 0.3.0.

To update: pull the new image (or build the new program), stop the server, start the new one on the same data folder. `data/state.json` is read as it is and written in the new form; nothing else changes.
