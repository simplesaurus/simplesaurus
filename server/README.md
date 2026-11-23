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
./target/release/simplesaurus-server serve --data ./data --listen 0.0.0.0:8080 --public-url https://simplesaurus.example.nz
```

Or with Docker: see the comments at the top of `Dockerfile`.

In Simplesaurus: **Settings → Organisation**, enter the address and the access key in **Server**, and **Connect**.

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
