# Plan for the worst

Hope for the best, plan for the worst. Every task is assumed to be slow and
every input to be huge, until we have looked and found otherwise.

| When we… | we assume… |
|---|---|
| list a folder | it has 10,000 documents |
| open a document | it has 200,000 words |
| use the network | it is extremely slow, and may stop halfway |
| read or write a file | the disk is slow and busy |
| run anything | the computer is a cheap laptop doing something else |

## Know how long it will take before starting

We don't start a task without knowing how long it will take. Before the
work, find out how much of it there is, as cheaply as possible: a file's size
before its text, a count before a list, the length a server gives before the
download.

Often nobody can say in advance. Then the first step is a small one with a
fixed limit, on the documents or on the time, and how long it took says what
the rest will cost. Nothing runs without a limit because its size was
unknown: "it's usually quick" is not knowing.

What we learn decides what happens next:

- **Short:** do it.
- **Long:** do it in the background, in pieces, with progress ("Checking 3
  of 7…") and a way to stop it.
- **Still unknown:** go on one limited step at a time, say what has been done
  so far, and don't make up a percentage.

## Explore cautiously

Looking can itself be slow, so we feel our way in:

1. **Answer the press first.** The screen changes before the work starts
   ([STYLE.md](STYLE.md#loading)).
2. **Take a first piece of a fixed size:** the documents that fit on screen,
   the start of the text, one page of results. Its cost must not depend on
   how much there is in total.
3. **Show it as soon as it's there.** Don't hold it back for the rest.
4. **Go on in pieces, what the person is looking at first.** Between pieces,
   let the window answer a press, and check that the work is still wanted.
5. **Stop when nobody needs it.** Leaving the screen ends the work behind it.

If everything turns out small, the first piece is all of it, and nobody
notices the caution. Don't write a second, quick path for small inputs: the
careful path has to be quick for them too.

## What it means in code

- **No work on everything when some will do.** A key press, a scroll or a
  save shouldn't cost more because the document or the library is bigger.
  Where it can't be avoided, do it in the background, in pieces, and keep
  the result.
- **Draw only what's near the screen.** Lists as well as documents.
- **A slow network isn't a broken one.** Give up when nothing has arrived for
  a while, not when a download that is still moving has taken long. Say what
  is being waited for, let it be cancelled, and keep what has arrived.
- **Nothing on the computer waits for the network.** Writing, opening and
  saving work the same with none.
- **Say when there is more.** A list or a search cut short says so. Showing
  part of something as if it were all of it is worse than being slow.
- **Never trade safety for speed.** A document still being read in can't be
  saved over, and a slow save is still a save.

## When the computer is busy

Other programs may be using all of the processor, the memory and the disk.
We can't stop them, so we make sure the window needs little of any:

- **Hold little in memory.** What isn't used gets moved out to the disk when
  memory runs short, and the window freezes while it is read back. Few
  elements on the page, and nothing kept that can be made again.
- **The main thread never reads a file.** Any read can take seconds on a busy
  disk. That goes for quick ones too.
- **Our own background work gives way.** It runs at low priority and leaves
  processors free for the window.
- **Do less, not the same more slowly.** When work starts coming in late, put
  off what nobody is waiting for: syncing, fetching, warming up, tidying.

## Before calling it done

Ask of every change: how do we know how long this takes, and what happens
with 10,000 documents, with 200,000 words, and with a network that takes a
minute to answer? Try the ones it touches.

`npm run perf` times the window ([perf/README.md](perf/README.md)) and
`scripts/slow-pc.sh` runs the app as on a very slow computer
([MAINTENANCE.md](MAINTENANCE.md)).

Older code doesn't all keep to this yet. When you change a part that
doesn't, bring it closer.
