// Claude Code's diagram skill (skill/diagrams/SKILL.md), turned on or off by
// an agent when the user asks: `simplesaurus skill diagrams on|off`. The
// same rules as the app's switch (src-tauri/src/claude.rs): SKILL.md in its
// folder is on; the "turned-off" note there (and no SKILL.md) is off;
// neither is on, the default.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import DIAGRAM_SKILL from "../skill/diagrams/SKILL.md";

const DIR = "simplesaurus-diagrams";
const TURNED_OFF = "turned-off";
const TURNED_OFF_TEXT = "Diagrams in chat is turned off. Turn it on in Simplesaurus (Settings → Claude) or with: simplesaurus skill diagrams on\n";

const dir = () => path.join(process.env.HOME || os.homedir(), ".claude", "skills", DIR);

export const diagramSkillOn = () => !fs.existsSync(path.join(dir(), TURNED_OFF));

/** Turn the diagram skill on (written, as this version has it) or off
 *  (taken out, with the note that keeps the app from putting it back). */
export function setDiagramSkill(on: boolean): string {
  const d = dir();
  fs.mkdirSync(d, { recursive: true });
  if (on) {
    fs.rmSync(path.join(d, TURNED_OFF), { force: true });
    const file = path.join(d, "SKILL.md");
    const old = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
    if (old !== null && old !== DIAGRAM_SKILL) fs.writeFileSync(path.join(d, "SKILL.md.bak"), old);
    fs.writeFileSync(file, DIAGRAM_SKILL);
    return `Diagrams in chat is on: the skill is in ${d}. Claude Code sessions started from now on have it.`;
  }
  for (const f of ["SKILL.md", "SKILL.md.bak"]) fs.rmSync(path.join(d, f), { force: true });
  fs.writeFileSync(path.join(d, TURNED_OFF), TURNED_OFF_TEXT);
  return "Diagrams in chat is off: the skill is removed, and Simplesaurus won't put it back until it's turned on again (Settings → Claude, or simplesaurus skill diagrams on). Sessions already running keep it until they end.";
}
