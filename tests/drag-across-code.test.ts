// @vitest-environment jsdom
// A press on a code block's own controls is the control's, not the start
// of a drag across code blocks (src/drag-across-code.ts): taken for one, it
// took the pointer's events from every code block, and Copy never worked.
import { describe, expect, it } from "vitest";
import { onCodeControl } from "../src/drag-across-code";

describe("a press in a code block", () => {
  document.body.innerHTML = `
    <div class="milkdown-code-block">
      <div class="tools"><button class="copy-button"><span class="milkdown-icon">⧉</span> Copy</button><div class="language-button" role="button">js</div></div>
      <div class="cm-editor"><div class="cm-content"><div class="cm-line">const zebra = 1;</div></div></div>
    </div>
    <p>Text <button class="cite">[1]</button></p>`;
  const at = (sel: string) => document.querySelector(sel)!;

  it("on its Copy button or its language is the control's", () => {
    expect(onCodeControl(at(".copy-button"))).toBe(true);
    expect(onCodeControl(at(".copy-button .milkdown-icon"))).toBe(true);
    expect(onCodeControl(at(".language-button"))).toBe(true);
  });

  it("on its code, or anywhere outside a code block, may start a drag", () => {
    expect(onCodeControl(at(".cm-line"))).toBe(false);
    expect(onCodeControl(at(".tools"))).toBe(false);
    expect(onCodeControl(at("p .cite"))).toBe(false);
  });
});
