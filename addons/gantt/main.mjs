// Gantt charts, an example Simplesaurus add-on: a ```gantt block of
// "Name: start -> end" lines, drawn as bars along time, and two commands
// that change the document (sort, add-task).

import { addon } from "./sdk.mjs";
import { ISO, parse, sorted, svg, text } from "./gantt.mjs";

addon({
  blocks: {
    gantt: ({ source, theme }) => {
      const p = parse(source);
      return p.error ? { error: p.error } : { svg: svg(p.tasks, theme), text: text(p.tasks) };
    },
  },
  commands: {
    sort: async (ctx) => {
      const n = await ctx.updateBlocks("gantt", (source) => sorted(source));
      if (!n) return { message: (await ctx.blocks("gantt")).length ? "The tasks are in order already." : "The document has no gantt chart." };
      return { message: `Sorted ${n} gantt chart${n === 1 ? "" : "s"}.` };
    },
    "add-task": async (ctx) => {
      const [name, start, end] = ctx.args;
      if (!name || !ISO.test(start ?? "") || !ISO.test(end ?? "")) throw new Error("add-task needs a name, a start and an end: add-task Review 2027-02-15 2027-02-19");
      if (end < start) throw new Error("the task ends before it starts");
      const line = `${name.replace(/:/g, " ")}: ${start} -> ${end}`;
      const n = await ctx.updateBlocks("gantt", (source, i) => (i === 0 ? (source.trimEnd() ? `${source.trimEnd()}\n${line}` : line) : undefined));
      if (!n) throw new Error("the document has no gantt chart");
      return { message: `Added ${name}.` };
    },
  },
});
