// Generated documents, for laws about the file format: the kinds of block
// and inline text people and agents write here, put together at random.
import fc from "fast-check";

const word = fc.constantFrom("cache", "Redis", "the", "is", "fast", "2024", "a", "plan", "résumé", "naïve", "🔥", "x1", "of", "and");
/** Words with the characters Markdown gives a meaning to, loose in them. */
const sharpWord = fc.oneof(
  { weight: 4, arbitrary: word },
  { weight: 1, arbitrary: fc.constantFrom("*", "_", "a*b", "snake_case", "$5", "1.", "#", "<b>", "a|b", "[x]", "\\", "~", "`", "&amp;", "+", "-", ">", "!", "http://a.example/x_y", "C:\\dir", "2*3*4", "__init__") },
);

const words = (w: fc.Arbitrary<string>, max = 8) => fc.array(w, { minLength: 1, maxLength: max }).map((a) => a.join(" "));

const inline = (w: fc.Arbitrary<string>) =>
  fc.oneof(
    { weight: 6, arbitrary: words(w, 5) },
    { weight: 1, arbitrary: words(word, 2).map((t) => `*${t}*`) },
    { weight: 1, arbitrary: words(word, 2).map((t) => `**${t}**`) },
    { weight: 1, arbitrary: words(word, 2).map((t) => `\`${t}\``) },
    { weight: 1, arbitrary: words(word, 2).map((t) => `[${t}](https://example.com/a)`) },
    { weight: 1, arbitrary: fc.constantFrom("[^redis]", "[^smith-2024]") },
  );

const line = (w: fc.Arbitrary<string>) => fc.array(inline(w), { minLength: 1, maxLength: 4 }).map((a) => a.join(" "));

function block(w: fc.Arbitrary<string>): fc.Arbitrary<string> {
  const l = line(w);
  const lines = (min: number, max: number) => fc.array(l, { minLength: min, maxLength: max });
  return fc.oneof(
    { weight: 5, arbitrary: l },
    { weight: 2, arbitrary: fc.tuple(fc.integer({ min: 1, max: 4 }), words(w, 5)).map(([n, t]) => `${"#".repeat(n)} ${t}`) },
    { weight: 2, arbitrary: lines(1, 4).map((a) => a.map((t) => `- ${t}`).join("\n")) },
    { weight: 1, arbitrary: lines(1, 4).map((a) => a.map((t, i) => `${i + 1}. ${t}`).join("\n")) },
    { weight: 1, arbitrary: fc.array(fc.tuple(fc.boolean(), l), { minLength: 1, maxLength: 3 }).map((a) => a.map(([on, t]) => `- [${on ? "x" : " "}] ${t}`).join("\n")) },
    { weight: 1, arbitrary: lines(1, 3).map((a) => a.map((t) => `> ${t}`).join("\n")) },
    { weight: 1, arbitrary: fc.tuple(fc.constantFrom("", "ts", "python", "text"), fc.array(words(w, 5), { minLength: 1, maxLength: 3 })).map(([lang, a]) => `\`\`\`${lang}\n${a.join("\n")}\n\`\`\``) },
    {
      weight: 1,
      arbitrary: fc.tuple(fc.integer({ min: 2, max: 3 }), fc.array(words(word, 2), { minLength: 9, maxLength: 9 })).map(([cols, cells]) => {
        const row = (r: number) => `| ${cells.slice(r * cols, r * cols + cols).join(" | ")} |`;
        return [row(0), `| ${Array(cols).fill("---").join(" | ")} |`, row(1), row(2)].join("\n");
      }),
    },
    { weight: 1, arbitrary: fc.constant("---") },
  );
}

const doc = (w: fc.Arbitrary<string>) =>
  fc.array(block(w), { minLength: 1, maxLength: 8 }).map((blocks) => {
    const body = blocks.join("\n\n");
    const notes = ["redis", "smith-2024"].filter((k) => body.includes(`[^${k}]`)).map((k) => `[^${k}]: A source, <https://example.com/${k}>`);
    return [body, ...notes].join("\n\n") + "\n";
  });

/** A document of ordinary words. */
export const plainDoc = doc(word);
/** A document whose words hold characters Markdown reads as marks. */
export const sharpDoc = doc(sharpWord);
