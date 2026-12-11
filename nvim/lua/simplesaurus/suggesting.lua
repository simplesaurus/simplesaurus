-- Suggesting mode, as in the app: edit as you always do, and what you change
-- becomes suggested edits instead of changes.
--
-- :Simplesaurus suggesting turns it on for the document (and off again).
-- Each time an edit is finished (leaving insert mode, or a change made in
-- normal mode such as dw or x), the document is put back as it was and each
-- change is suggested in its place by the command: a word changed is a
-- suggested replacement, words taken out a suggested deletion, words typed
-- in a suggested addition, and whole lines taken out (bullet points
-- included) a suggested deletion of their words. Then the file is read
-- again, with its suggestions.
--
-- A suggestion is on words, so some edits can't be one: a new line (a new
-- paragraph or bullet), a change to a line's # or list marker, or lines
-- joined or split. Those are put back too, and it says so. Changes to the
-- review quotes themselves (undoing a suggestion just made, say) are kept
-- as they are.
local cli = require("simplesaurus.cli")
local review = require("simplesaurus.review")
local M = {}

local state = {} -- by buffer: { lines = the text as it was, busy }

--- Which of `lines` belong to a review quote (a note or suggested edit,
--- with the lines that carry it on): set of line numbers.
local function review_lines(lines)
  local out, inside = {}, false
  for i, line in ipairs(lines) do
    if review.parse(line) then
      inside = true
    elseif not line:match("^>") then
      inside = false
    end
    if inside then
      out[i] = true
    end
  end
  return out
end

-- The document's words, review quotes left out: where a suggestion's text
-- is looked for, and must be found once.
local function body(lines)
  local skip, kept = review_lines(lines), {}
  for i, line in ipairs(lines) do
    if not skip[i] then
      kept[#kept + 1] = line
    end
  end
  return table.concat(kept, "\n")
end

local function count(haystack, needle)
  local n, at = 0, 1
  while true do
    local from = haystack:find(needle, at, true)
    if not from then
      return n
    end
    n, at = n + 1, from + 1
  end
end

local function tokens(line)
  local out, at = {}, 1
  while at <= #line do
    local t = line:match("^%s+", at) or line:match("^%S+", at)
    out[#out + 1] = t
    at = at + #t
  end
  return out
end

-- How long the start of a heading, list item or quote is: the part a
-- suggestion can't change.
local function marker_length(line)
  local m = line:match("^%s*>[>%s]*") or ""
  local rest = line:sub(#m + 1)
  local h = rest:match("^#+%s+") or rest:match("^%s*[-*+]%s+%[[ xX]%]%s+") or rest:match("^%s*[-*+]%s+")
    or rest:match("^%s*%d+[.)]%s+") or ""
  return #m + #h
end

-- One line changed into another: the suggestion that does it, with enough
-- of the unchanged words around it to be found once in `text`.
local function line_change(old, new, text)
  local a, b = tokens(old), tokens(new)
  local p = 0
  while p < #a and p < #b and a[p + 1] == b[p + 1] do
    p = p + 1
  end
  local s = 0
  while s < #a - p and s < #b - p and a[#a - s] == b[#b - s] do
    s = s + 1
  end
  if #table.concat(a, "", 1, p) < marker_length(old) or #table.concat(b, "", 1, p) < marker_length(new) then
    return { error = "a line's start (its #, list marker or >) can't be suggested: only words" }
  end
  local gone = table.concat(a, "", p + 1, #a - s)
  local added = table.concat(b, "", p + 1, #b - s)
  -- The unchanged tokens either side taken in, until the old text has a
  -- word in it and is found once: a word on the left, then one on the
  -- right, and so on (the left no further back than the line's marker).
  local floor = 0
  while floor < #a and #table.concat(a, "", 1, floor) < marker_length(old) do
    floor = floor + 1
  end
  local lf, rt = p, #a - s + 1 -- tokens lf+1..p on the left, #a-s+1..rt-1 on the right
  local function parts()
    return table.concat(a, "", lf + 1, p), table.concat(a, "", #a - s + 1, rt - 1)
  end
  local l, r = parts()
  local function found()
    local t = l .. gone .. r
    return t:match("%S") ~= nil and count(text, t) == 1
  end
  local left_turn = true
  while not found() do
    local can_left, can_right = lf > floor, rt <= #a
    if can_left and (left_turn or not can_right) then
      lf = lf - 1
      -- (A word and the space before it: whole words at a time.)
      if lf > floor and a[lf + 1]:match("^%s") then
        lf = lf - 1
      end
    elseif can_right then
      rt = rt + 1
      if rt <= #a and a[rt - 1]:match("^%s") then
        rt = rt + 1
      end
    else
      return { error = "“" .. vim.trim(old) .. "” is in the document more than once: change it where the words around it differ" }
    end
    left_turn = not left_turn
    l, r = parts()
  end
  if l == "" and r == "" and added == "" then
    return { kind = "delete", old = gone }
  end
  return { kind = "replace", old = l .. gone .. r, new = l .. added .. r }
end

--- The suggestions that turn `old` lines into `new` (both the whole
--- document): a list of { kind = "replace", old, new } and { kind =
--- "delete", old }, or { error } for an
--- edit a suggestion can't make. Edits to review quotes are left out.
function M.changes(old, new)
  local text = body(old)
  local quotes_old, quotes_new = review_lines(old), review_lines(new)
  local a, b = table.concat(old, "\n") .. "\n", table.concat(new, "\n") .. "\n"
  local out = {}
  for _, h in ipairs(vim.diff(a, b, { result_type = "indices" })) do
    local sa, ca, sb, cb = h[1], h[2], h[3], h[4]
    -- (A hunk with no lines on one side starts after that side's line.)
    -- Only review quotes and empty lines: no words of the document's own.
    local function quote_only()
      for i = sa, sa + ca - 1 do
        if ca > 0 and not quotes_old[i] and vim.trim(old[i]) ~= "" then
          return false
        end
      end
      for i = sb, sb + cb - 1 do
        if cb > 0 and not quotes_new[i] and vim.trim(new[i]) ~= "" then
          return false
        end
      end
      return true
    end
    if quote_only() then
      -- Review quotes changed (a suggestion undone, say), or empty lines:
      -- kept as they are.
    elseif ca == cb then
      for i = 0, ca - 1 do
        if old[sa + i] ~= new[sb + i] then
          out[#out + 1] = line_change(old[sa + i], new[sb + i], text)
        end
      end
    elseif cb == 0 then
      local gone = {}
      for i = sa, sa + ca - 1 do
        gone[#gone + 1] = old[i]
      end
      local words = vim.trim(table.concat(gone, "\n"))
      if words ~= "" then
        -- Without the first line's marker: the words are what is deleted.
        local first = vim.trim(gone[1]) == "" and nil or gone[1]
        if first then
          words = vim.trim(table.concat(gone, "\n"):sub(marker_length(first) + 1))
        else
          words = vim.trim(words):gsub("^%s*>?[-*+#%d.)%s]*%[?[ xX]?%]?%s*", "", 1)
        end
        out[#out + 1] = { kind = "delete", old = words }
      end
    elseif ca == 0 then
      local added = vim.trim(table.concat(vim.list_slice(new, sb, sb + cb - 1), "\n"))
      if added ~= "" then
        out[#out + 1] = { error = "a new line (a paragraph or bullet point) can't be a suggestion yet: only words in a line" }
      end
    else
      out[#out + 1] = { error = "lines joined or split can't be a suggestion: only words in a line" }
    end
  end
  return out
end

function M.on(buf)
  return state[buf or vim.api.nvim_get_current_buf()] ~= nil
end

-- The edit just finished, made into suggestions.
local function settle(buf)
  local st = state[buf]
  if not st or st.busy or vim.api.nvim_get_mode().mode:match("^i") then
    return
  end
  local now = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  if vim.deep_equal(now, st.lines) then
    return
  end
  local changes = M.changes(st.lines, now)
  local doc = vim.b[buf].simplesaurus_doc
  if #changes == 0 then
    -- Only review quotes changed: that is the document now.
    st.lines = now
    return
  end
  st.busy = true
  local view = vim.fn.winsaveview()
  -- Back as it was, saved, then each change suggested by the command.
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, st.lines)
  vim.api.nvim_buf_call(buf, function()
    vim.cmd("silent noautocmd update")
  end)
  local said = {}
  for _, c in ipairs(changes) do
    if c.error then
      said[#said + 1] = c.error
    else
      local args = c.kind == "delete" and { "suggest", doc, "--delete=" .. c.old }
        or { "suggest", doc, "--replace=" .. c.old, "--with=" .. c.new }
      local r = cli.sync(args)
      if r.code ~= 0 then
        said[#said + 1] = cli.trimmed(r.stderr ~= "" and r.stderr or r.stdout)
      end
    end
  end
  vim.api.nvim_buf_call(buf, function()
    vim.cmd("silent! edit")
  end)
  vim.fn.winrestview(view)
  st.lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  st.busy = false
  if #said > 0 then
    cli.error("Suggesting: " .. table.concat(said, "\n"))
  end
end

--- Suggesting mode on (or off) for the buffer.
function M.toggle(buf)
  buf = buf or vim.api.nvim_get_current_buf()
  if state[buf] then
    vim.api.nvim_del_augroup_by_id(state[buf].group)
    state[buf] = nil
    vim.b[buf].simplesaurus_suggesting = false
    return cli.notify("Editing: your changes are changes again")
  end
  if not vim.b[buf].simplesaurus_doc then
    return cli.error("Suggesting is for a Markdown document")
  end
  if vim.bo[buf].modified then
    vim.api.nvim_buf_call(buf, function()
      vim.cmd("silent update")
    end)
  end
  local group = vim.api.nvim_create_augroup("simplesaurus_suggesting_" .. buf, { clear = true })
  state[buf] = { lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false), group = group }
  vim.b[buf].simplesaurus_suggesting = true
  vim.api.nvim_create_autocmd({ "InsertLeave", "TextChanged" }, {
    group = group,
    buffer = buf,
    callback = function()
      vim.schedule(function()
        settle(buf)
      end)
    end,
  })
  vim.api.nvim_create_autocmd("BufWipeout", {
    group = group,
    buffer = buf,
    callback = function()
      state[buf] = nil
    end,
  })
  cli.notify("Suggesting: your edits become suggestions (:Sps suggesting again to stop)")
end

return M
