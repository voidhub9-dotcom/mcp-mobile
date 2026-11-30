local Players = game:GetService("Players")
local Workspace = game:GetService("Workspace")
local RunService = game:GetService("RunService")

local AC_NAME_PATTERNS = {
    "anticheat", "anti_cheat", "anti-cheat", "antihack", "anti-hack",
    "security", "secure", "protector", "protect",
    "detector", "detect", "validator", "validate",
    "sanity", "flag", "flagger", "reporter",
    "kick", "ban", "crash", "shutdown",
    "exploit", "hack", "cheat", "suspect",
    "byfron", "hyperion", "ac_module",
}

local AC_SOURCE_PATTERNS = {
    { pattern = "Player:Kick", category = "kick", severity = "high" },
    { pattern = ":Kick(", category = "kick", severity = "high" },
    { pattern = "Ban", category = "ban", severity = "high" },
    { pattern = "FireServer", category = "remote_report", severity = "medium" },
    { pattern = "InvokeServer", category = "remote_report", severity = "medium" },
    { pattern = "WalkSpeed", category = "speed_check", severity = "medium" },
    { pattern = "JumpPower", category = "jump_check", severity = "medium" },
    { pattern = "HipHeight", category = "movement_check", severity = "medium" },
    { pattern = "CFrame", category = "position_check", severity = "medium" },
    { pattern = "Magnitude", category = "distance_check", severity = "medium" },
    { pattern = "HumanoidRootPart", category = "position_check", severity = "low" },
    { pattern = "teleport", category = "teleport_check", severity = "medium" },
    { pattern = "noclip", category = "noclip_check", severity = "medium" },
    { pattern = "fly", category = "fly_check", severity = "medium" },
    { pattern = "speed", category = "speed_check", severity = "medium" },
    { pattern = "getgenv", category = "executor_detect", severity = "high" },
    { pattern = "hookfunction", category = "executor_detect", severity = "high" },
    { pattern = "hookmetamethod", category = "executor_detect", severity = "high" },
    { pattern = "identifyexecutor", category = "executor_detect", severity = "high" },
    { pattern = "getrenv", category = "executor_detect", severity = "high" },
    { pattern = "getgc", category = "executor_detect", severity = "medium" },
    { pattern = "getconnections", category = "executor_detect", severity = "medium" },
    { pattern = "getloadedmodules", category = "executor_detect", severity = "medium" },
    { pattern = "getscripts", category = "executor_detect", severity = "medium" },
    { pattern = "debug.getupvalues", category = "executor_detect", severity = "medium" },
    { pattern = "getfenv", category = "executor_detect", severity = "low" },
    { pattern = "sethiddenproperty", category = "executor_detect", severity = "medium" },
    { pattern = "gethiddenproperty", category = "executor_detect", severity = "medium" },
    { pattern = "BasePart", category = "physics_check", severity = "low" },
    { pattern = "AssemblyLinearVelocity", category = "velocity_check", severity = "medium" },
    { pattern = "AssemblyAngularVelocity", category = "velocity_check", severity = "medium" },
    { pattern = "RaycastParams", category = "raycast_check", severity = "low" },
    { pattern = "GetPropertyChangedSignal", category = "property_check", severity = "medium" },
    { pattern = "CharacterAdded", category = "character_check", severity = "low" },
    { pattern = "Humanoid.StateChanged", category = "state_check", severity = "low" },
    { pattern = "request", category = "http_check", severity = "high" },
    { pattern = "HttpPost", category = "http_check", severity = "high" },
    { pattern = "HttpGet", category = "http_check", severity = "high" },
}

local function safeGetFullName(inst)
    local ok, name = pcall(function() return inst:GetFullName() end)
    return ok and name or tostring(inst)
end

local function safeDecompile(script)
    if type(decompile) == "function" then
        local ok, source = pcall(decompile, script)
        if ok and type(source) == "string" and #source > 0 then
            return source
        end
    end
    local ok, source = pcall(function() return script.Source end)
    if ok and type(source) == "string" and #source > 0 then
        return source
    end
    return nil
end

return function(_context, Bridge)

    Bridge:BindToType("scan-anticheat", function(data)
        local maxScripts = math.max(5, math.min(tonumber(data.maxScripts) or 30, 100))
        local scanSource = data.scanSource ~= false
        local findings = {
            nameMatches = {},
            sourceMatches = {},
            remoteReports = {},
            summary = {},
        }

        local seen = {}

        local function checkName(name, inst)
            local nameLower = string.lower(name)
            for _, pattern in AC_NAME_PATTERNS do
                if string.find(nameLower, pattern, 1, true) then
                    local id = inst:GetDebugId()
                    if not seen[id] then
                        seen[id] = true
                        local extra = {}
                        pcall(function()
                            if inst:IsA("ModuleScript") then
                                extra.scriptType = "ModuleScript"
                            elseif inst:IsA("LocalScript") then
                                extra.scriptType = "LocalScript"
                            elseif inst:IsA("Script") then
                                extra.scriptType = "Script"
                            elseif inst:IsA("RemoteEvent") or inst:IsA("RemoteFunction") then
                                extra.remoteType = inst.ClassName
                            elseif inst:IsA("BasePart") or inst:IsA("Model") then
                                local pos = nil
                                if inst:IsA("BasePart") then
                                    pos = inst.Position
                                elseif inst.PrimaryPart then
                                    pos = inst.PrimaryPart.Position
                                end
                                if pos then
                                    extra.position = { x = math.floor(pos.X), y = math.floor(pos.Y), z = math.floor(pos.Z) }
                                end
                            end
                        end)
                        table.insert(findings.nameMatches, {
                            name = name,
                            className = inst.ClassName,
                            path = safeGetFullName(inst),
                            matchedPattern = pattern,
                            extra = next(extra) ~= nil and extra or nil,
                        })
                    end
                    break
                end
            end
        end

        local searchRoots = {
            game:GetService("ReplicatedStorage"),
            Workspace,
            game:GetService("StarterPlayer"),
        }
        local player = Players.LocalPlayer
        if player then
            table.insert(searchRoots, player)
            local playerGui = player:FindFirstChildOfClass("PlayerGui")
            if playerGui then table.insert(searchRoots, playerGui) end
        end

        for _, root in searchRoots do
            pcall(function()
                for _, descendant in root:GetDescendants() do
                    checkName(descendant.Name, descendant)
                end
            end)
        end

        if scanSource then
            local scriptsScanned = 0
            local allScripts = {}

            pcall(function()
                if type(getscripts) == "function" then
                    for _, s in getscripts() do
                        if #allScripts >= maxScripts * 2 then break end
                        table.insert(allScripts, s)
                    end
                end
            end)
            pcall(function()
                if type(getloadedmodules) == "function" then
                    for _, s in getloadedmodules() do
                        if #allScripts >= maxScripts * 2 then break end
                        table.insert(allScripts, s)
                    end
                end
            end)

            for _, script in allScripts do
                if scriptsScanned >= maxScripts then break end
                local scriptName = ""
                pcall(function() scriptName = script.Name end)
                local scriptPath = safeGetFullName(script)

                local source = safeDecompile(script)
                if source then
                    scriptsScanned += 1
                    local matchedPatterns = {}
                    for _, ac in AC_SOURCE_PATTERNS do
                        if string.find(source, ac.pattern, 1, true) then
                            if not matchedPatterns[ac.category] then
                                matchedPatterns[ac.category] = {}
                            end
                            table.insert(matchedPatterns[ac.category], {
                                pattern = ac.pattern,
                                severity = ac.severity,
                            })
                        end
                    end

                    if next(matchedPatterns) ~= nil then
                        local categories = {}
                        local maxSeverity = "low"
                        for category, matches in matchedPatterns do
                            table.insert(categories, category)
                            for _, m in matches do
                                if m.severity == "high" then maxSeverity = "high"
                                elseif m.severity == "medium" and maxSeverity ~= "high" then maxSeverity = "medium"
                                end
                            end
                        end

                        local snippet = nil
                        for _, ac in AC_SOURCE_PATTERNS do
                            local start, _ = string.find(source, ac.pattern, 1, true)
                            if start then
                                local lineStart = start
                                while lineStart > 1 and string.sub(source, lineStart - 1, lineStart - 1) ~= "\n" do
                                    lineStart = lineStart - 1
                                end
                                local lineEnd = string.find(source, "\n", start, true)
                                if not lineEnd then lineEnd = math.min(start + 200, #source) end
                                snippet = string.sub(source, lineStart, math.min(lineEnd, lineStart + 200))
                                break
                            end
                        end

                        table.insert(findings.sourceMatches, {
                            scriptName = scriptName,
                            scriptPath = scriptPath,
                            categories = categories,
                            maxSeverity = maxSeverity,
                            matchedPatterns = matchedPatterns,
                            snippet = snippet,
                        })
                    end
                end
            end
            findings.summary.scriptsScanned = scriptsScanned
        end

        local function checkRemotesForReporting()
            local reportRemotes = {}
            pcall(function()
                for _, root in searchRoots do
                    for _, descendant in root:GetDescendants() do
                        if descendant:IsA("RemoteEvent") or descendant:IsA("RemoteFunction") then
                            local name = string.lower(descendant.Name)
                            for _, kw in ipairs({ "report", "flag", "kick", "ban", "detect", "exploit", "cheat", "log", "alert", "notify", "webhook" }) do
                                if string.find(name, kw, 1, true) then
                                    table.insert(reportRemotes, {
                                        name = descendant.Name,
                                        className = descendant.ClassName,
                                        path = safeGetFullName(descendant),
                                        matchedKeyword = kw,
                                    })
                                    break
                                end
                            end
                        end
                    end
                end
            end)
            return reportRemotes
        end
        findings.remoteReports = checkRemotesForReporting()

        local severityCount = { high = 0, medium = 0, low = 0 }
        for _, match in findings.sourceMatches do
            severityCount[match.maxSeverity] = (severityCount[match.maxSeverity] or 0) + 1
        end

        findings.summary.nameMatches = #findings.nameMatches
        findings.summary.sourceMatches = #findings.sourceMatches
        findings.summary.remoteReports = #findings.remoteReports
        findings.summary.highSeverity = severityCount.high
        findings.summary.mediumSeverity = severityCount.medium
        findings.summary.lowSeverity = severityCount.low
        findings.summary.likelyHasAntiCheat = #findings.nameMatches > 0 or #findings.sourceMatches > 0

        return findings
    end)

    -- The emitted client-side bypass FRAMEWORK. Fixed, reviewed Luau; only the
    -- CONFIG table (prepended at generation time from the live scan) varies.
    -- Key properties vs. the old line-by-line generator:
    --   * hooks __namecall / __index ONCE, idempotent (re-running re-arms, never
    --     stacks hooks), gated on a runtime `enabled` flag so it can be turned off;
    --   * movement reads are spoofed ONLY to anti-cheat callers (getcallingscript)
    --     and only to the baseline captured at install, so the player's own code
    --     still sees real values instead of a hardcoded constant;
    --   * report remotes are blocked by captured reference first, name keyword
    --     second; kicks are blocked by method, targeting Player instances only;
    --   * aggressive mode disconnects only live connections whose function belongs
    --     to a detected anti-cheat script (no no-op `script.Disabled = true`);
    --   * every capability is probed at runtime and the script degrades with a
    --     clear message instead of emitting code the executor cannot run.
    local BYPASS_FRAMEWORK = [==[
local genv = (type(getgenv) == "function") and getgenv() or _G

local hasHookMeta = type(hookmetamethod) == "function"
local hasNewCC = type(newcclosure) == "function"
local hasRawMeta = type(getrawmetatable) == "function"
local hasNamecallMethod = type(getnamecallmethod) == "function"
local hasCallingScript = type(getcallingscript) == "function"
local hasConnections = type(getconnections) == "function"
local hasFuncScript = type(getfunctionscript) == "function"

local function wrap(fn)
    if hasNewCC then return newcclosure(fn) end
    return fn
end

-- Resolve a GetFullName() path (e.g. "ReplicatedStorage.AC.Report") to an instance.
local function resolvePath(path)
    local ok, inst = pcall(function()
        local parts = string.split(path, ".")
        local startIdx = 1
        if parts[1] == "game" or parts[1] == "Game" then startIdx = 2 end
        local node = game
        for i = startIdx, #parts do
            if not node then return nil end
            node = node:FindFirstChild(parts[i])
        end
        return node
    end)
    if ok then return inst end
    return nil
end

local REPORT_KEYWORDS = { "report", "flag", "kick", "ban", "detect", "exploit", "cheat", "alert", "webhook", "log", "notify" }
local MOVEMENT_KEYS = { WalkSpeed = true, JumpPower = true, JumpHeight = true }

-- Idempotent install: if already present, just re-arm with the latest config.
local existing = genv.__ACB
if existing and existing.installed then
    existing.config = CONFIG
    existing.enabled = true
    if existing.rebuildSets then existing.rebuildSets() end
    if existing.captureBaseline then existing.captureBaseline() end
    return "[ACB] Already installed; re-armed with latest config (no new hooks added)."
end

local ACB = {
    installed = false,
    enabled = true,
    config = CONFIG,
    originals = {},
    acScripts = {},
    reportRemotes = {},
    baselines = setmetatable({}, { __mode = "k" }),
}
genv.__ACB = ACB

function ACB.rebuildSets()
    table.clear(ACB.acScripts)
    table.clear(ACB.reportRemotes)
    for _, p in ipairs(ACB.config.acScriptPaths or {}) do
        local inst = resolvePath(p)
        if inst then ACB.acScripts[inst] = true end
    end
    for _, p in ipairs(ACB.config.reportRemotePaths or {}) do
        local inst = resolvePath(p)
        if inst then ACB.reportRemotes[inst] = true end
    end
end

function ACB.captureBaseline()
    pcall(function()
        local plr = game:GetService("Players").LocalPlayer
        local char = plr and plr.Character
        local hum = char and char:FindFirstChildOfClass("Humanoid")
        if hum then
            ACB.baselines[hum] = {
                WalkSpeed = hum.WalkSpeed,
                JumpPower = hum.JumpPower,
                JumpHeight = hum.JumpHeight,
            }
        end
    end)
end

ACB.rebuildSets()
ACB.captureBaseline()

pcall(function()
    local plr = game:GetService("Players").LocalPlayer
    if plr then
        plr.CharacterAdded:Connect(function()
            task.wait(0.5)
            ACB.captureBaseline()
        end)
    end
end)

local function nameLooksReport(inst)
    local ok, name = pcall(function() return inst.Name end)
    if not ok or type(name) ~= "string" then return false end
    name = string.lower(name)
    for _, kw in ipairs(REPORT_KEYWORDS) do
        if string.find(name, kw, 1, true) then return true end
    end
    return false
end

local function callerIsAC()
    if not hasCallingScript then return false end
    local ok, cs = pcall(getcallingscript)
    if not ok or not cs then return false end
    if ACB.acScripts[cs] then return true end
    local ok2, n = pcall(function() return cs.Name end)
    if ok2 and type(n) == "string" then
        n = string.lower(n)
        for _, pat in ipairs(ACB.config.acNamePatterns or {}) do
            if string.find(n, pat, 1, true) then return true end
        end
    end
    return false
end

function ACB.disable() ACB.enabled = false end
function ACB.enable() ACB.enabled = true end
genv.__ACB_disable = ACB.disable

if not (hasHookMeta and hasRawMeta) then
    ACB.enabled = false
    return "[ACB] Executor lacks hookmetamethod/getrawmetatable; cannot install metamethod hooks. Nothing applied."
end

-- __namecall: block kicks (on Players) and report/flag remote calls.
if hasNamecallMethod then
    local oldNamecall
    oldNamecall = hookmetamethod(game, "__namecall", wrap(function(self, ...)
        if ACB.enabled then
            local ok, method = pcall(getnamecallmethod)
            if ok and type(method) == "string" then
                if method == "Kick" then
                    local okp, isPlayer = pcall(function()
                        return typeof(self) == "Instance" and self:IsA("Player")
                    end)
                    if okp and isPlayer then return end
                elseif (method == "FireServer" or method == "InvokeServer") and ACB.config.blockReports then
                    if ACB.reportRemotes[self] or nameLooksReport(self) then
                        if method == "InvokeServer" then return nil end
                        return
                    end
                end
            end
        end
        return oldNamecall(self, ...)
    end))
    ACB.originals.namecall = oldNamecall
end

-- __index: spoof movement reads to anti-cheat callers only, to the captured
-- baseline. The player's own scripts keep seeing the real values.
if ACB.config.spoofMovement and hasCallingScript then
    local oldIndex
    oldIndex = hookmetamethod(game, "__index", wrap(function(self, key)
        if ACB.enabled and MOVEMENT_KEYS[key] then
            if callerIsAC() then
                local base = ACB.baselines[self]
                if base and base[key] ~= nil then
                    return base[key]
                end
            end
        end
        return oldIndex(self, key)
    end))
    ACB.originals.index = oldIndex
end

-- Aggressive: disconnect live connections whose function belongs to a detected
-- anti-cheat script. Best-effort and fully gated on executor support.
if ACB.config.mode == "aggressive" and hasConnections and hasFuncScript then
    pcall(function()
        local RunService = game:GetService("RunService")
        local signals = { RunService.Heartbeat, RunService.Stepped }
        pcall(function() table.insert(signals, RunService.RenderStepped) end)
        for _, sig in ipairs(signals) do
            local okc, conns = pcall(getconnections, sig)
            if okc and type(conns) == "table" then
                for _, conn in ipairs(conns) do
                    pcall(function()
                        local fn = conn.Function
                        if fn then
                            local cs = getfunctionscript(fn)
                            if cs and ACB.acScripts[cs] then
                                if conn.Disable then conn:Disable() else conn.Enabled = false end
                            end
                        end
                    end)
                end
            end
        end
    end)
end

ACB.installed = true
return "[ACB] Installed. mode=" .. tostring(ACB.config.mode)
    .. " acScripts=" .. tostring(#(ACB.config.acScriptPaths or {}))
    .. " reportRemotes=" .. tostring(#(ACB.config.reportRemotePaths or {}))
    .. " spoofMovement=" .. tostring(ACB.config.spoofMovement)
    .. " blockReports=" .. tostring(ACB.config.blockReports)
    .. ". Call getgenv().__ACB.disable() to turn it off."
]==]

    Bridge:BindToType("anticheat-bypass", function(data)
        local target = data.target or "auto"
        local bypassMode = data.mode == "aggressive" and "aggressive" or "safe"

        local scanResult = {}
        local maxScripts = math.max(5, math.min(tonumber(data.maxScripts) or 20, 50))

        if target == "auto" then
            local scriptsScanned = 0
            local allScripts = {}
            pcall(function()
                if type(getscripts) == "function" then
                    for _, s in getscripts() do
                        if #allScripts >= maxScripts * 2 then break end
                        table.insert(allScripts, s)
                    end
                end
            end)
            pcall(function()
                if type(getloadedmodules) == "function" then
                    for _, s in getloadedmodules() do
                        if #allScripts >= maxScripts * 2 then break end
                        table.insert(allScripts, s)
                    end
                end
            end)

            for _, script in allScripts do
                if scriptsScanned >= maxScripts then break end
                local scriptName = ""
                pcall(function() scriptName = script.Name end)
                local scriptPath = safeGetFullName(script)

                local nameLower = string.lower(scriptName)
                local isAC = false
                for _, pattern in AC_NAME_PATTERNS do
                    if string.find(nameLower, pattern, 1, true) then
                        isAC = true
                        break
                    end
                end

                local source = safeDecompile(script)
                if source then
                    scriptsScanned += 1
                    if not isAC then
                        for _, ac in AC_SOURCE_PATTERNS do
                            if ac.severity == "high" and string.find(source, ac.pattern, 1, true) then
                                isAC = true
                                break
                            end
                        end
                    end
                    if isAC then
                        local detectedChecks = {}
                        for _, ac in AC_SOURCE_PATTERNS do
                            if string.find(source, ac.pattern, 1, true) then
                                detectedChecks[ac.category] = true
                            end
                        end
                        table.insert(scanResult, {
                            name = scriptName,
                            path = scriptPath,
                            checks = detectedChecks,
                        })
                    end
                end
            end
        end

        -- Collect report/flag remotes by reference path across likely roots.
        local reportRemotePaths = {}
        do
            local seenRemote = {}
            local roots = {
                game:GetService("ReplicatedStorage"),
                Workspace,
            }
            local player = Players.LocalPlayer
            if player then
                table.insert(roots, player)
                local pg = player:FindFirstChildOfClass("PlayerGui")
                if pg then table.insert(roots, pg) end
            end
            for _, root in roots do
                pcall(function()
                    for _, d in root:GetDescendants() do
                        if d:IsA("RemoteEvent") or d:IsA("RemoteFunction") then
                            local nameLower = string.lower(d.Name)
                            for _, kw in ipairs({ "report", "flag", "kick", "ban", "detect", "exploit", "cheat", "log", "alert", "notify", "webhook" }) do
                                if string.find(nameLower, kw, 1, true) then
                                    local full = safeGetFullName(d)
                                    if not seenRemote[full] then
                                        seenRemote[full] = true
                                        table.insert(reportRemotePaths, full)
                                    end
                                    break
                                end
                            end
                        end
                    end
                end)
            end
        end

        -- Aggregate what to turn on from the detected checks.
        local spoofMovement = false
        local blockReports = (#scanResult == 0) or (#reportRemotePaths > 0)
        local acScriptPaths = {}
        for _, ac in scanResult do
            table.insert(acScriptPaths, ac.path)
            if ac.checks["speed_check"] or ac.checks["position_check"] or ac.checks["movement_check"]
                or ac.checks["velocity_check"] or ac.checks["jump_check"] then
                spoofMovement = true
            end
            if ac.checks["remote_report"] or ac.checks["kick"] or ac.checks["ban"] then
                blockReports = true
            end
        end

        -- Capability probe (what the emitted script will actually be able to use).
        local caps = {
            hookmetamethod = type(hookmetamethod) == "function",
            hookfunction = type(hookfunction) == "function",
            newcclosure = type(newcclosure) == "function",
            getrawmetatable = type(getrawmetatable) == "function",
            getnamecallmethod = type(getnamecallmethod) == "function",
            getcallingscript = type(getcallingscript) == "function",
            getconnections = type(getconnections) == "function",
            getfunctionscript = type(getfunctionscript) == "function",
        }

        -- Serialize CONFIG to a Luau literal and prepend it to the framework.
        local function qstr(s)
            s = string.gsub(tostring(s), "\\", "\\\\")
            s = string.gsub(s, '"', '\\"')
            s = string.gsub(s, "\n", "\\n")
            s = string.gsub(s, "\r", "")
            return '"' .. s .. '"'
        end
        local function arr(t)
            local parts = {}
            for _, v in ipairs(t) do
                table.insert(parts, qstr(v))
            end
            return "{ " .. table.concat(parts, ", ") .. " }"
        end

        local acNamePatterns = {}
        for _, p in AC_NAME_PATTERNS do
            table.insert(acNamePatterns, p)
        end

        local configLiteral = "{\n"
            .. "  mode = " .. qstr(bypassMode) .. ",\n"
            .. "  spoofMovement = " .. tostring(spoofMovement) .. ",\n"
            .. "  blockReports = " .. tostring(blockReports) .. ",\n"
            .. "  acScriptPaths = " .. arr(acScriptPaths) .. ",\n"
            .. "  acNamePatterns = " .. arr(acNamePatterns) .. ",\n"
            .. "  reportRemotePaths = " .. arr(reportRemotePaths) .. ",\n"
            .. "}"

        local bypassCode = "-- Anti-Cheat Bypass (client-side). Review before executing.\n"
            .. "-- Detected AC scripts: " .. tostring(#acScriptPaths)
            .. " | report remotes: " .. tostring(#reportRemotePaths)
            .. " | mode: " .. bypassMode .. "\n"
            .. "local CONFIG = " .. configLiteral .. "\n"
            .. BYPASS_FRAMEWORK

        local notes = {
            "Client hooks cannot defeat server-side validation; if the server recomputes speed/position or validates remotes, these hooks will not help.",
            "Movement spoofing only runs when getcallingscript is available, and only lies to anti-cheat callers using the baseline captured at install - crank values AFTER running this so the baseline stays legit.",
            "Report-remote blocking matches detected remotes by reference plus a name-keyword fallback; obfuscated/renamed report remotes may be missed - confirm with remote-spy.",
            "Re-running this re-arms the same install instead of stacking hooks. Turn it off in-game with getgenv().__ACB.disable().",
        }
        if not caps.hookmetamethod or not caps.getrawmetatable then
            table.insert(notes, "WARNING: this executor lacks hookmetamethod/getrawmetatable; the script will no-op. A different executor is required.")
        end
        if spoofMovement and not caps.getcallingscript then
            table.insert(notes, "WARNING: movement checks were detected but getcallingscript is unavailable, so movement spoofing is disabled to avoid breaking the player's own reads.")
        end
        if bypassMode == "aggressive" and (not caps.getconnections or not caps.getfunctionscript) then
            table.insert(notes, "NOTE: aggressive disconnect needs getconnections + getfunctionscript; unavailable here, so aggressive falls back to the hook-based bypass only.")
        end

        return {
            bypassCode = bypassCode,
            detectedCount = #scanResult,
            detectedComponents = (function()
                local list = {}
                for _, ac in scanResult do
                    local checks = {}
                    for category, _ in ac.checks do
                        table.insert(checks, category)
                    end
                    table.insert(list, { name = ac.name, path = ac.path, checks = checks })
                end
                return list
            end)(),
            reportRemotes = reportRemotePaths,
            executorCapabilities = caps,
            mode = bypassMode,
            applied = {
                spoofMovement = spoofMovement and caps.getcallingscript or false,
                blockReports = blockReports,
                aggressiveDisconnect = bypassMode == "aggressive" and caps.getconnections and caps.getfunctionscript or false,
            },
            notes = notes,
            warning = "Review the bypass code before executing. Server-side anti-cheat cannot be bypassed from the client.",
        }
    end)

end
