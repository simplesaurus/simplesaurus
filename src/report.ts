// Report a problem (Settings → Help, and once after a crash): shows exactly
// what will be sent (problems.rs `problem_report`: the version, the system,
// recent problems, with folder paths hidden), with a box for what the person
// was doing, and opens their mail app with it. Nothing is sent by itself.

import { invoke } from "@tauri-apps/api/core";
import { fromHtml, openOverlay, toast } from "./ui";

export const REPORT_ADDRESS = "reporting@simplesaurus.app";
/** A mail link much longer than this is cut short by some mail apps. */
const MAIL_LIMIT = 1800;

/** The message: what the person wrote, then the report, cut from the start
 *  of its log if the whole would be too long for a mail link. */
export function reportBody(said: string, report: string, limit = MAIL_LIMIT): string {
  const head = `What I was doing:\n${said.trim() || "(not said)"}\n\n`;
  let body = head + report;
  if (body.length <= limit) return body;
  const [top, log = ""] = report.split(/\n(?=Recent problems)/);
  const lines = log.split("\n");
  while (lines.length > 2 && (head + top + "\n" + lines.join("\n")).length > limit) lines.splice(1, 1);
  body = head + top + "\n" + lines.join("\n");
  return body.slice(0, limit);
}

/** The mailto: link for a report. */
export const reportLink = (body: string) =>
  `mailto:${REPORT_ADDRESS}?subject=${encodeURIComponent("Simplesaurus problem report")}&body=${encodeURIComponent(body)}`;

export async function openReportDialog(o: { crash?: string } = {}) {
  const report = await invoke<string>("problem_report").catch((e) => `Couldn't put the report together: ${e}`);
  const dialog = fromHtml(`
    <div class="dialog report-dialog" role="dialog" aria-label="Report a problem">
      <header class="dialog-head"><h2>${o.crash ? "Simplesaurus closed unexpectedly" : "Report a problem"}</h2></header>
      <div class="report-body">
        <p>${o.crash ? "Sorry about that. Sending a report helps get it fixed." : "Tell us what went wrong, and we'll look into it."} The report goes from your mail app to <b>${REPORT_ADDRESS}</b>; nothing is sent until you send it there.</p>
        <label class="field">What were you doing when it went wrong?
          <textarea class="report-said" rows="4" placeholder="For example: I pasted a table from a web page, and the document stopped saving."></textarea>
        </label>
        <div class="report-label">What the report includes <small>(the paths to your folders are hidden; your documents' text is never included)</small></div>
        <pre class="report-text" tabindex="0"></pre>
      </div>
      <footer class="dialog-foot">
        <button class="ghost cancel">${o.crash ? "Not now" : "Close"}</button>
        <span class="spacer"></span>
        <button class="secondary copy">Copy report</button>
        <button class="primary send">Open in mail app</button>
      </footer>
    </div>`);
  const $ = <T extends HTMLElement>(sel: string) => dialog.querySelector<T>(sel)!;
  const said = $<HTMLTextAreaElement>(".report-said");
  const pre = $(".report-text");
  const body = () => reportBody(said.value, report);
  const show = () => (pre.textContent = body());
  said.addEventListener("input", show);
  show();
  const close = openOverlay(dialog, { window: { kind: "report" } });
  $(".cancel").addEventListener("click", () => close());
  $(".copy").addEventListener("click", async () => {
    // The whole report: no mail link to fit.
    await navigator.clipboard.writeText(reportBody(said.value, report, Infinity));
    toast(`Report copied: paste it into an email to ${REPORT_ADDRESS}`);
  });
  $(".send").addEventListener("click", async () => {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(reportLink(body()));
      close();
    } catch {
      toast(`Couldn't open a mail app: use Copy report and email it to ${REPORT_ADDRESS}`);
    }
  });
  said.focus();
}
