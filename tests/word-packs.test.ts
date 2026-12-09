// Word packs (src/word-packs.ts): the words of a field aren't underlined
// once its pack is on, and misspellings still are.
import { beforeAll, describe, expect, it } from "vitest";
import { LocalLinter, Dialect } from "harper.js";
import { binaryInlined } from "harper.js/binaryInlined";
import { PACKS, builtFrom, combine, compileParts, expand, iseSpelling, loadPacks, type PackSet } from "../src/word-packs";
import { isLikelyName, namesIn } from "../src/grammar";

describe("expanding a pack's words", () => {
  it("adds plurals, verb forms and -ise spellings", () => {
    expect(expand("boson+s")).toEqual(["boson", "bosons"]);
    expect(expand("phylogeny")).toEqual(["phylogeny"]);
    expect(expand("vacancy+s")).toEqual(["vacancy", "vacancies"]);
    expect(expand("flux+s")).toEqual(["flux", "fluxes"]);
    expect(expand("refactor+v").sort()).toEqual(["refactor", "refactored", "refactoring", "refactors"]);
    expect(expand("containerize+v").sort()).toEqual(["containerise", "containerised", "containerises", "containerising", "containerize", "containerized", "containerizes", "containerizing"]);
    expect(expand("specify+v").sort()).toEqual(["specified", "specifies", "specify", "specifying"]);
    expect(iseSpelling("renormalization")).toBe("renormalisation");
    expect(iseSpelling("hydrolyze")).toBe("hydrolyse");
    expect(iseSpelling("size")).toBe(null); // too short to be an -ize word
  });
  it("refuses a mark it doesn't know", () => {
    expect(() => expand("word+x")).toThrow();
  });
  it("every pack's words expand, each to a single word", async () => {
    for (const p of PACKS) {
      const words = expand((await p.load()).words);
      expect(words.length, p.id).toBeGreaterThan(100);
      expect(words.filter((w) => !/^[\p{L}\p{N}'’-]+$/u.test(w)), p.id).toEqual([]);
    }
  });
});

describe("building words from parts", () => {
  const parts = compileParts({ prefixes: "phospho deoxy", roots: "fructo ribo kin nucle gastr enter", suffixes: "ase otide itis" });
  it("splits a word made only of the pieces", () => {
    for (const w of ["phosphofructokinase", "deoxyribonucleotide", "gastroenteritis", "phosphofructokinases"]) expect(builtFrom(w, parts), w).toBe(true);
  });
  it("needs two pieces, all of the word, and nothing but letters", () => {
    for (const w of ["phospho", "phosphofructokinse", "phosphoxkinase", "Phospho-kinase", "gastroentex"]) expect(builtFrom(w, parts), w).toBe(false);
  });
});

describe("the packs' parts don't build everyday typos", () => {
  // Every one-letter slip (left out, swapped, changed) in common words.
  const COMMON = "business government environment beautiful necessary separate definitely restaurant temperature particular different interesting important knowledge character development experience information beginning tomorrow embarrass occurrence immediately especially probably accommodate committee recommend independent department population relationship conversation understand performance technology university community president".split(" ");
  const slips = new Set<string>();
  for (const w of COMMON)
    for (let i = 0; i < w.length; i++) {
      slips.add(w.slice(0, i) + w.slice(i + 1));
      if (i < w.length - 1) slips.add(w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2));
      for (const c of "aeiouyrnst") slips.add(w.slice(0, i) + c + w.slice(i + 1));
    }
  for (const w of COMMON) slips.delete(w);
  it("none is built from any pack's parts", async () => {
    for (const p of PACKS) {
      const data = await p.load();
      if (!data.parts) continue;
      const parts = compileParts(data.parts);
      expect([...slips].filter((s) => builtFrom(s, parts)), p.id).toEqual([]);
    }
  });
});

// ---------------------------------------------------- with Harper itself

let linter: LocalLinter;
beforeAll(async () => {
  linter = new LocalLinter({ binary: binaryInlined, dialect: Dialect.British });
  await linter.setup();
}, 60000);

/** The words Harper underlines, after what grammar.ts lets through: a
 *  spelling issue on a name, or on a word the packs that are on allow. */
async function underlined(text: string, packs: PackSet): Promise<string[]> {
  await linter.clearWords();
  if (packs.words.length) await linter.importWords(packs.words);
  const names = namesIn([text]);
  return (await linter.lint(text, { language: "plaintext" }))
    .filter((l) => {
      const s = l.span();
      if (l.lint_kind() === "Spelling" && isLikelyName(text, s.start, s.end, names)) return false;
      return !packs.settles(l.lint_kind(), text, s.start, s.end);
    })
    .map((l) => text.slice(l.span().start, l.span().end));
}

const NONE = combine("", []);

/** A paragraph from each field, full of words Harper doesn't know. */
const SAMPLES: Record<string, string> = {
  physics:
    "Bosons and fermions differ in spin. The Lagrangian of the gauge theory gives tachyonic modes before renormalisation, and the hadronization of quarks produces pions and kaons. Plasmons and polaritons appear in plasmonic metamaterials, while skyrmions live in antiferromagnets. The ergosphere of a black hole lies outside its horizon; the magnetar was observed with a bolometer and a calorimeter.",
  chemistry:
    "Chlorobenzene was nitrated, then 2-methylpropan-1-ol and cyclohexene were added. The diastereoselective aldol reaction gave the enantiomer after deprotonation of the carbonyl, and the ylide underwent cycloaddition. Hydroxymethylfurfural and tetrahydrofuran are common solvents; dimethylformamide too. The organocatalyst and the chalcogenides were purified by recrystallisation; the regioselectivity was high.",
  biology:
    "Phosphofructokinase and glycosyltransferases act in glycolysis. Escherichia coli and E. coli are the same species; Saccharomyces cerevisiae was grown alongside Drosophila melanogaster. Deoxyribonucleotides are made from ribonucleotides. The transcriptome and proteome of the kinetochore were measured, and telomerase activity rose. Mitophagy and ferroptosis are forms of cell death; the spliceosome removes introns. Microglia and oligodendrocytes are glial cells.",
  bioinformatics:
    "Paired-end reads were demultiplexed, checked with FastQC and trimmed with Trimmomatic, then aligned with Bowtie2 and sorted with samtools. Variants were called with GATK and filtered with bcftools; heterozygous SNVs and indels went into the VCF. The transcriptome was assembled with Trinity, isoforms were quantified with Salmon in TPM, and DESeq2 found upregulated genes. Orthologues were found with BLASTP against UniProtKB, and the phylogeny was built with IQ-TREE.",
  medicine:
    "The patient had cholecystitis and underwent cholecystectomy. Gastroenteritis and hepatosplenomegaly were noted, with oesophagitis, nephrolithiasis and pyelonephritis. Dyspnoea and orthopnoea suggested cardiomyopathy; an echocardiogram showed pericarditis. Arthroplasty of the knee and rhinoplasty were planned, and paraesthesia followed. Hyperlipidaemia was treated, and the leukaemia was in remission.",
  mathematics:
    "Every diffeomorphism is a homeomorphism, and the eigenspace is invariant. A surjective homomorphism has a cokernel; its supremum and infimum exist. The quotient is noetherian and artinian, and the map is lipschitz. Heteroscedasticity and multicollinearity affect estimators; leptokurtic distributions have heavy tails. We parametrise the manifold and diagonalise the matrix; the jacobian and hessian follow.",
  software:
    "We refactored the monorepo and dockerised the microservices. Kubernetes runs them, deployed with kubectl, behind nginx; webhooks call the gRPC endpoints. The getElementById call and the useEffect hook live in the frontend; max_retries and utf8 come from the config. Memoization and debouncing help; we upsert rows into PostgreSQL and Memcached caches them. The stacktrace showed a segfault in the deserializer, so we bisected the changelog.",
  data:
    "We tuned hyperparameters with xgboost and lightgbm, and used featurization and imputation in scikit-learn. The tokenizer splits text into subwords; the softmax gives logits for the classifier. Overfitting showed in the validation loss, so we added dropout and regularisation. Embeddings were reduced with umap and hdbscan clustered them. The dataframe came from parquet files in pyspark.",
};

describe("each pack, on real writing", () => {
  for (const p of PACKS) {
    it(`${p.name}: its words are underlined without it and not with it`, async () => {
      const text = SAMPLES[p.id] ?? "";
      const without = await underlined(text, NONE);
      const withPack = await underlined(text, await loadPacks([p.id]));
      expect(without.length, `${p.id} sample should have words Harper doesn't know`).toBeGreaterThan(4);
      expect(withPack, p.id).toEqual([]);
    }, 30000);
  }
});

describe("misspellings stay underlined with every pack on", () => {
  const TYPOS = [
    "recieve", "definately", "seperate", "occured", "untill", "accomodate", "goverment", "wierd", "tommorow", "begining",
    "beleive", "enviroment", "existance", "independant", "neccessary", "noticable", "persue", "publically", "refered",
    "succesful", "truely", "wich", "teh", "adress", "calender", "embarass", "harrass", "millenium", "mispell", "occurence",
    "posession", "recomend", "relevent", "rythm", "tounge", "vaccuum", "writting", "arguement", "basicly", "concious",
    // Typos of the packs' own words.
    "phosphofructokinse", "mitocondria", "bosonss", "lagrangain", "hadronizaton", "kubernets", "refactred", "cholecystecomy",
    "gastroenteritus", "eigenvalu", "hyperparamter", "nucleotid", "chlorobnzene",
  ];
  it("each typo is still flagged", async () => {
    const all = await loadPacks(PACKS.map((p) => p.id));
    // A sentence each: Harper gives up on one long run of words.
    const text = TYPOS.map((t) => `They wrote ${t} twice.`).join(" ");
    const flagged = await underlined(text, all);
    expect(TYPOS.filter((t) => !flagged.includes(t))).toEqual([]);
  }, 60000);
});

describe("the Medicine pack's medical terms list", () => {
  it("knows drugs and terms the pack's own words don't, from writing it wasn't built from", async () => {
    const text = "Leflunomide and hydroxychloroquine were started for synovitis; spirometry was normal after formoterol. She needed hemodialysis and an endarterectomy, and her albuminuria and hyperresponsiveness were noted.";
    expect((await underlined(text, combine("", [await PACKS.find((p) => p.id === "medicine")!.load()]))).length).toBeGreaterThan(3);
    expect(await underlined(text, await loadPacks(["medicine"]))).toEqual([]);
  }, 30000);
  it("leaves out the original list's slips of common words", async () => {
    const text = "The discase needed aurgery. Her kidner failed. The papulation grew. It was prevident.";
    expect(await underlined(text, await loadPacks(["medicine"]))).toEqual(expect.arrayContaining(["discase", "aurgery", "kidner", "papulation", "prevident"]));
  }, 30000);
  it("is for the checker, not word completion", async () => {
    const set = await loadPacks(["medicine"]);
    expect(set.words.length).toBeGreaterThan(70000);
    expect(set.completions.length).toBeLessThan(5000);
    expect(set.completions).not.toContain("leflunomide");
  });
});

describe("species names", () => {
  it("are let through in Biology and Medicine, and typos after ordinary words aren't", async () => {
    const both = await loadPacks(["biology", "medicine"]);
    const names = "Infection with Streptococcus pneumoniae or Mycobacterium tuberculosis is common. Saccharomyces cerevisiae was grown. The strain of E. coli and H. influenzae was typed. Haemophilus influenzae and Moraxella catarrhalis followed.";
    expect(await underlined(names, both)).toEqual([]);
    const typos = "This pnuemonia spread. Severe pnuemonia followed. Also bronchitus was seen. Data analysys was done.";
    expect(await underlined(typos, both)).toEqual(expect.arrayContaining(["pnuemonia", "bronchitus", "analysys"]));
    expect((await underlined(typos, both)).filter((w) => w === "pnuemonia")).toHaveLength(2);
  }, 30000);
});

describe("gene names in Biology", () => {
  it("lets recA, crRNA, dsDNA and p53 through", async () => {
    expect(await underlined("The recA gene, crRNA and tracrRNA guide it; dsDNA breaks raise p53.", await loadPacks(["biology"]))).toEqual([]);
  }, 30000);
});

describe("loading packs", () => {
  it("leaves out ids it doesn't know, and loads nothing for none", async () => {
    expect((await loadPacks(["nonsense"])).words).toEqual([]);
    expect((await loadPacks([])).key).toBe("");
    const a = await loadPacks(["physics", "nonsense"]);
    expect(a.key).toBe("physics");
    expect(await loadPacks(["physics"])).toBe(a);
  });
});
