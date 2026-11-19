// Discord-style :shortcode: emoji.
//  - typing ":fire:" turns into 🔥 as soon as the closing colon is typed
//  - typing ":fi" opens a picker of matching emoji
// Emoji are stored in the Markdown as plain Unicode, so files read anywhere.

import { gemoji } from "gemoji";
import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { suggest, textBeforeCursor, type SuggestItem } from "./suggest";

const byName = new Map<string, string>();
const entries: { name: string; emoji: string; tags: string[] }[] = [];
for (const g of gemoji) {
  for (const name of g.names) {
    byName.set(name, g.emoji);
    entries.push({ name, emoji: g.emoji, tags: g.tags });
  }
}
// A few Discord names that GitHub's list spells differently.
const aliases: Record<string, string> = {
  thumbsup: "+1",
  thumbsdown: "-1",
  slight_smile: "slightly_smiling_face",
  upside_down: "upside_down_face",
  hugging: "hugs",
  thinking: "thinking",
  white_check_mark: "white_check_mark",
  heart_eyes: "heart_eyes",
  joy: "joy",
  sob: "sob",
  pray: "pray",
};
for (const [discord, github] of Object.entries(aliases)) {
  const e = byName.get(github);
  if (e && !byName.has(discord)) {
    byName.set(discord, e);
    entries.push({ name: discord, emoji: e, tags: [] });
  }
}

export function searchEmoji(query: string, limit = 8): SuggestItem[] {
  const q = query.toLowerCase();
  const rank = (e: (typeof entries)[number]) =>
    e.name === q ? 0 : e.name.startsWith(q) ? 1 : e.name.includes(q) ? 2 : e.tags.some((t) => t.startsWith(q)) ? 3 : 9;
  const seen = new Set<string>();
  return entries
    .map((e) => ({ e, r: rank(e) }))
    .filter(({ r }) => r < 9)
    .sort((a, b) => a.r - b.r || a.e.name.length - b.e.name.length)
    .filter(({ e }) => !seen.has(e.emoji) && !!seen.add(e.emoji))
    .slice(0, limit)
    .map(({ e }) => ({ key: e.name, label: `:${e.name}:`, icon: e.emoji }));
}

// A colon not preceded by a word character or another colon, so "10:30" and
// "http://" never trigger it.
const OPEN = /(?:^|[^\w:]):([a-z0-9_+-]{2,})$/i;

const emojiPicker = suggest({
  name: "emoji",
  match: /(?<![\w:]):([a-z0-9_+-]{2,})$/i,
  items: (query) => searchEmoji(query),
  apply(view, item, range) {
    view.dispatch(view.state.tr.insertText(item.icon!, range.from, range.to));
  },
});

const emojiAutoReplace = $prose(
  () =>
    new Plugin({
      key: new PluginKey("emoji-autoreplace"),
      props: {
        handleTextInput(view, from, to, text) {
          if (text !== ":") return false;
          const before = textBeforeCursor(view.state);
          const m = before === null ? null : OPEN.exec(before);
          const emoji = m && byName.get(m[1].toLowerCase());
          if (!m || !emoji) return false;
          const start = from - m[1].length - 1;
          view.dispatch(view.state.tr.insertText(emoji, start, to));
          return true;
        },
      },
    }),
);

export const emoji = [emojiAutoReplace, emojiPicker];
