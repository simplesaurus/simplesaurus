# <A title that names the symptom, not the cause>

<!-- simplesaurus:template name="Bug hunt" category="Blog" -->

**Date:** {{date}} · **Author:** <name> · **Reading time:** <minutes>

*Use for a blog post that tells how a hard bug was found and fixed, in the order it happened, so readers learn how to hunt one like it. Not for a formal incident report (Incident postmortem) or a list of lessons without the story (Lessons learned). Get permission before writing about your company's systems or failures.*

## <The symptom>

*Open with what went wrong as it first looked: the error, the graph, the complaint, and why it mattered. Don't give away the cause: the reader should want to know it as much as you did. Say what system this was and enough of the stack for an expert to follow. Two or three short paragraphs.*

## <The first thing you tried>

*The hunt, in the order it happened: one section per stage, each with a heading that says what you tried ("Blaming the network", "Bisecting the release"), not "Step 2". Show the evidence: logs, numbers, flame graphs, the command and what it printed. Keep the dead ends that taught something, and say why each one failed. The hunt is most of the post: about four-fifths of it.*

## <The next thing you tried>

*Optional: as many stages as the hunt had. A post longer than twenty minutes' reading needs these headings as places to stop.*

## The cause

*The aha moment: what was really wrong, and why it produced the symptom. A diagram of how the pieces interacted helps here. Readers who skipped ahead start here, so it should make sense on its own.*

## The fix

*What you changed, with the code or configuration, and the numbers that show it worked: before and after, not "much faster". Keep this heading as it is, so readers can find it.*

## What we changed so it can't happen again

*Tests, alerts, checks or design changes that stop this class of bug, and what you would tell someone who sees the same symptom. Thank the people who helped.*
