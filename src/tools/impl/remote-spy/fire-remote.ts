import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { describeResponse, sendAndWait, threadIdentityPreamble } from "../../factory.js";
import { maxOutputCharsSchema, threadContextSchema } from "../../schemas.js";

function toLuauLiteral(value: unknown, depth = 0): string {
    if (depth > 6) return "nil";
    if (value === null || value === undefined) return "nil";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") return Number.isFinite(value) ? String(value) : "0";
    if (typeof value === "string") return JSON.stringify(value);
    if (Array.isArray(value)) {
        return `{ ${value.map((v) => toLuauLiteral(v, depth + 1)).join(", ")} }`;
    }
    if (typeof value === "object") {
        const entries = Object.entries(value as Record<string, unknown>).map(
            ([k, v]) => `[${JSON.stringify(k)}] = ${toLuauLiteral(v, depth + 1)}`,
        );
        return `{ ${entries.join(", ")} }`;
    }
    return "nil";
}

export default function register(server: McpServer): void {
    server.registerTool("fire-remote", {
        title: "Fire or invoke a RemoteEvent/RemoteFunction with optional state diff",
        description:
            "Resolve a RemoteEvent, UnreliableRemoteEvent, or RemoteFunction by path or name, validate its class, fire or invoke it with JSON or Luau arguments, capture InvokeServer return values, " +
            "and optionally observe before/after player state deltas (leaderstats, attributes, backpack, console errors) for `observeSeconds` so you immediately confirm whether the call worked. " +
            "Use dryRun=true to confirm target resolution without firing. Always confirm payloads with map-remotes or remote-spy first.",
        inputSchema: z.object({
            remotePath: z
                .string()
                .optional()
                .describe("Full Luau path to the remote, e.g. 'game.ReplicatedStorage.Remotes.CollectCoin'."),
            remoteName: z
                .string()
                .optional()
                .describe("Remote name to search under ReplicatedStorage/Workspace/Players (alternative to remotePath)."),
            args: z
                .array(z.unknown())
                .optional()
                .describe("JSON arguments array to pass to FireServer/InvokeServer (e.g. ['Coin1', 5, true])."),
            luauArgs: z
                .string()
                .optional()
                .describe("Raw Luau argument list expression (e.g. 'workspace.Coins.Coin1, Vector3.new(0, 5, 0)'). Takes precedence over args when passing Instances/Vector3/CFrame."),
            dryRun: z
                .boolean()
                .optional()
                .default(false)
                .describe("When true, resolve and verify the remote without firing or invoking it."),
            observeSeconds: z
                .number()
                .min(0)
                .max(10)
                .optional()
                .default(0)
                .describe("Optional seconds (0-10) to wait after firing and report leaderstat/attribute/backpack/console deltas."),
            threadContext: threadContextSchema,
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async ({ remotePath, remoteName, args, luauArgs, dryRun, observeSeconds, threadContext, maxOutputChars }) => {
        if (!remotePath && !remoteName) {
            return {
                content: [{ type: "text" as const, text: "Error: provide either remotePath or remoteName." }],
                isError: true,
            };
        }
        const safeObserve = Math.min(10, Math.max(0, Number.isFinite(observeSeconds) ? observeSeconds : 0));
        const argPackExpr = luauArgs && luauArgs.trim()
            ? `table.pack(${luauArgs.trim()})`
            : `table.pack(${(args ?? []).map((a) => toLuauLiteral(a)).join(", ")})`;

        const code = `
local Players = game:GetService("Players")
local LogService = game:GetService("LogService")
local remotePath = ${remotePath ? JSON.stringify(remotePath) : "nil"}
local remoteName = ${remoteName ? JSON.stringify(remoteName) : "nil"}

local target = nil
if remotePath then
    local fn, err = loadstring("return " .. remotePath)
    if not fn then return { error = "Invalid remotePath: " .. tostring(err) } end
    local ok, inst = pcall(fn)
    if ok and typeof(inst) == "Instance" then target = inst end
elseif remoteName then
    for _, svc in ipairs({ game:GetService("ReplicatedStorage"), game:GetService("Workspace"), Players }) do
        local ok, found = pcall(function() return svc:FindFirstChild(remoteName, true) end)
        if ok and found and (found:IsA("RemoteEvent") or found:IsA("RemoteFunction") or found:IsA("UnreliableRemoteEvent")) then
            target = found
            break
        end
    end
end

if not target then
    return { error = "Remote not found: " .. tostring(remotePath or remoteName) }
end
if not (target:IsA("RemoteEvent") or target:IsA("RemoteFunction") or target:IsA("UnreliableRemoteEvent")) then
    return { error = "Target is a " .. target.ClassName .. ", not a RemoteEvent/RemoteFunction." }
end

local argPack = ${argPackExpr}

if ${dryRun ? "true" : "false"} then
    return {
        dryRun = true,
        path = target:GetFullName(),
        className = target.ClassName,
        argCount = argPack.n,
    }
end

local function snapshotPlayer()
    local lp = Players.LocalPlayer
    local snap = { leaderstats = {}, attributes = {}, backpack = {}, logCount = #LogService:GetLogHistory() }
    if not lp then return snap end
    local ls = lp:FindFirstChild("leaderstats")
    if ls then
        for _, v in ipairs(ls:GetChildren()) do
            if v:IsA("ValueBase") then snap.leaderstats[v.Name] = tostring(v.Value) end
        end
    end
    local okA, attrs = pcall(function() return lp:GetAttributes() end)
    if okA and type(attrs) == "table" then
        for k, v in pairs(attrs) do snap.attributes[tostring(k)] = tostring(v) end
    end
    local bp = lp:FindFirstChild("Backpack")
    if bp then
        for _, item in ipairs(bp:GetChildren()) do table.insert(snap.backpack, item.Name) end
    end
    return snap
end

local before = ${safeObserve > 0 ? "snapshotPlayer()" : "nil"}
local t0 = os.clock()
local okCall, retOrErr
local methodUsed
if target:IsA("RemoteFunction") then
    methodUsed = "InvokeServer"
    okCall, retOrErr = pcall(function() return table.pack(target:InvokeServer(table.unpack(argPack, 1, argPack.n))) end)
else
    methodUsed = "FireServer"
    okCall, retOrErr = pcall(function() target:FireServer(table.unpack(argPack, 1, argPack.n)) end)
end
local elapsedMs = math.floor((os.clock() - t0) * 1000)

local result = {
    ok = okCall,
    path = target:GetFullName(),
    className = target.ClassName,
    method = methodUsed,
    argCount = argPack.n,
    elapsedMs = elapsedMs,
}
if not okCall then
    result.error = tostring(retOrErr)
elseif methodUsed == "InvokeServer" and type(retOrErr) == "table" then
    local retVals = {}
    for i = 1, math.min(retOrErr.n or #retOrErr, 10) do
        local v = retOrErr[i]
        retVals[i] = typeof(v) == "Instance" and ("[" .. v.ClassName .. ": " .. v:GetFullName() .. "]") or v
    end
    result.returnCount = retOrErr.n or #retOrErr
    result.returns = retVals
end

if ${safeObserve} > 0 and before then
    task.wait(${safeObserve})
    local after = snapshotPlayer()
    local deltas = { leaderstats = {}, attributes = {}, newLogs = {} }
    for k, v in pairs(after.leaderstats) do
        if before.leaderstats[k] ~= v then
            deltas.leaderstats[k] = { before = before.leaderstats[k], after = v }
        end
    end
    for k, v in pairs(after.attributes) do
        if before.attributes[k] ~= v then
            deltas.attributes[k] = { before = before.attributes[k], after = v }
        end
    end
    local logs = LogService:GetLogHistory()
    for i = before.logCount + 1, math.min(#logs, before.logCount + 10) do
        local entry = logs[i]
        if entry then
            table.insert(deltas.newLogs, "[" .. entry.messageType.Name .. "] " .. tostring(entry.message):sub(1, 200))
        end
    end
    result.observedSeconds = ${safeObserve}
    result.deltas = deltas
end

return result
`;
        const timeoutMs = Math.max(20_000, Math.round(safeObserve * 1000) + 15_000);
        return sendAndWait({
            type: "get-data-by-code",
            data: { source: `${threadIdentityPreamble(threadContext)}\n${code}` },
            timeoutMs,
            maxOutputChars,
            stampClient: true,
            failureMessage: (response) => "Failed to fire remote: " + describeResponse(response),
        });
    });
}
