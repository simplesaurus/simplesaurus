# Simplesaurus Server

Two jobs for its members:

- **Sharing across networks.** Someone opens a link in their browser and edits, suggests or views, after the host lets them in by their two-digit code. The server keeps no shared documents; a session ends when its host closes the document.
- **Backing up libraries.** Each member's library history is kept here as a private git repository (`data/libraries/…/library.git`), which Simplesaurus syncs with: backup, full version history, and the same library on every computer the member uses. Needs `git` installed on the server (the Docker image has it). Pushes can only add history, never rewrite or delete it.

## Run it

```sh
cargo build --release              # needs the web app built first: npm run build (at the top)
./target/release/simplesaurus-server add-member "Ollie" --data ./data    # prints the access key, once
./target/release/simplesaurus-server serve --data ./data --listen 0.0.0.0:8080 --public-url https://simplesaurus.example.nz
```

Or with Docker: see the comments at the top of `Dockerfile`.

In Simplesaurus: **Settings → Sharing server**, enter the address and the access key, and **Check**. From then on, **Share** makes links that work from any network. For backup, **Settings → Sync with → Use the sharing server**.

## HTTPS and reaching it from outside

The server speaks plain HTTP; put something in front that provides HTTPS. At home, **Cloudflare Tunnel** does it without opening router ports:

```sh
cloudflared tunnel --url http://localhost:8080      # quick test address
```

For a lasting address, create a named tunnel for a hostname on your domain (Cloudflare's docs), and start the server with `--public-url https://that-hostname`.

## Members

| Command | |
| --- | --- |
| `simplesaurus-server add-member "Name"` | Adds a member and prints their access key (shown once; only its SHA-256 is stored) |
| `simplesaurus-server remove-member "Name"` | Their key stops working |
| `simplesaurus-server members` | Lists members |

All take `--data <folder>` (or `SIMPLESAURUS_DATA`). Members can each share up to 50 documents at once; rooms whose host never connects close after two minutes.
