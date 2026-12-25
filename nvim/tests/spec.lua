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
  -- At any hour, in summer time and out of it.
  local wrong = {}
  for _, month in ipairs({ 1, 7 }) do
    for hour = 0, 23 do
      local t = os.time({ year = 2026, month = month, day = 15, hour = hour, min = 20 })
      local said = home.when(os.date("!%Y-%m-%dT%H:%M:%S.000Z", t), t)
      if said ~= "today" then
        wrong[#wrong + 1] = month .. "/15 " .. hour .. ":20 " .. said
      end
    end
  end
  eq("when: today, at every hour", table.concat(wrong, ", "), "")
  -- (The date where this computer is, which can be the day either side.)
  check("when: long ago", home.when("2020-06-15T12:00:00.000Z"):match("^2020%-06%-1[456]$"))
  local data = {
    library = lib,
    docs = {
      { id = "a.md", title = "Older", modified = "2026-01-01T00:00:00.000Z", notes = 2, suggestions = 1, decisions = 0 },
      { id = "Sub/b.md", title = "Newer", modified = "2026-02-01T00:00:00.000Z", notes = 0, suggestions = 0, decisions = 1 },
      { id = "Sub/Deep/c.md", title = "Deepest", modified = "2026-01-15T00:00:00.000Z", notes = 0, suggestions = 0, decisions = 0 },
    },
    folders = { { path = "Sub", documents = 1 }, { path = "Sub/Deep", documents = 1 } },
    other = { { file = "/tmp/readme.md", title = "Read me" } },
  }
  local function shown(view)
    local lines, opens = home.page(data, view, 100)
    local out = {}
    for n, line in ipairs(lines) do
      if opens[n] then
        check("a line that opens something fits the window", vim.fn.strdisplaywidth(line) <= 100, line)
        out[#out + 1] = vim.trim(line):match("^(.-)%s%s") or vim.trim(line)
      end
    end
    return out, lines, opens
  end
  eq("what is waiting, in words", home.waiting(data.docs[1]), "2 notes · 1 suggestion")
  eq("a decision", home.waiting(data.docs[2]), "1 decision open")
  eq("the front page: waiting, recent (newest first), top folders, other files", shown(), { "Newer", "Older", "Newer", "Deepest", "Older", "▸ Sub", "Other files" })
  eq("a folder: its folders, then its documents", shown({ folder = "Sub" }), { "▸ Deep", "Newer" })
  eq("files outside the library", shown({ other = true }), { "Read me" })
  local _, front, opens = shown()
  check("the page says what is waiting", table.concat(front, "\n"):find("2 notes · 1 suggestion", 1, true))
  check("a folder counts what is inside it", table.concat(front, "\n"):find("▸ Sub%s+2 documents"))
  local many = { library = lib, docs = {}, folders = {}, other = {} }
  for i = 1, 14 do
    many.docs[i] = { id = i .. ".md", title = "Doc " .. i, modified = ("2026-01-%02dT00:00:00.000Z"):format(i) }
  end
  local short, _, more = home.page(many, {}, 100)
  check("a long library lists the newest and offers the rest", table.concat(short, "\n"):find("… 4 more", 1, true) and not table.concat(short, "\n"):find("Doc 1 ", 1, true))
  check("and all of them when asked", table.concat(home.page(many, { all = true }, 100), "\n"):find("Doc 1 ", 1, true))
  check("an empty library says how to start", table.concat(home.page({ library = lib, docs = {} }, {}, 100), "\n"):find("press n to write the first", 1, true))
  check("no command says how to get it", table.concat(home.page({ missing = true, docs = {} }, {}, 100), "\n"):find("Settings → Agents → Connect", 1, true))
  vim.cmd("Simplesaurus")
  eq("the command alone opens the home page", vim.bo.filetype, "simplesaurus-home")
  check("with the library's documents", vim.fn.search("Sub *", "w") > 0)
  vim.fn.search("^  Notes", "w")
  vim.api.nvim_feedkeys(vim.keycode("<CR>"), "x", false)
  eq("Enter opens the document", here(), "Sub/notes.md")
  -- A folder opens as the page narrowed to it; - goes back up; a new
  -- document made there goes in that folder.
  vim.cmd("Simplesaurus home")
  vim.fn.search("▸ Sub", "w")
  vim.api.nvim_feedkeys(vim.keycode("<CR>"), "x", false)
  check("Enter on a folder shows the folder", vim.api.nvim_buf_get_lines(0, 0, 1, false)[1]:find("/Sub  ", 1, true), vim.api.nvim_buf_get_lines(0, 0, 1, false)[1])
  check("with its documents", vim.fn.search("^  Notes", "wn") > 0 and vim.fn.search("The plan", "wn") == 0)
  eq("a new document from here would go in it", vim.b.simplesaurus_folder, "Sub")
  vim.api.nvim_feedkeys("-", "x", false)
  check("- goes back up", vim.fn.search("^Recent$", "wn") > 0)
  eq("where a new document goes in the library itself", vim.b.simplesaurus_folder, "")
  vim.api.nvim_feedkeys("q", "x", false)
  check("q leaves the home page", vim.bo.filetype ~= "simplesaurus-home")

  -- The tutorial: a practice copy each time, with the page its link goes to.
  local tutor = require("simplesaurus.tutor")
  vim.cmd("Simplesaurus tutor")
  local copy = vim.api.nvim_buf_get_name(0)
  check("tutor opens a copy of the tutorial, not the plugin's own file", copy:match("tutor%.md$") and vim.fs.dirname(copy) ~= tutor.source(), copy)
  check("which gets the plugin's features", vim.b.simplesaurus_doc ~= nil)
  for _, command in ipairs({ "help", "comment", "review", "accept", "resolve", "suggest", "diagram", "search", "open", "tutor" }) do
    check("the tutorial names a real command: " .. command, vim.fn.search(":sps " .. command, "wn") > 0 and vim.tbl_contains(vim.tbl_map(function(c) return c[1] end, require("simplesaurus.commands").list), command), command)
  end
  eq("its review marks are numbered as the lessons say", #require("simplesaurus.review").items(vim.api.nvim_buf_get_lines(0, 0, -1, false)), 2)
  vim.fn.search("\\[\\[Second page\\]\\]", "w")
  vim.cmd("normal! ll")
  vim.cmd("Simplesaurus follow")
  check("a title link reaches the file beside it", vim.api.nvim_buf_get_name(0):match("second%-page%.md$"), vim.api.nvim_buf_get_name(0))
  vim.cmd("Simplesaurus tutor")
  check("each tutor is a fresh copy", vim.api.nvim_buf_get_name(0) ~= copy)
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
  local titled = { { id = "a/guide.md", title = "Codebase guide: DataMasque" }, { id = "b/one.md", title = "Same" }, { id = "c/two.md", title = "Same" } }
  eq("by title, when no file has that name", links.by_title("codebase guide: datamasque", "", titled), "a/guide.md")
  eq("by title, the one in this folder of two", links.by_title("Same", "c", titled), "c/two.md")
  eq("by title, two elsewhere", links.by_title("Same", "a", titled), nil)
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

  -- The diagram editor: with the cursor in a diagram, its source in one
  -- window and its drawing beside it, drawn again as the source changes.
  local diagram = require("simplesaurus.diagram")
  local kinds = diagram.kinds()
  check("the kinds, from the command", #kinds > 10 and kinds[1].kind == "flow" and kinds[1].example:find("->", 1, true) and kinds[1].syntax ~= "")
  eq("fenced blocks", vim.tbl_map(function(f) return { f.first, f.last, f.lang } end, diagram.fences({ "a", "```flow", "x", "```", "", "````text", "```", "````", "```tree" })), { { 2, 4, "flow" }, { 6, 8, "text" }, { 9, 9, "tree" } })
  local doc = vim.api.nvim_get_current_buf()
  local function floats()
    return vim.tbl_filter(function(w) return vim.api.nvim_win_get_config(w).relative ~= "" end, vim.api.nvim_list_wins())
  end
  local function drawing()
    for _, w in ipairs(floats()) do
      if vim.api.nvim_win_get_buf(w) ~= vim.api.nvim_get_current_buf() then
        return table.concat(vim.api.nvim_buf_get_lines(vim.api.nvim_win_get_buf(w), 0, -1, false), "\n")
      end
    end
    return ""
  end
  vim.fn.search("^```flow$", "w")
  vim.cmd("normal! j")
  vim.cmd("Simplesaurus diagram")
  check("the editor's source window", vim.api.nvim_buf_get_name(0):find("simplesaurus://diagram/flow", 1, true))
  eq("has the diagram's source", vim.api.nvim_buf_get_lines(0, 0, -1, false), { "A -> B", "B -> C" })
  eq("two windows over the document", #floats(), 2)
  wait("the drawing is beside it", function() return drawing():find("│ C │", 1, true) ~= nil end)
  vim.api.nvim_buf_set_lines(0, -1, -1, false, { "C -> Done and dusted at last" })
  vim.cmd("doautocmd TextChanged")
  wait("drawn again as the source changes", function() return drawing():find("│ Done and dusted at last │", 1, true) ~= nil end)
  vim.api.nvim_buf_set_lines(0, -1, -1, false, { "Done ->" })
  vim.cmd("doautocmd TextChanged")
  vim.wait(300)
  vim.api.nvim_buf_set_lines(0, -2, -1, false, {})
  vim.cmd("doautocmd TextChanged")
  vim.cmd("write")
  eq("saving goes back to the document", vim.api.nvim_get_current_buf(), doc)
  eq("and closes the editor", #floats(), 0)
  text = table.concat(vim.api.nvim_buf_get_lines(0, 0, -1, false), "\n")
  check("the diagram is changed where it was", text:find("│ Done and dusted at last │", 1, true) and text:find("\nC -> Done and dusted at last\n```", 1, true), text)
  eq("and is still the one diagram", select(2, text:gsub("```flow", "")), 1)
  check("the document had nothing unsaved, so the changed diagram is written with it", not vim.bo.modified and table.concat(vim.fn.readfile(vim.api.nvim_buf_get_name(0)), "\n"):find("Done and dusted at last", 1, true))

  -- q leaves the document as it was.
  local before = text
  vim.fn.search("^```flow$", "w")
  vim.cmd("Simplesaurus diagram")
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { "X -> Y" })
  vim.api.nvim_feedkeys("q", "x", false)
  eq("q closes the editor", #floats(), 0)
  eq("with the document unchanged", table.concat(vim.api.nvim_buf_get_lines(doc, 0, -1, false), "\n"), before)

  -- Outside a diagram: a new one at the cursor's line, started from the
  -- kind's example.
  vim.api.nvim_win_set_cursor(0, { 1, 0 })
  vim.cmd("Simplesaurus diagram tree")
  check("a new diagram starts from the example", #vim.api.nvim_buf_get_lines(0, 0, -1, false) > 1)
  vim.api.nvim_buf_set_lines(0, 0, -1, false, { "root", "  leaf" })
  vim.cmd("write")
  eq("it goes under the cursor's line, with an empty line between", vim.api.nvim_buf_get_lines(doc, 0, 3, false), { "# The plan", "", "```tree" })
  check("drawn", table.concat(vim.api.nvim_buf_get_lines(doc, 0, -1, false), "\n"):find("└── leaf", 1, true))
  eq("the kinds complete", vim.fn.getcompletion("Simplesaurus diagram tr", "cmdline"), { "tree", "treemap" })

  -- A diagram wider than the window isn't wrapped while the cursor is in it.
  vim.wo.wrap = true
  local columns = vim.o.columns
  vim.o.columns = 12
  vim.fn.search("^```flow$", "w")
  vim.cmd("doautocmd CursorMoved")
  eq("in a wide diagram: not wrapped", vim.wo.wrap, false)
  vim.api.nvim_win_set_cursor(0, { 1, 0 })
  vim.cmd("doautocmd CursorMoved")
  eq("out of it: wrapped again", vim.wo.wrap, true)
  vim.o.columns = columns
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

  -- Code in a fenced block is coloured by the editor's own syntax for its
  -- language: the languages in use are added to what Markdown's syntax includes.
  vim.cmd("syntax enable")
  vim.g.markdown_fenced_languages = { "vim" }
  -- (otter.nvim, if installed, is asked to serve the blocks' languages:
  -- here a stand-in that notes what it was asked.)
  local served = {}
  package.loaded.otter = { activate = function(languages) served[#served + 1] = languages end }
  vim.cmd.edit(vim.fs.dirname(lib) .. "/code.md")
  local function group(pattern)
    local l = vim.fn.search(pattern, "w")
    local c = vim.fn.col(".")
    return vim.fn.synIDattr(vim.fn.synID(l, c, true), "name")
  end
  wait("the languages in use are added", function() return vim.deep_equal(vim.g.markdown_fenced_languages, { "vim", "lua", "py=python", "rust" }) end)
  eq("the blocks' languages, as filetypes, without the diagrams", require("simplesaurus.buffer").code_languages(0), { "lua", "nosuchlanguage", "python", "rust" })
  wait("language servers are asked for in the code blocks, once, but not for Rust", function() return vim.deep_equal(served, { { "lua", "nosuchlanguage", "python" } }) end)
  vim.cmd("doautocmd BufWritePost")
  eq("and not again on a save", #served, 1)
  package.loaded.otter = nil
  check("a Lua block is coloured as Lua", group("local function"):match("^lua"), group("local function"))
  check("a py block as Python", group("def hello"):match("^python"), group("def hello"))
  check("a diagram is not code", not group("not code"):match("^flow"))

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

  -- A comment on a line: asked for when no words follow the command.
  local alpha = vim.fn.search("^alpha beta$", "w")
  answers = { "Say which comes first" }
  vim.cmd(("%d,%dSimplesaurus comment"):format(alpha, alpha))
  wait("a comment on the line, its words asked for", function()
    local f = io.open(lib .. "/Sub/notes.md")
    local all = f:read("*a")
    f:close()
    return all:find("Say which comes first", 1, true) ~= nil
  end)
  vim.cmd("silent! checktime")

  -- Whole lines selected (V) start at their list item's marker, which a
  -- suggestion can't change: the words after it are what is suggested on.
  local list = vim.fs.dirname(outside) .. "/list.md"
  vim.fn.writefile({ "# List", "", " - [ ] item 1", " - [ ] Item 2", " - [ ] Item 3" }, list)
  vim.cmd.edit(list)
  vim.cmd("3")
  vim.cmd("normal! Vjj\27")
  vim.cmd("3,5Simplesaurus suggest")
  wait("a suggestion on whole list lines is on their words", function()
    return table.concat(vim.fn.readfile(list), "\n"):find("delete “item 1", 1, true) ~= nil
  end)
  vim.cmd("normal! 0w")
  vim.cmd("normal! v$\27")
  eq("words chosen mid-line are taken as they are", { require("simplesaurus.commands")._words(" - [ ] x", true), require("simplesaurus.commands")._words("2024. Then", false), require("simplesaurus.commands")._words("## Heading", true), require("simplesaurus.commands")._words("> > - quoted item", true) }, { "x", "2024. Then", "Heading", "quoted item" })

  -- Suggesting mode: edits become suggested edits.
  local sg = require("simplesaurus.suggesting")
  local base = { "# T", "", "The cache is fast. The cache is cheap.", "", " - [ ] item 1", " - [ ] Item 2", "", "End here." }
  local function changed(edit)
    local new = vim.deepcopy(base)
    edit(new)
    return sg.changes(base, new)
  end
  eq("a word changed is a replacement", changed(function(n) n[3] = "The cache is quick. The cache is cheap." end), { { kind = "replace", old = "fast.", new = "quick." } })
  eq("with the words around it when its own are in the document twice", changed(function(n) n[3] = "The cache is fast. A cache is cheap." end), { { kind = "replace", old = "fast. The", new = "fast. A" } })
  eq("words typed in are a replacement of the words they go between", changed(function(n) n[3] = "The cache is very fast. The cache is cheap." end), { { kind = "replace", old = "is fast.", new = "is very fast." } })
  eq("a bullet point taken out is a deletion of its words", changed(function(n) table.remove(n, 6) end), { { kind = "delete", old = "Item 2" } })
  check("a new line can't be a suggestion", (changed(function(n) table.insert(n, 7, " - [ ] item 3") end)[1] or {}).error ~= nil)
  check("nor a change to a list marker", (changed(function(n) n[5] = " - [x] item 1" end)[1] or {}).error ~= nil)
  eq("review quotes changed are left as they are", changed(function(n) table.insert(n, 8, "> **Note on “End”:** hi"); table.insert(n, 9, "") end), {})

  local draft = vim.fs.dirname(outside) .. "/draft.md"
  vim.fn.writefile({ "# Draft", "", "The cache is fast and cheap.", "", " - [ ] item 1", " - [ ] Item 2" }, draft)
  vim.cmd.edit(draft)
  sg.toggle()
  check("suggesting is on", vim.b.simplesaurus_suggesting == true)
  vim.api.nvim_buf_set_lines(0, 2, 3, false, { "The cache is fast and free." })
  vim.api.nvim_buf_set_lines(0, 5, 6, false, {})
  vim.api.nvim_exec_autocmds("TextChanged", { buffer = 0 })
  wait("the edits become suggestions, and the text stays as it was", function()
    local all = table.concat(vim.fn.readfile(draft), "\n")
    return all:find("“cheap” → “free”", 1, true) ~= nil and all:find("delete “Item 2”", 1, true) ~= nil and all:find("fast and cheap.", 1, true) ~= nil and all:find(" - [ ] Item 2", 1, true) ~= nil
  end)
  wait("the buffer has them", function() return vim.fn.search("Suggested edit", "nw") > 0 end)
  sg.toggle()
  check("and off again", not sg.on())
  vim.cmd.edit(lib .. "/Sub/notes.md")

  -- Notes and suggestions are marked as what they are, and so are the
  -- words they are about.
  local review = require("simplesaurus.review")
  eq("a note's line", review.parse("> **Note on “40k req/s”:** Source?"), { kind = "note", on = "40k req/s", text = "Source?" })
  eq("a replacement", review.parse("> **Suggested edit:** “fast” → “quick”"), { kind = "replace", on = "fast", with = "quick" })
  eq("a deletion", review.parse("> **Suggested edit:** delete “ very”"), { kind = "delete", on = " very" })
  eq("an insertion", review.parse("> **Suggested edit:** after “Redis” add “ 7”"), { kind = "insert", on = "Redis", with = " 7" })
  eq("an ordinary quote", review.parse("> Somebody said this."), nil)
  -- A note on code: its words are found in the block above, past the
  -- block's own empty lines.
  eq("a note on words in a code block finds them", review.items({ "```rust", "struct SiteFetcher {", "", "    url: String,", "}", "```", "", "> **Note on “url: String”:** A Url type?" })[1].at, { 4, 4, 15 })
  eq("a replacement's own part: what the two share at each end is left out", { review.shared("fast and cheap", "fast, but costs more") }, { 4, 0 })
  eq("shared at the end too", { review.shared("the old way", "the new way") }, { 4, 4 })
  eq("never part of a character", { review.shared("café", "cafè") }, { 3, 0 })
  local long = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_buf_set_lines(long, 0, -1, false, { ("Redis is fast and cheap, " .. ("and so on "):rep(6)), "", "> **Suggested edit:** “fast and cheap” → “fast, but costs more at scale”" })
  review.render(long)
  eq("only the part that differs is marked (its new words are said beside the line, not put in it), and with no room beside the line what it says goes under it", vim.tbl_map(function(m) return { m[1], m[2], m[3] } end, review.marks(long)), {
    { 1, 0, "under:   ◂ suggestion 1: “fast and cheap” → “fast, but costs more at scale”" },
    { 1, 13, "SimplesaurusDelete" },
    { 3, 0, "SimplesaurusSuggestion" },
  })
  local commands = require("simplesaurus.commands")
  eq("settling an item says so in one line", commands.settled("accept", "2", "1  note on “4”: Measured where?\n2  note on “x”: y"), "Accepted suggestion 2: 2 left (:Sps review lists them)")
  eq("and when it was the last", commands.settled("resolve", "1", "No notes or suggestions left in a.md."), "Resolved note 1: none left")
  local scratch = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_buf_set_lines(scratch, 0, -1, false, { "Redis is fast and cheap.", "", "> **Note on “cheap”:** Is it?", "", "> **Suggested edit:** “fast” → “quick”", "", "> **Suggested edit:** after “Redis” add “ 7”" })
  review.render(scratch)
  eq("the words are marked in the paragraph, and each quote is coloured", vim.tbl_map(function(m) return { m[1], m[2], m[3] } end, review.marks(scratch)), {
    { 1, 0, "  ◂ note 1: Is it?" },
    { 1, 0, "  ◂ suggestion 2: “fast” → “quick”" },
    -- (The third has no room left beside the line: it goes under it.)
    { 1, 0, "under:   ◂ suggestion 3: add “ 7”" },
    { 1, 9, "SimplesaurusDelete" },
    { 1, 18, "SimplesaurusNoted" },
    { 3, 0, "SimplesaurusNote" },
    { 5, 0, "SimplesaurusSuggestion" },
    { 7, 0, "SimplesaurusSuggestion" },
  })
  check("and ends with its number and the command that settles it", vim.inspect(vim.api.nvim_buf_get_extmarks(scratch, -1, { 4, 0 }, { 4, -1 }, { details = true })):find("suggestion 2  :Sps accept 2 | reject 2", 1, true))
  -- With render-markdown.nvim: its handler (simplesaurus.render) gives the
  -- same marks to it to draw, and review.lua then draws none of its own.
  local render = require("simplesaurus.render")
  local handed = render.handler.parse({ buf = scratch, last = true })
  check("render-markdown is given the review marks, the decorations hidden on the cursor's line",
    #vim.tbl_filter(function(m) return m.conceal == true end, handed) > 0 and #vim.tbl_filter(function(m) return m.opts.hl_group == "SimplesaurusDelete" and m.conceal == false end, handed) == 1,
    vim.inspect(handed))
  check("with an icon at each quote", #vim.tbl_filter(function(m) return m.opts.virt_text_pos == "inline" and m.start_col == 2 end, handed) == 3, vim.inspect(handed))
  eq("and review.lua's own marks give way", review.marks(scratch), {})
  review.render(scratch)
  eq("for good, while render-markdown draws the buffer", review.marks(scratch), {})
  eq("a handler call for a tree that isn't the last adds nothing", render.handler.parse({ buf = scratch, last = false }), {})
  local cited = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_buf_set_lines(cited, 0, -1, false, { "A claim[^b-key] and another[^a-key].", "", "```flow", "drawing", "── source ──", "A -> B", "```", "", "[^b-key]: First.", "[^a-key]: Second." })
  vim.api.nvim_set_current_buf(cited)
  local marks = render.handler.parse({ buf = cited, last = true })
  eq("a citation shows its number in the references", { render.footnote({ text = "b-key" }), render.footnote({ text = "a-key" }), render.footnote({ text = "nowhere" }) }, { "1", "2", "nowhere" })
  local kinds = require("simplesaurus.diagram").kinds()
  if #kinds > 0 then
    check("a diagram's block is named for its kind", vim.tbl_contains(vim.tbl_map(function(m) return m.opts.virt_text and m.opts.virt_text[1][1] or "" end, marks), "\u{f0e8} Flowchart  ·  :Sps diagram to change it "), vim.inspect(marks))
    check("and its source is quieter than its drawing", #vim.tbl_filter(function(m) return m.opts.hl_group == "SimplesaurusDiagramSource" and m.start_row == 4 and m.opts.end_row == 6 end, marks) == 1, vim.inspect(marks))
  end
  vim.cmd("buffer #")

  vim.cmd("doautocmd FileChangedShellPost")
  check("the comment just made is marked in its document", vim.tbl_contains(vim.tbl_map(function(m) return m[3] end, review.marks(0)), "SimplesaurusNoted"), vim.inspect(review.marks(0)))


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
