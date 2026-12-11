-- :checkhealth simplesaurus
local M = {}

function M.check()
  local cli = require("simplesaurus.cli")
  local h = vim.health
  h.start("simplesaurus")
  if vim.fn.has("nvim-0.10") == 1 then
    h.ok("Neovim 0.10 or newer")
  else
    h.error("Needs Neovim 0.10 or newer")
  end
  local cmd = table.concat(require("simplesaurus").config.cmd, " ")
  if not cli.installed() then
    return h.error("The “" .. cmd .. "” command isn't installed", {
      "In Simplesaurus: Settings → Agents → Connect installs it",
      "Or set cmd in require('simplesaurus').setup()",
    })
  end
  h.ok("The command runs: " .. cmd)
  local lib = cli.library()
  if lib then
    h.ok("Library: " .. lib)
  else
    h.error("The command didn't say where the library is (simplesaurus path)")
  end
end

return M
