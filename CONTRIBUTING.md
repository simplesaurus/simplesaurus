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
2. Make the change. Assume every task is slow and every input huge:
   [PHILOSOPHY.md](PHILOSOPHY.md) says what that asks of the code. Changes
   to the interface follow [STYLE.md](STYLE.md): its colours, its five kinds
   of button and its plain words.
3. Add a test for it in `tests/` (the window) or beside the Rust code it
   changes. A fix for a fault comes with the rule that would have caught
   it: a type, where a type can say it, so the compiler refuses the
   mistake; otherwise a law (`tests/*.law.test.ts`), which is tried on
   generated cases; otherwise an example.
4. Run `npm run gate`: the types, the stricter type checks, every test
   (the laws on many more cases than usual) and `cargo test` in each crate
   you changed. It runs by itself before a push (`.githooks/pre-push`,
   turned on by `npm install`), and GitHub runs it for every pull request.
   While working, `npm run watch` keeps the type checker and the tests
   running, and a save reruns only the tests that reach the file saved.
   After a change to the editor, the home page or the styles, run
   `npm run perf` as well.

   The stricter type checks are four compiler flags the older code doesn't
   pass yet (`scripts/strict-ratchet.mjs`). A file may have fewer
   objections than `scripts/strict-baseline.txt` records for it, never
   more, and a new file has none. After cleaning a file, record it:
   `node scripts/strict-ratchet.mjs --update`.
5. If people using the app will notice the change, add a line under
   **Unreleased** in [CHANGELOG.md](CHANGELOG.md), in the app's words.
6. Open a pull request that says what it changes and why.

## Licence

Simplesaurus is under the [GNU GPL](LICENSE), version 3 or later. By sending
a change you agree to it being published under that licence.
