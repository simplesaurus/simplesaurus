-- Links between documents: following the one under the cursor, and
-- completing a name after "[[".
--
-- How a link finds its document is the app's rule, written in
-- cli/links.ts (`Ids`, `wikiTarget`, `markdownTarget`). `resolve` below
-- is the same rule; change them together.
local cli = require("simplesaurus.cli")
local M = {}

local function folder_of(id)
  return id:match("^(.*)/[^/]*$") or ""
end

local function stem_of(id)
  return (id:match("[^/]*$"):gsub("%.[mM][dD]$", ""))
end

--- `p` taken from `folder`, with "." and ".." resolved; nil if it leaves
--- the library.
local function join(folder, p)
  local parts = folder ~= "" and vim.split(folder, "/") or {}
  for _, part in ipairs(vim.split(p, "/")) do
    if part == ".." then
      if #parts == 0 then
        return nil
      end
      table.remove(parts)
    elseif part ~= "" and part ~= "." then
      parts[#parts + 1] = part
    end
  end
  return table.concat(parts, "/")
end

local function lookups(ids)
  local by_lower, by_stem = {}, {}
  for _, id in ipairs(ids) do
    by_lower[id:lower()] = id
    local s = stem_of(id):lower()
    by_stem[s] = by_stem[s] or {}
    table.insert(by_stem[s], id)
  end
  local L = {}
  -- By file name anywhere: the only one, else the only one in `folder`.
  function L.name(stem, folder)
    local all = by_stem[stem:lower()] or {}
    if #all == 1 then
      return all[1]
    end
    local here = vim.tbl_filter(function(id)
      return folder_of(id):lower() == folder:lower()
    end, all)
    return #here == 1 and here[1] or nil
  end
  -- By its path from the library's folder (without .md).
  function L.root(p)
    return by_lower[(p .. ".md"):lower()]
  end
  -- By the end of its path, when only one document ends so.
  function L.suffix(p)
    local tail, found = ("/" .. p .. ".md"):lower(), {}
    for lower, id in pairs(by_lower) do
      if lower:sub(-#tail) == tail then
        found[#found + 1] = id
      end
    end
    return #found == 1 and found[1] or nil
  end
  function L.relative(folder, p)
    local joined = join(folder, p)
    return joined and L.root(joined) or nil
  end
  return L
end

--- The id a link's target names, from a document in `folder`, among
--- `ids`. `wiki`: written as [[target]], not [text](target).
function M.resolve(target, folder, ids, wiki)
  local L = lookups(ids)
  local t = target:gsub("%.[mM][dD]$", "")
  if wiki then
    if not t:find("/", 1, true) then
      return L.name(t, folder)
    end
    if t:match("^%.%.?/") then
      return L.relative(folder, t)
    end
    return L.root(t) or L.suffix(t)
  end
  local rel = L.relative(folder, t)
  if rel then
    return rel
  end
  if not t:find("/", 1, true) then
    return L.name(t, folder)
  end
  return L.root(t)
end

--- The link around a column of a line (0-based), as
--- { wiki, target, heading } or { url }, or nil.
function M.link_at(line, col)
  local from = 1
  while true do
    local s, e, inner = line:find("!?%[%[([^%[%]]+)%]%]", from)
    if not s then
      break
    end
    if col + 1 >= s and col + 1 <= e then
      local target = inner:gsub("|.*$", "")
      local heading = target:match("#(.*)$")
      target = target:gsub("#.*$", "")
      return { wiki = true, target = target, heading = heading }
    end
    from = e + 1
  end
  from = 1
  while true do
    local s, e, dest = line:find("%[[^%]]*%]%(([^)%s]+)[^)]*%)", from)
    if not s then
      break
    end
    if col + 1 >= s and col + 1 <= e then
      dest = dest:gsub("^<", ""):gsub(">$", "")
      if dest:match("^%a[%w+.-]*:") then
        return { url = dest }
      end
      local heading = dest:match("#(.*)$")
      local path = dest:gsub("#.*$", ""):gsub("%%(%x%x)", function(h)
        return string.char(tonumber(h, 16))
      end)
      return { wiki = false, target = path, heading = heading }
    end
    from = e + 1
  end
  return nil
end

--- The key of the citation marker ("[^key]") around a column, or nil.
function M.citation_at(line, col)
  local from = 1
  while true do
    local s, e, key = line:find("%[%^([^%]%s]+)%]", from)
    if not s then
      return nil
    end
    if col + 1 >= s and col + 1 <= e then
      return key
    end
    from = e + 1
  end
end

--- The document a wikilink names by its title, when no file name answers
--- to it: a file's name is cut from its title, and the title is what a
--- person sees and writes ("[[Codebase guide: DataMasque]]"). The one
--- document so titled; of several, the one in this folder. As the app's
--- rule (links.rs `by_title`). `docs`: { id, title } each.
function M.by_title(target, folder, docs)
  local want = vim.trim(target):lower()
  local found = vim.tbl_filter(function(d)
    return (d.title or ""):lower() == want
  end, docs)
  if #found > 1 then
    found = vim.tbl_filter(function(d)
      return folder_of(d.id):lower() == folder:lower()
    end, found)
  end
  return #found == 1 and found[1].id or nil
end

--- The references a document has: { key, entry } for each "[^key]: …" line.
function M.references(lines)
  local out = {}
  for _, line in ipairs(lines) do
    local key, entry = line:match("^%[%^([^%]%s]+)%]:%s*(.*)$")
    if key then
      out[#out + 1] = { key = key, entry = entry }
    end
  end
  return out
end

local function go_to_heading(heading)
  if not heading or heading == "" or heading:sub(1, 1) == "^" then
    return
  end
  -- "Its heading" and "its-heading" both find "## Its heading".
  local want = heading:lower():gsub("[%s%-]+", " ")
  for i, line in ipairs(vim.api.nvim_buf_get_lines(0, 0, -1, false)) do
    local text = line:match("^#+%s+(.-)%s*$")
    if text and text:lower():gsub("[%s%-]+", " ") == want then
      vim.api.nvim_win_set_cursor(0, { i, 0 })
      return
    end
  end
end

--- The Markdown file in `dir` whose title (its first heading) is `title`,
--- letter case aside; nil when none or more than one has it.
function M.beside_titled(dir, title)
  local found
  for name, kind in vim.fs.dir(dir) do
    if kind == "file" and name:lower():match("%.md$") then
      local ok, lines = pcall(vim.fn.readfile, vim.fs.joinpath(dir, name), "", 40)
      for _, line in ipairs(ok and lines or {}) do
        local heading = line:match("^#%s+(.-)%s*$")
        if heading then
          if heading:lower() == title:lower() then
            if found then
              return nil
            end
            found = vim.fs.joinpath(dir, name)
          end
          break
        end
      end
    end
  end
  return found
end

--- Follows the link under the cursor. Returns false when there is none
--- (so gf can do what it usually does).
function M.follow()
  local key = M.citation_at(vim.api.nvim_get_current_line(), vim.api.nvim_win_get_cursor(0)[2])
  if key and require("simplesaurus.sources").open_cited() then
    return true
  end
  if key then
    -- Its source isn't on this computer: to its entry in the references; from the entry, to where it is cited.
    local entry = "^\\V[^" .. vim.fn.escape(key, "\\") .. "]:"
    local on_entry = vim.api.nvim_get_current_line():sub(1, #key + 4) == "[^" .. key .. "]:"
    local found = on_entry and vim.fn.search("\\V[^" .. vim.fn.escape(key, "\\") .. "]\\(:\\)\\@!", "ws") or vim.fn.search(entry, "ws")
    if found == 0 then
      cli.notify("No reference for [^" .. key .. "] in this document", vim.log.levels.WARN)
    end
    return true
  end
  local link = M.link_at(vim.api.nvim_get_current_line(), vim.api.nvim_win_get_cursor(0)[2])
  if not link then
    return false
  end
  if link.url then
    vim.ui.open(link.url)
    return true
  end
  -- [[fig:id]], [[tbl:id]] and the like point inside this document.
  if link.wiki and link.target:match("^%a+:") then
    cli.notify("“" .. link.target .. "” is a reference inside this document (:Simplesaurus refs lists them)")
    return true
  end
  if link.target == "" then
    go_to_heading(link.heading)
    return true
  end
  local here = vim.b.simplesaurus_doc or cli.doc_id(vim.api.nvim_buf_get_name(0))
  if not here then
    return false
  end
  if not link.wiki and not link.target:match("%.[mM][dD]$") then
    return false
  end
  local ids = vim.tbl_map(function(d)
    return d.id
  end, cli.docs())
  -- From a file that isn't in the library: the file the link names from
  -- its folder, then (for a [[name]]) the library's document of that name.
  local outside = cli.outside(here)
  if outside then
    local target = vim.uri_decode(link.target)
    local beside = vim.fs.normalize(vim.fs.dirname(here) .. "/" .. target .. ((link.wiki and not target:lower():match("%.md$")) and ".md" or ""))
    if vim.uv.fs_stat(beside) then
      vim.cmd.edit(vim.fn.fnameescape(beside))
      go_to_heading(link.heading)
      return true
    end
    if not link.wiki then
      return false
    end
    -- [[A title]]: a Markdown file beside this one with that title.
    local titled = M.beside_titled(vim.fs.dirname(here), target)
    if titled then
      vim.cmd.edit(vim.fn.fnameescape(titled))
      go_to_heading(link.heading)
      return true
    end
  end
  local folder = outside and "" or folder_of(here)
  local id = M.resolve(link.target, folder, ids, link.wiki) or (link.wiki and M.by_title(link.target, folder, cli.docs()))
  if not id then
    cli.notify("No document for “" .. link.target .. "” (or more than one has that name)", vim.log.levels.WARN)
    return true
  end
  vim.cmd.edit(vim.fn.fnameescape(cli.file_of(id)))
  go_to_heading(link.heading)
  return true
end

--- The completion the buffer had before ours, for anywhere but a link.
local function before(findstart, base)
  local fn = vim.b.simplesaurus_omnifunc_before
  if not fn or fn == "" then
    return findstart == 1 and -3 or {}
  end
  local ok, out = pcall(vim.fn.call, fn, { findstart, base })
  return ok and out or (findstart == 1 and -3 or {})
end

-- What is being completed: "link" after "[[", "cite" after "[^".
local completing = nil
--- Completes a document's name after "[[" (its file name when only one
--- document has it, its path from the library otherwise), and after "[^"
--- the key of a source already in the document's references.
function M.omnifunc(findstart, base)
  if findstart == 1 then
    local before_cursor = vim.api.nvim_get_current_line():sub(1, vim.api.nvim_win_get_cursor(0)[2])
    local link = before_cursor:match(".*()%[%[")
    local cite = before_cursor:match(".*()%[%^")
    completing = nil
    if link and not before_cursor:sub(link):find("]]", 1, true) then
      completing = "link"
      return link + 1
    end
    if cite and not before_cursor:sub(cite):find("]", 1, true) then
      completing = "cite"
      return cite + 1
    end
    return before(1, base)
  end
  if completing == "cite" then
    local out = {}
    for _, r in ipairs(M.references(vim.api.nvim_buf_get_lines(0, 0, -1, false))) do
      if r.key:lower():find(base:lower(), 1, true) or r.entry:lower():find(base:lower(), 1, true) then
        out[#out + 1] = { word = r.key, menu = r.entry:sub(1, 80), icase = 1 }
      end
    end
    return out
  end
  if completing ~= "link" then
    return before(0, base)
  end
  local docs = cli.docs()
  local count = {}
  for _, d in ipairs(docs) do
    local s = stem_of(d.id):lower()
    count[s] = (count[s] or 0) + 1
  end
  local want, out = base:lower(), {}
  for _, d in ipairs(docs) do
    local stem = stem_of(d.id)
    local word = count[stem:lower()] == 1 and stem or d.id:gsub("%.[mM][dD]$", "")
    if word:lower():find(want, 1, true) or d.title:lower():find(want, 1, true) then
      out[#out + 1] = { word = word, menu = d.title, icase = 1 }
    end
  end
  return out
end

return M
