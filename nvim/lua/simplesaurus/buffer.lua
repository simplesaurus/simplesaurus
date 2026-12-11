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
