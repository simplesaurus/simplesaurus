Gantt charts: a plan as bars along time. Write a code block whose language
is `gantt`, one task a line, `Name: start -> end`, dates as YYYY-MM-DD:

```gantt
Design: 2027-01-04 -> 2027-01-15
Build: 2027-01-11 -> 2027-02-05
Test: 2027-02-01 -> 2027-02-12
```

Lines starting with # are comments. Simplesaurus draws the block; the file
keeps the lines, so they read in any editor.

- `simplesaurus addon gantt add-task --doc <doc> <name> <start> <end>` adds a task
  to the document's first gantt block.
- `simplesaurus addon gantt sort --doc <doc>` puts every block's tasks in order of
  their start dates.
