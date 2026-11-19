# Simplesaurus Server

Two jobs for its members:

- **Sharing across networks.** Someone opens a link in their browser and edits, suggests or views, after the host lets them in by their two-digit code. The server keeps no shared documents; a session ends when its host closes the document.
- **Backing up libraries.** Each member's library history is kept here as a private git repository (`data/libraries/…/library.git`), which Simplesaurus syncs with: backup, full version history, and the same library on every computer the member uses. Needs `git` installed on the server (the Docker image has it). Pushes can only add history, never rewrite or delete it.

## Run it

```sh
cargo build --release
./target/release/simplesaurus-server setup "Acme" "Ollie" --data ./data     # the first organisation and its admin; prints the access key, once
./target/release/simplesaurus-server serve --data ./data --listen 0.0.0.0:8080 --public-url https://simplesaurus.example.nz
```

Or with Docker: see the comments at the top of `Dockerfile`.

In Simplesaurus: **Settings → Server**, enter the address and the access key, and **Check**.

The server serves no web pages: only the Simplesaurus app talks to it.

## HTTPS and reaching it from outside

The server speaks plain HTTP; put something in front that provides HTTPS. At home, **Cloudflare Tunnel** does it without opening router ports:

```sh
cloudflared tunnel --url http://localhost:8080      # quick test address
```

For a lasting address, create a named tunnel for a hostname on your domain (Cloudflare's docs), and start the server with `--public-url https://that-hostname`.

## Organisations and members

One server holds any number of organisations. Each member belongs to one, and has a role in its shared folder: **edit** (the default), **suggest** or **view**. An organisation admin manages its members; a server admin manages everything.

| Command | |
| --- | --- |
| `simplesaurus-server setup "Organisation" "Name"` | The first organisation, and its first member as admin of it and of the server |
| `simplesaurus-server add-org "Name"` | Another organisation |
| `simplesaurus-server add-member "Name" [--org "Organisation"] [--role edit\|suggest\|view] [--admin]` | Adds a member and prints their access key (shown once; only its SHA-256 is stored). `--admin` makes them an admin of their organisation |
| `simplesaurus-server new-key "Name"` | A new access key; the old one stops working |
| `simplesaurus-server remove-member "Name"` | Their key stops working |
| `simplesaurus-server members` | Lists organisations and their members |

All take `--data <folder>` (or `SIMPLESAURUS_DATA`). A server from before organisations has its members moved into one called "Members" on first start, the first of them its admin.
