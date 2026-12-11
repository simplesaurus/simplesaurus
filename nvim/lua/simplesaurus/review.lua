-- Notes and suggested edits, shown for what they are. In the file each is
-- a quote under the paragraph it is about (src/review/file-form.ts):
--
--   > **Note on “40k req/s”:** Source? The test only measured reads.
--   > **Suggested edit:** “fast and cheap” → “fast, but costs more”
--
-- which reads as an ordinary quote unless you know. So the quote's line is
-- coloured as a note or a suggestion and ends with its number and the
-- command that settles it, and the words it is about are marked in the
-- paragraph: underlined for a note, struck through for words to go, with
-- the words to come shown beside them. The line those words are on ends
-- with the note or suggestion itself. Only marks: the buffer's text is
-- never changed. Colours are linked to the colour scheme's own groups.
local M = {}

local ns = vim.api.nvim_create_namespace("simplesaurus-review")

local LINKS = {
  SimplesaurusNote = "DiagnosticInfo",
  SimplesaurusNoted = "DiagnosticUnderlineInfo",
  SimplesaurusSuggestion = "DiagnosticHint",
  SimplesaurusDelete = "DiffDelete",
  SimplesaurusAdd = "DiffAdd",
  SimplesaurusReviewHint = "Comment",
}
local function link()
  for name, to in pairs(LINKS) do
    vim.api.nvim_set_hl(0, name, { link = to, default = true })
  end
end
link()
-- (A colour scheme, when chosen, clears what it doesn't set itself.)
vim.api.nvim_create_autocmd("ColorScheme", { group = vim.api.nvim_create_augroup("simplesaurus_review_colours", { clear = true }), callback = link })

--- What a line says, if it is a review quote's first line:
--- { kind = "note", on = "…", text = "…" }, or kind "delete" (on),
--- "replace" (on, with) or "insert" (on: the words it goes after, with).
function M.parse(line)
  local on, text = line:match("^>%s*%*%*Note on “(.-)”[^*]*:%*%*%s*(.*)$")
  if on then
    return { kind = "note", on = on, text = text }
  end
  local rest = line:match("^>%s*%*%*Suggested edit[^*]*:%*%*%s*(.*)$")
  if not rest then
    return nil
  end
  local gone = rest:match("^delete “(.*)”$")
  if gone then
    return { kind = "delete", on = gone }
  end
  local after, add = rest:match("^after “(.-)” add “(.*)”$")
  if after then
    return { kind = "insert", on = after, with = add }
  end
  local old, new = rest:match("^“(.-)” → “(.*)”$")
  if old then
    return { kind = "replace", on = old, with = new }
  end
  return { kind = "suggestion" }
end

--- The review quotes in `lines`, in the order the command numbers them:
--- each with `line` (its own, from 1) and, when its words are found in the
--- paragraph above on one line, `at = { line, from, to }` (bytes, from 0).
function M.items(lines)
  local out = {}
  for i, line in ipairs(lines) do
    local item = M.parse(line)
    if item then
      item.line = i
      -- Up past the other quotes and the empty lines to its paragraph.
      local last = i - 1
      while last >= 1 and (vim.trim(lines[last]) == "" or lines[last]:match("^>")) do
        last = last - 1
      end
      local first = last
      local fence = last >= 1 and lines[last]:match("^%s*([`~][`~][`~]+)%s*$")
      if fence then
        -- A code block (it may hold empty lines): up to the fence that opens it.
        first = last - 1
        while first > 1 and lines[first]:sub(1, 3) ~= fence:sub(1, 3) do
          first = first - 1
        end
      else
        while first > 1 and vim.trim(lines[first - 1]) ~= "" do
          first = first - 1
        end
      end
      for l = first, last do
        local from, to = (lines[l] or ""):find(item.on or "\0", 1, true)
        if from and item.on ~= "" then
          item.at = { l, from - 1, to }
          break
        end
      end
      out[#out + 1] = item
    end
  end
  return out
end

--- The part of a replacement that differs, as the app marks it: how many
--- bytes `old` and `new` share at the start and at the end (whole
--- characters only). "fast and cheap" → "fast, but dear": 4 and 0.
function M.shared(old, new)
  local function whole(s, i)
    -- (Not inside a character of several bytes.)
    local b = s:byte(i)
    return not b or b < 0x80 or b >= 0xC0
  end
  local p = 0
  while p < #old and p < #new and old:byte(p + 1) == new:byte(p + 1) do
    p = p + 1
  end
  while p > 0 and not (whole(old, p + 1) and whole(new, p + 1)) do
    p = p - 1
  end
  local s = 0
  while s < #old - p and s < #new - p and old:byte(#old - s) == new:byte(#new - s) do
    s = s + 1
  end
  while s > 0 and not (whole(old, #old - s + 1) and whole(new, #new - s + 1)) do
    s = s - 1
  end
  return p, s
end

--- The marks for the buffer's notes and suggestions, as data:
--- { row, col, opts, decoration } with rows and columns from 0 and `opts`
--- for nvim_buf_set_extmark. A decoration says something about the text
--- (the number and command at a quote's end, a note's words beside its
--- line) rather than marking the text itself; render-markdown hides those
--- on the line the cursor is on, as it hides its own. `icons`: Nerd Font
--- icons instead of plain characters (render-markdown users have the font).
function M.compute(buf, icons)
  local out = {}
  local function mark(row, col, opts, decoration)
    out[#out + 1] = { row, col, opts, decoration or false }
  end
  local lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  -- What a line has room for beside it, in the window showing the buffer.
  local win = vim.fn.bufwinid(buf)
  local room = win > 0 and (vim.api.nvim_win_get_width(win) - vim.fn.getwininfo(win)[1].textoff) or 80
  local used = {}
  for n, item in ipairs(M.items(lines)) do
    local note = item.kind == "note"
    local group = note and "SimplesaurusNote" or "SimplesaurusSuggestion"
    mark(item.line - 1, 0, {
      end_col = #lines[item.line],
      hl_group = group,
      virt_text = { { ("  %s %d  :Sps %s"):format(note and "note" or "suggestion", n, note and ("resolve " .. n) or ("accept " .. n .. " | reject " .. n)), "SimplesaurusReviewHint" } },
      virt_text_pos = "eol",
    }, true)
    if icons then
      -- An icon before "Note on" / "Suggested edit", where the bold starts.
      local at = lines[item.line]:find("%*%*")
      if at then
        mark(item.line - 1, at - 1, { virt_text = { { note and "\u{f0e5} " or "\u{f040} ", group } }, virt_text_pos = "inline" }, true)
      end
    end
    if item.at then
      local l, from, to = item.at[1] - 1, item.at[2], item.at[3]
      -- Beside the line its words are on: what it says, so the paragraph
      -- reads with its notes and suggestions without looking under it.
      local says = note and item.text
        or item.kind == "delete" and ("delete “" .. item.on .. "”")
        or item.kind == "insert" and ("add “" .. item.with .. "”")
        or ("“" .. item.on .. "” → “" .. item.with .. "”")
      local beside = ("  %s %s %d: %s"):format(icons and (note and "\u{f0e5}" or "\u{f040}") or "◂", note and "note" or "suggestion", n, says)
      local chunk = { { beside, group } }
      -- (The words a suggestion adds are shown in the line too.)
      used[l] = (used[l] or vim.fn.strdisplaywidth(lines[l + 1]) + (note and 0 or vim.fn.strdisplaywidth(item.with or ""))) + vim.fn.strdisplaywidth(beside)
      if used[l] <= room then
        mark(l, 0, { virt_text = chunk, virt_text_pos = "eol" }, true)
      else
        -- No room beside the line: under it, whole.
        mark(l, 0, { virt_lines = { chunk } }, true)
      end
      if item.kind == "insert" then
        mark(l, to, { virt_text = { { item.with, "SimplesaurusAdd" } }, virt_text_pos = "inline" })
      elseif item.kind == "replace" then
        -- Only the part that differs, as the app marks it.
        local p, s = M.shared(item.on, item.with)
        if to - s > from + p then
          mark(l, from + p, { end_col = to - s, hl_group = "SimplesaurusDelete" })
        end
        local added = item.with:sub(p + 1, #item.with - s)
        if added ~= "" then
          mark(l, to - s, { virt_text = { { added, "SimplesaurusAdd" } }, virt_text_pos = "inline" })
        end
      else
        mark(l, from, { end_col = to, hl_group = note and "SimplesaurusNoted" or "SimplesaurusDelete" })
      end
    end
  end
  return out
end

--- Mark the buffer's notes and suggestions (again, after a change). When
--- render-markdown.nvim draws the buffer with this plugin's handler
--- (simplesaurus.render), it draws these marks too, and this draws none.
function M.render(buf)
  vim.api.nvim_buf_clear_namespace(buf, ns, 0, -1)
  if require("simplesaurus.render").drawn_by_render_markdown(buf) then
    return
  end
  for _, m in ipairs(M.compute(buf, false)) do
    vim.api.nvim_buf_set_extmark(buf, ns, m[1], m[2], m[3])
  end
end

M.ns = ns

--- What is marked, for tests: { line, col, group or shown text }.
function M.marks(buf)
  local out = vim.tbl_map(function(m)
    local d = m[4]
    return { m[2] + 1, m[3], d.hl_group or (d.virt_text and d.virt_text[1][1]) or (d.virt_lines and "under: " .. d.virt_lines[1][1][1]) }
  end, vim.api.nvim_buf_get_extmarks(buf, ns, 0, -1, { details = true }))
  -- (Marks at one place come back in no promised order.)
  table.sort(out, function(a, b)
    if a[1] ~= b[1] then
      return a[1] < b[1]
    elseif a[2] ~= b[2] then
      return a[2] < b[2]
    end
    return a[3] < b[3]
  end)
  return out
end

return M
