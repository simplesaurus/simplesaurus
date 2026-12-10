-- Settings. Calling setup() is optional: the defaults work as they are.
local M = {}

M.config = {
  -- The simplesaurus command, as a list: { "simplesaurus" }, or
  -- { "node", "/path/to/simplesaurus.mjs" } for a development build.
  cmd = { "simplesaurus" },
  -- Fold the hidden blocks (<!-- simplesaurus:… -->) the app keeps at the
  -- end of a document, so they aren't changed by accident.
  fold_hidden = true,
  -- In a library document: gf follows a link, and Ctrl-X Ctrl-O after
  -- "[[" completes document names (only if no omnifunc is set already).
  mappings = true,
}

function M.setup(opts)
  M.config = vim.tbl_extend("force", M.config, opts or {})
end

return M
