-- The diagram editor: two windows over the document, the diagram's source
-- to type in on the left and its drawing on the right, drawn again as the
-- source changes. Saving (:w) puts the diagram in the document; q leaves
-- the document as it was. The simplesaurus command does the drawing.
local cli = require("simplesaurus.cli")
local M = {}

--- The kinds of diagram: { kind = "flow", name = "Flowchart", syntax = "…",
--- example = "…" } in the command's order, read from `diagram --help`.
local kinds
function M.kinds()
  if kinds then
    return kinds
  end
  local r = cli.sync({ "diagram", "--help" })
  if r.code ~= 0 then
    -- (Not asked again at every key: a command that can't say has no kinds.)
    kinds = {}
    return kinds
  end
  local out, k, in_example = {}, nil, false
  for _, line in ipairs(vim.split(r.stdout, "\n")) do
    local name, kind = line:match("^(%S.-) %((%l+)%)$")
    if kind then
      k = { kind = kind, name = name, syntax = "", example = {} }
      out[#out + 1] = k
      in_example = false
    elseif k and line:match("^  Example:") then
      in_example = true
    elseif k and in_example and line:match("^    ") then
      k.example[#k.example + 1] = line:sub(5)
    elseif k and not in_example and line:match("^  %S") then
      k.syntax = k.syntax .. (k.syntax == "" and "" or " ") .. vim.trim(line)
    end
  end
  for _, kind in ipairs(out) do
    kind.example = table.concat(kind.example, "\n")
  end
  kinds = out
  return kinds
end

local function kind_named(kind)
  for _, k in ipairs(M.kinds()) do
    if k.kind == kind then
      return k
    end
  end
end

--- Is this a fenced block's language a kind of diagram?
function M.is_kind(lang)
  return kind_named(lang) ~= nil
end

--- The fenced blocks in `lines`: { first, last, lang } with line numbers
--- from 1, the fence lines included. A block left open runs to the end.
function M.fences(lines)
  local out, open = {}, nil
  for i, line in ipairs(lines) do
    local ticks, lang = line:match("^%s*(```+)%s*([%w%-_]*)%s*$")
    if ticks and not open then
      open = { first = i, lang = lang, ticks = #ticks }
    elseif ticks and lang == "" and #ticks >= open.ticks then
      open.last = i
      out[#out + 1] = open
      open = nil
    end
  end
  if open then
    open.last = #lines
    out[#out + 1] = open
  end
  return out
end

--- The diagram's block the line is in (a fenced block of a diagram's
--- kind), or nil.
function M.block_at(lines, lnum)
  for _, f in ipairs(M.fences(lines)) do
    if lnum >= f.first and lnum <= f.last then
      return kind_named(f.lang) and f or nil
    end
  end
end

-- ------------------------------------------------------------ the editor

--- Where the two windows go: side by side, in the middle of the screen.
local function layout()
  local cols, rows = vim.o.columns, vim.o.lines - vim.o.cmdheight - 1
  -- (A small screen is used nearly whole; a large one keeps a margin.)
  local width = math.max(cols < 130 and cols - 4 or math.floor(cols * 0.9), 40)
  local height = math.max(rows < 45 and rows - 4 or math.floor(rows * 0.85), 6)
  local left = math.max(math.floor(width * 0.45), 24)
  local row, col = math.floor((rows - height) / 2), math.floor((cols - width) / 2)
  return {
    source = { relative = "editor", row = row, col = col, width = left - 2, height = height },
    drawing = { relative = "editor", row = row, col = col + left, width = width - left - 2, height = height },
  }
end

local function set_lines(buf, lines)
  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
  vim.bo[buf].modifiable = false
end

--- Open the editor. `o`: kind, source (text), and `done(markdown)`, called
--- with the diagram's Markdown block when it is saved.
function M.edit(o)
  local kind = kind_named(o.kind)
  local source_buf = vim.api.nvim_create_buf(false, true)
  local drawing_buf = vim.api.nvim_create_buf(false, true)
  local at = layout()
  local border = { style = "minimal", border = "rounded", title_pos = "center" }
  local drawing_win = vim.api.nvim_open_win(drawing_buf, false, vim.tbl_extend("force", border, at.drawing, { title = " " .. kind.name .. " " }))
  local source_win = vim.api.nvim_open_win(source_buf, true, vim.tbl_extend("force", border, at.source, {
    title = " Source ",
    footer = " :w save   q cancel   g? help ",
    footer_pos = "center",
  }))
  vim.wo[drawing_win].wrap = false
  vim.wo[source_win].wrap = false
  vim.wo[source_win].number = true
  vim.bo[drawing_buf].bufhidden = "wipe"
  vim.bo[drawing_buf].modifiable = false
  -- "acwrite": :w is ours to answer (it puts the diagram in the document).
  vim.bo[source_buf].buftype = "acwrite"
  vim.bo[source_buf].bufhidden = "wipe"
  vim.bo[source_buf].swapfile = false
  pcall(vim.api.nvim_buf_set_name, source_buf, "simplesaurus://diagram/" .. kind.kind)
  vim.api.nvim_buf_set_lines(source_buf, 0, -1, false, vim.split(o.source, "\n"))
  vim.bo[source_buf].modified = false

  local group = vim.api.nvim_create_augroup("simplesaurus_diagram_" .. source_buf, { clear = true })
  local closed, running, again = false, nil, false
  local function close()
    if closed then
      return
    end
    closed = true
    pcall(vim.api.nvim_del_augroup_by_id, group)
    for _, win in ipairs({ source_win, drawing_win }) do
      if vim.api.nvim_win_is_valid(win) then
        vim.api.nvim_win_close(win, true)
      end
    end
  end

  local function source()
    return table.concat(vim.api.nvim_buf_get_lines(source_buf, 0, -1, false), "\n") .. "\n"
  end

  -- The drawing follows the source: one drawing at a time, and once more
  -- after it if the source changed meanwhile.
  local function draw()
    if closed then
      return
    end
    if running then
      again = true
      return
    end
    local text = source()
    if vim.trim(text) == "" then
      return set_lines(drawing_buf, { "", "  Type the diagram's source on the left.", "", "  " .. kind.syntax })
    end
    running = true
    cli.run({ "diagram", kind.kind, "--art" }, text, function(r)
      running = nil
      if closed or not vim.api.nvim_buf_is_valid(drawing_buf) then
        return
      end
      -- A source that can't be drawn yet (half a line typed): say why, and
      -- keep the windows as they are.
      local said = cli.trimmed(r.code == 0 and r.stdout or r.stderr)
      set_lines(drawing_buf, vim.split(said, "\n"))
      vim.api.nvim_win_set_config(drawing_win, { title = " " .. kind.name .. (r.code == 0 and "" or " (not drawn yet)") .. " ", title_pos = "center" })
      if again then
        again = false
        draw()
      end
    end)
  end

  local function save()
    local r = cli.sync({ "diagram", kind.kind }, source())
    if cli.failed(r) then
      return
    end
    close()
    o.done(cli.trimmed(r.stdout))
    local warned = cli.trimmed(r.stderr)
    if warned ~= "" then
      cli.notify(warned, vim.log.levels.WARN)
    end
  end

  vim.api.nvim_create_autocmd({ "TextChanged", "TextChangedI" }, { group = group, buffer = source_buf, callback = draw })
  vim.api.nvim_create_autocmd("BufWriteCmd", { group = group, buffer = source_buf, callback = save })
  -- Either window closed (:q, another window chosen) closes the pair.
  vim.api.nvim_create_autocmd("WinClosed", {
    group = group,
    callback = function(ev)
      local win = tonumber(ev.match)
      if win == source_win or win == drawing_win then
        vim.schedule(close)
      end
    end,
  })
  -- Going to the drawing (to scroll a large one) and back is fine; going
  -- anywhere else closes the pair, as leaving any popup does.
  vim.api.nvim_create_autocmd("WinEnter", {
    group = group,
    callback = function()
      local win = vim.api.nvim_get_current_win()
      if win ~= source_win and win ~= drawing_win and vim.api.nvim_win_get_config(win).relative == "" then
        vim.schedule(close)
      end
    end,
  })
  vim.api.nvim_create_autocmd("VimResized", {
    group = group,
    callback = function()
      local now = layout()
      vim.api.nvim_win_set_config(source_win, now.source)
      vim.api.nvim_win_set_config(drawing_win, now.drawing)
    end,
  })
  local function map(key, what, desc)
    vim.keymap.set("n", key, what, { buffer = source_buf, nowait = true, desc = desc })
  end
  map("q", close, "Leave the document as it was")
  map("<Esc>", close, "Leave the document as it was")
  vim.keymap.set("n", "q", close, { buffer = drawing_buf, nowait = true, desc = "Leave the document as it was" })
  map("g?", function()
    cli.notify(kind.name .. ": " .. kind.syntax .. "\nExample:\n" .. kind.example)
  end, "How this kind of diagram is written")
  draw()
  return { source = source_buf, drawing = drawing_buf, close = close }
end

-- ------------------------------------------------------ in the document

local function pick_kind(then_)
  vim.ui.select(M.kinds(), {
    prompt = "Diagram",
    format_item = function(k)
      return k.name .. "  (" .. k.kind .. ")"
    end,
  }, function(k)
    if k then
      then_(k.kind)
    end
  end)
end

--- Change the document's lines with `change`, and write the file if it had
--- nothing unsaved before (as a comment is written at once). With changes
--- of the writer's own unsaved, theirs to write: it says so.
local function put(buf, change)
  local clean = not vim.bo[buf].modified and vim.bo[buf].buftype == "" and vim.api.nvim_buf_get_name(buf) ~= ""
  change()
  if clean then
    vim.api.nvim_buf_call(buf, function()
      vim.cmd("silent update")
    end)
  else
    cli.notify("The diagram is in the document, which has unsaved changes: :w saves it.")
  end
end

--- Change the diagram the cursor is in.
local function change(buf, block)
  local lines = vim.api.nvim_buf_get_lines(buf, block.first - 1, block.last, false)
  local r = cli.sync({ "diagram", "--source" }, table.concat(lines, "\n") .. "\n")
  if cli.failed(r) then
    return
  end
  -- (A simplesaurus from before it could say prints its help here.)
  local ok, found = pcall(vim.json.decode, r.stdout)
  if not ok or type(found) ~= "table" or not found.source then
    return cli.error("Your simplesaurus command can't give a diagram's source back yet: update Simplesaurus (Settings → Updates). New diagrams work as it is.")
  end
  local tick = vim.api.nvim_buf_get_changedtick(buf)
  return M.edit({
    kind = found.kind,
    source = found.source,
    done = function(markdown)
      if vim.api.nvim_buf_get_changedtick(buf) ~= tick then
        vim.fn.setreg('"', markdown .. "\n", "l")
        return cli.error("The document changed while the diagram was open, so it wasn't replaced. The new one is in the unnamed register: p pastes it.")
      end
      put(buf, function()
        vim.api.nvim_buf_set_lines(buf, block.first - 1, block.last, false, vim.split(markdown, "\n"))
      end)
    end,
  })
end

--- A new diagram at the cursor's line: in its place if the line is empty,
--- under it (with an empty line between) otherwise.
local function insert(buf, win, kind)
  local k = kind_named(kind)
  if not k then
    return cli.error("No diagram kind “" .. kind .. "”: " .. table.concat(vim.tbl_map(function(x)
      return x.kind
    end, M.kinds()), ", "))
  end
  local lnum = vim.api.nvim_win_get_cursor(win)[1]
  return M.edit({
    kind = kind,
    source = k.example,
    done = function(markdown)
      local new = vim.split(markdown, "\n")
      lnum = math.min(lnum, vim.api.nvim_buf_line_count(buf))
      local line = vim.api.nvim_buf_get_lines(buf, lnum - 1, lnum, false)[1] or ""
      local above = vim.api.nvim_buf_get_lines(buf, lnum - 2, lnum - 1, false)[1]
      local below = vim.api.nvim_buf_get_lines(buf, lnum, lnum + 1, false)[1]
      put(buf, function()
        if vim.trim(line) == "" then
          -- (A block has an empty line either side of it.)
          if above and vim.trim(above) ~= "" then
            table.insert(new, 1, "")
          end
          if below and vim.trim(below) ~= "" then
            new[#new + 1] = ""
          end
          vim.api.nvim_buf_set_lines(buf, lnum - 1, lnum, false, new)
        else
          table.insert(new, 1, "")
          if below and vim.trim(below) ~= "" then
            new[#new + 1] = ""
          end
          vim.api.nvim_buf_set_lines(buf, lnum, lnum, false, new)
        end
      end)
    end,
  })
end

--- :Simplesaurus diagram [kind], with no lines selected: the editor, for
--- the diagram the cursor is in, or for a new one at the cursor's line.
function M.open(kind)
  local buf, win = vim.api.nvim_get_current_buf(), vim.api.nvim_get_current_win()
  if not vim.bo[buf].modifiable then
    return cli.error("This buffer can't be changed")
  end
  local block = M.block_at(vim.api.nvim_buf_get_lines(buf, 0, -1, false), vim.api.nvim_win_get_cursor(win)[1])
  if block then
    return change(buf, block)
  end
  if kind then
    return insert(buf, win, kind)
  end
  pick_kind(function(k)
    insert(buf, win, k)
  end)
end

return M
