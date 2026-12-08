// A control or a piece of text in the app's own words: its name, what it
// is and what state it is in, worked out as a browser works them out for a
// screen reader (the accessible name and role). Enlarging and reading
// aloud go by this, so what they show for a button is what a screen reader
// says for it, and a control with no name is found out either way.

/** What its hover popup says (kept as `data-hint` while the popups are turned off: hints.ts). */
const hintOf = (el: HTMLElement) => (el.getAttribute("title") || el.dataset.hint || "").trim();
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

/** The name a screen reader is given for `el`, or "" when it has none. */
export function nameOf(el: HTMLElement): string {
  const by = el.getAttribute("aria-labelledby");
  if (by) {
    const named = by.split(/\s+/).map((id) => text(document.getElementById(id))).filter(Boolean).join(" ");
    if (named) return named;
  }
  const label = el.getAttribute("aria-label")?.trim();
  if (label) return label;
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
    // Its label's words, without the field's own (a list's choices, sitting inside the label).
    const words = (l: HTMLElement) => {
      const copy = l.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("select, input, textarea, button").forEach((c) => c.remove());
      return text(copy);
    };
    const labels = [...(el.labels ?? [])].map(words).filter(Boolean).join(" ");
    return labels || el.getAttribute("placeholder")?.trim() || hintOf(el);
  }
  if (el instanceof HTMLImageElement) return el.alt.trim() || hintOf(el);
  // Its words, without those of anything inside it that is hidden from a screen reader.
  let own = "";
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) own += n.textContent;
    else if (n instanceof HTMLElement && n.getAttribute("aria-hidden") !== "true" && !n.hidden) {
      if (n instanceof HTMLImageElement) own += ` ${n.alt} `;
      else n.childNodes.forEach(walk);
    }
  };
  el.childNodes.forEach(walk);
  return own.replace(/\s+/g, " ").trim() || hintOf(el);
}

const INPUTS: Record<string, string> = { checkbox: "Tick box", radio: "Choice", range: "Slider", search: "Search field", button: "Button", submit: "Button", number: "Number field", password: "Password field", file: "File chooser" };
const ROLES: Record<string, string> = {
  button: "Button", link: "Link", tab: "Tab", menuitem: "Menu item", menuitemcheckbox: "Menu item", menuitemradio: "Menu item", option: "Choice", checkbox: "Tick box", radio: "Choice",
  switch: "Switch", slider: "Slider", textbox: "Text field", searchbox: "Search field", combobox: "List of choices", listbox: "List of choices", img: "Picture", heading: "Heading",
  dialog: "Window", toolbar: "Toolbar", status: "Message", alert: "Message", note: "Note", separator: "Divider", group: "Group", math: "Maths", tablist: "Tabs", menu: "Menu", main: "Main part",
};

/** What `el` is, in a word or two ("Button", "Tick box"); "" for plain text. */
export function roleOf(el: HTMLElement): string {
  const role = el.getAttribute("role");
  if (role && ROLES[role]) return ROLES[role];
  switch (el.tagName) {
    case "BUTTON":
      return "Button";
    case "A":
      return el.hasAttribute("href") ? "Link" : "";
    case "INPUT":
      return INPUTS[(el as HTMLInputElement).type] ?? "Text field";
    case "TEXTAREA":
      return "Text field";
    case "SELECT":
      return "List of choices";
    case "SUMMARY":
      return "Expander";
    case "IMG":
    case "SVG":
      return "Picture";
    case "H1":
    case "H2":
    case "H3":
    case "H4":
    case "H5":
    case "H6":
      return "Heading";
    default:
      return "";
  }
}

/** The state `el` is in, as a screen reader says it. */
export function stateOf(el: HTMLElement): string[] {
  const out: string[] = [];
  const attr = (a: string) => el.getAttribute(a);
  if ((el as HTMLButtonElement).disabled || attr("aria-disabled") === "true") out.push("not available now");
  if (attr("aria-pressed")) out.push(attr("aria-pressed") === "true" ? "on" : "off");
  if (attr("aria-selected") === "true" || attr("aria-current")) out.push("selected");
  if (attr("aria-expanded")) out.push(attr("aria-expanded") === "true" ? "open" : "closed");
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) out.push(el.checked ? "ticked" : "not ticked");
  else if (attr("aria-checked")) out.push(attr("aria-checked") === "true" ? "ticked" : "not ticked");
  if (el instanceof HTMLDetailsElement || (el.tagName === "SUMMARY" && el.parentElement instanceof HTMLDetailsElement)) {
    const d = (el instanceof HTMLDetailsElement ? el : el.parentElement) as HTMLDetailsElement;
    out.push(d.open ? "open" : "closed");
  }
  return out;
}

/** What it holds, for a field: what is typed or chosen. */
function valueOf(el: HTMLElement): string {
  if (el instanceof HTMLSelectElement) return text(el.selectedOptions[0]);
  if (el instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "password", "file"].includes(el.type)) return el.value.trim();
  if (el instanceof HTMLTextAreaElement) return el.value.trim();
  return "";
}

export interface Described {
  el: HTMLElement;
  /** "Button", "Tick box"…; "" for plain text. */
  role: string;
  name: string;
  /** What is said for it: its name, what it is, its state, what it holds, and more about it. */
  spoken: string;
}

/** Controls, and the pieces of text that stand by themselves. */
const CONTROL = "button, a[href], input, select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=option], [role=checkbox], [role=switch], [role=link], [role=slider], img, [role=img]";
const TEXT = "h1, h2, h3, h4, h5, h6, p, li, td, th, dt, dd, label, legend, figcaption, [role=status], [role=note], [aria-label], [title], [data-hint]";

/** The control or piece of text at `from` (itself, or the nearest thing it is inside), described. */
export function describeElement(from: HTMLElement): Described | null {
  const el = from.closest<HTMLElement>(CONTROL) ?? from.closest<HTMLElement>(TEXT) ?? (text(from) && text(from).length < 600 ? from : null);
  if (!el || el.closest("[aria-hidden='true']")) return null;
  const role = roleOf(el);
  const name = nameOf(el);
  if (!name && !role) return null;
  const said = name || "No name";
  const more = hintOf(el) && hintOf(el) !== name ? hintOf(el) : (el.getAttribute("aria-description") ?? "");
  const value = valueOf(el);
  const parts = [said, [role, ...stateOf(el)].filter(Boolean).join(", "), value && value !== name ? `Holds: ${value}` : "", more];
  return { el, role, name, spoken: parts.filter(Boolean).map((p) => p.replace(/([^.!?…])$/, "$1.")).join(" ") };
}

/** The controls in `root` that a screen reader would have no name for. */
export function unnamed(root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(CONTROL)].filter(
    (el) =>
      !el.closest("[aria-hidden='true'], [hidden], [inert], .parked") &&
      !(el instanceof HTMLInputElement && el.type === "hidden") &&
      // (A picture with an empty description is there for looks, and says so.)
      !(el instanceof HTMLImageElement && el.hasAttribute("alt")) &&
      // (A link with nothing in it and nowhere to go yet: a preview waiting to be filled.)
      !(el instanceof HTMLAnchorElement && !el.getAttribute("href")?.replace("#", "")) &&
      !nameOf(el),
  );
}
