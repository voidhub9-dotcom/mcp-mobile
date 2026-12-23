import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { describeResponse, sendAndWait, threadIdentityPreamble } from "../../factory.js";
import { maxOutputCharsSchema, threadContextSchema } from "../../schemas.js";

export default function register(server: McpServer): void {
    server.registerTool("watch-instance", {
        title: "Watch live events on any Roblox instance",
        description:
            "Attach temporary live event listeners (Changed, AttributeChanged, ChildAdded, ChildRemoved, and optionally DescendantAdded/DescendantRemoving) " +
            "to ANY Roblox instance or container (e.g. 'game.Workspace.Drops', 'game.Players.LocalPlayer.leaderstats', 'game.ReplicatedStorage.GameState') for `duration` seconds. " +
            "Returns a chronological timestamped event log — catching transient spawns, deletions, and value updates that start/end snapshots miss. " +
            "Always disconnects every listener when finished. Uses pure Roblox APIs, so it works on 100% of desktop and mobile executors.",
        inputSchema: z.object({
            path: z
                .string()
                .describe("Luau path to the instance/container to watch, e.g. 'game.Workspace.Coins' or 'game.Players.LocalPlayer.leaderstats'."),
            duration: z
                .number()
                .min(1)
                .max(25)
                .optional()
                .default(6)
                .describe("Seconds to watch events (1-25, default 6)."),
            watchDescendants: z
                .boolean()
                .optional()
                .default(false)
                .describe("Also record DescendantAdded/DescendantRemoving and ValueBase changes on direct children (default false)."),
            maxEvents: z
                .number()
                .min(5)
                .max(250)
                .optional()
                .default(80)
                .describe("Max events to record before stopping collection (5-250, default 80)."),
            threadContext: threadContextSchema,
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async ({ path, duration, watchDescendants, maxEvents, threadContext, maxOutputChars }) => {
        const safeDuration = Math.min(25, Math.max(1, Number.isFinite(duration) ? duration : 6));
        const safeMax = Math.min(250, Math.max(5, Math.floor(maxEvents || 80)));

        const code = `
local fn, err = loadstring("return " .. ${JSON.stringify(path)})
if not fn then return { error = "Invalid path: " .. tostring(err) } end
local okResolve, target = pcall(fn)
if not okResolve or typeof(target) ~= "Instance" then
    return { error = "Path did not resolve to a valid Instance: " .. tostring(target) }
end

local events = {}
local conns = {}
local t0 = os.clock()
local maxEvents = ${safeMax}
local dropped = 0

local function push(ev)
    if #events >= maxEvents then
        dropped = dropped + 1
        return
    end
    ev.t = math.floor((os.clock() - t0) * 1000)
    table.insert(events, ev)
end

local function connect(sig, cb)
    local ok, c = pcall(function() return sig:Connect(cb) end)
    if ok and c then table.insert(conns, c) end
end

connect(target.Changed, function(prop)
    local okV, val = pcall(function() return target[prop] end)
    push({ event = "Changed", property = tostring(prop), value = okV and tostring(val):sub(1, 160) or nil })
end)

connect(target.AttributeChanged, function(attr)
    local okV, val = pcall(function() return target:GetAttribute(attr) end)
    push({ event = "AttributeChanged", attribute = tostring(attr), value = okV and tostring(val):sub(1, 160) or nil })
end)

connect(target.ChildAdded, function(child)
    push({ event = "ChildAdded", name = child.Name, className = child.ClassName, path = child:GetFullName() })
end)

connect(target.ChildRemoved, function(child)
    push({ event = "ChildRemoved", name = child.Name, className = child.ClassName })
end)

if ${watchDescendants ? "true" : "false"} then
    connect(target.DescendantAdded, function(desc)
        push({ event = "DescendantAdded", name = desc.Name, className = desc.ClassName, path = desc:GetFullName() })
    end)
    connect(target.DescendantRemoving, function(desc)
        push({ event = "DescendantRemoving", name = desc.Name, className = desc.ClassName })
    end)
    for _, child in ipairs(target:GetChildren()) do
        if child:IsA("ValueBase") then
            connect(child.Changed, function(newVal)
                push({ event = "ChildValueChanged", child = child.Name, value = tostring(newVal):sub(1, 160) })
            end)
        end
    end
end

task.wait(${safeDuration})

for _, c in ipairs(conns) do pcall(function() c:Disconnect() end) end

return {
    path = target:GetFullName(),
    className = target.ClassName,
    durationSeconds = ${safeDuration},
    eventCount = #events,
    droppedEvents = dropped,
    events = events,
}
`;
        const timeoutMs = Math.max(20_000, Math.round(safeDuration * 1000) + 15_000);
        return sendAndWait({
            type: "get-data-by-code",
            data: { source: `${threadIdentityPreamble(threadContext)}\n${code}` },
            timeoutMs,
            maxOutputChars,
            stampClient: true,
            truncationHint: "Rerun watch-instance with a shorter duration, watchDescendants=false, or lower maxEvents.",
            failureMessage: (response) => "Failed to watch instance: " + describeResponse(response),
        });
    });
}
