# Simplesaurus Server: what changed

The server's versions are its own (see **Versions** in `README.md`). The app's changes are in the repository's `CHANGELOG.md`.

## Unreleased

- **Access ends when it is taken away.** Removing a member, changing their role, or switching off, removing or replacing a key closes the organisation's live documents (apps join again by themselves) and cancels the links waiting for them or made by them. Removing a member also closes what they shared by link.
- **Keys given out by an organisation admin** are switched off when the member becomes a server admin or moves to another organisation.
- **A connection that reads nothing** is dropped when 8 MB waits for it, so it can't fill the server's memory; cursor messages are limited to 64 KB. A guest the host removes can't come back with their pass.
- The server warns when other computers can reach it over plain HTTP, and the examples listen on this computer only.

## 0.2.0

- **Invitations.** An admin makes a link (`POST /api/v1/admin/invites`, or `simplesaurus-server invite`) that gives one computer a key of its own, once, within 7 days (`POST /api/join`). For someone new the member is made when the link is used; for a member it adds a computer. Waiting invitations are listed and can be cancelled; removing or moving a member cancels theirs.
- **Access keys per person.** Each member has labelled keys that an admin switches off and on; a member is known by a stable id, so replacing a key no longer moves their library's backup. New keys are 256 bits. A state file from 0.1 is upgraded on first start: every key keeps working.
- The page an invitation link shows in a browser has **Open in Simplesaurus** (`simplesaurus://join?link=…`, for apps from 0.3.0).
- **Backups of the server's own data:** one a day while it runs (the newest 7 kept), **Back up now** (`POST /api/v1/admin/backup`), `simplesaurus-server backup` and `restore`, and the last backup in the overview.
- **Keys for agents and scripts** (`add-key --agent`, or `agent: true` when adding a key): they work as their member does and are refused by the admin API.
- **Activity.** What admins did and who joined, with who and when (`GET /api/v1/admin/activity`): the newest 1,000.
- **Moving a member** to another organisation (`PATCH /api/v1/admin/members/{name}` with `org`), by a server admin. They keep their keys and their own library's backup.
- **A version in the admin API's path** (`/api/v1/admin/…`), `api` in the overview, and `GET /api/version`. The paths from 0.1 (`/api/admin/…`) still answer.

## 0.1.0

- Organisations with one shared folder each, members with a role (edit, suggest, view), library backups, live editing of shared documents, and the admin API.
