# Codebase guide: <the software>

<!-- simplesaurus:template name="Codebase guide" category="Engineering" -->

**Date:** {{date}} · **Repository:** <link> · **Commit:** <the commit every citation is pinned to> · **Written for:** <who will read it>

*Use when someone asks for a report, guide or explanation of a whole codebase: it teaches a reader who has never seen the code its architecture, and works as a map to where every piece is written. Not for how one mechanism works (Explainer) or for planning a change (Architecture plan).*

## How to read this guide

*Three ways in, one line each: twenty minutes (sections 1 to 4), the whole course (top to bottom), or looking something up (go straight to the Codemap). Say which commit the guide describes and that every claim about the code links to the lines it rests on.*

## 1. What it does

*One screen, most important first: what the software is for, who uses it, and what lies outside it (people, databases, services, files). End with a context diagram: the software as one box, and what it talks to. About 300 words.*

## 2. Words you'll meet

*Before any detail, every word the code and this guide use that a newcomer won't know: domain terms and the names of the parts. One line each: what it is, and where it lives in the code (cited). Every name in a later diagram is introduced here or is a part's heading.*

## 3. The big picture

*The four to seven main parts in a small diagram: what calls what. If what uses whose code differs, a second one for that. Under them, one line per part: its job and its folder. Use the same names as the diagrams and the glossary. About 300 words.*

## 4. Follow one request

*One ordinary request or job, followed from where it enters to where it ends, through every main part. A sequence diagram, then one numbered step per hop, each citing the lines that do it. This is the picture the rest of the guide adds detail to. 400 to 800 words.*

## 5. The parts

*One ### subsection per part from section 3, in the same order, each with these #### subsections: Its job (where it sits in the big picture), What it owns and what it leaves to others, Inside it (a tree or component diagram), Where to start reading (its entry points, cited), Rules it keeps (its invariants, including what must never happen), and Check yourself (one to three questions that ask for an explanation or a prediction, each linking to its answer under Answers). About 400 to 1,500 words per part.*

### <First part>

#### Its job

*Where this part sits in the big picture, and the one thing it is responsible for.*

#### What it owns and what it leaves to others

*The data, decisions and work that belong here, and what it hands to other parts.*

#### Inside it

*A tree or component diagram of what is inside, then a line on each piece.*

#### Where to start reading

*The entry points: the files and functions a reader should open first, each cited.*

#### Rules it keeps

*The invariants the code relies on, each cited: what must always hold, and what must never happen.*

#### Check yourself

*One to three questions that ask the reader to explain or predict, each linking to its answer under Answers.*

## 6. Data and state

*Where data lives and its shape, and the states a long-lived thing moves through (a state diagram). Cite the schema, the types and the code that changes state.*

## 7. Things that cut across

*Optional: one short subsection per concern the codebase has a pattern for (errors, configuration, logging, concurrency, security, persistence), saying what the pattern is and where it is written. Delete if there are none.*

## 8. Why it is built this way

*The big decisions and their reasons, each with what it ruled out. A reason the code and its history don't show is asked of the user; if nobody knows, write "reason unknown". Never invent one.*

## 9. Changing it safely

*How to build, run and test it; where the tests are and how to use them to explore; the conventions reviewers enforce.*

## 10. Codemap: where is…?

*The map. A table with columns To find, Look at and Lines, one row per thing a reader would look for, phrased as what they want ("where values are written to the database"), grouped by part. Each row names the symbol (so it can still be searched for after the code moves) and cites its lines.*

## 11. Questions this guide answers

*The question bank: what a newcomer asks (what it is for, what it touches, what it's made of, the parts and how they work together, where each thing is, why it is built this way, how to change it safely) for the whole system and each part, plus questions this codebase raises (its most-changed files, its bug areas, its biggest changes). Each question links to the section that answers it.*

## 12. Not covered, and not sure

*What this guide leaves out, and any claim that couldn't be checked against the code.*

## 13. Answers

*The answer to each Check yourself question, under the question, with a link back to it.*
