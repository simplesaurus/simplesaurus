-- Windows for text to read: one along the bottom for what a command
-- printed, and one at the side for a source, as the app's source panel.
local cli = require("simplesaurus.cli")
local M = {}

local function fill(buf, name, text, filetype)
  vim.bo[buf].buftype = "nofile"
  vim.bo[buf].bufhidden = "wipe"
  vim.bo[buf].swapfile = false
  pcall(vim.api.nvim_buf_set_name, buf, "simplesaurus://" .. name)
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, vim.split(cli.trimmed(text), "\n"))
  vim.bo[buf].modifiable = false
  vim.bo[buf].filetype = filetype or "text"
  vim.keymap.set("n", "q", "<cmd>close<cr>", { buffer = buf, desc = "Close" })
end

--- Text in a window of its own at the bottom (q closes it).
function M.show(name, text, filetype)
  local lines = #vim.split(cli.trimmed(text), "\n")
  vim.cmd("botright " .. math.min(lines + 1, 15) .. "new")
  fill(vim.api.nvim_get_current_buf(), name, text, filetype)
end

--- Text in the window at the side, which there is one of: it is made the
--- first time and used again after. The cursor goes there; returns its
--- buffer.
function M.side(name, text)
  local side
  for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    if vim.w[win].simplesaurus_side then
      side = win
    end
  end
  if side then
    vim.api.nvim_set_current_win(side)
    vim.cmd("enew")
  else
    vim.cmd("botright vertical " .. math.max(40, math.floor(vim.o.columns * 0.45)) .. "new")
    vim.w.simplesaurus_side = true
  end
  vim.wo.wrap = true
  vim.wo.linebreak = true
  fill(vim.api.nvim_get_current_buf(), name, text)
  return vim.api.nvim_get_current_buf()
end

return M
