import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { describeResponse, sendAndWait, stripClientStamp, threadIdentityPreamble, toolTextResponse } from "../../factory.js";
import { maxOutputCharsSchema, threadContextSchema } from "../../schemas.js";
import { exportTextToPasteVoid } from "../../../shared/paste-void.js";

function luaQuote(value: string): string {
    return JSON.stringify(value);
}

function buildSpyRuntimeLuau(): string {
    return `
local genv = (type(getgenv) == "function" and getgenv()) or _G
local spy = genv.MCP_RemoteSpy
if type(spy) ~= "table" then
    spy = {
        active = false,
        installed = false,
        logs = {},
        startTime = os.clock(),
        nameFilter = nil,
        direction = "all",
        maxLogs = 300,
        conns = {},
    }
    genv.MCP_RemoteSpy = spy
end

local function serializeVal(v, depth)
    depth = depth or 0
    if depth > 4 then return "[max depth]" end
    local t = typeof and typeof(v) or type(v)
    if t == "nil" then return nil
    elseif t == "boolean" or t == "number" then return v
    elseif t == "string" then
        if #v > 240 then return v:sub(1, 240) .. "...(+" .. (#v - 240) .. " chars)" end
        return v
    elseif t == "Instance" then
        local ok, full = pcall(function() return v:GetFullName() end)
        return "[" .. tostring(v.ClassName) .. ": " .. (ok and full or tostring(v)) .. "]"
    elseif t == "Vector3" then
        return string.format("Vector3(%.2f, %.2f, %.2f)", v.X, v.Y, v.Z)
    elseif t == "CFrame" then
        local p = v.Position
        return string.format("CFrame(%.2f, %.2f, %.2f)", p.X, p.Y, p.Z)
    elseif t == "Color3" then
        return string.format("Color3(%d,%d,%d)", math.floor(v.R * 255), math.floor(v.G * 255), math.floor(v.B * 255))
    elseif t == "table" then
        local out = {}
        local count = 0
        for k, val in pairs(v) do
            count = count + 1
            if count > 24 then
                out["__truncated"] = true
                break
            end
            local key = (type(k) == "string" or type(k) == "number") and tostring(k) or ("[" .. tostring(k) .. "]")
            out[key] = serializeVal(val, depth + 1)
        end
        return out
    else
        return "[" .. t .. ": " .. tostring(v):sub(1, 120) .. "]"
    end
end

local function recordRemote(remote, method, dir, ...)
    if not spy.active then return end
    if spy.direction ~= "all" and spy.direction ~= dir then return end
    if #spy.logs >= spy.maxLogs then return end
    local okName, name = pcall(function() return remote.Name end)
    local okPath, fullPath = pcall(function() return remote:GetFullName() end)
    local okClass, cls = pcall(function() return remote.ClassName end)
    name = okName and tostring(name) or tostring(remote)
    fullPath = okPath and tostring(fullPath) or name
    cls = okClass and tostring(cls) or "Remote"
    if spy.nameFilter and spy.nameFilter ~= "" then
        local needle = spy.nameFilter:lower()
        if not name:lower():find(needle, 1, true) and not fullPath:lower():find(needle, 1, true) then
            return
        end
    end
    local n = select("#", ...)
    local rawArgs = { ... }
    local args = {}
    for i = 1, math.min(n, 16) do
        local sv = serializeVal(rawArgs[i], 0)
        args[i] = sv == nil and "[nil]" or sv
    end
    local callerPath = nil
    if dir == "outgoing" and type(getcallingscript) == "function" then
        local okCaller, caller = pcall(getcallingscript)
        if okCaller and typeof(caller) == "Instance" then
            local okCPath, cFull = pcall(function() return caller:GetFullName() end)
            callerPath = okCPath and cFull or caller.Name
        end
    end
    table.insert(spy.logs, {
        t = math.floor((os.clock() - spy.startTime) * 1000),
        direction = dir,
        method = method,
        className = cls,
        name = name,
        path = fullPath,
        caller = callerPath,
        argCount = n,
        args = args,
    })
end

local function disconnectIncoming()
    if type(spy.conns) == "table" then
        for _, conn in ipairs(spy.conns) do
            pcall(function() conn:Disconnect() end)
        end
    end
    spy.conns = {}
end

local function hookIncoming()
    disconnectIncoming()
    if spy.direction == "outgoing" then return end
    local attached = 0
    local roots = { game:GetService("ReplicatedStorage"), game:GetService("Workspace"), game:GetService("Players") }
    for _, root in ipairs(roots) do
        pcall(function()
            for _, inst in ipairs(root:GetDescendants()) do
                if attached >= 200 then break end
                if inst:IsA("RemoteEvent") or inst:IsA("UnreliableRemoteEvent") then
                    local ok, conn = pcall(function()
                        return inst.OnClientEvent:Connect(function(...)
                            recordRemote(inst, "OnClientEvent", "incoming", ...)
                        end)
                    end)
                    if ok and conn then
                        table.insert(spy.conns, conn)
                        attached = attached + 1
                    end
                end
            end
        end)
    end
end

local function ensureOutgoingHook()
    if spy.installed then return true, "already-installed" end
    local wrap = type(newcclosure) == "function" and newcclosure or function(fn) return fn end
    if type(hookmetamethod) == "function" then
        local oldNamecall
        local ok, err = pcall(function()
            oldNamecall = hookmetamethod(game, "__namecall", wrap(function(self, ...)
                if spy.active then
                    local method = type(getnamecallmethod) == "function" and getnamecallmethod() or ""
                    if method == "FireServer" or method == "InvokeServer" then
                        pcall(recordRemote, self, method, "outgoing", ...)
                    end
                end
                return oldNamecall(self, ...)
            end))
        end)
        if ok then
            spy.installed = true
            return true, "hookmetamethod"
        end
        return false, tostring(err)
    end
    if type(getrawmetatable) == "function" then
        local ok, mt = pcall(getrawmetatable, game)
        if ok and type(mt) == "table" and type(mt.__namecall) == "function" then
            local oldNamecall = mt.__namecall
            local okSet, err = pcall(function()
                if type(setreadonly) == "function" then pcall(setreadonly, mt, false) end
                mt.__namecall = wrap(function(self, ...)
                    if spy.active then
                        local method = type(getnamecallmethod) == "function" and getnamecallmethod() or ""
                        if method == "FireServer" or method == "InvokeServer" then
                            pcall(recordRemote, self, method, "outgoing", ...)
                        end
                    end
                    return oldNamecall(self, ...)
                end)
                if type(setreadonly) == "function" then pcall(setreadonly, mt, true) end
            end)
            if okSet then
                spy.installed = true
                return true, "getrawmetatable"
            end
            return false, tostring(err)
        end
    end
    return false, "Executor exposes neither hookmetamethod nor getrawmetatable"
end

local function buildOutput(limit, summaryOnly, filter, dirFilter)
    local filtered = {}
    local needle = (filter and filter ~= "") and filter:lower() or nil
    for _, entry in ipairs(spy.logs) do
        local okDir = (not dirFilter or dirFilter == "all" or entry.direction == dirFilter)
        local okName = (not needle or entry.name:lower():find(needle, 1, true) or entry.path:lower():find(needle, 1, true))
        if okDir and okName then
            table.insert(filtered, entry)
        end
    end
    if summaryOnly then
        local byKey = {}
        local ordered = {}
        for _, entry in ipairs(filtered) do
            local key = entry.direction .. "|" .. entry.method .. "|" .. entry.path
            local bucket = byKey[key]
            if not bucket then
                bucket = {
                    path = entry.path,
                    name = entry.name,
                    className = entry.className,
                    direction = entry.direction,
                    method = entry.method,
                    count = 0,
                    sampleArgs = entry.args,
                    sampleCaller = entry.caller,
                }
                byKey[key] = bucket
                table.insert(ordered, bucket)
            end
            bucket.count = bucket.count + 1
        end
        table.sort(ordered, function(a, b) return a.count > b.count end)
        local sliced = {}
        for i = 1, math.min(#ordered, limit) do sliced[i] = ordered[i] end
        return {
            active = spy.active,
            totalCaptured = #spy.logs,
            matched = #filtered,
            uniqueRemotes = #ordered,
            summary = sliced,
        }
    end
    local sliced = {}
    local startIdx = math.max(1, #filtered - limit + 1)
    for i = startIdx, #filtered do
        table.insert(sliced, filtered[i])
    end
    return {
        active = spy.active,
        totalCaptured = #spy.logs,
        matched = #filtered,
        returned = #sliced,
        calls = sliced,
    }
end
`;
}

export default function register(server: McpServer): void {
    server.registerTool("remote-spy", {
        title: "Read-only remote diagnostics (inline & background capture)",
        description:
            "Read-only remote spy that captures outgoing (FireServer/InvokeServer) and incoming (OnClientEvent) remote traffic without blocking or modifying calls. " +
            "Operations: 'capture' (default: captures for `duration` seconds and returns full paths, methods, callers, and args inline in ONE call), " +
            "'start' (begin non-blocking background capture), 'read' (inspect captured calls so far), 'stop' (pause capture safely without clobbering hooks), 'clear' (reset log buffer). " +
            "Use summaryOnly=true to group noisy heartbeat remotes by path with hit counts, or nameFilter to focus on specific remotes.",
        inputSchema: z.object({
            operation: z
                .enum(["capture", "start", "read", "stop", "clear"])
                .optional()
                .default("capture")
                .describe("capture (default): wait `duration` seconds and return captured calls inline; start: start background capture; read: read buffered calls; stop: stop capturing; clear: empty buffer."),
            duration: z
                .number()
                .min(1)
                .max(30)
                .optional()
                .default(5)
                .describe("Seconds to capture when operation='capture' (1-30, default 5)."),
            direction: z
                .enum(["all", "outgoing", "incoming"])
                .optional()
                .default("all")
                .describe("Filter traffic direction: 'all' (default), 'outgoing' (FireServer/InvokeServer), or 'incoming' (OnClientEvent)."),
            nameFilter: z
                .string()
                .optional()
                .describe("Only capture/return remotes whose name or full path contains this substring (case-insensitive)."),
            summaryOnly: z
                .boolean()
                .optional()
                .default(false)
                .describe("When true, group calls by remote path + method with hit counts and one sample payload."),
            limit: z
                .number()
                .min(1)
                .max(200)
                .optional()
                .default(40)
                .describe("Max entries to return (1-200, default 40)."),
            exportToPasteVoid: z
                .boolean()
                .optional()
                .default(false)
                .describe("When true, also upload the captured remote output to paste-void and include the hosted URL."),
            threadContext: threadContextSchema,
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async ({ operation, duration, direction, nameFilter, summaryOnly, limit, exportToPasteVoid, threadContext, maxOutputChars }) => {
        const safeDuration = Math.min(30, Math.max(1, Number.isFinite(duration) ? duration : 5));
        const safeLimit = Math.min(200, Math.max(1, Math.floor(limit || 40)));
        const filterLua = nameFilter ? luaQuote(nameFilter) : "nil";
        const dirLua = luaQuote(direction);

        let actionCode = "";
        if (operation === "capture") {
            actionCode = `
local okHook, hookNote = true, "incoming-only"
if ${dirLua} ~= "incoming" then
    okHook, hookNote = ensureOutgoingHook()
end
spy.logs = {}
spy.startTime = os.clock()
spy.nameFilter = ${filterLua}
spy.direction = ${dirLua}
spy.active = true
hookIncoming()
task.wait(${safeDuration})
spy.active = false
disconnectIncoming()
local out = buildOutput(${safeLimit}, ${summaryOnly ? "true" : "false"}, ${filterLua}, ${dirLua})
out.hookMode = hookNote
out.outgoingHookOk = okHook
out.durationSeconds = ${safeDuration}
return out
`;
        } else if (operation === "start") {
            actionCode = `
local okHook, hookNote = true, "incoming-only"
if ${dirLua} ~= "incoming" then
    okHook, hookNote = ensureOutgoingHook()
end
spy.logs = {}
spy.startTime = os.clock()
spy.nameFilter = ${filterLua}
spy.direction = ${dirLua}
spy.active = true
hookIncoming()
return {
    status = "started",
    active = true,
    direction = spy.direction,
    nameFilter = spy.nameFilter,
    hookMode = hookNote,
    outgoingHookOk = okHook,
    incomingListeners = #spy.conns,
}
`;
        } else if (operation === "read") {
            actionCode = `
return buildOutput(${safeLimit}, ${summaryOnly ? "true" : "false"}, ${filterLua}, ${dirLua})
`;
        } else if (operation === "stop") {
            actionCode = `
spy.active = false
disconnectIncoming()
local out = buildOutput(${safeLimit}, ${summaryOnly ? "true" : "false"}, ${filterLua}, ${dirLua})
out.status = "stopped"
return out
`;
        } else {
            actionCode = `
spy.logs = {}
return { status = "cleared", active = spy.active, totalCaptured = 0 }
`;
        }

        const source = `${threadIdentityPreamble(threadContext)}\n${buildSpyRuntimeLuau()}\n${actionCode}`;
        const timeoutMs = operation === "capture"
            ? Math.max(20_000, Math.round(safeDuration * 1000) + 15_000)
            : 20_000;

        const res = await sendAndWait({
            type: "get-data-by-code",
            data: { source },
            timeoutMs,
            maxOutputChars,
            stampClient: true,
            truncationHint: "Rerun remote-spy with summaryOnly=true, nameFilter, or a lower limit.",
            failureMessage: (response) => "Failed to run remote-spy: " + describeResponse(response),
        });

        if (exportToPasteVoid && !res.isError) {
            const rawText = res.content.map((c) => c.text).join("\n");
            const clean = stripClientStamp(rawText);
            const upload = await exportTextToPasteVoid(clean, { language: "json", title: "remote-spy-capture" });
            if (upload.ok && upload.url) {
                return toolTextResponse(`Uploaded remote-spy output to paste-void: ${upload.url}\n\n${rawText}`, { maxOutputChars });
            }
        }
        return res;
    });
}
