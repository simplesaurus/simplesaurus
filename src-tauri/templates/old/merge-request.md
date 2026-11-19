# <Merge request title>

<!-- simplesaurus:template name="Merge request" category="Engineering" -->

**Date:** {{date}} · **Ticket:** <KEY-123> · **Branch:** <KEY-123-short-name> → <target branch> · **Status:** Draft

*Use to write a merge request's title and description before you open it, ready to paste in. Not for reviewing someone else's change (Code review or audit) or for proposing a design before the work starts (Design proposal).*

## Title

*The merge request's title, on one line: the kind of change and the area it touches, the ticket key, then what changes, in lower case and in the imperative. Example: `fix(export): KEY-123 keep table borders in exported documents`. Kinds: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `chore`, `ci`. Work with no ticket gets one raised, or says `no-ticket` in place of the key. The branch name and every commit message start with the same key. Then rename the heading at the top of this document to match.*

## Summary

*One or two sentences: what changes, and why, in words a reviewer understands without opening the ticket. Example: "Stops a longer replacement value 1 cm before the page edge. Before, it could run off the paper or into the next word."*

*Then the links, one to a line, each with what the reader must do about it:*

- *Ticket: <link to KEY-123>.*
- *Optional: builds on <!123>. Merge that first.*
- *Optional: the matching change in another repository (integration tests, UI tests, a client library): <link>. Merge with it.*

## Changes

*One subsection for each change a reviewer would notice, its heading a sentence that states it ("Tables keep their cell margins"). Say what happened before and what happens now. Show it rather than describe it: a before-and-after screenshot for anything visible, a real input and output for anything that isn't. Leave out what the diff says line by line.*

## Decisions

*Optional: the choices a reviewer might question. For each, in bold, what you chose, then why, the alternative you turned down and what it would have cost. Give the numbers that decided it. Delete this section when the change holds no real choices.*

## How it was tested

*The evidence that it works, so a reviewer can trust it without running it again:*

- *Tests added, by what they cover (not a list of files). A bug fix names the test that failed before the fix and passes after it.*
- *Suites run and their results, with counts and links to the pipelines: "412 passed, 0 failed".*
- *Measurements before and after, on real data, where performance or output quality changed.*
- *What was not tested, and why.*

## Known limitations

*What this merge request does not fix or cover, each with its effect on a user and the ticket that tracks it. "None" is an answer.*

## Notes for the reviewer

*Optional: where to start reading, what deserves the hardest look, and how to try the change by hand. Delete otherwise.*

## Before you ask for review

*A checklist for you: tick each line that applies, then delete this section before you paste the description in.*

- [ ] The title, the branch and every commit start with the ticket key (or `no-ticket`).
- [ ] The merge request targets the right branch: the release the change ships in, or the branch it builds on.
- [ ] Every change belongs to this ticket: no unrelated fixes, formatting or test edits. Something unrelated that is broken gets its own ticket.
- [ ] New and changed behaviour has tests, they pass locally and in the pipeline, and a bug fix has a test that failed before it.
- [ ] Anything a user can see (an option, a warning, a screen, a message) is updated in the user documentation in this merge request.
- [ ] The changelog is untouched: it's written in the release's own merge request.
- [ ] Text a user reads (messages, logs, documentation, API descriptions) uses plain words, not code identifiers or ticket keys, and reuses the wording of similar features.
- [ ] Code comments describe the code as it is; the story of how it got there is in this description.
- [ ] No code handles data in a shape that no released version ever produced.
- [ ] A new database migration is numbered after the latest one on the target branch.
- [ ] An API change (path, request, response or status codes) names every consumer it affects (client libraries, the frontend, the test suites) and links their matching changes.
- [ ] A user interface change links its UI test changes, and those suites ran against this branch.
- [ ] Generated files (the API specification, snapshots, lock files) are regenerated and committed.
- [ ] No secrets, customer data or real personal data in the code, the tests, the screenshots or this description.
