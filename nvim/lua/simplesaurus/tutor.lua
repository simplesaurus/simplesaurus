-- The tutorial: :Simplesaurus tutor opens a practice copy of tutor/tutor.md
-- (and the page its link goes to), as Neovim's own :Tutor does, so every
-- lesson is done in the file itself and nothing of the reader's is at
-- risk. The copy is in Neovim's temporary folder: gone when Neovim closes.
local cli = require("simplesaurus.cli")
local M = {}

--- The plugin's tutor/ folder (beside lua/).
function M.source()
  return vim.fs.joinpath(vim.fs.dirname(vim.fs.dirname(vim.fs.dirname(debug.getinfo(1, "S").source:sub(2)))), "tutor")
end

--- A fresh practice copy; its tutor.md is returned.
function M.copy()
  local dir = vim.fn.tempname()
  vim.fn.mkdir(dir, "p")
  for name in vim.fs.dir(M.source()) do
    local lines = vim.fn.readfile(vim.fs.joinpath(M.source(), name))
    vim.fn.writefile(lines, vim.fs.joinpath(dir, name))
  end
  return vim.fs.joinpath(dir, "tutor.md")
end

--- Open the tutorial in this window.
function M.open()
  vim.cmd.edit(vim.fn.fnameescape(M.copy()))
  if not cli.installed() then
    cli.notify("The tutorial is open, but its lessons need the simplesaurus command, which isn't installed. In Simplesaurus: Settings → Agents → Connect. :checkhealth simplesaurus says what was found.", vim.log.levels.WARN)
  end
end

return M
