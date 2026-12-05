Gantt charts: a plan as bars along time. Its source is one task a line,
`Name: start -> end`, dates as YYYY-MM-DD; lines starting with # are
comments:

```gantt
Design: 2027-01-04 -> 2027-01-15
Build: 2027-01-11 -> 2027-02-05
Test: 2027-02-01 -> 2027-02-12
```

The file keeps the chart drawn as text (so it reads in any editor) with its
source hidden at the end, as it keeps diagrams. To add one, write a
```gantt block like the one above into the document, then run
`simplesaurus addon gantt draw --doc <doc>`, which draws it into the file.
Or put the output of `simplesaurus addon gantt render gantt --markdown`
(the source on stdin) in the document.

- `simplesaurus addon gantt add-task --doc <doc> <name> <start> <end>` adds a task
  to the document's first gantt chart.
- `simplesaurus addon gantt sort --doc <doc>` puts every chart's tasks in order of
  their start dates.

- `simplesaurus addon gantt source --doc <doc> [n]` prints chart n's source
  (the first unless given); `simplesaurus addon gantt set --doc <doc> [n]`
  draws it again from a new source on stdin.

Change a chart with these commands, not by editing its drawing.
