-- Running the simplesaurus command. The plugin never reads or changes a
-- document's Simplesaurus parts itself: the command does that, with the
-- app's own code, so the two can't disagree.
local M = {}

local function config()
  return require("simplesaurus").config
end

local function command(args)
  local cmd = vim.list_extend({}, config().cmd)
  return vim.list_extend(cmd, args)
end

function M.installed()
  return vim.fn.executable(config().cmd[1]) == 1
end

local function missing()
  return {
    code = 127,
    stdout = "",
    stderr = "the “" .. config().cmd[1] .. "” command isn't installed (in Simplesaurus: Settings → Agents → Connect), or set cmd in require('simplesaurus').setup()",
  }
end

--- Runs the command and waits. Returns { code, stdout, stderr }.
function M.sync(args, stdin)
  if not M.installed() then
    return missing()
  end
  return vim.system(command(args), { text = true, stdin = stdin }):wait()
end

--- Runs the command without blocking the editor; `done` gets
--- { code, stdout, stderr }.
function M.run(args, stdin, done)
  if not M.installed() then
    return done(missing())
  end
  vim.system(command(args), { text = true, stdin = stdin }, vim.schedule_wrap(done))
end

function M.trimmed(s)
  return (s or ""):gsub("%s+$", "")
end

function M.notify(msg, level)
  if msg and msg ~= "" then
    vim.notify(msg, level or vim.log.levels.INFO, { title = "Simplesaurus" })
  end
end

function M.error(msg)
  M.notify(msg, vim.log.levels.ERROR)
end

--- What a failed run said, shown as an error. Returns true if it failed.
function M.failed(r)
  if r.code == 0 then
    return false
  end
  local said = M.trimmed(r.stderr)
  said = said ~= "" and said or M.trimmed(r.stdout)
  -- The plugin updates with a plugin manager and the command with the app,
  -- so the plugin can be the newer of the two.
  if said:find("unknown command", 1, true) then
    said = said .. "\nThis plugin is newer than your simplesaurus command: update Simplesaurus (Settings → Updates)."
  end
  M.error(said)
  return true
end

local library
--- The library folder (links resolved), or nil when the command is missing.
function M.library()
  if library == nil then
    local r = M.sync({ "path" })
    local dir = r.code == 0 and M.trimmed(r.stdout) or ""
    library = dir ~= "" and (vim.uv.fs_realpath(dir) or dir) or false
  end
  return library or nil
end

--- The id of the document in a file: "Folder/name.md" in the library, the
--- file's whole path anywhere else. nil if the file isn't Markdown.
function M.doc_id(file)
  local lib = M.library()
  local name = file:lower()
  if not lib or file == "" or not (name:match("%.md$") or name:match("%.markdown$")) then
    return nil
  end
  local real = vim.uv.fs_realpath(file) or vim.fs.normalize(vim.fn.fnamemodify(file, ":p"))
  if real:sub(1, #lib + 1) ~= lib .. "/" then
    -- A Markdown file that isn't in the library is worked on where it is:
    -- its id is its whole path, as in the app and the command.
    return real
  end
  local id = real:sub(#lib + 2)
  -- Nothing hidden is a document (.trash, .simplesaurus).
  if id:match("^%.") or id:match("/%.") then
    return nil
  end
  return id
end

function M.file_of(id)
  return M.outside(id) and id or M.library() .. "/" .. id
end

--- Is this id a file that isn't in the library (a whole path)?
function M.outside(id)
  return id:sub(1, 1) == "/" or id:match("^%a:[/\\]") ~= nil
end

local docs, docs_at = nil, 0
--- Every document, as { id, title, modified }, newest first. Kept for a
--- few seconds, so completing a link doesn't run the command per key.
function M.docs()
  if docs and vim.uv.now() - docs_at < 5000 then
    return docs
  end
  local r = M.sync({ "list", "--json" })
  if M.failed(r) then
    return {}
  end
  docs, docs_at = vim.json.decode(r.stdout), vim.uv.now()
  return docs
end

--- After something moved, was made or was deleted.
function M.forget_docs()
  docs = nil
end

return M
