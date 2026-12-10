-- Simplesaurus for Neovim: loaded at startup, so it only defines the
-- command and one autocommand. Everything else loads when first used.
if vim.g.loaded_simplesaurus then
  return
end
vim.g.loaded_simplesaurus = true

if vim.fn.has("nvim-0.10") == 0 then
  vim.notify("simplesaurus: needs Neovim 0.10 or newer", vim.log.levels.WARN)
  return
end

vim.api.nvim_create_user_command("Simplesaurus", function(o)
  require("simplesaurus.commands").run(o)
end, {
  nargs = "*",
  bang = true,
  range = true,
  desc = "Simplesaurus: documents, search, diagrams (:help simplesaurus)",
  complete = function(lead, line)
    return require("simplesaurus.commands").complete(lead, line)
  end,
})

-- A Markdown file inside the library gets the document settings.
vim.api.nvim_create_autocmd({ "BufReadPost", "BufNewFile" }, {
  group = vim.api.nvim_create_augroup("simplesaurus", { clear = true }),
  pattern = "*.md",
  callback = function(ev)
    require("simplesaurus.buffer").attach(ev.buf)
  end,
})
