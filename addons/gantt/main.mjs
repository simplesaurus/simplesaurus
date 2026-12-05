// Gantt charts, an example Simplesaurus add-on: a ```gantt block of
// "Name: start -> end" lines, drawn as bars along time, and two commands
// that change the document (sort, add-task).

import { addon } from "./sdk.mjs";
import { ISO, blocks, parse, sorted, svg, text } from "./gantt.mjs";

addon({
  blocks: {
    gantt: ({ source, theme }) => {
      const p = parse(source);
      return p.error ? { error: p.error } : { svg: svg(p.tasks, theme), text: text(p.tasks) };
    },
  },
  commands: {
    sort: async (ctx) => {
      const d = await ctx.read();
      const edits = blocks(d.text)
        .map((b) => ({ from: b.from, to: b.to, insert: sorted(b.body) }))
        .filter((e) => e.insert !== d.text.slice(e.from, e.to));
      if (!edits.length) return { message: "The tasks are in order already." };
      await ctx.edit(d.version, edits);
      return { message: `Sorted ${edits.length} gantt block${edits.length === 1 ? "" : "s"}.` };
    },
    "add-task": async (ctx) => {
      const [name, start, end] = ctx.args;
      if (!name || !ISO.test(start ?? "") || !ISO.test(end ?? "")) throw new Error("add-task needs a name, a start and an end: add-task Review 2027-02-15 2027-02-19");
      if (end < start) throw new Error("the task ends before it starts");
      const d = await ctx.read();
      const b = blocks(d.text)[0];
      if (!b) throw new Error("the document has no gantt block");
      const line = `${name.replace(/:/g, " ")}: ${start} -> ${end}\n`;
      await ctx.edit(d.version, [{ from: b.to, to: b.to, insert: b.body.endsWith("\n") || !b.body ? line : "\n" + line }]);
      return { message: `Added ${name}.` };
    },
  },
});
