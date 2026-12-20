// Dealing with notes and suggested edits from the command line (cli/review.ts).
import { describe, expect, it } from "vitest";
import { addNote, suggestEdit, suggestInsert } from "../cli/core";
import { describeItem, resolveNote, reviewItems, settleSuggestion } from "../cli/review";

const BASE = "# Queue choice\n\nValkey is fast and cheap. Redis needs a licence.\n\nWe pick Valkey.\n\nIt runs on one machine.\n";

function reviewed() {
  let md = addNote(BASE, "Redis needs a licence", "Which licence -- and since when?");
  md = suggestEdit(md, "fast and cheap", "fast and free");
  md = suggestEdit(md, "We pick", "We");
  md = suggestInsert(md, "one machine", " for now");
  return md;
}

describe("review items", () => {
  it("are listed in order, a replacement as one", () => {
    expect(reviewItems(reviewed()).map(describeItem)).toEqual([
      "1  suggestion: replace “cheap” with “free”",
      "2  note on “Redis needs a licence”: Which licence -- and since when?",
      "3  suggestion: delete “ pick”",
      "4  suggestion: add “ for now”",
    ]);
  });

  it("accept, reject and resolve leave plain text", () => {
    let md = reviewed();
    md = settleSuggestion(md, 4, true);
    md = settleSuggestion(md, 3, false);
    md = resolveNote(md, 2);
    md = settleSuggestion(md, 1, true);
    expect(md).toBe("# Queue choice\n\nValkey is fast and free. Redis needs a licence.\n\nWe pick Valkey.\n\nIt runs on one machine for now.\n");
    expect(reviewItems(md)).toEqual([]);
  });

  it("accepting a deletion of a bullet's words deletes the bullet, and of several bullets all of them", () => {
    const LIST = "# Todo\n\n - [ ] item 1\n - [ ] Item 2\n - [ ] Item 3\n\nAfter.\n";
    expect(settleSuggestion(suggestEdit(LIST, "Item 2", ""), 1, true)).toBe("# Todo\n\n - [ ] item 1\n - [ ] Item 3\n\nAfter.\n");
    expect(settleSuggestion(suggestEdit(LIST, "item 1\n - [ ] Item 2\n - [ ] Item 3", ""), 1, true)).toBe("# Todo\n\nAfter.\n");
    // As in the app: what isn't words keeps its bullet, and so does what is under it.
    const beside = settleSuggestion("- one\n- <!--del-->two<!--/del-->![A cat](cat.png)\n- three\n", 1, true);
    expect(beside).toBe("- one\n- ![A cat](cat.png)\n- three\n");
    expect(settleSuggestion("- <!--del-->one<!--/del-->\n  - under it\n", 1, true)).toContain("- under it");
    // Words left, the bullet stays; rejected, nothing changes.
    expect(settleSuggestion(suggestEdit(LIST, "tem 2", ""), 1, true)).toBe("# Todo\n\n - [ ] item 1\n - [ ] I\n - [ ] Item 3\n\nAfter.\n");
    expect(settleSuggestion(suggestEdit(LIST, "Item 2", ""), 1, false)).toBe(LIST);
  });

  it("say what's wrong with a bad number or kind", () => {
    expect(() => settleSuggestion(reviewed(), 2, true)).toThrow(/item 2 is a note/);
    expect(() => resolveNote(reviewed(), 1)).toThrow(/item 1 is a suggestion/);
    expect(() => resolveNote(reviewed(), 9)).toThrow(/no item 9/);
  });

  it("handle marks at the start of a line (kept apart with a zero-width space)", () => {
    const md = suggestEdit("# T\n\nValkey is fast.\n", "Valkey", "KeyDB");
    expect(md).toContain("​<!--del-->");
    expect(settleSuggestion(md, 1, true)).toBe("# T\n\nKeyDB is fast.\n");
    expect(settleSuggestion(md, 1, false)).toBe("# T\n\nValkey is fast.\n");
  });
});
