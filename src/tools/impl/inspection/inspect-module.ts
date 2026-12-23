import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { describeResponse, sendAndWait, threadIdentityPreamble } from "../../factory.js";
import { maxOutputCharsSchema, threadContextSchema } from "../../schemas.js";

export default function register(server: McpServer): void {
    server.registerTool("inspect-module", {
        title: "Inspect ModuleScript data tables, GC tables, or closures",
        description:
            "Inspect live Luau data inside a running Roblox game without writing ad-hoc probes. " +
            "Modes: 'require' (safely require() a ModuleScript by path and return a bounded snapshot of its exported table/keys, ideal for item/pet/shop/weapon/remote configs), " +
            "'search-gc' (scan getgc(true) for live tables containing all specified requiredKeys, ideal for finding client state or hidden remote tables), " +
            "'closure' (inspect upvalues and constants of functions belonging to a script via getgc + debug.getupvalues/debug.getconstants).",
        inputSchema: z.object({
            mode: z
                .enum(["require", "search-gc", "closure"])
                .default("require")
                .describe("require: require(module) and snapshot its return table; search-gc: find live GC tables matching requiredKeys; closure: inspect constants/upvalues for a script."),
            path: z
                .string()
                .optional()
                .describe("Instance path to the ModuleScript (for mode='require') or script name/path substring (for mode='closure')."),
            keyFilter: z
                .string()
                .optional()
                .describe("Optional case-insensitive substring filter on top-level keys (for mode='require') or function names (for mode='closure')."),
            requiredKeys: z
                .array(z.string())
                .optional()
                .describe("Key names that a GC table must contain (required for mode='search-gc', e.g. ['Coins', 'Gems'] or ['FireServer'])."),
            maxDepth: z
                .number()
                .min(1)
                .max(5)
                .optional()
                .default(2)
                .describe("Max table nesting depth to serialize (1-5, default 2)."),
            maxEntries: z
                .number()
                .min(1)
                .max(100)
                .optional()
                .default(30)
                .describe("Max keys/tables/functions to include (1-100, default 30)."),
            threadContext: threadContextSchema,
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async ({ mode, path, keyFilter, requiredKeys, maxDepth, maxEntries, threadContext, maxOutputChars }) => {
        if (mode === "require" && !path) {
            return { content: [{ type: "text" as const, text: "Error: 'path' is required for mode='require' (e.g. game.ReplicatedStorage.Modules.ShopData)." }], isError: true };
        }
        if (mode === "search-gc" && (!requiredKeys || requiredKeys.length === 0)) {
            return { content: [{ type: "text" as const, text: "Error: 'requiredKeys' (non-empty string array) is required for mode='search-gc'." }], isError: true };
        }
        if (mode === "closure" && !path) {
            return { content: [{ type: "text" as const, text: "Error: 'path' (script path or name substring) is required for mode='closure'." }], isError: true };
        }

        const safeDepth = Math.min(5, Math.max(1, Math.floor(maxDepth || 2)));
        const safeMax = Math.min(100, Math.max(1, Math.floor(maxEntries || 30)));
        const filterLua = keyFilter ? JSON.stringify(keyFilter.toLowerCase()) : "nil";
        const reqKeysLua = requiredKeys ? `{ ${requiredKeys.map((k) => JSON.stringify(k)).join(", ")} }` : "{}";

        const serializer = `
local function snapshot(v, depth, seen)
    depth = depth or 0
    seen = seen or {}
    local t = typeof(v)
    if t == "nil" or t == "boolean" or t == "number" then return v
    elseif t == "string" then return #v > 200 and (v:sub(1, 200) .. "...") or v
    elseif t == "Instance" then
        local ok, full = pcall(function() return v:GetFullName() end)
        return "[" .. v.ClassName .. ": " .. (ok and full or v.Name) .. "]"
    elseif t == "function" then
        local name = ""
        if debug and type(debug.info) == "function" then
            local ok, n = pcall(debug.info, v, "n")
            if ok and n and n ~= "" then name = ":" .. n end
        end
        return "[function" .. name .. "]"
    elseif t == "table" then
        if seen[v] then return "[cyclic table]" end
        if depth >= ${safeDepth} then
            local n = 0
            for _ in pairs(v) do n = n + 1 if n > 99 then break end end
            return "[table (" .. (n > 99 and "100+" or tostring(n)) .. " keys)]"
        end
        seen[v] = true
        local out = {}
        local count = 0
        for k, val in pairs(v) do
            count = count + 1
            if count > ${safeMax} then
                out["__truncated"] = true
                break
            end
            out[tostring(k)] = snapshot(val, depth + 1, seen)
        end
        seen[v] = nil
        return out
    else
        return "[" .. t .. ": " .. tostring(v):sub(1, 100) .. "]"
    end
end
`;

        let body = "";
        if (mode === "require") {
            body = `
local fn, err = loadstring("return " .. ${JSON.stringify(path!)})
if not fn then return { error = "Invalid module path: " .. tostring(err) } end
local okResolve, mod = pcall(fn)
if not okResolve or typeof(mod) ~= "Instance" or not mod:IsA("ModuleScript") then
    return { error = "Path did not resolve to a ModuleScript: " .. tostring(mod) }
end
local okReq, exported = pcall(require, mod)
if not okReq then
    return { error = "require() failed: " .. tostring(exported), path = mod:GetFullName() }
end
local filter = ${filterLua}
if type(exported) == "table" then
    local out = {}
    local totalKeys = 0
    local matchedKeys = 0
    local keyList = {}
    for k, v in pairs(exported) do
        totalKeys = totalKeys + 1
        local ks = tostring(k)
        if not filter or ks:lower():find(filter, 1, true) then
            matchedKeys = matchedKeys + 1
            if #keyList < ${safeMax} then
                table.insert(keyList, ks)
                out[ks] = snapshot(v, 1, {})
            end
        end
    end
    return {
        path = mod:GetFullName(),
        returnType = "table",
        totalKeys = totalKeys,
        matchedKeys = matchedKeys,
        returnedKeys = #keyList,
        data = out,
    }
end
return { path = mod:GetFullName(), returnType = typeof(exported), value = snapshot(exported, 0, {}) }
`;
        } else if (mode === "search-gc") {
            body = `
if type(getgc) ~= "function" then
    return { error = "getgc() is not supported by this executor." }
end
local reqKeys = ${reqKeysLua}
local matches = {}
local scanned = 0
for _, obj in ipairs(getgc(true)) do
    if type(obj) == "table" then
        scanned = scanned + 1
        local allPresent = true
        for _, rk in ipairs(reqKeys) do
            if rawget(obj, rk) == nil then
                allPresent = false
                break
            end
        end
        if allPresent then
            table.insert(matches, snapshot(obj, 0, {}))
            if #matches >= ${safeMax} then break end
        end
    end
end
return { scannedTables = scanned, requiredKeys = reqKeys, matchCount = #matches, matches = matches }
`;
        } else {
            body = `
if type(getgc) ~= "function" then
    return { error = "getgc() is not supported by this executor." }
end
local targetNeedle = ${JSON.stringify((path || "").toLowerCase())}
local fnFilter = ${filterLua}
local getUp = (debug and debug.getupvalues) or getupvalues
local getConst = (debug and debug.getconstants) or getconstants
local results = {}
for _, obj in ipairs(getgc(false)) do
    if type(obj) == "function" then
        local isLClosure = (type(islclosure) == "function" and islclosure(obj)) or (debug and debug.info and debug.info(obj, "s") ~= "[C]")
        if isLClosure then
            local okEnv, env = pcall(getfenv, obj)
            local scrPath = nil
            if okEnv and type(env) == "table" and typeof(env.script) == "Instance" then
                local okP, p = pcall(function() return env.script:GetFullName() end)
                scrPath = okP and p or env.script.Name
            end
            if scrPath and scrPath:lower():find(targetNeedle, 1, true) then
                local fname = ""
                if debug and debug.info then
                    local okN, n = pcall(debug.info, obj, "n")
                    if okN and n then fname = tostring(n) end
                end
                if not fnFilter or fname:lower():find(fnFilter, 1, true) then
                    local entry = { script = scrPath, name = fname ~= "" and fname or "<anonymous>" }
                    if type(getConst) == "function" then
                        local okC, consts = pcall(getConst, obj)
                        if okC and type(consts) == "table" then
                            local list = {}
                            for _, c in pairs(consts) do
                                if type(c) == "string" or type(c) == "number" or type(c) == "boolean" then
                                    table.insert(list, snapshot(c, 0, {}))
                                    if #list >= 25 then break end
                                end
                            end
                            entry.constants = list
                        end
                    end
                    if type(getUp) == "function" then
                        local okU, ups = pcall(getUp, obj)
                        if okU and type(ups) == "table" then
                            entry.upvalues = snapshot(ups, 1, {})
                        end
                    end
                    table.insert(results, entry)
                    if #results >= ${safeMax} then break end
                end
            end
        end
    end
end
return { target = ${JSON.stringify(path || "")}, matchedFunctions = #results, functions = results }
`;
        }

        const source = `${threadIdentityPreamble(threadContext)}\n${serializer}\n${body}`;
        return sendAndWait({
            type: "get-data-by-code",
            data: { source },
            timeoutMs: 30_000,
            maxOutputChars,
            stampClient: true,
            truncationHint: "Rerun inspect-module with keyFilter, lower maxDepth, or lower maxEntries.",
            failureMessage: (response) => "Failed to inspect module: " + describeResponse(response),
        });
    });
}
