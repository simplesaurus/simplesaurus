-- The plugin's checks, run inside a headless Neovim by
-- tests/nvim-plugin.test.ts against a library in a temporary folder:
--   nvim --headless --clean --cmd "set rtp^=nvim" -c "luafile nvim/tests/spec.lua"
-- SS_CMD is the simplesaurus command as JSON (["node", "…/simplesaurus.mjs"]),
-- SS_LIB the library. Exits 0 when every check passes.
local failures, notes = {}, {}
vim.notify = function(msg, level)
  notes[#notes + 1] = { msg = msg, level = level }
end

local function check(name, ok, detail)
  if not ok then
    failures[#failures + 1] = name .. (detail and (": " .. tostring(detail)) or "")
  end
end

local function eq(name, got, want)
  check(name, vim.deep_equal(got, want), ("got %s, wanted %s"):format(vim.inspect(got), vim.inspect(want)))
end

local function wait(name, cond)
  check(name .. " (waited 10s)", vim.wait(10000, cond, 20))
end

local function here()
  return vim.b.simplesaurus_doc
end

local function run()
  local lib = vim.uv.fs_realpath(vim.env.SS_LIB)
  require("simplesaurus").setup({ cmd = vim.json.decode(vim.env.SS_CMD) })
  vim.cmd("runtime plugin/simplesaurus.lua")
  local links = require("simplesaurus.links")
  local answers = {}
  vim.ui.select = function(items, opts, done)
    local pick = table.remove(answers, 1)
    for _, item in ipairs(items) do
      if (opts.format_item or tostring)(item):find(pick, 1, true) then
        return done(item)
      end
    end
    check("a choice matching " .. pick, false)
    done(nil)
  end
  vim.ui.input = function(_, done)
    done(table.remove(answers, 1))
  end

  -- A document in the library is set up; a Markdown file elsewhere isn't.
  vim.cmd.edit(lib .. "/plan.md")
  eq("document id", here(), "plan.md")
  eq("follows the app's saves", vim.bo.autoread, true)
  check("completion is set", vim.bo.omnifunc:find("simplesaurus", 1, true))
  vim.cmd.edit(vim.fs.dirname(lib) .. "/elsewhere.md")
  eq("a file outside the library", here(), nil)

  -- Links: the same rule as cli/links.ts.
  local ids = { "plan.md", "Sub/notes.md", "Sub/plan.md", "Other/deep/thing.md" }
  eq("by name, only one", links.resolve("notes", "", ids, true), "Sub/notes.md")
  eq("by name, the one in this folder", links.resolve("plan", "Sub", ids, true), "Sub/plan.md")
  eq("by name, two elsewhere", links.resolve("plan", "Other", ids, true), nil)
  eq("by the end of its path", links.resolve("deep/thing", "", ids, true), "Other/deep/thing.md")
  eq("relative", links.resolve("../plan.md", "Sub", ids, false), "plan.md")
  eq("out of the library", links.resolve("../../plan.md", "Sub", ids, false), nil)
  eq("wikilink parts", links.link_at("see [[Sub/notes#Second part|the notes]] now", 8), { wiki = true, target = "Sub/notes", heading = "Second part" })
  eq("not on a link", links.link_at("see [[notes]] now", 1), nil)
  eq("a web link", links.link_at("[site](https://example.com)", 3), { url = "https://example.com" })

  vim.cmd.edit(lib .. "/plan.md")
  vim.fn.search("\\[\\[notes")
  vim.cmd("normal gf")
  eq("gf follows a wikilink", here(), "Sub/notes.md")
  vim.cmd.edit(lib .. "/plan.md")
  vim.fn.search("the notes")
  vim.cmd("Simplesaurus follow")
  eq("follows a Markdown link", here(), "Sub/notes.md")
  eq("to its heading", vim.api.nvim_get_current_line(), "## Second part")

  -- Completion after "[[".
  vim.cmd.edit(lib .. "/plan.md")
  vim.api.nvim_buf_set_lines(0, -1, -1, false, { "and [[no" })
  vim.api.nvim_win_set_cursor(0, { vim.api.nvim_buf_line_count(0), 8 })
  eq("completion starts after [[", links.omnifunc(1, ""), 6)
  eq("completes a name", vim.tbl_map(function(c) return c.word end, links.omnifunc(0, "no")), { "notes" })
  vim.cmd("silent undo")
  vim.api.nvim_win_set_cursor(0, { 1, 3 })
  check("elsewhere, the completion Markdown had", type(links.omnifunc(1, "")) == "number")

  -- A save by the app (any other program) is taken in.
  local f0 = assert(io.open(lib .. "/Sub/notes.md", "a"))
  f0:write("\ndelta from the app\n")
  f0:close()
  vim.cmd.edit(lib .. "/Sub/notes.md")
  vim.cmd("doautocmd FocusGained")
  check("takes in an outside save", vim.fn.search("delta from the app") > 0)

  -- Search fills the quickfix list.
  vim.cmd("Simplesaurus search gamma")
  wait("search results", function() return #vim.fn.getqflist() > 0 end)
  local hit = vim.fn.getqflist()[1] or {}
  eq("search: the file", hit.bufnr and vim.api.nvim_buf_get_name(hit.bufnr), lib .. "/Sub/notes.md")
  eq("search: the line", hit.lnum, 7)
  vim.cmd("cclose")

  -- Picking a document.
  answers = { "The plan" }
  vim.cmd("Simplesaurus docs")
  eq("docs opens the pick", here(), "plan.md")

  -- A selection drawn as a diagram, in the buffer only.
  local first = vim.fn.search("^A -> B$")
  vim.cmd(("%d,%dSimplesaurus diagram flow"):format(first, first + 1))
  local text = table.concat(vim.api.nvim_buf_get_lines(0, 0, -1, false), "\n")
  check("diagram drawn", text:find("┌", 1, true) and text:find("```", 1, true), text)
  vim.cmd("silent write")

  -- Hidden blocks of several lines are folded.
  vim.cmd.edit(lib .. "/kept.md")
  local block = vim.fn.search("^<!-- simplesaurus:diagram")
  check("the document has a hidden block", block > 0)
  eq("hidden block folded", vim.fn.foldclosed(block), block)
  eq("text not folded", vim.fn.foldclosed(1), -1)

  -- A changed source is drawn again with !.
  vim.cmd.edit(lib .. "/drawn.md")
  vim.fn.search("^Idea -> Draft$")
  vim.api.nvim_set_current_line("Idea -> Sketch")
  vim.cmd("Simplesaurus! redraw")
  wait("redraw", function()
    return table.concat(vim.api.nvim_buf_get_lines(0, 0, -1, false), "\n"):find("Sketch │", 1, true) ~= nil
  end)

  -- Reports open in a window of their own.
  vim.cmd("Simplesaurus outline")
  wait("outline window", function() return vim.api.nvim_buf_get_name(0):find("simplesaurus://outline", 1, true) ~= nil end)
  check("outline lists the title", vim.api.nvim_get_current_line():find("# Drawn", 1, true), vim.api.nvim_get_current_line())
  vim.cmd("close")

  -- A new document goes beside the current one.
  vim.cmd.edit(lib .. "/Sub/notes.md")
  vim.cmd("Simplesaurus new Fresh idea")
  wait("new document", function() return here() ~= nil and here() ~= "Sub/notes.md" end)
  check("new: in the same folder", (here() or ""):match("^Sub/"), here())
  eq("new: its title", vim.api.nvim_buf_get_lines(0, 0, 1, false)[1], "# Fresh idea")

  -- Moving renames the buffer, and the link to it still works.
  vim.cmd.edit(lib .. "/Sub/notes.md")
  local old = vim.api.nvim_get_current_buf()
  vim.cmd("Simplesaurus move Archive")
  wait("move", function() return here() == "Archive/notes.md" end)
  check("move: the old buffer is gone", not vim.api.nvim_buf_is_valid(old))
  check("move: the file moved", not vim.uv.fs_stat(lib .. "/Sub/notes.md") and vim.uv.fs_stat(lib .. "/Archive/notes.md"))
  vim.cmd.edit(lib .. "/plan.md")
  vim.fn.search("the notes")
  vim.cmd("Simplesaurus follow")
  eq("the link follows the move", here(), "Archive/notes.md")

  -- Showing a document in the app: asked for, and said plainly when the
  -- app isn't running.
  notes = {}
  vim.cmd("Simplesaurus open")
  wait("open", function() return #notes > 0 end)
  check("open: says the app isn't running", notes[1] and notes[1].msg:find("isn't running", 1, true), vim.inspect(notes))
  local f = io.open(lib .. "/.simplesaurus-open")
  eq("open: the request", f and f:read("a"), "Archive/notes.md")

  -- Subcommand names complete; an unknown one is an error.
  eq("completes subcommands", vim.fn.getcompletion("Simplesaurus re", "cmdline"), { "redraw", "review", "refs" })
  notes = {}
  vim.cmd("Simplesaurus nonsense")
  check("unknown subcommand", notes[1] and notes[1].level == vim.log.levels.ERROR)
end

local ok, err = xpcall(run, debug.traceback)
if not ok then
  failures[#failures + 1] = err
end
for _, n in ipairs(notes) do
  if n.level == vim.log.levels.ERROR and #failures > 0 then
    failures[#failures + 1] = "(error shown) " .. n.msg
  end
end
if #failures > 0 then
  io.stderr:write(table.concat(failures, "\n") .. "\n")
  vim.cmd("cquit 1")
end
vim.cmd("qall!")
