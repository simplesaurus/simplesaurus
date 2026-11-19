# <Verb> <object> <context if needed>

<!-- simplesaurus:template name="Jira ticket" category="Engineering" -->

**Date:** {{date}} · **Type:** <Story, Task, Bug, Spike or Epic> · **Key:** <KEY-123, once filed> · **Status:** Draft

*Use to write a ticket's title, description and acceptance criteria before you put them in Jira. Not for a design that is still being decided (Design proposal) or for the findings a spike produces (Spike report).*

*The heading at the top is the ticket's title: a verb, the object, then context if it's needed. "Fix 500 error when a user submits an empty search query", not "Search bug". Start with Add, Fix, Refactor, Migrate, Remove, Update, Implement, Spike or Document. No acronyms the whole team doesn't know, no sprint numbers, no dates, never "we should".*

## Summary

*One sentence that says what changes, or what is broken. Not a longer title. It opens the description, alone on its line. Example: "A run drops one of the values when a JSON file repeats a key."*

## Context

*Optional: the world as it is now, and why that's a problem. One short section; there is no separate "background". Delete it when the requirement is clear without it.*

## Example

*Optional: the input and the output, verbatim. Real strings, real configuration, real log lines and error messages, never paraphrased. An example beats any explanation of one.*

## Terminology

*Optional: only words the team invents, or is about to, each defined in a sentence. Everything else is plain English.*

## Cause

*What is actually wrong, found by reading the code, in one short paragraph. Name the cause, not the symptom someone saw. Required for a bug, expected for a task; delete it for a story or an epic.*

## Options

*Optional: only when a real choice survived a design discussion. The cost of each, and the one you prefer. Never a menu written for the occasion: if there's a choice nobody has made, settle it before filing.*

## Unknowns

*Optional: one or two lines on what nobody knows yet, so someone finds out. A long list means the ticket is a spike.*

## Objectives

*One sentence: what this ticket achieves. If Jira has an Objectives field, it goes there, not in the description. Example: "Warn the user when a JSON file repeats a key, so the dropped value is visible."*

## Acceptance criteria

*The definition of done, in Jira's Acceptance Criteria field, not in the description. Each line passes or fails with no judgement call, can be checked by someone other than the author, gives numbers where they matter ("loads within 2 s at the 95th percentile", not "loads quickly"), and covers this ticket only. Frame them by type:*

- *Story: what a user can see or do. "Selecting a date range updates the results without reloading the page."*
- *Task: signals that the work is complete. "The migration runs twice without error or change."*
- *Bug: the defect no longer reproduces. "The steps above no longer return a 500; a regression test covers them; existing tests pass unchanged."*
- *Spike: the questions are answered and the answers are written down.*
- *Epic: the one thing that ships works end to end.*

- [ ] <First criterion>
- [ ] <Second criterion>

## Before you file it

*A checklist for you: tick each line, then delete this section.*

- [ ] The first line is one sentence and stands on its own.
- [ ] Any engineer could pick it up cold: everything needed is in the ticket, nothing depends on a conversation.
- [ ] It has one clear outcome, described as a result, not as the steps to reach it.
- [ ] A bug names its cause, not only its symptom.
- [ ] Every example is a real string, copied, not described.
- [ ] Every invented term is defined; every other word is plain English.
- [ ] No line numbers and no list of files to change (a directory to start from is fine). No "Scope" or "Out of scope" headings: a boundary that matters is a sentence where it belongs.
- [ ] Nothing points to a later ticket. A past ticket appears only when nothing else completes this one; copy the fact across instead.
- [ ] A spike states its time box, and carries either questions to settle or techniques to try.
- [ ] An epic is one deliverable, with a short body: what ships, why it matters now, and a link to its one-page brief.
- [ ] Read it once more and cut a quarter of the words.
