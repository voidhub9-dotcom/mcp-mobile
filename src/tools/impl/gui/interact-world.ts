import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { describeResponse, sendAndWait, threadIdentityPreamble } from "../../factory.js";
import { maxOutputCharsSchema, threadContextSchema } from "../../schemas.js";

export default function register(server: McpServer): void {
    server.registerTool("interact-world", {
        title: "Interact with 3D world objects (teleport, prompt, click, touch)",
        description:
            "Interact with 3D objects in the Roblox world from desktop or mobile executors. " +
            "Actions: 'teleport' (PivotTo an instance path or [x,y,z] coordinates with optional offset), " +
            "'prompt' (trigger a ProximityPrompt at path or inside a model via fireproximityprompt with InputHoldBegin/End fallback), " +
            "'click' (trigger a ClickDetector via fireclickdetector), " +
            "'touch' (touch a BasePart / TouchInterest via firetouchinterest with brief CFrame touch-and-return fallback).",
        inputSchema: z.object({
            action: z
                .enum(["teleport", "prompt", "click", "touch"])
                .describe("Interaction type: teleport, prompt (ProximityPrompt), click (ClickDetector), or touch (BasePart/TouchInterest)."),
            path: z
                .string()
                .optional()
                .describe("Luau path to the target Instance (Part, Model, ProximityPrompt, ClickDetector). Required for prompt/click/touch; optional for teleport if position is given."),
            position: z
                .array(z.number())
                .length(3)
                .optional()
                .describe("Target [x, y, z] coordinates for action='teleport' when path is not provided."),
            offset: z
                .array(z.number())
                .length(3)
                .optional()
                .default([0, 3, 0])
                .describe("Offset [x, y, z] applied when teleporting to an instance (default [0, 3, 0] so you land above it)."),
            moveInRange: z
                .boolean()
                .optional()
                .default(true)
                .describe("For prompt/click, automatically move near the target if out of activation distance (default true)."),
            threadContext: threadContextSchema,
            maxOutputChars: maxOutputCharsSchema,
        }),
    }, async ({ action, path, position, offset, moveInRange, threadContext, maxOutputChars }) => {
        if (action !== "teleport" && !path) {
            return { content: [{ type: "text" as const, text: `Error: 'path' is required for action='${action}'.` }], isError: true };
        }
        if (action === "teleport" && !path && !position) {
            return { content: [{ type: "text" as const, text: "Error: provide either 'path' or 'position' ([x, y, z]) for action='teleport'." }], isError: true };
        }

        const off = offset && offset.length === 3 ? offset : [0, 3, 0];
        const posLua = position && position.length === 3
            ? `Vector3.new(${position[0]}, ${position[1]}, ${position[2]})`
            : "nil";

        const code = `
local Players = game:GetService("Players")
local lp = Players.LocalPlayer
local char = lp and lp.Character
local hrp = char and (char:FindFirstChild("HumanoidRootPart") or char.PrimaryPart)
if not char or not hrp then
    return { error = "LocalPlayer character / HumanoidRootPart is not available." }
end

local target = nil
if ${path ? "true" : "false"} then
    local fn, err = loadstring("return " .. ${JSON.stringify(path ?? "")})
    if not fn then return { error = "Invalid path: " .. tostring(err) } end
    local ok, inst = pcall(fn)
    if not ok or typeof(inst) ~= "Instance" then
        return { error = "Path did not resolve to an Instance: " .. tostring(inst) }
    end
    target = inst
end

local function worldPosOf(inst)
    if not inst then return nil end
    if inst:IsA("BasePart") then return inst.Position end
    if inst:IsA("Model") then
        local ok, cf = pcall(function() return inst:GetPivot() end)
        if ok and cf then return cf.Position end
    end
    if inst:IsA("Attachment") then return inst.WorldPosition end
    local ancPart = inst:FindFirstAncestorWhichIsA("BasePart")
    if ancPart then return ancPart.Position end
    local childPart = inst:FindFirstChildWhichIsA("BasePart", true)
    if childPart then return childPart.Position end
    return nil
end

local offsetVec = Vector3.new(${off[0]}, ${off[1]}, ${off[2]})
local action = ${JSON.stringify(action)}
local moveInRange = ${moveInRange ? "true" : "false"}
local beforePos = hrp.Position

if action == "teleport" then
    local dest = ${posLua}
    if not dest and target then
        local tp = worldPosOf(target)
        if not tp then return { error = "Could not determine world position of " .. target:GetFullName() } end
        dest = tp + offsetVec
    end
    char:PivotTo(CFrame.new(dest))
    local afterPos = hrp.Position
    return {
        action = "teleport",
        ok = true,
        from = string.format("(%.1f, %.1f, %.1f)", beforePos.X, beforePos.Y, beforePos.Z),
        to = string.format("(%.1f, %.1f, %.1f)", afterPos.X, afterPos.Y, afterPos.Z),
        target = target and target:GetFullName() or nil,
    }
elseif action == "prompt" then
    local prompt = target:IsA("ProximityPrompt") and target or target:FindFirstChildWhichIsA("ProximityPrompt", true)
    if not prompt then
        return { error = "No ProximityPrompt found at or under " .. target:GetFullName() }
    end
    local pPos = worldPosOf(prompt.Parent or target)
    if moveInRange and pPos and (hrp.Position - pPos).Magnitude > math.max(prompt.MaxActivationDistance - 2, 4) then
        char:PivotTo(CFrame.new(pPos + Vector3.new(0, 3, 0)))
        task.wait(0.1)
    end
    if type(fireproximityprompt) == "function" then
        local ok, err = pcall(fireproximityprompt, prompt)
        if not ok then return { error = "fireproximityprompt failed: " .. tostring(err), path = prompt:GetFullName() } end
        return { action = "prompt", method = "fireproximityprompt", ok = true, path = prompt:GetFullName(), actionText = prompt.ActionText }
    end
    local hold = math.min(math.max(prompt.HoldDuration or 0, 0), 5)
    local ok, err = pcall(function()
        prompt:InputHoldBegin()
        if hold > 0 then task.wait(hold + 0.05) end
        prompt:InputHoldEnd()
    end)
    if not ok then return { error = "Prompt fallback failed: " .. tostring(err), path = prompt:GetFullName() } end
    return { action = "prompt", method = "InputHoldBegin/End", ok = true, path = prompt:GetFullName(), actionText = prompt.ActionText }
elseif action == "click" then
    local detector = target:IsA("ClickDetector") and target or target:FindFirstChildWhichIsA("ClickDetector", true)
    if not detector then
        return { error = "No ClickDetector found at or under " .. target:GetFullName() }
    end
    local pPos = worldPosOf(detector.Parent or target)
    if moveInRange and pPos and (hrp.Position - pPos).Magnitude > math.max(detector.MaxActivationDistance - 2, 6) then
        char:PivotTo(CFrame.new(pPos + Vector3.new(0, 3, 0)))
        task.wait(0.1)
    end
    if type(fireclickdetector) ~= "function" then
        return { error = "fireclickdetector() is not supported by this executor.", path = detector:GetFullName() }
    end
    local ok, err = pcall(fireclickdetector, detector)
    if not ok then return { error = "fireclickdetector failed: " .. tostring(err), path = detector:GetFullName() } end
    return { action = "click", method = "fireclickdetector", ok = true, path = detector:GetFullName() }
elseif action == "touch" then
    local part = target:IsA("BasePart") and target or target:FindFirstChildWhichIsA("BasePart", true)
    if not part then
        return { error = "No BasePart found at or under " .. target:GetFullName() }
    end
    if type(firetouchinterest) == "function" then
        local ok, err = pcall(function()
            firetouchinterest(hrp, part, 0)
            task.wait(0.05)
            firetouchinterest(hrp, part, 1)
        end)
        if ok then
            return { action = "touch", method = "firetouchinterest", ok = true, path = part:GetFullName() }
        end
    end
    local savedCF = char:GetPivot()
    char:PivotTo(part.CFrame)
    task.wait(0.15)
    char:PivotTo(savedCF)
    return { action = "touch", method = "pivot-fallback", ok = true, path = part:GetFullName() }
end
`;
        return sendAndWait({
            type: "get-data-by-code",
            data: { source: `${threadIdentityPreamble(threadContext)}\n${code}` },
            timeoutMs: 25_000,
            maxOutputChars,
            stampClient: true,
            failureMessage: (response) => "Failed to interact with world: " + describeResponse(response),
        });
    });
}
