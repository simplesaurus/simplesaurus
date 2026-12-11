-- Sources: the texts a document cites, kept on this computer by the
-- command (`simplesaurus source add`), opened beside the document.
local cli = require("simplesaurus.cli")
local M = {}

--- Every source fetched on this computer, as { id, title, url }.
function M.list()
  local r = cli.sync({ "source", "list" })
  if cli.failed(r) then
    return {}
  end
  local out = {}
  for line in r.stdout:gmatch("[^\n]+") do
    local id, title, url = line:match("^([^\t]*)\t([^\t]*)\t([^\t]*)")
    if id then
      out[#out + 1] = { id = id, title = title, url = url }
    end
  end
  return out
end

--- The source a reference's entry is for: the one whose address the entry
--- gives. (The command's own rule, `citedKey` in cli/core.ts, also treats
--- two spellings of one address as the same; this finds the address as it
--- is written, which is how the command writes it.)
function M.of_entry(entry, sources)
  for _, s in ipairs(sources) do
    if s.url ~= "" and entry:find(s.url, 1, true) then
      return s
    end
  end
  return nil
end

-- What has been read here of each source: the receipt parts on the pages
-- opened, and how many pages it has. The command wants the whole receipt
-- the first time a source is cited, as proof that every page was put in
-- front of the reader (cli/sources.ts); the pages opened beside the
-- document are the ones a person has had in front of them.
local read = {}

--- What the command printed for a page, as { lines to show, page, pages },
--- with its receipt parts noted and taken out of the text.
local function page_of(id, text)
  local seen = read[id] or { parts = {}, total = nil, pages = {}, of = 1 }
  read[id] = seen
  local page, of = text:match("\nPage (%d+) of (%d+)\n")
  page, of = tonumber(page) or 1, tonumber(of) or 1
  seen.pages[page], seen.of = true, of
  local lines = {}
  for _, line in ipairs(vim.split(cli.trimmed(text), "\n")) do
    local n, total, part = line:match("^⟦receipt part (%d+) of (%d+): (%x+)⟧$")
    if n then
      seen.parts[tonumber(n)], seen.total = part, tonumber(total)
      -- The blank line that set it apart goes with it.
      if lines[#lines] == "" then
        lines[#lines] = nil
      end
    elseif not line:match("^End of page %d+ of %d+%. Read the next one:") and not line:match("^End of the source%. The receipt is") then
      lines[#lines + 1] = line
    end
  end
  lines[#lines + 1] = page < of and ("— End of page %d of %d: ]] for the next —"):format(page, of) or "— End of the source —"
  return lines, page, of
end

--- The receipt for a source, once every page has been opened here; else
--- nil and the pages still to open.
local function receipt(id)
  local seen = read[id]
  if not seen or not seen.total then
    return nil, { 1 }
  end
  local parts, missing = {}, {}
  for i = 1, seen.total do
    parts[i] = seen.parts[i]
  end
  for p = 1, seen.of do
    if not seen.pages[p] then
      missing[#missing + 1] = p
    end
  end
  if #missing > 0 or #parts < seen.total then
    return nil, missing
  end
  return table.concat(parts, "-"), {}
end

-- The citation being made: a claim selected in a document, waiting for
-- the passage of the source that supports it.
local citing = nil

--- Cites the source for the claim waiting, with the selected passage.
local function cite_with(id, quote)
  if not citing or citing.source ~= id then
    return cli.notify("To cite this source: select the claim in your document, then :'<,'>Simplesaurus cite " .. id)
  end
  local args = { "cite", id, "--into", citing.doc, "--after=" .. citing.after, "--quote=" .. quote }
  if citing.narrative then
    args[#args + 1] = "--narrative"
  end
  local whole, missing = receipt(id)
  if whole then
    args[#args + 1] = "--receipt=" .. whole
  end
  local pending = citing
  if vim.api.nvim_buf_is_valid(pending.buf) and vim.bo[pending.buf].modified then
    vim.api.nvim_buf_call(pending.buf, function()
      vim.cmd("silent update")
    end)
  end
  cli.run(args, nil, function(r)
    if r.code ~= 0 then
      -- A source not yet cited must have been read through first.
      if not whole and cli.trimmed(r.stderr):find("receipt", 1, true) then
        return cli.error("Read the whole source before citing it: page " .. table.concat(missing, ", ") .. " hasn't been opened here yet (]] turns the page)")
      end
      return cli.failed(r)
    end
    citing = nil
    vim.cmd("silent! checktime")
    for _, win in ipairs(vim.fn.win_findbuf(pending.buf)) do
      vim.api.nvim_set_current_win(win)
      break
    end
    cli.notify(cli.trimmed(r.stderr))
  end)
end

--- Opens a source's text beside the document, a page at a time: ]] and
--- [[ turn the page. With a passage selected, Enter cites it for the
--- claim chosen with :Simplesaurus cite.
function M.open(id, page)
  page = page or 1
  cli.run({ "source", "read", id, "--page", tostring(page) }, nil, function(r)
    if cli.failed(r) then
      return
    end
    local lines, at, of = page_of(id, r.stdout)
    local buf = require("simplesaurus.view").side("source/" .. id .. "/" .. at, table.concat(lines, "\n"))
    local turn = function(by)
      return function()
        if at + by >= 1 and at + by <= of then
          M.open(id, at + by)
        end
      end
    end
    vim.keymap.set("n", "]]", turn(1), { buffer = buf, desc = "Next page of the source" })
    vim.keymap.set("n", "[[", turn(-1), { buffer = buf, desc = "Previous page of the source" })
    vim.keymap.set("x", "<CR>", function()
      local mode = vim.fn.mode()
      local quote = table.concat(vim.fn.getregion(vim.fn.getpos("v"), vim.fn.getpos("."), { type = mode }), "\n")
      vim.api.nvim_feedkeys(vim.api.nvim_replace_termcodes("<Esc>", true, false, true), "nx", false)
      cite_with(id, quote)
    end, { buffer = buf, desc = "Cite the selected passage for the claim in the document" })
    if citing and citing.source == id then
      cli.notify("Select the passage that supports “" .. citing.after:sub(1, 60) .. "” and press Enter")
    end
  end)
end

--- Starts a citation: `after` is the claim in document `doc` (in buffer
--- `buf`); the source opens beside it for the supporting passage to be
--- chosen there.
function M.cite(buf, doc, after, id, narrative)
  citing = { buf = buf, doc = doc, after = after, source = id, narrative = narrative }
  M.open(id)
end

--- Opens the source cited under the cursor (on a [^key] marker, or on its
--- entry in the references). Returns false when the cursor isn't on a
--- citation, or its source isn't on this computer (said why).
function M.open_cited()
  local links = require("simplesaurus.links")
  local key = links.citation_at(vim.api.nvim_get_current_line(), vim.api.nvim_win_get_cursor(0)[2])
  if not key then
    return false
  end
  for _, ref in ipairs(links.references(vim.api.nvim_buf_get_lines(0, 0, -1, false))) do
    if ref.key == key then
      local source = M.of_entry(ref.entry, M.list())
      if source then
        M.open(source.id)
        return true
      end
    end
  end
  return false
end

return M
