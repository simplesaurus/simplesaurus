-- Sources: the texts a document cites, kept on this computer by the
-- command (`simplesaurus source add`), opened beside the document.
local cli = require("simplesaurus.cli")
local M = {}

--- Every source fetched on this computer, as { id, title, url }.
function M.list()
  local r = cli.sync({ "source", "list" })
  if cli.failed(r) then
    return {}
  end
  local out = {}
  for line in r.stdout:gmatch("[^\n]+") do
    local id, title, url = line:match("^([^\t]*)\t([^\t]*)\t([^\t]*)")
    if id then
      out[#out + 1] = { id = id, title = title, url = url }
    end
  end
  return out
end

--- The source a reference's entry is for: the one whose address the entry
--- gives. (The command's own rule, `citedKey` in cli/core.ts, also treats
--- two spellings of one address as the same; this finds the address as it
--- is written, which is how the command writes it.)
function M.of_entry(entry, sources)
  for _, s in ipairs(sources) do
    if s.url ~= "" and entry:find(s.url, 1, true) then
      return s
    end
  end
  return nil
end

--- Opens a source's text beside the document, a page at a time: ]] and
--- [[ turn the page.
function M.open(id, page)
  page = page or 1
  cli.run({ "source", "read", id, "--page", tostring(page) }, nil, function(r)
    if cli.failed(r) then
      return
    end
    local buf = require("simplesaurus.view").side("source/" .. id .. "/" .. page, r.stdout)
    local turn = function(by)
      return function()
        if page + by >= 1 then
          M.open(id, page + by)
        end
      end
    end
    vim.keymap.set("n", "]]", turn(1), { buffer = buf, desc = "Next page of the source" })
    vim.keymap.set("n", "[[", turn(-1), { buffer = buf, desc = "Previous page of the source" })
  end)
end

--- Opens the source cited under the cursor (on a [^key] marker, or on its
--- entry in the references). Returns false when the cursor isn't on a
--- citation, or its source isn't on this computer (said why).
function M.open_cited()
  local links = require("simplesaurus.links")
  local key = links.citation_at(vim.api.nvim_get_current_line(), vim.api.nvim_win_get_cursor(0)[2])
  if not key then
    return false
  end
  for _, ref in ipairs(links.references(vim.api.nvim_buf_get_lines(0, 0, -1, false))) do
    if ref.key == key then
      local source = M.of_entry(ref.entry, M.list())
      if source then
        M.open(source.id)
        return true
      end
    end
  end
  return false
end

return M
