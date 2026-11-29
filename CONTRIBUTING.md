# Contributing to Simplesaurus

Thank you for wanting to help. Simplesaurus is one person's project, so
replies can take a few days.

## Found a problem, or have an idea

[Open an issue](https://github.com/simplesaurus/simplesaurus/issues/new/choose).
For a problem, say what you did, what you expected and what happened, with
the version from Settings → Updates. A small Markdown file that shows it
helps most.

For a security problem, don't open an issue: see [SECURITY.md](SECURITY.md).

## Sending a change

For anything larger than a small fix, open an issue first, so nobody builds
something that won't be merged. [ROADMAP.md](ROADMAP.md) has what's planned.

1. Build and run the app: the [README](README.md#build-it-from-source) says
   how.
2. Make the change. Changes to the interface follow [STYLE.md](STYLE.md):
   its colours, its five kinds of button and its plain words.
3. Add a test for it in `tests/` (the window) or beside the Rust code it
   changes.
4. Run `npx tsc` and `npm test`, and `cargo test` in the crate you changed
   (`src-tauri/`, `relay/`, `server/` or `ai/`; after `relay/` or
   `server/`, both). After a change to the editor, the home page or the
   styles, run `npm run perf` as well.
5. If people using the app will notice the change, add a line under
   **Unreleased** in [CHANGELOG.md](CHANGELOG.md), in the app's words.
6. Open a pull request that says what it changes and why.

## Licence

Simplesaurus is under the [GNU GPL](LICENSE), version 3 or later. By sending
a change you agree to it being published under that licence.
