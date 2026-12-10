-- The home page: the library's documents, newest first, with the keys for
-- what people do most. :Simplesaurus alone opens it, so nothing has to be
-- remembered to get started.
local cli = require("simplesaurus.cli")
local M = {}

local ns = vim.api.nvim_create_namespace("simplesaurus-home")

--- The keys, in the order the page shows them: key, what it says, and the
--- command it runs (a function for the ones that need the line).
M.keys = {
  { "<CR>", "open" },
  { "n", "new", "Simplesaurus new" },
  { "t", "from a template", "Simplesaurus template" },
  { "s", "search", "Simplesaurus search" },
  { "a", "in the app", nil },
  { "r", "refresh", nil },
  { "?", "every command", "Simplesaurus help" },
  { "q", "close", nil },
}

--- "today", "yesterday", "3 days ago", then the date: from the time the
--- command gives ("2026-12-10T23:05:29.958Z").
function M.when(iso, now)
  local y, mo, d, h, mi, s = (iso or ""):match("^(%d+)-(%d+)-(%d+)T(%d+):(%d+):(%d+)")
  if not y then
    return ""
  end
  now = now or os.time()
  -- os.time reads the table as local time, and the command's is UTC.
  local offset = os.time(os.date("*t", now)) - os.time(os.date("!*t", now))
  local at = os.time({ year = y, month = mo, day = d, hour = h, min = mi, sec = s }) + offset
  local day = function(t)
    return os.time({ year = os.date("%Y", t), month = os.date("%m", t), day = os.date("%d", t), hour = 12 })
  end
  local days = math.floor((day(now) - day(at)) / 86400 + 0.5)
  if days <= 0 then
    return "today"
  elseif days == 1 then
    return "yesterday"
  elseif days < 7 then
    return days .. " days ago"
  end
  return os.date("%Y-%m-%d", at)
end

local function pad(text, width)
  local w = vim.fn.strdisplaywidth(text)
  if w > width then
    text = vim.fn.strcharpart(text, 0, math.max(width - 1, 0)) .. "…"
    w = vim.fn.strdisplaywidth(text)
  end
  return text .. (" "):rep(width - w)
end

--- The page's lines, the document on each (by line number) and what to
--- colour: { line, from, to, group }.
function M.page(docs, library, width)
  table.sort(docs, function(a, b)
    return (a.modified or "") > (b.modified or "")
  end)
  local lines, ids, marks = {}, {}, {}
  local function add(text, group)
    lines[#lines + 1] = text
    if group then
      marks[#marks + 1] = { #lines - 1, 0, #text, group }
    end
  end
  add(("Simplesaurus  %s  %d document%s"):format(vim.fn.fnamemodify(library or "", ":~"), #docs, #docs == 1 and "" or "s"), "Title")
  add("")
  local keys = {}
  for _, k in ipairs(M.keys) do
    keys[#keys + 1] = (k[1] == "<CR>" and "Enter" or k[1]) .. " " .. k[2]
  end
  add(table.concat(keys, "   "), "Comment")
  add("")
  if #docs == 0 then
    add("No documents yet: press n to write the first.")
  end
  local folder_w, when_w = 0, 11
  for _, d in ipairs(docs) do
    folder_w = math.max(folder_w, vim.fn.strdisplaywidth(vim.fs.dirname(d.id) == "." and "" or vim.fs.dirname(d.id)))
  end
  folder_w = math.min(folder_w, math.floor(width / 3))
  local title_w = math.max(width - folder_w - when_w - 6, 20)
  for _, d in ipairs(docs) do
    local folder = vim.fs.dirname(d.id)
    local title = pad(d.title or d.id, title_w)
    local line = "  " .. title .. "  " .. pad(folder == "." and "" or folder, folder_w) .. "  " .. M.when(d.modified)
    lines[#lines + 1] = line
    ids[#lines] = d.id
    marks[#marks + 1] = { #lines - 1, 2 + #title, #line, "Comment" }
  end
  return lines, ids, marks
end

local function draw(buf)
  cli.forget_docs()
  local lines, ids, marks = M.page(cli.docs(), cli.library(), vim.api.nvim_win_get_width(0))
  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false
  vim.api.nvim_buf_clear_namespace(buf, ns, 0, -1)
  for _, m in ipairs(marks) do
    vim.api.nvim_buf_set_extmark(buf, ns, m[1], m[2], { end_col = m[3], hl_group = m[4] })
  end
  vim.b[buf].simplesaurus_home = ids
  return ids
end

--- The document on the cursor's line, if there is one.
local function here(buf)
  -- (A Lua table kept in b: comes back with its numbers as strings.)
  local ids = vim.b[buf].simplesaurus_home or {}
  return ids[tostring(vim.api.nvim_win_get_cursor(0)[1])] or ids[vim.api.nvim_win_get_cursor(0)[1]]
end

--- Open the home page in this window, or go to it if it is open.
function M.open()
  for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    local b = vim.api.nvim_win_get_buf(win)
    if vim.bo[b].filetype == "simplesaurus-home" then
      vim.api.nvim_set_current_win(win)
      draw(b)
      return b
    end
  end
  vim.cmd("enew")
  local buf = vim.api.nvim_get_current_buf()
  vim.bo[buf].buftype = "nofile"
  vim.bo[buf].bufhidden = "wipe"
  vim.bo[buf].swapfile = false
  pcall(vim.api.nvim_buf_set_name, buf, "simplesaurus://home")
  vim.bo[buf].filetype = "simplesaurus-home"
  vim.wo[0][0].cursorline = true
  vim.wo[0][0].wrap = false
  vim.wo[0][0].number = false
  vim.wo[0][0].relativenumber = false
  local ids = draw(buf)

  local function map(key, what, desc)
    vim.keymap.set("n", key, what, { buffer = buf, nowait = true, desc = desc })
  end
  map("<CR>", function()
    local id = here(buf)
    if id then
      vim.cmd.edit(vim.fn.fnameescape(cli.file_of(id)))
    end
  end, "Open the document")
  map("a", function()
    local id = here(buf)
    if id then
      cli.run({ "open", id }, nil, cli.failed)
    end
  end, "Show the document in the Simplesaurus window")
  map("r", function()
    draw(buf)
  end, "Read the library again")
  map("q", function()
    -- The last window stays, with an empty buffer in it.
    if #vim.api.nvim_list_wins() > 1 then
      vim.cmd("close")
    else
      vim.cmd("enew")
    end
  end, "Close")
  for _, k in ipairs(M.keys) do
    if k[3] then
      map(k[1], "<cmd>" .. k[3] .. "<cr>", k[2])
    end
  end

  -- The cursor starts on the newest document.
  local first = next(ids) and math.huge or nil
  for line in pairs(ids) do
    first = math.min(first, tonumber(line))
  end
  if first then
    vim.api.nvim_win_set_cursor(0, { first, 2 })
  end
  return buf
end

return M
