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

require("simplesaurus").define_commands()

-- Every Markdown file gets the document settings, in the library or not.
vim.api.nvim_create_autocmd({ "BufReadPost", "BufNewFile" }, {
  group = vim.api.nvim_create_augroup("simplesaurus", { clear = true }),
  pattern = { "*.md", "*.markdown" },
  callback = function(ev)
    require("simplesaurus.buffer").attach(ev.buf)
  end,
})
