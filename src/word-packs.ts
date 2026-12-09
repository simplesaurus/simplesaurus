// Word packs: the words of a field (physics, biology, software…) that the
// spelling checker shouldn't underline, switched on in Settings → Writing.
//
// A pack is more than a list. Harper (grammar.ts) takes extra words only as
// they're spelt, so a pack has three parts:
//
// - `words`: written compactly and expanded here. `boson+s` gives boson and
//   bosons; `refactor+v` gives refactors, refactored, refactoring. Words
//   written with -ize also give the -ise spelling (and -yze, -yse), so a
//   pack works in every dialect. These go into Harper's dictionary, so its
//   suggestions for a typo include them.
// - `parts`: for fields whose words are built from pieces (phospho + fructo
//   + kinase; gastro + enter + itis; chloro + meth + ane), the pieces. A
//   word Harper flags is let through when it splits entirely into them.
//   No list could hold every enzyme or compound; their pieces fit in a page.
// - `allows`: rules that look at the words around a flagged one, for what
//   neither can do: a species name (Saccharomyces cerevisiae, E. coli),
//   a camelCase identifier.
//
// Each pack's data is its own module in word-packs/, loaded only when the
// pack is on.

export interface Parts {
  /** Pieces that start a word or come in its middle (phospho, gastro, chloro). */
  prefixes: string;
  /** Pieces that can come anywhere (fructo, ribo, kinase, enter). */
  roots: string;
  /** Pieces that end a word (ase, itis, ectomy, ol). */
  suffixes: string;
  /** Pieces join the Greek way: a consonant meets a consonant only across
   *  a joining "o" or "i" (cardi-o-myopathy, never cardimyopathy). Medical
   *  words follow it; chemical names don't (methyl-propan-ol). */
  greek?: boolean;
}

/** A rule for a flagged word, given the text it's in. */
export type Allow = (text: string, start: number, end: number) => boolean;

export interface PackData {
  words: string;
  parts?: Parts;
  allows?: Allow[];
  /** A large word list from elsewhere, one word a line, used as written:
   *  for the checker only, as it holds too many rare words to offer while
   *  typing. Loaded with the pack. */
  list?: () => Promise<string>;
}

export interface PackInfo {
  id: string;
  name: string;
  /** One line for Settings: what the pack covers. */
  about: string;
  load: () => Promise<PackData>;
}

export const PACKS: PackInfo[] = [
  { id: "physics", name: "Physics", about: "Particles, fields, quantum mechanics, relativity, condensed matter and astronomy.", load: () => import("./word-packs/physics").then((m) => m.default) },
  { id: "chemistry", name: "Chemistry", about: "Compounds named the IUPAC way (2-methylpropan-1-ol, chlorobenzene), reactions, lab methods.", load: () => import("./word-packs/chemistry").then((m) => m.default) },
  { id: "biology", name: "Biology", about: "Cells, genetics, ecology and evolution; enzymes and molecules built from their parts; species names (E. coli).", load: () => import("./word-packs/biology").then((m) => m.default) },
  { id: "bioinformatics", name: "Bioinformatics", about: "Sequencing, alignment and assembly, the tools and file formats (BLAST, samtools, FASTQ, VCF), with Biology's genes and species.", load: () => import("./word-packs/bioinformatics").then((m) => m.default) },
  { id: "medicine", name: "Medicine", about: "Anatomy, conditions and procedures, built from their Greek and Latin parts (cholecystectomy, gastroenteritis).", load: () => import("./word-packs/medicine").then((m) => m.default) },
  { id: "mathematics", name: "Mathematics", about: "Algebra, analysis, geometry, topology, probability and statistics.", load: () => import("./word-packs/mathematics").then((m) => m.default) },
  { id: "software", name: "Software engineering", about: "Programming, tools, infrastructure and the web; identifiers like camelCase, snake_case and utf8.", load: () => import("./word-packs/software").then((m) => m.default) },
  { id: "data", name: "Data science and machine learning", about: "Models, training, statistics and the libraries (PyTorch, scikit-learn) people write about.", load: () => import("./word-packs/data").then((m) => m.default) },
];

// ------------------------------------------------------------- expanding

const plural = (w: string) => (/(s|x|z|ch|sh)$/.test(w) ? `${w}es` : /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`);

function verb(w: string): string[] {
  if (/[^aeiou]y$/.test(w)) return [plural(w), `${w.slice(0, -1)}ied`, `${w}ing`];
  if (/[^e]e$/.test(w)) return [plural(w), `${w}d`, `${w.slice(0, -1)}ing`];
  return [plural(w), `${w}ed`, `${w}ing`];
}

/** The -ise spelling of an -ize word (and -yse of -yze), or null. */
export function iseSpelling(w: string): string | null {
  const s = w.replace(/(?<=[a-z]{2})iz(?=(?:e|es|ed|ing|ation|ations|er|ers|able|ability)$)/, "is").replace(/(?<=[a-z]{2})yz(?=(?:e|es|ed|ing|er|ers)$)/, "ys");
  return s === w ? null : s;
}

/** Every word a pack's `words` stands for. */
export function expand(source: string): string[] {
  const out = new Set<string>();
  for (const token of source.split(/\s+/)) {
    if (!token) continue;
    const [base = "", ...marks] = token.split("+");
    const forms = [base];
    for (const m of marks) {
      if (m === "s") forms.push(plural(base));
      else if (m === "v") forms.push(...verb(base));
      else throw new Error(`Unknown word-pack mark "+${m}" in "${token}"`);
    }
    for (const f of forms) {
      out.add(f);
      const ise = iseSpelling(f);
      if (ise) out.add(ise);
    }
  }
  return [...out];
}

// ------------------------------------------------------- building words

/** Whether a word splits entirely into a pack's pieces: one or more
 *  prefixes or roots, then a root or suffix, then perhaps more suffixes;
 *  each piece may be followed by a joining "o" or "i" (gastr-o-enter-itis),
 *  which `greek` parts need between consonants (and allow only "o"). At
 *  least two pieces, and a plural -s or -es is allowed at the end. */
export function builtFrom(word: string, parts: CompiledParts): boolean {
  const w = word.toLowerCase();
  if (w.length < 6 || !/^\p{Ll}+$/u.test(w)) return false;
  for (const stem of [w, w.endsWith("s") ? w.slice(0, -1) : null, w.endsWith("es") ? w.slice(0, -2) : null]) {
    if (stem && splits(stem, parts)) return true;
  }
  return false;
}

export interface CompiledParts {
  /** Pieces that may be followed by more (prefixes and roots). */
  lead: Set<string>;
  /** Pieces that may end the word (roots and suffixes). */
  end: Set<string>;
  /** Suffixes, which may also follow an end piece (cyt-o-lys-is, -tic). */
  suffix: Set<string>;
  longest: number;
  greek: boolean;
}

export function compileParts(p: Parts): CompiledParts {
  const list = (s: string) => s.split(/\s+/).filter(Boolean).map((x) => x.toLowerCase());
  const [prefixes, roots, suffixes] = [list(p.prefixes), list(p.roots), list(p.suffixes)];
  const all = [...prefixes, ...roots, ...suffixes];
  return {
    lead: new Set([...prefixes, ...roots]),
    end: new Set([...roots, ...suffixes]),
    suffix: new Set(suffixes),
    longest: Math.max(0, ...all.map((x) => x.length)),
    greek: !!p.greek,
  };
}

function splits(w: string, p: CompiledParts): boolean {
  // The most pieces that reach position i, after a piece more must follow
  // (`lead`) or after one that may end the word (`ended`); absent: not
  // reached. `bare`: positions straight after a piece ending in a
  // consonant, with no joining vowel (for `greek` parts, which then need a
  // vowel next).
  const n = w.length;
  const lead = new Map<number, number>([[0, 0]]);
  const ended = new Map<number, number>();
  const bare = new Set<number>();
  const vowel = (c: string) => c !== "" && "aeiouy".includes(c);
  const joins = p.greek ? "o" : "oi";
  const reach = (at: Map<number, number>, j: number, count: number, last: string) => {
    if (count <= (at.get(j) ?? -1)) return;
    at.set(j, count);
    if (vowel(last)) bare.delete(j);
    else bare.add(j);
  };
  for (let i = 0; i < n; i++) {
    const fromLead = lead.get(i);
    const fromEnd = ended.get(i);
    if (fromLead === undefined && fromEnd === undefined) continue;
    if (p.greek && i > 0 && bare.has(i) && !vowel(w.charAt(i))) continue;
    for (let len = 2; len <= p.longest && i + len <= n; len++) {
      const piece = w.slice(i, i + len);
      const j = i + len;
      const last = piece.charAt(len - 1);
      if (fromLead !== undefined) {
        if (p.lead.has(piece)) {
          reach(lead, j, fromLead + 1, last);
          const join = w.charAt(j);
          if (j < n && !vowel(last) && joins.includes(join)) reach(lead, j + 1, fromLead + 1, join);
        }
        if (p.end.has(piece)) reach(ended, j, fromLead + 1, last);
      }
      if (fromEnd !== undefined && p.suffix.has(piece)) reach(ended, j, fromEnd + 1, last);
    }
  }
  return (ended.get(n) ?? 0) >= 2;
}

// --------------------------------------------------------- the packs on

/** The packs that are on, together: words for Harper's dictionary, and a
 *  test for the issues Harper still raises on them. */
export interface PackSet {
  key: string;
  /** Every word, for Harper's dictionary. */
  words: string[];
  /** The packs' own words (not their large lists), for word completion. */
  completions: string[];
  /** Whether the packs settle an issue of this kind on [start, end): a
   *  spelling issue (or a typo: Harper calls "coli" a typo of "col i") on a
   *  word a pack lists, builds from its parts or allows by a rule, and a
   *  style issue on a word a pack lists ("config"). Never a capitalisation
   *  issue: Harper knows "Lagrangian" and "Postgres" are capitalised. */
  settles(kind: string, text: string, start: number, end: number): boolean;
}

const EMPTY: PackSet = { key: "", words: [], completions: [], settles: () => false };
const loaded = new Map<string, Promise<PackSet>>();
let latest: PackSet = EMPTY;

/** The packs with these ids, loaded once (unknown ids are left out). */
export function loadPacks(ids: readonly string[]): Promise<PackSet> {
  const on = PACKS.filter((p) => ids.includes(p.id));
  const key = on.map((p) => p.id).join(",");
  if (!key) return Promise.resolve((latest = EMPTY));
  let set = loaded.get(key);
  if (!set) {
    set = Promise.all(
      on.map(async (p) => {
        const data = await p.load();
        return { data, list: data.list ? await data.list() : "" };
      }),
    ).then((loaded) => combine(key, loaded.map((l) => l.data), loaded.map((l) => l.list)));
    loaded.set(key, set);
    set.catch(() => loaded.delete(key));
  }
  return set.then((s) => (latest = s));
}

/** The words of the packs loaded last (none until they've loaded): for
 *  word completion, which can't wait. */
export const packWordsNow = () => latest.completions;

export function combine(key: string, data: PackData[], lists: string[] = []): PackSet {
  const completions = [...new Set(data.flatMap((d) => expand(d.words)))];
  const listed = lists.flatMap((l) => l.split("\n")).map((w) => w.trim()).filter(Boolean);
  const words = listed.length ? [...new Set([...completions, ...listed])] : completions;
  const parts = data.filter((d) => d.parts).map((d) => compileParts(d.parts!));
  const allows = data.flatMap((d) => d.allows ?? []);
  const known = new Set(words.map((w) => w.toLowerCase()));
  return {
    key,
    words,
    completions,
    settles(kind, text, start, end) {
      const word = text.slice(start, end);
      if (kind === "Capitalization") return false;
      if (known.has(word.toLowerCase())) return kind === "Spelling" || kind === "Typo" || kind === "Style";
      if (kind !== "Spelling" && kind !== "Typo") return false;
      return parts.some((p) => builtFrom(word, p)) || allows.some((a) => a(text, start, end));
    },
  };
}

// ------------------------------------------------- rules packs share

/** The word before [start, end), if only spaces come between. */
export function wordBefore(text: string, start: number): string | null {
  const m = /([\p{L}\p{N}_.-]+)\s+$/u.exec(text.slice(Math.max(0, start - 60), start));
  return m?.[1] ?? null;
}

/** The word after [start, end), if only spaces come between. */
export function wordAfter(text: string, end: number): string | null {
  const m = /^\s+([\p{L}\p{N}_-]+)/u.exec(text.slice(end, end + 60));
  return m?.[1] ?? null;
}
