// Gantt charts, an example Simplesaurus add-on: a ```gantt block of
// "Name: start -> end" lines, drawn as bars along time, two commands that
// change the document (sort, add-task), and a panel (panel.html) that lists
// the tasks and adds them from a form.

import { addon } from "./sdk.mjs";
import { ISO, parse, sorted, svg, text } from "./gantt.mjs";

async function sort(ctx) {
  const n = await ctx.updateBlocks("gantt", (source) => sorted(source));
  if (!n) return { message: (await ctx.blocks("gantt")).length ? "The tasks are in order already." : "The document has no gantt chart." };
  return { message: `Sorted ${n} gantt chart${n === 1 ? "" : "s"}.` };
}

async function addTask(ctx, name, start, end) {
  if (!name || !ISO.test(start ?? "") || !ISO.test(end ?? "")) throw new Error("add-task needs a name, a start and an end: add-task Review 2027-02-15 2027-02-19");
  if (end < start) throw new Error("the task ends before it starts");
  const line = `${name.replace(/:/g, " ")}: ${start} -> ${end}`;
  const n = await ctx.updateBlocks("gantt", (source, i) => (i === 0 ? (source.trimEnd() ? `${source.trimEnd()}\n${line}` : line) : undefined));
  if (!n) throw new Error("the document has no gantt chart");
  return { message: `Added ${name}.` };
}

/** The first chart's tasks, for the panel. */
async function tasks(ctx) {
  const [first] = await ctx.blocks("gantt");
  if (!first) return { document: ctx.document, tasks: null };
  const p = parse(first.source);
  return { document: ctx.document, tasks: p.error ? [] : p.tasks.map((t) => ({ name: t.name, start: t.from, end: t.to })), error: p.error ?? null };
}

addon({
  blocks: {
    gantt: ({ source, theme }) => {
      const p = parse(source);
      return p.error ? { error: p.error } : { svg: svg(p.tasks, theme), text: text(p.tasks) };
    },
  },
  commands: {
    sort,
    "add-task": (ctx) => addTask(ctx, ...ctx.args),
  },
  // What the panel page asks (panel.html).
  panel: async (ask, ctx) => {
    if (ask?.do === "add") {
      ctx.post({ busy: `Adding ${ask.name}…` });
      await addTask(ctx, String(ask.name ?? "").trim(), ask.start, ask.end);
    } else if (ask?.do === "sort") await sort(ctx);
    return tasks(ctx);
  },
});
