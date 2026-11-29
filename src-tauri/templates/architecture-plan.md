# Architecture plan: <the system or change>

<!-- simplesaurus:template name="Architecture plan" category="Engineering" -->

**Date:** {{date}} · **Status:** Open decisions · **Repository:** <link, or delete>

*Use when an agent plans how a piece of software should be built and a person has to make the big choices. The plan first brings the reader up to speed on what exists and what has already been assumed, then puts each real choice to them as a decision with options. Not for recording one decision already made (Decision record) or for comparing products to buy (Options shortlist).*

## Summary

*Write this last. Two or three sentences: what is being built, the shape of the plan, and which decisions are still open.*

## Where things stand

*What exists today, so the reader can judge the options without reading the code: the parts of the system, what calls what, where data lives. One or two diagrams (layers, or a flow of one request), each part cited to the code that holds it. Say what is already built for this work and what is only planned.*

## Goals and constraints

*What the design must achieve and what limits it, most important first: requirements, expected load, people, deadlines, what must not change. These are what the options are judged on.*

## What I've assumed

*Every choice made so far without asking: libraries, formats, names, boundaries, things left out. One line each, with why. The reader overturns any that are wrong; a wrong assumption here is the most expensive kind to find later.*

## Decisions

*One decision per real choice, each added with `simplesaurus decision add`: what the reader needs to know to choose, then two to four options, each with a diagram of the system if it is chosen, what it costs, and what it would change. Recommend one when you can, and say how sure you are. Order them so that earlier choices shape later ones.*

## The plan

*The design that follows from the decisions: the parts, how they talk, the data, with a diagram. Mark what depends on a decision still open. Rewrite this when a decision is made.*

## Risks and open questions

*What could go wrong and what is still unknown, each with what would settle it.*

## Next steps

*The work in order, small enough to check one piece at a time.*
