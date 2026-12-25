-- The home page: the library in one ordinary buffer. What is waiting on
-- you (documents with open notes, suggestions or decisions), the recent
-- documents, and the folders; Enter opens the line the cursor is on. A
-- folder opens as the same page narrowed to it, and - goes back up.
-- :Simplesaurus alone opens it, so nothing has to be remembered to start.
-- The simplesaurus command says what is in the library (`home --json`).
local cli = require("simplesaurus.cli")
local M = {}

local ns = vim.api.nvim_create_namespace("simplesaurus-home")

--- How many recent documents the page lists before "… more".
M.RECENT = 10

--- The keys, in the order the page shows them: key, what it says, and the
--- command it runs (nil: it needs the page, and is mapped in `open`).
M.keys = {
  { "<CR>", "open" },
  { "n", "new", "Simplesaurus new" },
  { "t", "from a template", "Simplesaurus template" },
  { "s", "search", "Simplesaurus search" },
  { "a", "in the app", nil },
  { "r", "refresh", nil },
  { "T", "tutorial", "Simplesaurus tutor" },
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
  -- os.time reads the table as local time, and the command's is UTC. The
  -- UTC table says it isn't summer time: left in, that puts a place on
  -- summer time an hour out.
  local at = os.time({ year = y, month = mo, day = d, hour = h, min = mi, sec = s })
  local utc = os.date("!*t", at)
  utc.isdst = nil
  at = at + at - os.time(utc)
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

local function folder_of(id)
  return id:match("^(.*)/[^/]*$") or ""
end

local function count(n, one)
  return n .. " " .. one .. (n == 1 and "" or "s")
end

--- What is waiting in a document, in words ("2 notes · 1 suggestion"), or "".
function M.waiting(d)
  local parts = {}
  if (d.notes or 0) > 0 then
    parts[#parts + 1] = count(d.notes, "note")
  end
  if (d.suggestions or 0) > 0 then
    parts[#parts + 1] = count(d.suggestions, "suggestion")
  end
  if (d.decisions or 0) > 0 then
    parts[#parts + 1] = count(d.decisions, "decision") .. " open"
  end
  return table.concat(parts, " · ")
end

--- The page. `data`: what `simplesaurus home --json` gives ({ library,
--- docs, folders, other }). `view`: { folder = "Work" } for one folder,
--- { other = true } for the files outside the library, { all = true } for
--- every recent document; nothing for the library's front page.
--- Returns its lines, what each line opens (by line number: { doc = id },
--- { folder = path }, { file = path }, { other = true } or { all = true })
--- and what to colour ({ line, from, to, group }).
function M.page(data, view, width)
  view = view or {}
  local docs = vim.deepcopy(data.docs or {})
  table.sort(docs, function(a, b)
    return (a.modified or "") > (b.modified or "")
  end)
  local lines, opens, marks = {}, {}, {}
  local function add(text, group, open)
    lines[#lines + 1] = text
    opens[#lines] = open
    if group then
      marks[#marks + 1] = { #lines - 1, 0, #text, group }
    end
  end
  local function section(name)
    if #lines > 4 then
      add("")
    end
    add(name, "Title")
  end
  -- A document's line: its title, its folder (on pages that mix folders),
  -- when it changed, and what is waiting in it.
  local folder_w = 0
  for _, d in ipairs(docs) do
    folder_w = math.max(folder_w, vim.fn.strdisplaywidth(folder_of(d.id)))
  end
  folder_w = view.folder and 0 or math.min(folder_w, math.floor(width / 5))
  -- (As wide as the longest "waiting" on the page needs, within reason.)
  local when_w, waiting_w = 11, 0
  for _, d in ipairs(docs) do
    waiting_w = math.max(waiting_w, vim.fn.strdisplaywidth(M.waiting(d)))
  end
  waiting_w = math.min(waiting_w, math.floor(width / 3))
  local title_w = math.max(width - folder_w - when_w - waiting_w - 8, 16)
  local function doc_line(d)
    local title = pad(d.title or d.id, title_w)
    local rest = (folder_w > 0 and pad(folder_of(d.id), folder_w) .. "  " or "") .. pad(M.when(d.modified), when_w)
    local waiting = vim.trim(pad(M.waiting(d), waiting_w))
    local line = "  " .. title .. "  " .. rest .. (waiting ~= "" and "  " .. waiting or "")
    line = line:gsub("%s+$", "")
    add(line, nil, { doc = d.id })
    local from = 2 + #title
    marks[#marks + 1] = { #lines - 1, from, math.min(from + 2 + #rest, #line), "Comment" }
    if waiting ~= "" then
      marks[#marks + 1] = { #lines - 1, #line - #waiting, #line, "DiagnosticInfo" }
    end
  end
  local function folder_line(f, shown)
    local inside = 0
    for _, d in ipairs(docs) do
      if d.id:sub(1, #f.path + 1) == f.path .. "/" then
        inside = inside + 1
      end
    end
    local name = pad("▸ " .. shown, title_w)
    add("  " .. name .. "  " .. count(inside, "document"), nil, { folder = f.path })
    marks[#marks + 1] = { #lines - 1, 2 + #name, #lines[#lines], "Comment" }
  end
  local keys = {}
  for _, k in ipairs(M.keys) do
    keys[#keys + 1] = (k[1] == "<CR>" and "Enter" or k[1]) .. " " .. k[2]
  end

  local library = vim.fn.fnamemodify(data.library or "", ":~")
  if view.other then
    add("Simplesaurus  Files outside the library", "Title")
    add("")
    add("- back   " .. table.concat(keys, "   "), "Comment")
    add("")
    for _, f in ipairs(data.other or {}) do
      local title = pad(f.title, title_w)
      add("  " .. title .. "  " .. vim.fn.fnamemodify(f.file, ":~"), nil, { file = f.file })
      marks[#marks + 1] = { #lines - 1, 2 + #title, #lines[#lines], "Comment" }
    end
    return lines, opens, marks
  end

  local here = vim.tbl_filter(function(d)
    return not view.folder or folder_of(d.id) == view.folder
  end, docs)
  add(("Simplesaurus  %s  %s"):format(library .. (view.folder and "/" .. view.folder or ""), count(#here, "document")), "Title")
  add("")
  add((view.folder and "- up   " or "") .. table.concat(keys, "   "), "Comment")
  add("")
  if data.missing then
    add("The simplesaurus command isn't installed, so there is nothing to list.")
    add("In Simplesaurus: Settings → Agents → Connect installs it. :checkhealth simplesaurus says what was found.", "Comment")
    return lines, opens, marks
  end
  if #docs == 0 then
    add("No documents yet: press n to write the first, or t to start from a template.")
    add("")
    add("Any Markdown file you open in Neovim gets the same commands, in this folder or not.", "Comment")
    return lines, opens, marks
  end

  -- A folder's page: its own folders, then its documents.
  if view.folder then
    local inside = vim.tbl_filter(function(f)
      return folder_of(f.path) == view.folder
    end, data.folders or {})
    if #inside > 0 then
      section("Folders")
      for _, f in ipairs(inside) do
        folder_line(f, f.path:sub(#view.folder + 2))
      end
    end
    section("Documents")
    for _, d in ipairs(here) do
      doc_line(d)
    end
    if #here == 0 then
      add("  None here yet: press n for one.", "Comment")
    end
    return lines, opens, marks
  end

  local waiting = vim.tbl_filter(function(d)
    return M.waiting(d) ~= ""
  end, docs)
  if #waiting > 0 then
    section("Waiting on you")
    for _, d in ipairs(waiting) do
      doc_line(d)
    end
  end
  section("Recent")
  for i, d in ipairs(docs) do
    if view.all or i <= M.RECENT then
      doc_line({ id = d.id, title = d.title, modified = d.modified })
    end
  end
  if not view.all and #docs > M.RECENT then
    add(("  … %d more: Enter here lists them all"):format(#docs - M.RECENT), "Comment", { all = true })
  end
  local top = vim.tbl_filter(function(f)
    return not f.path:find("/", 1, true)
  end, data.folders or {})
  if #top > 0 then
    section("Folders")
    for _, f in ipairs(top) do
      folder_line(f, f.path)
    end
  end
  if #(data.other or {}) > 0 then
    add("")
    local text = ("Other files  %s opened from outside the library: o lists them"):format(count(#data.other, "Markdown file"))
    add(text, nil, { other = true })
    marks[#marks + 1] = { #lines - 1, 0, 11, "Title" }
    marks[#marks + 1] = { #lines - 1, 11, #text, "Comment" }
  end
  return lines, opens, marks
end

--- What the command says is in the library. An older simplesaurus has no
--- `home`: then the documents alone, as `list` gives them.
function M.data()
  if not cli.installed() then
    return { missing = true, docs = {}, folders = {}, other = {} }
  end
  local r = cli.sync({ "home", "--json" })
  local ok, data = pcall(vim.json.decode, r.code == 0 and r.stdout or "")
  if ok and type(data) == "table" and data.docs then
    return data
  end
  cli.forget_docs()
  return { library = cli.library(), docs = cli.docs(), folders = {}, other = {} }
end

-- Each open page: what it shows (its view) and what its lines open.
local pages = {}

local function draw(buf, view)
  local page = pages[buf] or {}
  page.view = view or page.view or {}
  local lines, opens, marks = M.page(M.data(), page.view, vim.api.nvim_win_get_width(0))
  page.opens = opens
  pages[buf] = page
  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false
  vim.api.nvim_buf_clear_namespace(buf, ns, 0, -1)
  for _, m in ipairs(marks) do
    vim.api.nvim_buf_set_extmark(buf, ns, m[1], m[2], { end_col = m[3], hl_group = m[4] })
  end
  -- A new document from here goes in the folder the page shows.
  vim.b[buf].simplesaurus_folder = page.view.folder or ""
  -- The cursor starts on the first line that opens something.
  local first
  for line in pairs(opens) do
    first = math.min(first or line, line)
  end
  vim.api.nvim_win_set_cursor(0, { first or 1, first and 2 or 0 })
end

--- What the cursor's line opens, if anything.
local function here(buf)
  return pages[buf] and pages[buf].opens[vim.api.nvim_win_get_cursor(0)[1]]
end

--- Open the home page in this window, or go to it if it is open.
function M.open()
  for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    local b = vim.api.nvim_win_get_buf(win)
    if vim.bo[b].filetype == "simplesaurus-home" then
      vim.api.nvim_set_current_win(win)
      draw(b, {})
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
  vim.api.nvim_create_autocmd("BufWipeout", { buffer = buf, callback = function()
    pages[buf] = nil
  end })
  draw(buf, {})

  local function map(key, what, desc)
    vim.keymap.set("n", key, what, { buffer = buf, nowait = true, desc = desc })
  end
  map("<CR>", function()
    local on = here(buf)
    if not on then
      return
    elseif on.doc then
      vim.cmd.edit(vim.fn.fnameescape(cli.file_of(on.doc)))
    elseif on.file then
      vim.cmd.edit(vim.fn.fnameescape(on.file))
    else
      draw(buf, on)
    end
  end, "Open the document, folder or list on this line")
  map("-", function()
    local view = pages[buf].view
    -- Up from a folder to the one it is in; from anything else, to the front page.
    local up = view.folder and folder_of(view.folder) or ""
    draw(buf, up ~= "" and { folder = up } or {})
  end, "Up to the folder above, or back to the front page")
  map("o", function()
    draw(buf, { other = true })
  end, "The Markdown files opened from outside the library")
  map("a", function()
    local on = here(buf)
    if on and on.doc then
      cli.run({ "open", on.doc }, nil, cli.failed)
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
  return buf
end

return M
