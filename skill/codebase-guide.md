# Writing a codebase guide

A codebase guide teaches someone who has never opened a repository how the software is built, and works as a map to where every piece is written. The usual reader owns the code but let Claude write much of it, and has lost the picture they need to improve its architecture. They are a capable developer: don't explain the language or common libraries, only how this code uses them. Success is that, after reading, they can sketch the parts, follow a request through them, name the rules the code relies on and why it was built this way, and find the lines for anything they want to change.

Everything in SKILL.md still applies: sources read in full, claims cited with quotes, diagrams from `simplesaurus diagram`, changes only through the command. This file adds what is particular to guides.

## Rules for the writing

These come from research on how people learn from documents and how developers come to understand code. Each one is there because breaking it measurably hurts.

- **Names before detail.** Section 2 (Words you'll meet) comes before any part is explained. Never use a project word or part name in prose or a diagram before it has been introduced.
- **The whole, then one real path, then detail.** Section 3 gives the whole system in one diagram. Section 4 follows one ordinary request through every part. Each part's section then opens by placing that part in that picture.
- **One name per thing, everywhere.** The diagram box, the glossary entry, the part heading and the codemap row use the same words. Put the folder or symbol next to the name, so the reader learns the label and the location together.
- **Headings and links carry the information.** Start each heading with the words that name its subject, so a reader scanning headings alone knows what is under each. Link text says what it leads to, never "here" or "this".
- **Each diagram is explained directly under it**, using its box names, and draws only what is used together: layers and what calls what, one request as a sequence, a thing's states, a folder tree. One level of abstraction per diagram, and every arrow labelled when its meaning isn't obvious. No decorative diagrams.
- **Cite every claim about the code** to the lines that support it (`source add <file> --lines`, one tight range per claim). Every citation must be pinned to the same commit, the one in the byline. Commit or stash nothing in the user's repository: if the files you cite have uncommitted changes, tell the user and ask them to commit first.
- **Never invent a reason.** Why something is built a certain way comes from commit messages, merge requests, design documents, code comments, or the user. If none of them say, write "reason unknown".
- **Name symbols, not just lines.** A codemap row names the function, type or file, so the reader can search for it after the code has moved.
- **Questions make the reader think.** Each part's *Check yourself* questions ask for an explanation or a prediction ("Which part would change to add a new database, and why?"), never a definition to repeat. Each links to its answer under *13. Answers*, and each answer links back.
- **Short enough to read.** Keep to the word budgets in the template's guide text. Wrong detail and padding are the known faults of generated documentation. When in doubt, cut it and give the codemap row instead.

## The process

### 1. Survey the repository

Read, in this order:

- the README and any architecture or design documents
- the build files (to find the languages, the dependencies and the entry points)
- the top two levels of the folder tree (`simplesaurus diagram tree --from-folder <dir> --depth 2 --art`)
- the entry points themselves
- the tests' layout

Then read the history with git:

- `git log --format='%h %s' | head -200`
- `git log --name-only --format= | sort | uniq -c | sort -rn | head -30` for the most-changed files
- the messages of the largest commits, for the decisions

From this, propose the four to seven main parts.

Choose the commit: the newest one that is pushed (`git log -1 origin/<main branch>`), so every permalink works. If the user's checkout is ahead of it or has uncommitted changes, read from a clean worktree at that commit (`git worktree add --detach <dir> <sha>`) and cite from there. It goes in the byline, and everything is cited at it. Say in section 12 what has changed since, if anything.

### 2. Ask the user

Before writing, ask in the conversation, all in one message:

- who the guide is for, and what they want to be able to do with the code
- whether your list of main parts matches how they think of the system
- the "why" questions the history didn't answer, the three to five that matter most

Their answers shape the guide more than anything else you can find. A guide shaped by someone who knows the code teaches far better than one written from the code alone. If they say to go ahead without answering, carry on and mark the unanswered reasons "reason unknown".

### 3. Create the guide and pin the code

`simplesaurus new --title "Codebase guide: <name>" --template codebase-guide`. Set the byline. Then, part by part, read the key files in full and add the line ranges you will cite as sources.

### 4. Write in reader order

Fill sections 1 to 13 in order. The template's italic text under each heading says what it must answer; follow it, then replace it. Under *5. The parts*, copy the part's `####` subsections for every part.

To change a diagram already in the guide, change its source with `simplesaurus replace <id> --old "…" --new "…" --all`, which redraws it.

Diagrams per guide, at least:

- a context diagram in section 1 (`flow` or `layers`: the software as one box, and what it talks to)
- the parts in section 3: what uses whose code, and what calls what. Draw these as separate small diagrams if one would mix them. Label every arrow with how it happens (a Tauri command, an import, a file written and a watcher noticing), and draw an arrow only for a call that exists in the code. A part that never calls another, like a command-line tool whose writes an app notices on disk, gets no arrow to it. Trace every line of each flowchart before keeping it. A newcomer reads two small diagrams that each show one thing more easily than one that shows everything, so split a busy one and say the rest in a sentence.
- a `sequence` diagram of the request in section 4
- a `tree` or `layers` diagram inside each part
- a `state` diagram in section 6 where something has a lifecycle

The codemap (section 10) is a table:

| To find | Look at | Lines |
|---|---|---|
| where a run's rows are written back to the database | `write_batch` in `agent/writer.py` | (citation) |

Group its rows under a row per part whose first cell is the part's name in bold and whose other cells are empty. Write the *To find* column in the words a newcomer would use, not the code's.

Each *Check yourself* answer under *13. Answers* is a `####` heading, "<Part>, question <n>", and a link back to the part (`[Back to the question](#<part-slug>)`). The question links to it with `[Answer](#<part-slug>-question-<n>)`.

### 5. Build the question bank

Section 11 lists the questions the guide promises to answer, each a link to the section that answers it: `[What is it for?](#1-what-it-does)`, the heading in lower case with spaces as hyphens and punctuation dropped, as GitHub makes them. Start from these seven, asked of the whole system and then of each part:

1. What is it for, and for whom?
2. What does it touch outside itself?
3. What is it made of: languages, libraries, how to build and run it?
4. What are the parts, and how do they work together?
5. Where is each thing?
6. Why is it built like this?
7. How do I change it safely?

Then add questions this codebase raises:

- one for each of the five most-changed files ("Why does `x` change so often?")
- one for each area with recurring bugs, from fix commits
- one for each big change in the history

A question the guide can't answer goes in section 12, with why.

### 6. Test the guide with two fresh subagents

You have read the code, so you can't see the gaps a newcomer falls into. Start two subagents with the Agent tool, in parallel, each in a fresh context:

**The newcomer.** Give it the guide's text (`simplesaurus read <id>`) and the question bank, and nothing else. It may not read the repository. Prompt:

> You have never seen this codebase. Using only the guide below, answer each question. For each, quote the sentence or table row from the guide your answer rests on, or say "not in the guide". Don't use anything you know about similar software. Then list: names used before they were explained, sections you found hard to follow and why, and three questions a newcomer would ask that the guide doesn't answer.

**The fact-checker.** Give it the guide's text and read access to the repository. Prompt:

> Check this guide against the code at commit `<sha>`. For every claim about the code and every diagram, open the lines it cites and say whether they support it. List each claim or diagram element that is wrong, unsupported, or cites the wrong lines, with what the code actually does. Check that every box and arrow in each diagram matches the code; diagrams are where generated documentation is most often wrong.

Fix everything both report: fill each gap, fix each error, add the missing questions to the bank and answer them. If the first round found more than a handful of problems, run both once more on the fixed guide.

### 7. Check

`simplesaurus check <id>` reports, for a guide (a document whose byline has `**Commit:**`):

- **unpinned code:** a code citation at a commit other than the guide's, or of uncommitted lines
- **codemap rows without lines:** a codemap row that cites nothing
- **unintroduced names:** a box in a `layers` or `sequence` diagram (look over the other kinds yourself) that is neither in *Words you'll meet* nor a part's heading
- **missing part subsections:** a part without *Its job*, *Where to start reading* or *Rules it keeps*
- **unanswered questions:** a question in section 11 that doesn't link to a section

Fix them as for any other problem. Then run `simplesaurus claims` and read the guide from the top as a newcomer would.

## A large codebase: one document, split when it grows

A guide starts as one document. When it passes about 15,000 words, or one part's section passes about 2,000, split it. Use `simplesaurus folder new "Codebase guide - <name>"` (a folder's name can't have a colon) and `simplesaurus move` the guide into it. Then give each part its own document in that folder, titled with the part's name, holding the part's `####` subsections as `##` sections. Move the part's text there with `section --write`, then replace the part's section in the guide with a one-paragraph summary and a link (`[[<Part>]]`). Point codemap rows and answers at the part document's headings (`[[<Part>#Where to start reading]]`). Keep the glossary, the big picture, the request, the codemap and the question bank in the main guide.

For a codebase too big to read in one context, start one subagent per part (or pair of small parts) to read that part's code, in parallel. You write the guide from their reports, so the naming and voice stay one. Give each the same brief:

> You are one of several part readers for a codebase guide to <software>, read from <clean checkout at the guide's commit>. Never edit files or write into any Simplesaurus document. Your part: <name, folders, and what the other readers cover>. For each claim, add a tight line range as a source from that checkout (`simplesaurus source add <file> --lines A-B`), read it, and collect its receipt. Return, in plain short sentences: its job and folders; what it owns and leaves to others; a tree of its main files (≤ 15 lines); 3–6 places to start reading; 3–6 rules it keeps; its part in this walkthrough: <the request section 4 follows>; 4–10 glossary terms; 8–15 codemap rows; the reasons behind its design, from MAINTENANCE-style notes, commit messages and comments ("reason unknown" if none); its data, state and cross-cutting patterns; where its tests are; two check-yourself questions with answers. For every citation give the source id, the claim, and a quote copied exactly from the source. List each source's receipt at the end.

Give each reader different files to cite. A receipt belongs to one reading of a source, so when two readers read the same source, one of their receipts may be refused; read it again yourself to get one that works.

## Updating a guide

When the user asks to bring a guide up to date, find what changed since its commit:

```
git -C <repo> diff --stat <guide commit> HEAD
```

For each section whose cited files changed, reread the cited lines at HEAD. Where the code changed what the section says, rewrite the section, cite the new lines at HEAD, and leave the user's own edits elsewhere alone. Add parts and codemap rows for new code. Set the byline's commit to HEAD only when every citation has been moved to it. Tell the user which sections changed and why.
