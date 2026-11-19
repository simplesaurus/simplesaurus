# Review: <change, ticket or codebase>

<!-- simplesaurus:template name="Code review or audit" category="Engineering" -->

**Date:** {{date}} · **Reviewed:** <branch, merge request, or repository at a commit> · **Verdict:** <approve, approve with changes, rework>

*Use for a code review of one change, or an audit of a codebase or module. Not for broad analysis across many sources (Investigation).*

## Summary

*Write this last. What was reviewed, the verdict, and the findings that drive it, in two to four sentences.*

## Scope and method

*Exactly what was reviewed (commit, files, tickets) and what was not; how (reading, running tests, tools).*

## How it works

*The design as you understood it from the code, citing the lines that show it. Enough for a reader to judge the findings.*

## Findings

*Start with a summary table: | # | Finding | Severity | Where |. Severity: 🔴 High (wrong results, data loss, security, crashes), 🟠 Medium (likely bugs, untested risky paths), 🟡 Low (clarity, small simplifications). Then one subsection per finding, its heading starting with the severity emoji and a sentence stating the problem; under it: what happens because of it, the evidence (file and line), and the fix.*

## What's good

*What the change or code does well and should keep.*

## Actions

*The fixes as a checklist, most important first.*
