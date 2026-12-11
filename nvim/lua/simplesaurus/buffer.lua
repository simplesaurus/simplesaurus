-- What a Markdown file gets when it is opened: it follows the app's saves,
-- its hidden blocks are folded, and links can be followed. A document in
-- the library and a file anywhere else get the same.
local cli = require("simplesaurus.cli")
local M = {}

local OPEN = "^<!%-%- simplesaurus:(%S+)"

--- The fold level of every line: 1 inside a hidden block of several
--- lines, 0 elsewhere. Worked out once per change to the buffer.
local function levels(buf)
  local tick = vim.api.nvim_buf_get_changedtick(buf)
  local cached = vim.b[buf].simplesaurus_folds
  if cached and cached.tick == tick then
    return cached.levels
  end
  local out, inside = {}, false
  for i, line in ipairs(vim.api.nvim_buf_get_lines(buf, 0, -1, false)) do
    if not inside and line:match(OPEN) and not line:find("-->", 1, true) then
      inside = true
      out[i] = ">1"
    elseif inside then
      out[i] = "1"
      if line:find("-->", 1, true) then
        inside = false
      end
    else
      out[i] = "0"
    end
  end
  vim.b[buf].simplesaurus_folds = { tick = tick, levels = out }
  return out
end

function M.foldexpr()
  return levels(vim.api.nvim_get_current_buf())[vim.v.lnum] or "0"
end

function M.foldtext()
  local first = vim.fn.getline(vim.v.foldstart)
  local kind = first:match(OPEN) or "block"
  local n = vim.v.foldend - vim.v.foldstart + 1
  return ("· Simplesaurus %s (%d lines, kept by the app) ·"):format(kind, n)
end

local function fold(win)
  local set = function(name, value)
    vim.api.nvim_set_option_value(name, value, { scope = "local", win = win })
  end
  set("foldmethod", "expr")
  set("foldexpr", "v:lua.require'simplesaurus.buffer'.foldexpr()")
  set("foldtext", "v:lua.require'simplesaurus.buffer'.foldtext()")
  set("foldlevel", 0)
  set("foldenable", true)
end

-- The diagrams in each buffer, { first, last, width }, as of a change.
local diagrams = {}
local function diagrams_in(buf)
  local tick = vim.api.nvim_buf_get_changedtick(buf)
  local had = diagrams[buf]
  if had and had.tick == tick then
    return had.blocks
  end
  local diagram = require("simplesaurus.diagram")
  local lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  local blocks = {}
  for _, f in ipairs(diagram.fences(lines)) do
    if diagram.is_kind(f.lang) then
      local width = 0
      for i = f.first, f.last do
        width = math.max(width, vim.fn.strdisplaywidth(lines[i]))
      end
      blocks[#blocks + 1] = { first = f.first, last = f.last, width = width }
    end
  end
  diagrams[buf] = { tick = tick, blocks = blocks }
  return blocks
end

--- Colours the code in fenced blocks as the editor colours a file of that
--- language. Nothing is highlighted here: Markdown's own syntax file
--- includes the syntax of each language named in g:markdown_fenced_languages,
--- so the languages this buffer's blocks use are added to that list (what
--- you put there yourself stays) and the buffer's syntax is read again.
--- With tree-sitter highlighting the buffer, its injections do this already.
function M.highlight_code(buf)
  if vim.treesitter.highlighter.active[buf] or vim.bo[buf].syntax == "" then
    return
  end
  local diagram = require("simplesaurus.diagram")
  local list, known, added = vim.g.markdown_fenced_languages or {}, {}, false
  for _, entry in ipairs(list) do
    known[entry:match("^[^=]*")] = true
  end
  for _, f in ipairs(diagram.fences(vim.api.nvim_buf_get_lines(buf, 0, -1, false))) do
    local lang = f.lang
    if lang ~= "" and not known[lang] and not diagram.is_kind(lang) then
      known[lang] = true
      -- "py" is Python and "ts" TypeScript: as the editor names a file so ended.
      local ft = vim.filetype.match({ filename = "block." .. lang }) or lang:lower()
      if ft ~= "markdown" and #vim.api.nvim_get_runtime_file("syntax/" .. ft .. ".vim", false) > 0 then
        list[#list + 1] = ft == lang and lang or (lang .. "=" .. ft)
        added = true
      end
    end
  end
  if added then
    vim.g.markdown_fenced_languages = list
    vim.bo[buf].syntax = vim.bo[buf].syntax
  end
end

--- The languages of the buffer's code blocks, as filetypes ("python" for
--- a ```py block), without the diagrams' kinds: sorted, each once.
function M.code_languages(buf)
  local diagram = require("simplesaurus.diagram")
  local seen, out = {}, {}
  for _, f in ipairs(diagram.fences(vim.api.nvim_buf_get_lines(buf, 0, -1, false))) do
    if f.lang ~= "" and not diagram.is_kind(f.lang) then
      local ft = vim.filetype.match({ filename = "block." .. f.lang }) or f.lang:lower()
      if not seen[ft] and ft ~= "markdown" and ft ~= "text" then
        seen[ft] = true
        out[#out + 1] = ft
      end
    end
  end
  table.sort(out)
  return out
end

--- Language servers in the buffer's code blocks: otter.nvim's work, if it
--- is installed. Switched on once per buffer, for the languages its blocks
--- use now (but for `code_lsp_skip`), so no server starts for a document
--- with no code in it.
function M.code_lsp(buf)
  local config = require("simplesaurus").config
  local ok, otter = pcall(require, "otter")
  if not ok or vim.b[buf].simplesaurus_code_lsp or not vim.treesitter.language.get_lang(vim.bo[buf].filetype) then
    return
  end
  local languages = vim.tbl_filter(function(ft)
    return not vim.tbl_contains(config.code_lsp_skip or {}, ft)
  end, M.code_languages(buf))
  if #languages == 0 then
    return
  end
  vim.b[buf].simplesaurus_code_lsp = true
  vim.api.nvim_buf_call(buf, function()
    local worked, why = pcall(otter.activate, languages)
    if not worked then
      cli.notify("otter.nvim couldn't start for this document's code blocks: " .. tostring(why), vim.log.levels.WARN)
    end
  end)
end

--- Lines of a diagram that are wrapped are no diagram. Wrapping is the
--- window's, not a line's, so: while the cursor is in a diagram wider than
--- the window, the window doesn't wrap; outside it, it wraps as it did.
function M.unwrap(win, buf)
  local lnum = vim.api.nvim_win_get_cursor(win)[1]
  local room = vim.api.nvim_win_get_width(win) - vim.fn.getwininfo(win)[1].textoff
  local inside = false
  for _, b in ipairs(diagrams_in(buf)) do
    if lnum >= b.first and lnum <= b.last and b.width > room then
      inside = true
    end
  end
  if inside and vim.wo[win].wrap then
    vim.w[win].simplesaurus_unwrapped = true
    vim.wo[win].wrap = false
  elseif not inside and vim.w[win].simplesaurus_unwrapped then
    vim.w[win].simplesaurus_unwrapped = nil
    vim.wo[win].wrap = true
  end
end

--- The window wraps again (the buffer is leaving it).
local function rewrap(win)
  if vim.w[win].simplesaurus_unwrapped then
    vim.w[win].simplesaurus_unwrapped = nil
    vim.wo[win].wrap = true
  end
end

--- Does this buffer have a hidden block of several lines to fold?
local function has_hidden(buf)
  for _, level in ipairs(levels(buf)) do
    if level ~= "0" then
      return true
    end
  end
  return false
end

--- Sets a buffer up if its file is Markdown (.md, .markdown).
function M.attach(buf)
  if vim.b[buf].simplesaurus_doc or not cli.installed() then
    return
  end
  local id = cli.doc_id(vim.api.nvim_buf_get_name(buf))
  if not id then
    return
  end
  vim.b[buf].simplesaurus_doc = id
  local config = require("simplesaurus").config
  local group = vim.api.nvim_create_augroup("simplesaurus_buf_" .. buf, { clear = true })

  -- The app saves the document too (it merges what Neovim wrote with what
  -- is on its screen): take its saves in while this buffer has no changes
  -- of its own. With changes, Neovim asks, as it does for any file.
  vim.bo[buf].autoread = true
  vim.api.nvim_create_autocmd({ "FocusGained", "BufEnter", "CursorHold" }, {
    group = group,
    buffer = buf,
    callback = function()
      if vim.fn.getcmdwintype() == "" then
        vim.cmd("silent! checktime " .. buf)
      end
    end,
  })

  -- A file that isn't in the library keeps the folds it has (its own, or
  -- another plugin's) unless it holds something of Simplesaurus's to fold.
  if config.fold_hidden and (not cli.outside(id) or has_hidden(buf)) then
    for _, win in ipairs(vim.fn.win_findbuf(buf)) do
      fold(win)
    end
    vim.api.nvim_create_autocmd("BufWinEnter", {
      group = group,
      buffer = buf,
      callback = function()
        fold(vim.api.nvim_get_current_win())
      end,
    })
  end

  if config.highlight_code then
    -- Now (after the buffer's own settings are in), and when a block of
    -- another language has been written.
    vim.schedule(function()
      if vim.api.nvim_buf_is_valid(buf) then
        M.highlight_code(buf)
      end
    end)
    vim.api.nvim_create_autocmd({ "BufWritePost", "InsertLeave" }, { group = group, buffer = buf, callback = function()
      M.highlight_code(buf)
    end })
  end

  if config.code_lsp then
    vim.schedule(function()
      if vim.api.nvim_buf_is_valid(buf) then
        M.code_lsp(buf)
      end
    end)
    -- (A first code block, written later.)
    vim.api.nvim_create_autocmd("BufWritePost", { group = group, buffer = buf, callback = function()
      M.code_lsp(buf)
    end })
  end

  if config.render_review then
    local review = require("simplesaurus.review")
    review.render(buf)
    -- (FileChangedShellPost: the app, or a command, wrote the file.)
    vim.api.nvim_create_autocmd({ "TextChanged", "InsertLeave", "BufWritePost", "FileChangedShellPost" }, { group = group, buffer = buf, callback = function()
      review.render(buf)
    end })
  end

  if config.unwrap_diagrams then
    vim.api.nvim_create_autocmd({ "CursorMoved", "CursorMovedI", "BufWinEnter", "WinResized" }, {
      group = group,
      buffer = buf,
      callback = function()
        if vim.api.nvim_get_current_buf() == buf then
          M.unwrap(vim.api.nvim_get_current_win(), buf)
        end
      end,
    })
    vim.api.nvim_create_autocmd("BufWinLeave", {
      group = group,
      buffer = buf,
      callback = function()
        for _, win in ipairs(vim.fn.win_findbuf(buf)) do
          rewrap(win)
        end
      end,
    })
    vim.api.nvim_create_autocmd("BufWipeout", { group = group, buffer = buf, callback = function()
      diagrams[buf] = nil
    end })
  end

  if config.mappings then
    vim.keymap.set("n", "gf", function()
      if not require("simplesaurus.links").follow() then
        vim.cmd("normal! gf")
      end
    end, { buffer = buf, desc = "Simplesaurus: follow the link under the cursor" })
    -- Markdown's own settings give the buffer a completion function, before
    -- or after this runs: ours goes in front of it either way, and hands
    -- over to it anywhere but after "[[".
    local ours = "v:lua.require'simplesaurus.links'.omnifunc"
    local function complete_links()
      local was = vim.bo[buf].omnifunc
      if was ~= ours then
        vim.b[buf].simplesaurus_omnifunc_before = was
        vim.bo[buf].omnifunc = ours
      end
    end
    complete_links()
    vim.api.nvim_create_autocmd("FileType", { group = group, buffer = buf, callback = complete_links })
  end
end

return M
