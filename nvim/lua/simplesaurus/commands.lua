-- The :Simplesaurus subcommands. To add one, add a row to `M.list` (or
-- to `REPORTS`, for a command that only prints something to read).
local cli = require("simplesaurus.cli")
local M = {}

-- ---------------------------------------------------------------- helpers

--- The current buffer's document id, or nil (with an error shown).
local function current_doc()
  local id = vim.b.simplesaurus_doc or cli.doc_id(vim.api.nvim_buf_get_name(0))
  if not id then
    cli.error("This buffer isn't a document in the Simplesaurus library (" .. (cli.library() or "no library found") .. ")")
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

--- Text to read, in a window of its own at the bottom.
local function show(name, text, filetype)
  local lines = vim.split(cli.trimmed(text), "\n")
  vim.cmd("botright " .. math.min(#lines + 1, 15) .. "new")
  local buf = vim.api.nvim_get_current_buf()
  vim.bo[buf].buftype = "nofile"
  vim.bo[buf].bufhidden = "wipe"
  vim.bo[buf].swapfile = false
  pcall(vim.api.nvim_buf_set_name, buf, "simplesaurus://" .. name)
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false
  vim.bo[buf].filetype = filetype or "text"
  vim.keymap.set("n", "q", "<cmd>close<cr>", { buffer = buf, desc = "Close" })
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
    if here and folder_of(here) ~= "" and not here:match("^Templates/") then
      vim.list_extend(args, { "--folder", folder_of(here) })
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

--- :'<,'>Simplesaurus diagram flow [caption] draws the selected lines
--- (a diagram's source) in their place. With no kind: the source syntax.
local function diagram(o)
  local kind = o.args[1]
  if not kind then
    local r = cli.sync({ "diagram", "--help" })
    return not cli.failed(r) and show("diagram-help", r.stdout)
  end
  if o.range == 0 then
    return cli.error("Select the diagram's source lines first: :'<,'>Simplesaurus diagram " .. kind)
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

--- Commands that print something about the current document, shown in a
--- window: name, what it is, the command's arguments, the filetype.
local REPORTS = {
  { "check", "Problems that keep the document from being finished", { "check" } },
  { "review", "Its notes and suggested edits", { "review" } },
  { "outline", "Its headings, with word counts", { "outline" } },
  { "refs", "What its text can refer to: figures, tables, sections", { "refs" } },
  { "figures", "Its figures, with their numbers and ids", { "figure", "list" } },
  { "decisions", "Its decisions: open or chosen", { "decisions" } },
  { "export", "Clean Markdown for other tools, without Simplesaurus's own parts", { "export" }, "markdown" },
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
  { "docs", "Pick a document to open", docs },
  { "search", "Search the library; results go to the quickfix list", search },
  { "new", "A new document (beside the current one)", function(o) new(o) end },
  { "template", "A new document from a template", template },
  { "open", "Show this document in the Simplesaurus window", open },
  { "move", "Move this document to another folder, keeping links to it working", move },
  { "delete", "Move this document to the Simplesaurus trash", delete },
  { "diagram", "Draw the selected source lines as a diagram: diagram <kind> [caption]", diagram },
  { "redraw", "Redraw this document's diagrams from their sources (! for hand-edited ones)", redraw },
  { "follow", "Follow the link under the cursor", follow },
}
for _, row in ipairs(REPORTS) do
  M.list[#M.list + 1] = { row[1], row[2], report(row) }
end

function M.run(o)
  local name = o.fargs[1]
  if not name then
    return show("commands", table.concat(vim.tbl_map(function(c)
      return (":Simplesaurus %-10s %s"):format(c[1], c[2])
    end, M.list), "\n"))
  end
  for _, c in ipairs(M.list) do
    if c[1] == name then
      return c[3]({ args = vim.list_slice(o.fargs, 2), bang = o.bang, range = o.range, line1 = o.line1, line2 = o.line2 })
    end
  end
  cli.error("No :Simplesaurus " .. name .. " (run :Simplesaurus alone for the list)")
end

function M.complete(lead, line)
  -- Only the subcommand's own name is completed.
  if line:match("^%s*%S*Simplesaurus!?%s+%S+%s") then
    return {}
  end
  local out = {}
  for _, c in ipairs(M.list) do
    if c[1]:sub(1, #lead) == lead then
      out[#out + 1] = c[1]
    end
  end
  return out
end

return M
