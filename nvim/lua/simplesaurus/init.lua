-- Settings. Calling setup() is optional: the defaults work as they are.
local M = {}

M.config = {
  -- The simplesaurus command, as a list: { "simplesaurus" }, or
  -- { "node", "/path/to/simplesaurus.mjs" } for a development build.
  cmd = { "simplesaurus" },
  -- Fold the hidden blocks (<!-- simplesaurus:… -->) the app keeps at the
  -- end of a document, so they aren't changed by accident.
  fold_hidden = true,
  -- In a Markdown file: gf follows a link, and Ctrl-X Ctrl-O after
  -- "[[" completes document names (only if no omnifunc is set already).
  mappings = true,
  -- A diagram wider than its window isn't wrapped while the cursor is in
  -- it: the window scrolls sideways there, and wraps again outside it.
  unwrap_diagrams = true,
  -- Code in a fenced block is coloured as a file of that language is here:
  -- by your own syntax files and colours, not ones of the plugin's.
  highlight_code = true,
  -- Language servers inside code blocks (errors, completion, K), through
  -- otter.nvim when you have it installed: the plugin only switches it on
  -- for a document's block languages. false: never. `code_lsp_skip`: the
  -- languages left out. Rust is, because rust-analyzer says nothing about
  -- code that isn't in a Cargo project, and is a large program to start
  -- for that.
  code_lsp = true,
  code_lsp_skip = { "rust" },
  -- Notes and suggested edits are marked as such: their line coloured and
  -- numbered, and the words they are about marked in the paragraph.
  render_review = true,
  -- A short name for :Simplesaurus (":Sps docs"), which can be typed in
  -- small letters too (":sps docs"). false for none. A command of that
  -- name defined by something else is left alone.
  alias = "Sps",
}

local aliased = nil

--- Defines :Simplesaurus and its short name. Run when the plugin loads,
--- and again by setup() in case the short name changed.
function M.define_commands()
  local function define(name, desc)
    vim.api.nvim_create_user_command(name, function(o)
      require("simplesaurus.commands").run(o)
    end, {
      nargs = "*",
      bang = true,
      range = true,
      desc = desc,
      complete = function(lead, line)
        return require("simplesaurus.commands").complete(lead, line, name)
      end,
    })
  end
  define("Simplesaurus", "Simplesaurus: documents, search, diagrams (:help simplesaurus)")
  if aliased and aliased ~= M.config.alias then
    pcall(vim.api.nvim_del_user_command, aliased)
    pcall(vim.cmd, "cunabbrev " .. aliased:lower())
    aliased = nil
  end
  local alias = M.config.alias
  if alias and alias ~= aliased then
    if not alias:match("^%u%w*$") then
      vim.notify("simplesaurus: alias must start with a capital letter and hold only letters and digits: " .. alias, vim.log.levels.WARN)
    elseif not vim.api.nvim_get_commands({})[alias] then
      define(alias, "Short for :Simplesaurus")
      aliased = alias
      -- Neovim's own commands are the ones in small letters, and a
      -- command of ours can't be: so the name typed small, as the first
      -- word of a command line (after a range), is turned into it. Not
      -- when Neovim has a command of that spelling.
      local small = alias:lower()
      if vim.fn.exists(":" .. small) == 0 then
        vim.cmd(([[cnoreabbrev <expr> %s (getcmdtype() ==# ':' && getcmdline() =~# '^\A*%s$') ? '%s' : '%s']]):format(small, small, alias, small))
      end
    end
  end
end

function M.setup(opts)
  M.config = vim.tbl_extend("force", M.config, opts or {})
  if vim.g.loaded_simplesaurus then
    M.define_commands()
  end
end

return M
