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

--- Mark the buffer's notes and suggestions (again, after a change).
function M.render(buf)
  vim.api.nvim_buf_clear_namespace(buf, ns, 0, -1)
  local lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  for n, item in ipairs(M.items(lines)) do
    local note = item.kind == "note"
    vim.api.nvim_buf_set_extmark(buf, ns, item.line - 1, 0, {
      end_col = #lines[item.line],
      hl_group = note and "SimplesaurusNote" or "SimplesaurusSuggestion",
      virt_text = { { ("  %s %d  :Sps %s"):format(note and "note" or "suggestion", n, note and ("resolve " .. n) or ("accept " .. n .. " | reject " .. n)), "SimplesaurusReviewHint" } },
      virt_text_pos = "eol",
    })
    if item.at then
      local l, from, to = item.at[1] - 1, item.at[2], item.at[3]
      -- Beside the line its words are on: what it says, so the paragraph
      -- reads with its notes and suggestions without looking under it.
      local says = note and item.text
        or item.kind == "delete" and ("delete “" .. item.on .. "”")
        or item.kind == "insert" and ("add “" .. item.with .. "”")
        or ("“" .. item.on .. "” → “" .. item.with .. "”")
      vim.api.nvim_buf_set_extmark(buf, ns, l, 0, {
        virt_text = { { ("  ◂ %s %d: %s"):format(note and "note" or "suggestion", n, says), note and "SimplesaurusNote" or "SimplesaurusSuggestion" } },
        virt_text_pos = "eol",
      })
      if item.kind == "insert" then
        vim.api.nvim_buf_set_extmark(buf, ns, l, to, { virt_text = { { item.with, "SimplesaurusAdd" } }, virt_text_pos = "inline" })
      else
        vim.api.nvim_buf_set_extmark(buf, ns, l, from, { end_col = to, hl_group = note and "SimplesaurusNoted" or "SimplesaurusDelete" })
        if item.kind == "replace" then
          vim.api.nvim_buf_set_extmark(buf, ns, l, to, { virt_text = { { item.with, "SimplesaurusAdd" } }, virt_text_pos = "inline" })
        end
      end
    end
  end
end

--- What is marked, for tests: { line, col, group or shown text }.
function M.marks(buf)
  local out = vim.tbl_map(function(m)
    local d = m[4]
    return { m[2] + 1, m[3], d.hl_group or (d.virt_text and d.virt_text[1][1]) }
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
