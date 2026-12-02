// The diagram skill (skill/diagrams/SKILL.md), turned on or off by an agent
// when the user asks: `simplesaurus skill diagrams on|off`. The same rules as
// the app's switch (src-tauri/src/claude.rs): SKILL.md in its folder is on;
// the "turned-off" note there (and no SKILL.md) is off; neither is on, the
// default. The switch is Claude Code's folder, read from; it is also
// applied to every other agent that has the Simplesaurus skill installed
// (skill/agents.json lists them, as the app does).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import DIAGRAM_SKILL from "../skill/diagrams/SKILL.md";
import AGENTS from "../skill/agents.json";

const DIR = "simplesaurus-diagrams";
const TURNED_OFF = "turned-off";
const TURNED_OFF_TEXT = "Diagrams in chat is turned off. Turn it on in Simplesaurus (Settings → Agents) or with: simplesaurus skill diagrams on\n";

const home = () => process.env.HOME || os.homedir();
const dir = () => path.join(home(), ".claude", "skills", DIR);

/** The diagram skill's folder in each agent that has the Simplesaurus skill
 *  (Claude Code's always, where the switch is read from). */
function dirs(): { name: string; dir: string }[] {
  const out = [{ name: "Claude Code", dir: dir() }];
  for (const a of AGENTS) {
    const skills = path.join(home(), ...a.skills.split("/"));
    const d = path.join(skills, DIR);
    if (!out.some((o) => o.dir === d) && fs.existsSync(path.join(skills, "simplesaurus", "SKILL.md"))) out.push({ name: a.name, dir: d });
  }
  return out;
}

export const diagramSkillOn = () => !fs.existsSync(path.join(dir(), TURNED_OFF));

/** Turn the diagram skill on (written, as this version has it) or off
 *  (taken out, with the note that keeps the app from putting it back). */
export function setDiagramSkill(on: boolean): string {
  const all = dirs();
  for (const { dir: d } of all) {
    fs.mkdirSync(d, { recursive: true });
    if (on) {
      fs.rmSync(path.join(d, TURNED_OFF), { force: true });
      const file = path.join(d, "SKILL.md");
      const old = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
      if (old !== null && old !== DIAGRAM_SKILL) fs.writeFileSync(path.join(d, "SKILL.md.bak"), old);
      fs.writeFileSync(file, DIAGRAM_SKILL);
    } else {
      for (const f of ["SKILL.md", "SKILL.md.bak"]) fs.rmSync(path.join(d, f), { force: true });
      fs.writeFileSync(path.join(d, TURNED_OFF), TURNED_OFF_TEXT);
    }
  }
  const where = all.length === 1 ? dir() : all.map((a) => `${a.name} (${a.dir})`).join(", ");
  return on
    ? `Diagrams in chat is on: the skill is in ${where}. Sessions started from now on have it.`
    : `Diagrams in chat is off: the skill is removed from ${where}, and Simplesaurus won't put it back until it's turned on again (Settings → Agents, or simplesaurus skill diagrams on). Sessions already running keep it until they end.`;
}
