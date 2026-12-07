# Future features

## Planned for 0.2.2

Nothing waiting: the two things left out of 0.2.1 (the editor's code loading in steps, and VS Code themes) are built. The thumbnail worker of the old `split-editor` branch was left out: 0.2.1 redesigned `src/thumb.ts` and no longer needs it.

**Built since (2026-11-19):** the local model for claims (as **Citation prediction**, a yes/no prompt to Qwen2.5 1.5B rather than a trained classifier) and local phrase prediction (**Text prediction**, Qwen2.5 0.5B), both in Settings → Local AI. Still open below: the Claude option, and a trained citation-needed classifier if the prompt proves too rough.

Ideas agreed as worth doing later, with what was decided and why. Not
scheduled.

## Smarter claim checking (AI)

**Check claims** (`src/claims.ts`, `src/claims-check.ts`) uses rules, and with **Citation prediction** on (Settings → Local AI) a local model's judgement as well: the rules find sentences with the marks of a claim (figures, "studies show", superlatives, history, research language) and no citation. It catches the obvious cases. It can't tell "our tests show" (no source needed) from "research shows" (needs one), and they miss claims that read like ordinary sentences, which the model catches only roughly. Two ways to go further, both feeding the same underline, card, **Cite…** and **Not a claim**, which stay as they are:

1. **A trained classifier, if the prompted model proves too rough.**
   - **What:** a classifier trained on sentences that need a citation and sentences that don't. There's published work and data on this, built from Wikipedia's "citation needed" tags (Redi et al., 2019, "Citation Needed: A Taxonomy and Algorithmic Assessment of Wikipedia's Verifiability"). Ship it as a small ONNX model run on this computer: in Rust (`ort` or `candle`), or in the web view (`onnxruntime-web`).
   - **Pros:** private and offline, like spelling and grammar; better than rules on claims that look ordinary.
   - **Cons:** a model download (tens to a few hundred MB); trained on encyclopedia prose, so it needs checking against reports and student essays before trusting it; rules stay for figures and dates.
   - **Size:** 2–3 weeks.
2. **Claude, on request.**
   - **What:** a **Check claims with Claude** button sends the document to Claude, which leaves notes on unsupported claims and says what kind of source would fit.
   - **Pros:** by far the best judgement: it understands context, and that a figure in a results section comes from the writer's own data.
   - **Cons:** the document leaves the computer. It runs only when pressed, never automatically, never for internal documents (Jira links, internal sources, `--private` sources), and it needs an API key or the Simplesaurus Server subscription (see the server plan in the library).
   - **Size:** about 2 days. Agents can already do this with the skill and `simplesaurus note`; the button is the one-click version.

**Order:** 2 first, as part of the subscription, because it's cheap and best; then 1 if offline users ask for better than rules.

## Phrase prediction while typing (AI)

**Word completion** (`src/word-completion.ts`) finishes words from the document, library and dictionary. Its ghost text and Tab are made to take any source, so a model can feed longer predictions later with no change to the UI:

- **A local model:** built, as **Text prediction** (Qwen2.5 0.5B through candle, Settings → Local AI).
- **A cloud model:** opt-in per library.
  - Costs: what you type leaves the computer on every pause, so it can never be on for internal documents.
