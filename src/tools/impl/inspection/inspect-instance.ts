import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { describeResponse, sendAndWait, threadIdentityPreamble } from "../../factory.js";
import { maxOutputCharsSchema, threadContextSchema } from "../../schemas.js";

export default function register(server: McpServer): void {
    server.registerTool("inspect-instance", {
        title: "Inspect a Roblox instance in detail",
        description:
            "Deep single-instance inspector for any Roblox instance path (e.g. 'game.Workspace.ShopNPC' or 'game.Players.LocalPlayer.PlayerGui.Shop.BuyBtn'). " +
            "Returns class-aware properties (Position/Size/Material for BaseParts, Pivot/PrimaryPart for Models, Health/WalkSpeed for Humanoids, Text/Visible/Bounds for GUIs, ActionText/HoldDuration for ProximityPrompts, Value for ValueBases), " +
            "all Attributes (GetAttributes), CollectionService Tags (GetTags), optional direct children summary, and optional live signal connections via getconnections.",
        inputSchema: z.object({
            path: z
                .string()
                .describe("Luau path to the instance, e.g. 'game.Workspace.ShopNPC' or 'game.Players.LocalPlayer.leaderstats.Coins'."),
            properties: z
                .array(z.string())
                .optional()
                .describe("Optional extra property names to read explicitly from the instance."),
            includeChildren: z
                .boolean()
                .optional()
                .default(true)
                .describe("Include a compact list of direct children (up to maxChildren). Default true."),
            maxChildren: z
                .number()
                .min(1)
                .max(100)
                .optional()
                .default(30)
                .describe("Maximum number of direct children to list (1-100, default 30)."),
            includeConnections: z
                .boolean()
                .optional()
                .default(false)
                .describe("When true and executor supports getconnections, list active listeners on common signals (Activated, Triggered, Changed, OnClientEvent, etc.)."),
            threadContext: threadContextSchema,
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async ({ path, properties, includeChildren, maxChildren, includeConnections, threadContext, maxOutputChars }) => {
        const extraPropsLua = properties && properties.length > 0
            ? `{ ${properties.map((p) => JSON.stringify(p)).join(", ")} }`
            : "{}";
        const safeMaxChildren = Math.min(100, Math.max(1, Math.floor(maxChildren || 30)));
        const code = `
local CollectionService = game:GetService("CollectionService")
local fn, err = loadstring("return " .. ${JSON.stringify(path)})
if not fn then return { error = "Invalid instance path: " .. tostring(err) } end
local okResolve, inst = pcall(fn)
if not okResolve or typeof(inst) ~= "Instance" then
    return { error = "Path did not resolve to a valid Instance: " .. tostring(inst) }
end

local function fmtVal(v)
    local t = typeof(v)
    if t == "nil" or t == "boolean" or t == "number" then return v
    elseif t == "string" then return #v > 240 and (v:sub(1, 240) .. "...") or v
    elseif t == "Vector3" then return string.format("Vector3(%.2f, %.2f, %.2f)", v.X, v.Y, v.Z)
    elseif t == "Vector2" then return string.format("Vector2(%.1f, %.1f)", v.X, v.Y)
    elseif t == "CFrame" then
        local p = v.Position
        return string.format("CFrame(%.2f, %.2f, %.2f)", p.X, p.Y, p.Z)
    elseif t == "Color3" then return string.format("Color3(%d, %d, %d)", math.floor(v.R * 255), math.floor(v.G * 255), math.floor(v.B * 255))
    elseif t == "UDim2" then return string.format("UDim2({%.2f,%d},{%.2f,%d})", v.X.Scale, v.X.Offset, v.Y.Scale, v.Y.Offset)
    elseif t == "Instance" then
        local okF, full = pcall(function() return v:GetFullName() end)
        return "[" .. v.ClassName .. ": " .. (okF and full or v.Name) .. "]"
    else
        return tostring(v)
    end
end

local props = {}
local function tryProp(name)
    local ok, val = pcall(function() return inst[name] end)
    if ok and val ~= nil then props[name] = fmtVal(val) end
end

if inst:IsA("BasePart") then
    for _, k in ipairs({ "Position", "Size", "Anchored", "CanCollide", "Transparency", "Material", "Color", "BrickColor" }) do tryProp(k) end
elseif inst:IsA("Model") then
    tryProp("PrimaryPart")
    local okP, cf = pcall(function() return inst:GetPivot() end)
    if okP and cf then props.PivotPosition = fmtVal(cf.Position) end
    local okB, _, size = pcall(function() return inst:GetBoundingBox() end)
    if okB and size then props.BoundingSize = fmtVal(size) end
elseif inst:IsA("Humanoid") then
    for _, k in ipairs({ "Health", "MaxHealth", "WalkSpeed", "JumpPower", "JumpHeight", "Sit", "PlatformStand", "MoveDirection" }) do tryProp(k) end
elseif inst:IsA("GuiObject") then
    for _, k in ipairs({ "Visible", "Active", "ZIndex", "AbsolutePosition", "AbsoluteSize", "Text", "PlaceholderText", "Image", "BackgroundTransparency" }) do tryProp(k) end
elseif inst:IsA("ScreenGui") then
    for _, k in ipairs({ "Enabled", "DisplayOrder", "ResetOnSpawn", "IgnoreGuiInset" }) do tryProp(k) end
elseif inst:IsA("ProximityPrompt") then
    for _, k in ipairs({ "Enabled", "ActionText", "ObjectText", "HoldDuration", "MaxActivationDistance", "KeyboardKeyCode", "RequiresLineOfSight" }) do tryProp(k) end
elseif inst:IsA("ClickDetector") then
    tryProp("MaxActivationDistance")
elseif inst:IsA("ValueBase") then
    tryProp("Value")
elseif inst:IsA("Tool") then
    for _, k in ipairs({ "Enabled", "ToolTip", "RequiresHandle", "CanBeDropped" }) do tryProp(k) end
elseif inst:IsA("Sound") then
    for _, k in ipairs({ "SoundId", "IsPlaying", "Volume", "Looped", "TimeLength" }) do tryProp(k) end
end

for _, k in ipairs(${extraPropsLua}) do tryProp(k) end

local attrs = {}
local okAttr, rawAttrs = pcall(function() return inst:GetAttributes() end)
if okAttr and type(rawAttrs) == "table" then
    for k, v in pairs(rawAttrs) do attrs[tostring(k)] = fmtVal(v) end
end

local tags = {}
local okTags, rawTags = pcall(function() return CollectionService:GetTags(inst) end)
if okTags and type(rawTags) == "table" then tags = rawTags end

local result = {
    name = inst.Name,
    className = inst.ClassName,
    path = inst:GetFullName(),
    parent = inst.Parent and inst.Parent:GetFullName() or nil,
    properties = props,
    attributes = attrs,
    tags = tags,
}

if ${includeChildren ? "true" : "false"} then
    local kids = inst:GetChildren()
    local list = {}
    for i = 1, math.min(#kids, ${safeMaxChildren}) do
        local c = kids[i]
        local entry = { name = c.Name, className = c.ClassName }
        if c:IsA("ValueBase") then
            local okV, v = pcall(function() return c.Value end)
            if okV then entry.value = fmtVal(v) end
        elseif c:IsA("TextLabel") or c:IsA("TextButton") or c:IsA("TextBox") then
            local okT, txt = pcall(function() return c.Text end)
            if okT and txt ~= "" then entry.text = fmtVal(txt) end
        end
        table.insert(list, entry)
    end
    result.childCount = #kids
    result.children = list
end

if ${includeConnections ? "true" : "false"} then
    if type(getconnections) == "function" then
        local sigNames = { "Activated", "MouseButton1Click", "MouseButton1Down", "Triggered", "MouseClick", "Touched", "Changed", "OnClientEvent", "ChildAdded" }
        local conns = {}
        for _, sigName in ipairs(sigNames) do
            local okS, sig = pcall(function() return inst[sigName] end)
            if okS and typeof(sig) == "RBXScriptSignal" then
                local okC, list = pcall(getconnections, sig)
                if okC and type(list) == "table" and #list > 0 then
                    local details = {}
                    for i = 1, math.min(#list, 10) do
                        local c = list[i]
                        local info = { enabled = c.Enabled ~= false }
                        if c.Function and type(getfenv) == "function" then
                            local okEnv, env = pcall(getfenv, c.Function)
                            if okEnv and type(env) == "table" and typeof(env.script) == "Instance" then
                                local okP, sp = pcall(function() return env.script:GetFullName() end)
                                info.script = okP and sp or env.script.Name
                            end
                        end
                        table.insert(details, info)
                    end
                    conns[sigName] = { count = #list, listeners = details }
                end
            end
        end
        result.connections = conns
    else
        result.connectionsNote = "getconnections() is not supported by this executor."
    end
end

return result
`;
        return sendAndWait({
            type: "get-data-by-code",
            data: { source: `${threadIdentityPreamble(threadContext)}\n${code}` },
            timeoutMs: 20_000,
            maxOutputChars,
            stampClient: true,
            truncationHint: "Rerun inspect-instance with includeChildren=false or a smaller maxChildren value.",
            failureMessage: (response) => "Failed to inspect instance: " + describeResponse(response),
        });
    });
}
