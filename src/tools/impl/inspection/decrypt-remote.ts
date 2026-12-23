import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { describeResponse, sendAndWait, threadIdentityPreamble } from "../../factory.js";
import { maxOutputCharsSchema, threadContextSchema } from "../../schemas.js";

const inputSchema = z.object({
    operation: z
        .enum(["scan", "hook", "capture", "stop", "clear", "dump"])
        .describe(
            "scan: find encrypted remotes and candidate decryption functions in scripts (bounded); " +
            "hook: attach clean, reversible hooks to a specific remote for `duration` seconds; " +
            "capture: read captured data from previous hooks; " +
            "stop: deactivate all active decrypt-remote hooks and disconnect listeners; " +
            "clear: wipe stored capture buffer; " +
            "dump: list all remotes with obfuscation heuristics.",
        ),
    remoteName: z.string().describe("Exact remote name to hook (for operation='hook'). Use scan or dump first to discover candidates.").optional(),
    remotePath: z.string().describe("Instance path to the remote (e.g. game.ReplicatedStorage.Events.SomeRemote). Alternative to remoteName.").optional(),
    direction: z.enum(["Incoming", "Outgoing", "Both"]).describe("Direction to hook (default: Both)").optional().default("Both"),
    duration: z.number().min(1).max(60).describe("How long to capture remote calls in seconds (default: 10, max: 60). Only for hook operation.").optional().default(10),
    maxScripts: z.number().min(5).max(120).describe("Max client scripts to inspect during scan (default: 40, max: 120).").optional().default(40),
    threadContext: threadContextSchema,
    timeout: z.number().describe("Timeout in ms for the response (default: 30000, max: 120000)").optional().default(30_000),
    maxOutputChars: maxOutputCharsSchema,
});

function buildScanCode(maxScripts: number): string {
    const safeMax = Math.min(120, Math.max(5, Math.floor(maxScripts || 40)));
    return `
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Workspace = game:GetService("Workspace")
local Players = game:GetService("Players")

local results = {
  remotes = {},
  encryptedRemotes = {},
  decryptionFunctions = {},
  scriptsScanned = 0,
  summary = "",
}

local function isEncryptedName(name)
  if not name or #name == 0 then return false end
  if #name > 36 then return true end
  -- Allow normal human-readable names with spaces, hyphens, underscores
  if name:match("^[%w%s%-_%.]+$") and #name <= 28 then
    -- Still catch high-entropy hex / base64-like tokens
    if name:match("^%x+$") and #name >= 16 then return true end
    local hasUpper = name:match("[A-Z]")
    local hasLower = name:match("[a-z]")
    local hasDigit = name:match("[0-9]")
    if hasUpper and hasLower and hasDigit and not name:find(" ", 1, true) and #name >= 16 and not name:match("[aeiouAEIOU]") then
      return true
    end
    return false
  end
  if name:match("^[A-Za-z0-9+/=]+$") and #name >= 20 and name:sub(-1, -1) == "=" then return true end
  -- Non-ASCII or punctuation-heavy obfuscated names
  if name:match("[^%w%s%-_%.]") then return true end
  return false
end

local function scanInstance(root, depth)
  if depth > 7 or #results.remotes >= 250 then return end
  for _, child in ipairs(root:GetChildren()) do
    pcall(function()
      if child:IsA("RemoteEvent") or child:IsA("RemoteFunction") or child:IsA("UnreliableRemoteEvent") then
        local name = child.Name
        local info = {
          name = name,
          className = child.ClassName,
          path = child:GetFullName(),
          encrypted = isEncryptedName(name),
        }
        table.insert(results.remotes, info)
        if info.encrypted then
          table.insert(results.encryptedRemotes, info)
        end
      end
    end)
    scanInstance(child, depth + 1)
  end
end

for _, svc in ipairs({ ReplicatedStorage, Workspace, Players }) do
  pcall(scanInstance, svc, 0)
end

if type(getscripts) == "function" and type(decompile) == "function" then
  local keywords = { "decrypt", "encrypt", "decode", "encode", "cipher", "bit32.bxor", "base64", "hmac", "sha256" }
  local scripts = getscripts()
  local found = {}
  local limit = ${safeMax}
  for _, scr in ipairs(scripts) do
    if results.scriptsScanned >= limit or #results.decryptionFunctions >= 60 then break end
    pcall(function()
      if scr:IsDescendantOf(game:GetService("CoreGui")) then return end
      local src = decompile(scr)
      if type(src) ~= "string" or #src == 0 then return end
      results.scriptsScanned = results.scriptsScanned + 1
      local lowerSrc = src:lower()
      for _, kw in ipairs(keywords) do
        if lowerSrc:find(kw, 1, true) then
          local lineNum = 0
          for line in src:gmatch("[^\\r\\n]+") do
            lineNum = lineNum + 1
            if line:lower():find(kw, 1, true) then
              local key = scr:GetFullName() .. ":" .. kw
              if not found[key] then
                found[key] = true
                table.insert(results.decryptionFunctions, {
                  script = scr.Name,
                  path = scr:GetFullName(),
                  keyword = kw,
                  lineNumber = lineNum,
                  line = line:sub(1, 200),
                })
              end
              break
            end
          end
        end
      end
    end)
  end
end

results.summary = string.format(
  "Found %d remote(s) (%d look obfuscated/encrypted). Scanned %d script(s), found %d crypto pattern match(es).",
  #results.remotes, #results.encryptedRemotes, results.scriptsScanned, #results.decryptionFunctions
)

return results
`;
}

function hookCode(remoteName: string | undefined, remotePath: string | undefined, direction: string | undefined, duration: number): string {
    const dir = direction || "Both";
    const safeDuration = Math.min(Math.max(Number.isFinite(duration) ? duration : 10, 1), 60);
    return `
local duration = ${safeDuration}
local direction = "${dir}"
local remoteName = ${remoteName ? JSON.stringify(remoteName) : "nil"}
local remotePath = ${remotePath ? JSON.stringify(remotePath) : "nil"}

local function resolveTarget()
  if remotePath then
    local fn = loadstring("return " .. remotePath)
    if fn then
      local ok, inst = pcall(fn)
      if ok and typeof(inst) == "Instance" then return inst end
    end
  end
  if remoteName then
    for _, svc in ipairs({ game:GetService("ReplicatedStorage"), game:GetService("Workspace"), game:GetService("Players") }) do
      local ok, found = pcall(function() return svc:FindFirstChild(remoteName, true) end)
      if ok and found and (found:IsA("RemoteEvent") or found:IsA("RemoteFunction") or found:IsA("UnreliableRemoteEvent")) then
        return found
      end
    end
  end
  return nil
end

local target = resolveTarget()
if not target then
  return { error = "Could not find remote: " .. tostring(remotePath or remoteName) }
end

local genv = (type(getgenv) == "function" and getgenv()) or _G
genv.MCP_RemoteCaptures = genv.MCP_RemoteCaptures or {}
local state = genv.MCP_DecryptState
if type(state) ~= "table" then
  state = { active = false, target = nil, direction = "Both", installed = false, conns = {}, captures = {} }
  genv.MCP_DecryptState = state
end

-- Clean previous listeners before arming a new target
for _, c in ipairs(state.conns) do pcall(function() c:Disconnect() end) end
state.conns = {}

local hookPath = target:GetFullName()
local captures = {}
genv.MCP_RemoteCaptures[hookPath] = captures
state.target = target
state.direction = direction
state.captures = captures
state.active = true

local function safeEncodeArg(v, depth)
  depth = depth or 0
  if depth > 4 then return "[max depth]" end
  local t = typeof(v)
  if t == "nil" then return "[nil]"
  elseif t == "boolean" or t == "number" then return v
  elseif t == "string" then return #v > 240 and (v:sub(1, 240) .. "...") or v
  elseif t == "Instance" then
    local ok, full = pcall(function() return v:GetFullName() end)
    return "[" .. v.ClassName .. ": " .. (ok and full or tostring(v)) .. "]"
  elseif t == "table" then
    local out = {}
    local c = 0
    for k, val in pairs(v) do
      c = c + 1
      if c > 24 then out.__truncated = true break end
      out[tostring(k)] = safeEncodeArg(val, depth + 1)
    end
    return out
  else
    return "[" .. t .. ": " .. tostring(v):sub(1, 120) .. "]"
  end
end

local function captureCall(directionLabel, ...)
  if not state.active or #state.captures >= 150 then return end
  local n = select("#", ...)
  local raw = { ... }
  local safeArgs = {}
  for i = 1, math.min(n, 16) do
    safeArgs[i] = safeEncodeArg(raw[i], 0)
  end
  table.insert(state.captures, {
    direction = directionLabel,
    argCount = n,
    args = safeArgs,
    time = os.time(),
  })
end

if (target:IsA("RemoteEvent") or target:IsA("UnreliableRemoteEvent")) and (direction == "Incoming" or direction == "Both") then
  local ok, conn = pcall(function()
    return target.OnClientEvent:Connect(function(...)
      captureCall("Incoming", ...)
    end)
  end)
  if ok and conn then table.insert(state.conns, conn) end
end

local hookMethod = "none"
if direction == "Outgoing" or direction == "Both" then
  local wrap = type(newcclosure) == "function" and newcclosure or function(fn) return fn end
  if state.installed then
    hookMethod = "reused-namecall"
  elseif type(hookmetamethod) == "function" then
    local oldNamecall
    local ok = pcall(function()
      oldNamecall = hookmetamethod(game, "__namecall", wrap(function(self, ...)
        if state.active and self == state.target and (state.direction == "Outgoing" or state.direction == "Both") then
          local method = type(getnamecallmethod) == "function" and getnamecallmethod() or ""
          if method == "FireServer" or method == "InvokeServer" then
            pcall(captureCall, "Outgoing", ...)
          end
        end
        return oldNamecall(self, ...)
      end))
    end)
    if ok then
      state.installed = true
      hookMethod = "hookmetamethod"
    end
  elseif type(hookfunction) == "function" then
    local methodFn = target:IsA("RemoteFunction") and target.InvokeServer or target.FireServer
    if type(methodFn) == "function" then
      local origTrampoline
      local ok = pcall(function()
        origTrampoline = hookfunction(methodFn, wrap(function(self, ...)
          if state.active and self == state.target and (state.direction == "Outgoing" or state.direction == "Both") then
            pcall(captureCall, "Outgoing", ...)
          end
          return origTrampoline(self, ...)
        end))
      end)
      if ok then
        state.installed = true
        hookMethod = "hookfunction"
      end
    end
  end
end

task.wait(duration)
state.active = false
for _, c in ipairs(state.conns) do pcall(function() c:Disconnect() end) end
state.conns = {}

return {
  remoteName = target.Name,
  remotePath = hookPath,
  remoteClass = target.ClassName,
  hookMethod = hookMethod,
  durationSeconds = duration,
  captureCount = #captures,
  captures = captures,
}
`;
}

const CAPTURE_CODE = `
local genv = (type(getgenv) == "function" and getgenv()) or _G
local store = genv.MCP_RemoteCaptures
if type(store) ~= "table" then
  return { error = "No captures recorded yet. Run operation='hook' first." }
end
local total = 0
for _, list in pairs(store) do
  if type(list) == "table" then total = total + #list end
end
return { totalCaptures = total, remotes = store }
`;

const STOP_CODE = `
local genv = (type(getgenv) == "function" and getgenv()) or _G
local state = genv.MCP_DecryptState
if type(state) == "table" then
  state.active = false
  if type(state.conns) == "table" then
    for _, c in ipairs(state.conns) do pcall(function() c:Disconnect() end) end
    state.conns = {}
  end
end
return { status = "stopped" }
`;

const CLEAR_CODE = `
local genv = (type(getgenv) == "function" and getgenv()) or _G
genv.MCP_RemoteCaptures = {}
if type(genv.MCP_DecryptState) == "table" then
  genv.MCP_DecryptState.captures = {}
end
return { status = "cleared" }
`;

const DUMP_CODE = `
local results = { remotes = {}, total = 0 }

local function scan(root, depth)
  if depth > 8 or #results.remotes >= 300 then return end
  for _, child in ipairs(root:GetChildren()) do
    pcall(function()
      if child:IsA("RemoteEvent") or child:IsA("RemoteFunction") or child:IsA("UnreliableRemoteEvent") then
        local name = child.Name
        local hasVowels = name:match("[aeiouAEIOU]")
        local allAlpha = name:match("^%a+$")
        local hasDigit = name:match("[0-9]")
        local length = #name
        table.insert(results.remotes, {
          name = name,
          className = child.ClassName,
          path = child:GetFullName(),
          length = length,
          suspicious = (not hasVowels and length > 10) or (length > 36) or (hasDigit and not allAlpha and not name:find(" ", 1, true) and length > 16),
        })
      end
    end)
    scan(child, depth + 1)
  end
end

for _, svc in ipairs({ game:GetService("ReplicatedStorage"), game:GetService("Workspace"), game:GetService("Players") }) do
  pcall(scan, svc, 0)
end

results.total = #results.remotes
return results
`;

function register(server: McpServer): void {
    server.registerTool("decrypt-remote", {
        title: "Decrypt and analyze encrypted Roblox remotes",
        description:
            "Find, hook, and capture encrypted/obfuscated RemoteEvents and RemoteFunctions. " +
            "scan: discovers remotes and detects encryption/crypto patterns in scripts (bounded); " +
            "hook: installs reversible, idempotent hooks on a specific remote for `duration` seconds and cleans up listeners afterward; " +
            "capture: reads stored captures; stop: disarms hooks; clear: wipes stored captures; dump: lists all remotes with metadata.",
        inputSchema,
    }, async (input: z.infer<typeof inputSchema>) => {
        let code: string;
        switch (input.operation) {
            case "scan":
                code = buildScanCode(input.maxScripts);
                break;
            case "hook":
                if (!input.remoteName && !input.remotePath) {
                    return {
                        content: [{ type: "text", text: "Error: remoteName or remotePath is required for the hook operation. Use scan or dump first to discover remotes." }],
                        isError: true,
                    };
                }
                code = hookCode(input.remoteName, input.remotePath, input.direction, input.duration);
                break;
            case "capture":
                code = CAPTURE_CODE;
                break;
            case "stop":
                code = STOP_CODE;
                break;
            case "clear":
                code = CLEAR_CODE;
                break;
            case "dump":
                code = DUMP_CODE;
                break;
            default:
                return {
                    content: [{ type: "text", text: `Unknown operation: ${String(input.operation)}` }],
                    isError: true,
                };
        }
        const clampedTimeout = Math.min(Math.max(input.timeout, 1000), 120_000);
        const effectiveTimeout = input.operation === "hook"
            ? Math.min(Math.max(clampedTimeout, (input.duration ?? 10) * 1000 + 10_000), 120_000)
            : clampedTimeout;
        return sendAndWait({
            type: "get-data-by-code",
            data: { source: `${threadIdentityPreamble(input.threadContext)}\n${code}` },
            timeoutMs: effectiveTimeout,
            maxOutputChars: input.maxOutputChars,
            stampClient: true,
            truncationHint: "Narrow your scan with maxScripts, a specific remote name, or reduce the capture duration.",
            failureMessage: (response) => "Failed to decrypt remote: " + describeResponse(response),
        });
    });
}
export { register as default };
