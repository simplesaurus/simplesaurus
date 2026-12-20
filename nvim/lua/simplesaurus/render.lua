-- Simplesaurus's parts drawn by render-markdown.nvim, for those who use it.
--
-- render-markdown draws Markdown in the buffer: headings, lists, quotes,
-- code blocks. Told about this handler, it draws Simplesaurus's parts with
-- them, by the same rules: shown in normal mode, the decorations hidden on
-- the line the cursor is on, all of it off with :RenderMarkdown toggle.
--
--   require("render-markdown").setup({
--     custom_handlers = { markdown = require("simplesaurus.render").handler },
--     link = { footnote = { body = require("simplesaurus.render").footnote } },
--   })
--
-- What it draws:
-- - notes and suggested edits, as without render-markdown (review.lua), with
--   an icon at each quote;
-- - a diagram's block named for its kind, and its source (under
--   "── source ──") dimmed below the drawing;
-- - a citation as its number in the references ([^key] → ¹), not its key.
--
-- Without render-markdown, or without the handler in its setup, review.lua
-- draws notes and suggestions itself and the rest is left as it is.
local M = {}

-- The buffers render-markdown has asked this handler about: it draws the
-- review marks there, so review.lua doesn't.
local drawn = {}

function M.drawn_by_render_markdown(buf)
  return drawn[buf] == true
end

vim.api.nvim_set_hl(0, "SimplesaurusDiagramKind", { link = "RenderMarkdownCodeInfo", default = true })
vim.api.nvim_set_hl(0, "SimplesaurusDiagramSource", { link = "Comment", default = true })

-- The citations' numbers, by buffer: { key = n } in the order the
-- references list them ("[^key]: …" lines), as the app numbers them.
local numbers = {}

local function number_citations(buf, lines)
  local out, n = {}, 0
  for _, line in ipairs(lines) do
    local key = line:match("^%[%^([^%]]+)%]:")
    if key and not out[key] then
      n = n + 1
      out[key] = n
    end
  end
  numbers[buf] = out
end

--- For render-markdown's link.footnote.body: a citation's number in its
--- document's references, or its key when it has none.
function M.footnote(ctx)
  local own = numbers[vim.api.nvim_get_current_buf()] or {}
  local n = own[ctx.text]
  if not n then
    for _, nums in pairs(numbers) do
      n = n or nums[ctx.text]
    end
  end
  return n and tostring(n) or ctx.text
end

local function diagram_marks(buf, lines, add)
  local diagram = require("simplesaurus.diagram")
  for _, f in ipairs(diagram.fences(lines)) do
    local kind
    for _, k in ipairs(f.lang ~= "" and diagram.kinds() or {}) do
      if k.kind == f.lang then
        kind = k
      end
    end
    if kind then
      -- At the window's right: render-markdown paints the fence line the
      -- block's width, over anything just after the fence.
      add(f.first - 1, 0, {
        virt_text = { { "\u{f0e8} " .. kind.name .. "  ·  :Sps diagram to change it ", "SimplesaurusDiagramKind" } },
        virt_text_pos = "right_align",
      }, true)
      local source
      for l = f.first + 1, f.last - 1 do
        if not source and vim.trim(lines[l]) == "── source ──" then
          source = l
        end
      end
      if source then
        -- The source under the drawing, quieter than the drawing.
        add(source - 1, 0, { end_row = f.last - 1, end_col = 0, hl_group = "SimplesaurusDiagramSource", hl_eol = false, priority = 200 }, false)
      end
    end
  end
end

--- The marks for `buf` as render-markdown wants them.
function M.marks(buf)
  local lines = vim.api.nvim_buf_get_lines(buf, 0, -1, false)
  number_citations(buf, lines)
  local out = {}
  local function add(row, col, opts, decoration)
    out[#out + 1] = { conceal = decoration, start_row = row, start_col = col, opts = opts }
  end
  for _, m in ipairs(require("simplesaurus.review").compute(buf, true)) do
    add(m[1], m[2], m[3], m[4])
  end
  diagram_marks(buf, lines, add)
  return out
end

--- render-markdown's handler: its own Markdown drawing, and this with it.
M.handler = {
  extends = true,
  parse = function(ctx)
    -- A document is one Markdown tree, or several around code blocks and
    -- front matter: its marks go in once, with the last.
    if not ctx.last then
      return {}
    end
    local buf = ctx.buf
    if not drawn[buf] then
      drawn[buf] = true
      -- review.lua's own marks give way to these.
      vim.api.nvim_buf_clear_namespace(buf, require("simplesaurus.review").ns, 0, -1)
      vim.api.nvim_create_autocmd("BufWipeout", {
        buffer = buf,
        once = true,
        callback = function()
          drawn[buf], numbers[buf] = nil, nil
        end,
      })
    end
    local ok, marks = pcall(M.marks, buf)
    return ok and marks or {}
  end,
}

return M
