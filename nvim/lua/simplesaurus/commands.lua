-- The :Simplesaurus subcommands. To add one, add a row to `M.list`, or to
-- `REPORTS` (a command that only prints something to read) or `ACTIONS`
-- (one that changes the current document).
local cli = require("simplesaurus.cli")
local show = require("simplesaurus.view").show
local M = {}

-- ---------------------------------------------------------------- helpers

--- The current buffer's document id, or nil (with an error shown).
local function current_doc()
  local id = vim.b.simplesaurus_doc or cli.doc_id(vim.api.nvim_buf_get_name(0))
  if not id then
    cli.error(cli.library() and "This buffer isn't a Markdown file (.md)" or "The simplesaurus command found no library")
  end
  return id
end

--- Writes the buffer if it has changes, so the command sees them.
local function saved()
  if vim.bo.modified then
    vim.cmd("silent update")
  end
end

local function edit(id)
  vim.cmd.edit(vim.fn.fnameescape(cli.file_of(id)))
end

--- Takes in what the command wrote to files that are open here.
local function reload()
  vim.cmd("silent! checktime")
end

local function ask(prompt, given, then_)
  if given and given ~= "" then
    return then_(given)
  end
  vim.ui.input({ prompt = prompt }, function(answer)
    if answer and vim.trim(answer) ~= "" then
      then_(vim.trim(answer))
    end
  end)
end

local function folder_of(id)
  return id:match("^(.*)/[^/]*$") or ""
end

-- ---------------------------------------------------------------- commands

local function docs()
  local all = cli.docs()
  if #all == 0 then
    return cli.notify("No documents in " .. (cli.library() or "the library"))
  end
  vim.ui.select(all, {
    prompt = "Simplesaurus document",
    format_item = function(d)
      return d.title .. "  (" .. d.id .. ")"
    end,
  }, function(d)
    if d then
      edit(d.id)
    end
  end)
end

--- Every line the words are on, in the quickfix list.
local function search(o)
  ask("Search the library for: ", table.concat(o.args, " "), function(words)
    cli.run({ "search", words, "--json" }, nil, function(r)
      if cli.failed(r) then
        return
      end
      local items = {}
      for _, doc in ipairs(vim.json.decode(r.stdout)) do
        if #doc.lines == 0 then
          items[#items + 1] = { filename = cli.file_of(doc.id), lnum = 1, text = doc.title }
        end
        for _, l in ipairs(doc.lines) do
          items[#items + 1] = { filename = cli.file_of(doc.id), lnum = l.line, text = l.text }
        end
      end
      if #items == 0 then
        return cli.notify("Nothing in the library has all of: " .. words)
      end
      vim.fn.setqflist({}, " ", { title = "Simplesaurus: " .. words, items = items })
      vim.cmd("botright copen")
    end)
  end)
end

--- A new document beside the current one (or in the library's folder).
local function new(o, template)
  ask("Title: ", table.concat(o.args, " "), function(title)
    local args = { "new", "--title", title }
    local here = cli.doc_id(vim.api.nvim_buf_get_name(0))
    if here and not cli.outside(here) and folder_of(here) ~= "" and not here:match("^Templates/") then
      vim.list_extend(args, { "--folder", folder_of(here) })
    elseif (vim.b.simplesaurus_folder or "") ~= "" then
      -- (From the home page, showing a folder.)
      vim.list_extend(args, { "--folder", vim.b.simplesaurus_folder })
    end
    if template then
      vim.list_extend(args, { "--template", template })
    end
    cli.run(args, nil, function(r)
      if cli.failed(r) then
        return
      end
      cli.forget_docs()
      edit(cli.trimmed(r.stdout))
    end)
  end)
end

local function template(o)
  local r = cli.sync({ "list", "--templates", "--json" })
  if cli.failed(r) then
    return
  end
  vim.ui.select(vim.json.decode(r.stdout), {
    prompt = "Template",
    format_item = function(t)
      return t.title
    end,
  }, function(t)
    if t then
      new(o, (t.id:gsub("^Templates/", ""):gsub("%.md$", "")))
    end
  end)
end

local function move(o)
  local id = current_doc()
  if not id then
    return
  end
  local function to(folder)
    saved()
    local old = vim.api.nvim_get_current_buf()
    cli.run({ "move", id, "--to", folder }, nil, function(r)
      if cli.failed(r) then
        return
      end
      cli.forget_docs()
      local now = cli.trimmed(r.stdout)
      if now ~= id then
        edit(now)
        pcall(vim.api.nvim_buf_delete, old, { force = true })
      end
      -- The documents whose links to it were rewritten.
      cli.notify(cli.trimmed(r.stderr))
      reload()
    end)
  end
  if #o.args > 0 then
    return to(o.args[1] == "/" and "" or table.concat(o.args, " "))
  end
  local r = cli.sync({ "folders" })
  if cli.failed(r) then
    return
  end
  local folders = { "" }
  for line in cli.trimmed(r.stdout):gmatch("[^\n]+") do
    folders[#folders + 1] = line
  end
  vim.ui.select(folders, {
    prompt = "Move to",
    format_item = function(f)
      return f == "" and "(the library's own folder)" or f
    end,
  }, function(f)
    if f then
      to(f)
    end
  end)
end

local function delete()
  local id = current_doc()
  if not id or vim.fn.confirm("Move " .. id .. " to the Simplesaurus trash?", "&Yes\n&No", 2) ~= 1 then
    return
  end
  local buf = vim.api.nvim_get_current_buf()
  cli.run({ "delete", id }, nil, function(r)
    if cli.failed(r) then
      return
    end
    cli.forget_docs()
    pcall(vim.api.nvim_buf_delete, buf, { force = true })
    cli.notify(cli.trimmed(r.stdout))
  end)
end

--- Shows the document in the app's window.
local function open()
  local id = current_doc()
  if not id then
    return
  end
  saved()
  cli.run({ "open", id }, nil, function(r)
    -- 2: the app isn't running (the document opens when it starts).
    if r.code == 2 then
      return cli.notify("Simplesaurus isn't running: " .. id .. " opens when it next starts", vim.log.levels.WARN)
    end
    if not cli.failed(r) then
      cli.notify(cli.trimmed(r.stdout))
    end
  end)
end

--- Redraws the document's diagrams from their sources; with !, those
--- whose drawing or source was changed by hand too.
local function redraw(o)
  local id = current_doc()
  if not id then
    return
  end
  saved()
  local args = { "diagram", "--redraw", id }
  if o.bang then
    args[#args + 1] = "--force"
  end
  cli.run(args, nil, function(r)
    if cli.failed(r) then
      return
    end
    reload()
    cli.notify(cli.trimmed(r.stderr))
  end)
end

--- :Simplesaurus diagram [kind] opens the diagram editor (diagram.lua): on
--- the diagram the cursor is in, or for a new one at the cursor's line.
--- :'<,'>Simplesaurus diagram flow [caption] draws the selected lines (a
--- diagram's source) in their place. diagram help: how each is written.
local function diagram(o)
  local kind = o.args[1]
  if kind == "help" then
    local r = cli.sync({ "diagram", "--help" })
    return not cli.failed(r) and show("diagram-help", r.stdout)
  end
  if o.range == 0 or not kind then
    return require("simplesaurus.diagram").open(kind)
  end
  local source = table.concat(vim.api.nvim_buf_get_lines(0, o.line1 - 1, o.line2, false), "\n") .. "\n"
  local args = { "diagram", kind }
  if #o.args > 1 then
    vim.list_extend(args, { "--caption", table.concat(o.args, " ", 2) })
  end
  local r = cli.sync(args, source)
  if cli.failed(r) then
    return
  end
  vim.api.nvim_buf_set_lines(0, o.line1 - 1, o.line2, false, vim.split(cli.trimmed(r.stdout), "\n"))
  cli.notify(cli.trimmed(r.stderr), vim.log.levels.WARN)
end

local function follow()
  if not require("simplesaurus.links").follow() then
    cli.notify("No link under the cursor")
  end
end

--- The text selected when the command was given a range from visual
--- mode (the characters, not whole lines), else the range's lines; and
--- whether it starts where its line does.
local function selection(o)
  if o.range == 0 then
    return nil
  end
  local from, to = vim.fn.getpos("'<"), vim.fn.getpos("'>")
  local mode = vim.fn.visualmode()
  if from[2] == o.line1 and to[2] == o.line2 and mode ~= "" then
    local starts = mode == "V" or vim.trim(vim.fn.getline(from[2]):sub(1, from[3] - 1)) == ""
    return table.concat(vim.fn.getregion(from, to, { type = mode }), "\n"), starts
  end
  return table.concat(vim.api.nvim_buf_get_lines(0, o.line1 - 1, o.line2, false), "\n"), true
end

--- The selection's words, without the start of the heading, list item or
--- quote it begins in (its #, - [ ] or >) or the space around it: whole
--- lines selected (V) begin there, and a note or a suggestion is on words,
--- which the command holds to. Markers further in are the command's to
--- judge; it takes them as part of the words.
local function words(text, starts_line)
  if not text or not starts_line then
    return text
  end
  local rest = text:gsub("^%s+", "")
  local before
  repeat
    before = rest
    rest = rest:gsub("^>%s*", "") -- a quote, or a quote in a quote
  until rest == before
  rest = rest:gsub("^#+%s+", "", 1)
  local marker = rest:match("^[-*+]%s+") or rest:match("^%d+[.)]%s+")
  if marker then
    rest = rest:sub(#marker + 1):gsub("^%[[ xX]%]%s+", "", 1)
  end
  rest = rest:gsub("%s+$", "")
  return rest ~= "" and rest or text
end

-- What the Markdown is for: the command's `export --for` (TARGETS in
-- src/format/targets.ts). Only used to complete and to tell a target from a file
-- name; the command decides what each one means.
local EXPORT_FOR = { "standard", "obsidian", "confluence", "slack", "discord", "pandoc" }

--- :Simplesaurus export [target] [file]: clean Markdown in a window; with
--- a file name, written there (.docx: a Word file); with !, copied to the
--- clipboard, ready to paste.
local function export(o)
  local id = current_doc()
  if not id then
    return
  end
  saved()
  local args, file = { "export", id }, nil
  for _, a in ipairs(o.args) do
    if vim.tbl_contains(EXPORT_FOR, a) then
      vim.list_extend(args, { "--for", a })
    elseif not file then
      file = vim.fn.fnamemodify(vim.fn.expand(a), ":p")
    else
      return cli.error("export [" .. table.concat(EXPORT_FOR, "|") .. "] [file.md|file.docx]")
    end
  end
  local word = file and file:lower():match("%.docx$")
  if word then
    vim.list_extend(args, { "--format", "docx", "--out", file })
  end
  cli.run(args, nil, function(r)
    if cli.failed(r) then
      return
    end
    if word then
      return cli.notify("Exported " .. id .. " to " .. file)
    end
    if file then
      local f, err = io.open(file, "w")
      if not f then
        return cli.error(err)
      end
      f:write(r.stdout)
      f:close()
      return cli.notify("Exported " .. id .. " to " .. file)
    end
    if o.bang then
      vim.fn.setreg("+", r.stdout)
      vim.fn.setreg('"', r.stdout)
      return cli.notify("Copied " .. id .. " as clean Markdown: paste it where it is going")
    end
    show("export/" .. id, r.stdout, "markdown")
  end)
end

--- Commands that change the current document through the command, which
--- writes the file as the app would: name, what it does, a function from
--- (the words given, the command's options) to the command's arguments
--- after the document (or nil and what to say), and the words to complete.
--- With no words, the first three say how the document is set now.
local function setting(name)
  return function(a)
    return { name, "$doc", a[1] }
  end
end
local function numbered(action)
  return function(a)
    if not (a[1] or ""):match("^%d+$") then
      return nil, action .. " <number>, as :Simplesaurus review lists them"
    end
    return { "review", "$doc", action, a[1] }
  end
end
--- A note (a comment) on the selected text. With no words after the
--- command, it asks for them.
local function note(a, o)
  local on = words(selection(o))
  if not on then
    return nil, "Select the text to comment on first: :'<,'>Simplesaurus note"
  end
  local function args(text)
    return { "note", "$doc", "--on=" .. on, "--text=" .. text }
  end
  if #a > 0 then
    return args(table.concat(a, " "))
  end
  return function(run)
    local shown = #on > 40 and vim.fn.strcharpart(on, 0, 40) .. "…" or on
    vim.ui.input({ prompt = "Note on “" .. shown:gsub("\n", " ") .. "”: " }, function(text)
      if text and vim.trim(text) ~= "" then
        run(args(vim.trim(text)))
      end
    end)
  end
end

local ACTIONS = {
  {
    "sync",
    "sync now: sync the library, through the app. sync [on|off]: whether this document syncs",
    function(a)
      return a[1] == "now" and { "sync", "--now" } or { "sync", "$doc", a[1] }
    end,
    { "now", "on", "off" },
  },
  { "layout", "Its page layout: layout [page|full|a4|a4-landscape|a4-book]", setting("layout"), { "page", "full", "a4", "a4-landscape", "a4-book" } },
  { "headings", "Whether its headings are numbered: headings [number|plain]", setting("headings"), { "number", "plain" } },
  {
    "contents",
    "Add a contents list: contents [depth 1-5], or contents remove",
    function(a)
      if a[1] == "remove" then
        return { "contents", "$doc", "--remove" }
      end
      return a[1] and { "contents", "$doc", "--depth", a[1] } or { "contents", "$doc" }
    end,
    { "remove" },
  },
  { "note", "A note on the selected text, shown in the app's margin: note [the note] (asked for if not given)", note },
  { "comment", "The same as note", note },
  {
    "suggest",
    "Suggest replacing the selected text: suggest <new text> (none: suggest deleting it)",
    function(a, o)
      local old = words(selection(o))
      if not old then
        return nil, "Select the text first: :'<,'>Simplesaurus suggest <new text>"
      end
      if #a == 0 then
        return { "suggest", "$doc", "--delete=" .. old }
      end
      return { "suggest", "$doc", "--replace=" .. old, "--with=" .. table.concat(a, " ") }
    end,
  },
  { "accept", "Accept a suggested edit: accept <number>", numbered("accept") },
  { "reject", "Reject a suggested edit: reject <number>", numbered("reject") },
  { "resolve", "Resolve a note: resolve <number>", numbered("resolve") },
  {
    "decide",
    "Choose a decision's option: decide <id> <option> [why]",
    function(a)
      if #a < 2 then
        return nil, "decide <id> <option> [why], as :Simplesaurus decisions lists them"
      end
      local args = { "decide", "$doc", a[1], a[2] }
      if #a > 2 then
        vim.list_extend(args, { "--why", table.concat(a, " ", 3) })
      end
      return args
    end,
  },
}

--- What settling a review item says, in one line (more would stop Neovim
--- at "Press ENTER"): what was done, and how many are left. `left`: the
--- command's list of them.
local SETTLED = { accept = "Accepted suggestion", reject = "Rejected suggestion", resolve = "Resolved note" }
function M.settled(what, n, left)
  local count = 0
  for line in (left .. "\n"):gmatch("(.-)\n") do
    if line:match("^%d+%s") then
      count = count + 1
    end
  end
  return ("%s %s: %s"):format(SETTLED[what], n, count == 0 and "none left" or count .. " left (:Sps review lists them)")
end

local function action(row)
  return function(o)
    local id = current_doc()
    if not id then
      return
    end
    local args, why = row[3](o.args, o)
    if not args then
      return cli.error(why)
    end
    local function run(with)
      saved()
      with = vim.tbl_map(function(a)
        return a == "$doc" and id or a
      end, vim.tbl_filter(function(a)
        return a ~= nil
      end, with))
      cli.run(with, nil, function(r)
        if cli.failed(r) then
          return
        end
        reload()
        -- A change prints the document's id (nothing worth showing); asking
        -- how it is set, or settling a review item, prints the answer.
        local out, err = cli.trimmed(r.stdout), cli.trimmed(r.stderr)
        if SETTLED[row[1]] then
          return cli.notify(M.settled(row[1], o.args[1], out))
        end
        cli.notify(out == id and (err ~= "" and err or row[1] .. ": done") or (err ~= "" and err .. "\n" .. out or row[1] .. ": " .. out))
      end)
    end
    -- (A function: the command has something to ask first.)
    if type(args) == "function" then
      return args(run)
    end
    run(args)
  end
end

--- :Simplesaurus folder new <path> | rename <path> <name> | move <path> <folder>
local function folder(o)
  local a = vim.list_extend({ "folder" }, o.args)
  if a[2] == "move" and a[4] then
    a = { "folder", "move", a[3], "--to", a[4] == "/" and "" or a[4] }
  end
  cli.run(a, nil, function(r)
    if cli.failed(r) then
      return
    end
    cli.forget_docs()
    reload()
    cli.notify("Folder: " .. cli.trimmed(r.stdout))
  end)
end

--- Shows the document in the app with its Share window open: who may
--- view, suggest or edit is chosen there, and sharing starts there.
local function share()
  local id = current_doc()
  if not id then
    return
  end
  saved()
  cli.run({ "share", id }, nil, function(r)
    -- 2: the app isn't running.
    if r.code == 2 then
      return cli.notify(cli.trimmed(r.stdout), vim.log.levels.WARN)
    end
    if not cli.failed(r) then
      cli.notify(cli.trimmed(r.stdout))
    end
  end)
end

--- :'<,'>Simplesaurus cite [source id]: cites a source for the selected
--- claim. The source opens beside the document; select the passage that
--- supports the claim there and press Enter. With !, the citation reads
--- as part of the sentence ("Smith (2024) found").
local function cite(o)
  local id = current_doc()
  local claim = selection(o)
  if not id then
    return
  end
  if not claim or vim.trim(claim) == "" then
    return cli.error("Select the claim to cite first: :'<,'>Simplesaurus cite [source id]")
  end
  saved()
  local buf = vim.api.nvim_get_current_buf()
  local sources = require("simplesaurus.sources")
  if o.args[1] then
    return sources.cite(buf, id, claim, o.args[1], o.bang)
  end
  local all = sources.list()
  if #all == 0 then
    return cli.error("No sources fetched yet: :Simplesaurus source add <address|DOI|file> first")
  end
  vim.ui.select(all, {
    prompt = "Cite which source?",
    format_item = function(src)
      return src.title .. "  (" .. src.id .. ")"
    end,
  }, function(src)
    if src then
      sources.cite(buf, id, claim, src.id, o.bang)
    end
  end)
end

--- The sources the document cites or had added for it (all: every
--- source fetched on this computer): id, title, where it is from. Enter
--- on one opens it beside the document.
local function sources(o)
  local id = current_doc()
  if not id then
    return
  end
  local all = o.args[1] == "all"
  cli.run(all and { "source", "list" } or { "source", "list", "--doc", id }, nil, function(r)
    if cli.failed(r) then
      return
    end
    if cli.trimmed(r.stdout) == "" then
      return cli.notify(all and "No sources fetched yet (:Simplesaurus source add <address>)" or "No sources for " .. id .. " yet (:Simplesaurus source add <address>, or :Simplesaurus sources all)")
    end
    show("sources/" .. (all and "all" or id), r.stdout)
    vim.keymap.set("n", "<CR>", function()
      local source_id = vim.api.nvim_get_current_line():match("^([^\t]+)\t")
      if source_id then
        vim.cmd("close")
        require("simplesaurus.sources").open(source_id)
      end
    end, { buffer = true, desc = "Open this source beside the document" })
  end)
end

--- :Simplesaurus source                          the source cited under the cursor, beside the document
--- :Simplesaurus source read <id> [page]         a source's text, beside the document
--- :Simplesaurus source add <address|DOI|file>   fetch a source, for this document
local function source(o)
  local what, ref = o.args[1], o.args[2]
  if not what then
    if not require("simplesaurus.sources").open_cited() then
      cli.error("Put the cursor on a citation ([^key]) first, or: source read <id> [page], source add <address|DOI|file>")
    end
    return
  end
  if what == "add" and ref then
    local args = { "source", "add", ref }
    local id = cli.doc_id(vim.api.nvim_buf_get_name(0))
    if id then
      vim.list_extend(args, { "--for", id })
    end
    cli.notify("Fetching " .. ref .. "…")
    return cli.run(args, nil, function(r)
      if not cli.failed(r) then
        cli.notify("Added: " .. cli.trimmed(r.stdout) .. "\nRead it with :Simplesaurus source read <id>")
      end
    end)
  end
  if what == "read" and ref then
    return require("simplesaurus.sources").open(ref, tonumber(o.args[3]))
  end
  cli.error("source add <address|DOI|file>, or source read <id> [page]")
end

--- Commands that print something about the current document, shown in a
--- window: name, what it is, the command's arguments, the filetype.
local REPORTS = {
  { "check", "Problems that keep the document from being finished", { "check" } },
  { "review", "Its notes and suggested edits", { "review" } },
  { "outline", "Its headings, with word counts", { "outline" } },
  { "refs", "What its text can refer to: figures, tables, sections", { "refs" } },
  { "figures", "Its figures, with their numbers and ids", { "figure", "list" } },
  { "decisions", "Its decisions: open or chosen", { "decisions" } },
}

local function report(row)
  return function()
    local id = current_doc()
    if not id then
      return
    end
    saved()
    local args = vim.list_extend(vim.list_extend({}, row[3]), { id })
    cli.run(args, nil, function(r)
      -- `check` exits 1 when it lists problems: what it printed is the report.
      local out = cli.trimmed(r.stdout)
      local err = cli.trimmed(r.stderr)
      if out == "" and r.code ~= 0 then
        return cli.error(err)
      end
      local text = out
      if err ~= "" and row[4] == nil then
        text = out == "" and err or out .. "\n" .. err
      end
      if text == "" then
        return cli.notify("Nothing to show for " .. row[1])
      end
      show(row[1] .. "/" .. id, text, row[4])
    end)
  end
end

M.list = {
  { "home", "The library's documents, newest first (as :Simplesaurus alone)", function()
    require("simplesaurus.home").open()
  end },
  { "tutor", "A ten-minute tutorial, in a practice copy you can change freely", function()
    require("simplesaurus.tutor").open()
  end },
  { "help", "This list", function()
    M.help()
  end },
  { "suggesting", "Suggesting mode on or off: edit as usual, and your edits become suggested edits", function()
    require("simplesaurus.suggesting").toggle()
  end },
  { "docs", "Pick a document to open", docs },
  { "search", "Search the library; results go to the quickfix list", search },
  { "new", "A new document (beside the current one)", function(o) new(o) end },
  { "template", "A new document from a template", template },
  { "open", "Show this document in the Simplesaurus window", open },
  { "move", "Move this document to another folder, keeping links to it working", move },
  { "delete", "Move this document to the Simplesaurus trash", delete },
  { "diagram", "Make a diagram at the cursor, or change the one it is in, in the diagram editor: diagram [kind|help]", diagram, function()
    return vim.list_extend({ "help" }, vim.tbl_map(function(k)
      return k.kind
    end, require("simplesaurus.diagram").kinds()))
  end },
  { "redraw", "Redraw this document's diagrams from their sources (! for hand-edited ones)", redraw },
  { "follow", "Follow the link under the cursor", follow },
  { "export", "Clean Markdown for another tool: export [target] [file.md|file.docx] (! copies it)", export, EXPORT_FOR },
  { "share", "Show this document in the app with its Share window open", share },
  { "cite", "Cite a source for the selected claim: cite [source id], then choose the passage beside it", cite },
  { "sources", "The sources this document cites (sources all: every source fetched)", sources, { "all" } },
  { "source", "The cited source under the cursor, beside the document; or source read <id> [page], source add <address|DOI|file>", source, { "add", "read" } },
  { "folder", "Folders: folder new <path>, rename <path> <name>, move <path> <folder>", folder, { "new", "rename", "move" } },
}
for _, row in ipairs(REPORTS) do
  M.list[#M.list + 1] = { row[1], row[2], report(row) }
end
for _, row in ipairs(ACTIONS) do
  M.list[#M.list + 1] = { row[1], row[2], action(row), row[4] }
end

--- Every command, with what it does.
function M.help()
  show("commands", table.concat(vim.tbl_map(function(c)
    return (":Simplesaurus %-10s %s"):format(c[1], c[2])
  end, M.list), "\n"))
end

function M.run(o)
  local name = o.fargs[1]
  if not name then
    return require("simplesaurus.home").open()
  end
  for _, c in ipairs(M.list) do
    if c[1] == name then
      return c[3]({ args = vim.list_slice(o.fargs, 2), bang = o.bang, range = o.range, line1 = o.line1, line2 = o.line2 })
    end
  end
  cli.error("No :Simplesaurus " .. name .. " (:Simplesaurus help has the list)")
end

--- `name`: the command as typed (:Simplesaurus, or its short name).
function M.complete(lead, line, name)
  -- The subcommand's name, then the words that subcommand takes.
  local sub = line:match("^.-" .. vim.pesc(name or "Simplesaurus") .. "!?%s+(%S+)%s")
  local words = {}
  for _, c in ipairs(M.list) do
    if not sub then
      words[#words + 1] = c[1]
    elseif c[1] == sub then
      words = type(c[4]) == "function" and c[4]() or c[4] or {}
    end
  end
  return vim.tbl_filter(function(w)
    return w:sub(1, #lead) == lead
  end, words)
end

M._words = words -- (for the tests)

return M
