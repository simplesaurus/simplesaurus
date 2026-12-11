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

  -- A document in the library is set up, and so is a Markdown file
  -- elsewhere, under its whole path; a file that isn't Markdown is not.
  vim.cmd.edit(lib .. "/plan.md")
  eq("document id", here(), "plan.md")
  eq("follows the app's saves", vim.bo.autoread, true)
  check("completion is set", vim.bo.omnifunc:find("simplesaurus", 1, true))
  local outside = vim.fs.dirname(lib) .. "/elsewhere.md"
  vim.cmd.edit(outside)
  eq("a Markdown file outside the library", here(), outside)
  eq("it follows other programs' saves too", vim.bo.autoread, true)
  check("it keeps its own folds, having nothing hidden", vim.wo.foldmethod ~= "expr")
  vim.cmd.edit(vim.fs.dirname(lib) .. "/plain.txt")
  eq("a file that isn't Markdown", here(), nil)

  -- The home page: the command alone. Newest first, Enter opens.
  local home = require("simplesaurus.home")
  eq("when: today", home.when(os.date("!%Y-%m-%dT%H:%M:%S.000Z")), "today")
  eq("when: days ago", home.when(os.date("!%Y-%m-%dT%H:%M:%S.000Z", os.time() - 3 * 86400)), "3 days ago")
  -- (The date where this computer is, which can be the day either side.)
  check("when: long ago", home.when("2020-06-15T12:00:00.000Z"):match("^2020%-06%-1[456]$"))
  local lines, at = home.page({ { id = "a.md", title = "Older", modified = "2026-01-01T00:00:00.000Z" }, { id = "Sub/b.md", title = "Newer", modified = "2026-02-01T00:00:00.000Z" } }, lib, 80)
  local order = {}
  for n, line in ipairs(lines) do
    if at[n] then
      order[#order + 1] = at[n]
      check("a document's line fits the window", vim.fn.strdisplaywidth(line) <= 80)
    end
  end
  eq("newest first", order, { "Sub/b.md", "a.md" })
  vim.cmd("Simplesaurus")
  eq("the command alone opens the home page", vim.bo.filetype, "simplesaurus-home")
  check("with the library's documents", vim.fn.search("Sub *", "w") > 0)
  vim.fn.search("^  Notes", "w")
  vim.api.nvim_feedkeys(vim.keycode("<CR>"), "x", false)
  eq("Enter opens the document", here(), "Sub/notes.md")
  vim.cmd("Simplesaurus home")
  vim.api.nvim_feedkeys("q", "x", false)
  check("q leaves the home page", vim.bo.filetype ~= "simplesaurus-home")
  vim.cmd("Simplesaurus help")
  check("help lists the commands", vim.fn.search(":Simplesaurus export", "w") > 0)
  vim.cmd("close")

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

  -- Outside the library: the same commands, on the file where it is.
  vim.cmd.edit(outside)
  vim.cmd("Simplesaurus outline")
  wait("outline of a file outside", function() return vim.api.nvim_buf_get_name(0):find("simplesaurus://outline", 1, true) ~= nil end)
  check("it lists the file's headings", vim.fn.search("More", "w") > 0)
  vim.cmd("close")
  vim.cmd("Simplesaurus contents")
  wait("a contents list in a file outside", function() return vim.fn.search("^- \\[More\\]", "wn") > 0 end)
  eq("it is still that file", here(), outside)
  vim.fn.search("beside\\](", "w")
  vim.cmd("normal gf")
  eq("gf follows a link to the file beside it", here(), vim.fs.dirname(lib) .. "/beside.md")
  eq("to the heading", vim.api.nvim_get_current_line(), "## Second part")
  vim.cmd.edit(outside)
  vim.fn.search("\\[\\[notes", "w")
  vim.cmd("normal gf")
  eq("and a [[name]] to the library's document", here(), "Sub/notes.md")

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

  -- Export: for another tool, to the clipboard register, to a file, to Word.
  vim.cmd.edit(lib .. "/kept.md")
  vim.cmd("Simplesaurus export confluence")
  wait("export window", function() return vim.api.nvim_buf_get_name(0):find("simplesaurus://export", 1, true) ~= nil end)
  local exported = table.concat(vim.api.nvim_buf_get_lines(0, 0, -1, false), "\n")
  check("export: the text, without hidden blocks", exported:find("# Kept", 1, true) and not exported:find("simplesaurus:", 1, true), exported)
  vim.cmd("close")
  local out = vim.fs.dirname(lib) .. "/out"
  vim.cmd("Simplesaurus export " .. out .. ".md")
  vim.cmd("Simplesaurus export " .. out .. ".docx")
  wait("export to files", function() return vim.uv.fs_stat(out .. ".md") and vim.uv.fs_stat(out .. ".docx") end)
  local docx = io.open(out .. ".docx", "rb")
  eq("export: a Word file", docx and docx:read(2), "PK")
  -- The words completed are the app's own lists.
  eq("export targets", vim.fn.getcompletion("Simplesaurus export ", "cmdline"), vim.json.decode(vim.env.SS_TARGETS))
  eq("layouts", vim.fn.getcompletion("Simplesaurus layout ", "cmdline"), vim.json.decode(vim.env.SS_LAYOUTS))

  -- Settings of a document: asked, then changed.
  local function said(what)
    for _, n in ipairs(notes) do
      if n.msg:find(what, 1, true) then
        return true
      end
    end
    return false
  end
  vim.cmd.edit(lib .. "/plan.md")
  notes = {}
  vim.cmd("Simplesaurus sync")
  wait("sync: says how it is", function() return said("sync: on") end)
  vim.cmd("Simplesaurus sync off")
  wait("sync off", function() return said("sync: done") end)
  notes = {}
  vim.cmd("Simplesaurus sync")
  wait("sync: now off", function() return said("sync: off") end)
  vim.cmd("Simplesaurus layout a4")
  wait("layout", function() return vim.fn.search("simplesaurus:layout", "nw") > 0 end)

  -- Review: a suggestion on selected words, listed, then accepted.
  vim.fn.search("See \\[\\[")
  vim.cmd("normal! 0ve\27")
  local line = vim.fn.line(".")
  vim.cmd(("%d,%dSimplesaurus suggest Read"):format(line, line))
  vim.cmd("Simplesaurus review")
  wait("review window", function() return vim.api.nvim_buf_get_name(0):find("simplesaurus://review", 1, true) ~= nil end)
  check("review lists the suggestion", vim.api.nvim_get_current_line():find("suggestion", 1, true), vim.api.nvim_get_current_line())
  vim.cmd("close")
  vim.cmd("Simplesaurus accept 1")
  wait("accept", function() return vim.fn.search("^Read ", "nw") > 0 end)
  notes = {}
  vim.cmd("Simplesaurus accept one")
  check("accept needs a number", notes[1] and notes[1].level == vim.log.levels.ERROR)

  -- Sources and references: a citation completes from the document's
  -- references and gf goes to its entry; a source is fetched (here a file
  -- on this computer), listed for the document and read.
  vim.cmd.edit(lib .. "/cited.md")
  eq("citation under the cursor", links.citation_at("so it is[^smith-2024].", 10), "smith-2024")
  vim.api.nvim_buf_set_lines(0, 2, 3, false, { "A claim[^kn" })
  vim.api.nvim_win_set_cursor(0, { 3, 11 })
  eq("completion starts after [^", links.omnifunc(1, ""), 9)
  eq("completes a reference", vim.tbl_map(function(c) return c.word end, links.omnifunc(0, "kn")), { "knuth-1984" })
  vim.cmd("silent undo")
  vim.fn.search("\\[^knuth")
  vim.cmd("normal gf")
  check("gf goes to the reference", vim.api.nvim_get_current_line():find("^%[%^knuth%-1984%]:"), vim.api.nvim_get_current_line())
  notes = {}
  vim.cmd("Simplesaurus source add " .. vim.fs.dirname(lib) .. "/paper.txt")
  wait("source add", function() return said("Added: ") end)
  local source_id = (notes[#notes].msg:match("Added: (%S+)"))
  vim.cmd("Simplesaurus sources")
  wait("sources window", function() return vim.api.nvim_buf_get_name(0):find("simplesaurus://sources", 1, true) ~= nil end)
  check("sources lists it", vim.api.nvim_get_current_line():find(source_id or "?", 1, true), vim.api.nvim_get_current_line())
  vim.cmd("close")
  vim.cmd("Simplesaurus source read " .. (source_id or "?"))
  wait("source at the side", function() return vim.api.nvim_buf_get_name(0):find("simplesaurus://source/", 1, true) ~= nil end)
  check("source read shows its text", vim.fn.search("Sleep helps memory", "nw") > 0)
  check("beside the document", vim.w.simplesaurus_side and vim.api.nvim_win_get_width(0) < vim.o.columns)
  local side_win = vim.api.nvim_get_current_win()
  -- A citation of it opens it in the same window at the side.
  vim.cmd("wincmd p")
  local url = nil
  for _, src in ipairs(require("simplesaurus.sources").list()) do
    if src.id == source_id then
      url = src.url
    end
  end
  check("the source has an address", url and url ~= "", vim.inspect(url))
  vim.api.nvim_buf_set_lines(0, -1, -1, false, { "And sleep[^paper].", "", "[^paper]: Someone (2026). *Paper*. <" .. (url or "") .. ">" })
  vim.fn.search("\\[^paper\\]\\.")
  vim.cmd("normal gf")
  wait("cited source at the side", function() return vim.api.nvim_get_current_win() == side_win and vim.fn.search("Sleep helps memory", "nw") > 0 end)
  eq("one window at the side", #vim.api.nvim_tabpage_list_wins(0), 2)
  vim.cmd("close")
  vim.cmd("silent undo")

  -- Citing a source for the first time: the claim selected in the
  -- document, the supporting passage chosen in the source beside it.
  vim.api.nvim_buf_set_lines(0, 3, 3, false, { "", "Sleep is good for memory." })
  vim.cmd("silent write")
  local claim = vim.fn.search("^Sleep is good")
  vim.cmd("normal! V\27")
  vim.cmd(("%d,%dSimplesaurus cite %s"):format(claim, claim, source_id))
  wait("the source opens for the citation", function() return vim.w.simplesaurus_side and vim.fn.search("Sleep helps memory", "nw") > 0 end)
  check("receipt parts aren't shown", vim.fn.search("receipt part", "nw") == 0)
  vim.fn.search("Sleep helps memory")
  vim.cmd("normal V\r")
  wait("cited", function() return here() == "cited.md" and vim.fn.search("^Sleep is good for memory.*\\[^", "nw") > 0 end)
  check("the reference is added", #links.references(vim.api.nvim_buf_get_lines(0, 0, -1, false)) == 2, table.concat(vim.api.nvim_buf_get_lines(0, 0, -1, false), "\n"))
  for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
    if vim.w[win].simplesaurus_side then
      vim.api.nvim_win_close(win, true)
    end
  end

  -- Folders.
  vim.cmd("Simplesaurus folder new Clients/Acme")
  wait("folder new", function() return vim.uv.fs_stat(lib .. "/Clients/Acme") ~= nil end)

  -- Sharing and syncing now are the app's to do: asked for, and said
  -- plainly when it isn't running.
  notes = {}
  vim.cmd("Simplesaurus share")
  wait("share", function() return said("isn't running") end)
  notes = {}
  vim.cmd("Simplesaurus sync now")
  wait("sync now", function() return said("isn't running") end)
  check("no request left behind", not vim.uv.fs_stat(lib .. "/.simplesaurus-ask"))

  -- What is only the library's is refused for a file outside it, in words.
  vim.cmd.edit(outside)
  notes = {}
  vim.cmd("Simplesaurus share")
  wait("share, outside the library", function() return said("isn't in the library") end)

  -- A command the plugin has and an older simplesaurus doesn't: say to update.
  notes = {}
  local cli = require("simplesaurus.cli")
  check("an unknown command fails", cli.failed(cli.sync({ "not-a-command-yet" })))
  check("and says to update Simplesaurus", said("update Simplesaurus"))

  -- The short name does the same, completes the same, and can be changed;
  -- a command something else defined is left alone.
  eq("the short name exists", vim.fn.exists(":Sps"), 2)
  eq("short name: subcommands", vim.fn.getcompletion("Sps ex", "cmdline"), { "export" })
  eq("short name: their words", vim.fn.getcompletion("Sps headings ", "cmdline"), { "number", "plain" })
  answers = { "The plan" }
  vim.cmd("Sps docs")
  eq("short name runs", here(), "plan.md")
  -- Typed in small letters, as the first word of a command line only.
  vim.cmd.edit(lib .. "/kept.md")
  answers = { "The plan" }
  vim.api.nvim_feedkeys(vim.api.nvim_replace_termcodes(":sps docs<CR>", true, false, true), "tx", false)
  eq("small letters run it", here(), "plan.md")
  vim.api.nvim_feedkeys(vim.api.nvim_replace_termcodes(":let g:said = 'sps docs'<CR>", true, false, true), "tx", false)
  eq("small letters elsewhere stay", vim.g.said, "sps docs")
  vim.api.nvim_create_user_command("Taken", "echo 1", {})
  require("simplesaurus").setup({ cmd = vim.json.decode(vim.env.SS_CMD), alias = "Taken" })
  eq("the old short name is gone", vim.fn.exists(":Sps"), 0)
  eq("another's command is left alone", vim.api.nvim_get_commands({}).Taken.definition, "echo 1")
  require("simplesaurus").setup({ cmd = vim.json.decode(vim.env.SS_CMD), alias = "Sau" })
  eq("a new short name", vim.fn.exists(":Sau"), 2)

  -- Subcommand names complete; an unknown one is an error.
  eq("completes subcommands", vim.fn.getcompletion("Simplesaurus re", "cmdline"), { "redraw", "review", "refs", "reject", "resolve" })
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
