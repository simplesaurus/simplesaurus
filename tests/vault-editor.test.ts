// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { openVaultEditor } from "../src/vault-editor";
import { onHome } from "./on-screen";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
beforeEach(() => { onHome(); vi.mocked(invoke).mockReset().mockResolvedValue(undefined); });
function open(text: string) {
  openVaultEditor({ text, name: "Note.md", session: "ticket" });
  const source = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Vault note Markdown source"]')!;
  const dialog = source.closest('[role="dialog"]')!;
  const button = (name: string) => [...dialog.querySelectorAll("button")].find(b => b.textContent === name)!;
  const change = (value: string) => { source.value = value; source.dispatchEvent(new Event("input")); };
  return { source, dialog, button, change };
}
it("preserves BOM, CRLF, native syntax and missing final newline when saving a prose edit", async () => {
  const text = '\uFEFF---\r\ntags: [a]\r\n---\r\nOld [[Link]] ![[a.png]] <img onerror=x>\r\n```dataview\r\nLIST\r\n```';
  const { source, dialog, button, change } = open(text);
  expect(button("Save").disabled).toBe(true);
  expect(dialog.querySelector("img")).toBeNull();
  change(source.value.replace("Old", "New"));
  button("Save").click();
  await vi.waitFor(() => expect(dialog.textContent).toContain("Saved to the vault."));
  expect(invoke).toHaveBeenCalledWith("save_vault_note", { session: "ticket", text: text.replace("Old", "New") });
  expect(button("Save").disabled).toBe(true);
});
it("keeps rejected edits available to copy, including after Escape", async () => {
  const { source, dialog, button, change } = open("Old");
  change("My draft"); vi.mocked(invoke).mockRejectedValueOnce("The note changed on disk"); button("Save").click();
  await vi.waitFor(() => expect(dialog.textContent).toContain("Not saved"));
  source.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(source.isConnected).toBe(true); expect(source.value).toBe("My draft");
  expect(button("Discard changes").hidden).toBe(false);
  button("Discard changes").click(); expect(source.isConnected).toBe(false);
});
it("does not normalise a mixed-ending file on save", () => {
  const { source, button } = open("one\r\ntwo\n");
  expect(source.readOnly).toBe(true); expect(button("Save").disabled).toBe(true);
});
