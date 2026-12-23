
if getgenv().MCP_Loaded == true then
    return
end
getgenv().MCP_Loaded = true

local BridgeURL = (select(1, ...)) or getgenv().BridgeURL or getgenv().bridgeurl or "localhost:16384"
getgenv().BridgeURL = BridgeURL
getgenv().bridgeurl = BridgeURL

if not game:IsLoaded() then
    game.Loaded:Wait()
end

local AntiAFKConnection = nil

local function AntiAFKEnsure()
    local localPlayer_afk = game:GetService("Players").LocalPlayer
    if not localPlayer_afk then return false end
    if AntiAFKConnection then return true end
    local VirtualUser = game:GetService("VirtualUser")
    local ok, connection = pcall(function()
        return localPlayer_afk.Idled:Connect(function()
            pcall(function()
                VirtualUser:CaptureController()
                VirtualUser:ClickButton2(Vector2.new())
            end)
        end)
    end)
    if ok and connection then
        AntiAFKConnection = connection
        return true
    end
    return false
end

local function AntiAFKDisable()
    if AntiAFKConnection then
        pcall(function() AntiAFKConnection:Disconnect() end)
        AntiAFKConnection = nil
    end
end

-- Anti-AFK is on by default (same as the desktop connector); opt out with
-- getgenv().MCP_DisableAntiAFK = true before loading the connector.
if getgenv().MCP_DisableAntiAFK ~= true then
    AntiAFKEnsure()
end

local cloneref = cloneref or function(x) return x end

local HttpService = cloneref(game:GetService("HttpService"))
local LogService = cloneref(game:GetService("LogService"))
local Players = cloneref(game:GetService("Players"))
local MarketplaceService = cloneref(game:GetService("MarketplaceService"))
local UserInputService = cloneref(game:GetService("UserInputService"))

local Capabilities = {}
local ExecutorName = "Unknown"
local Platform = "Unknown"

local function DetectExecutor()
    local detectors = {
        { name = "Delta", fn = function() return type(getgenv().Delta) ~= "nil" or type(isdelta) == "function" end },
        { name = "CodeX", fn = function() return type(getgenv().CodeX) ~= "nil" or type(iscodex) == "function" end },
        { name = "VegaX", fn = function() return type(getgenv().VegaX) ~= "nil" end },
        { name = "ArceusX", fn = function() return type(getgenv().ArceusX) ~= "nil" end },
        { name = "Cryptic", fn = function() return type(getgenv().Cryptic) ~= "nil" end },
        { name = "Ronix", fn = function() return type(getgenv().Ronix) ~= "nil" end },
        { name = "Hydrogen", fn = function() return type(getgenv().Hydrogen) ~= "nil" end },
        { name = "Electron", fn = function() return type(getgenv().Electron) ~= "nil" end },
        { name = "Wave", fn = function() return type(getgenv().Wave) ~= "nil" end },
        { name = "MacSploit", fn = function() return type(getgenv().MacSploit) ~= "nil" end },
    }
    for _, det in ipairs(detectors) do
        local ok, found = pcall(det.fn)
        if ok and found then return det.name end
    end
    if type(identifyexecutor) == "function" then
        local ok, info = pcall(identifyexecutor)
        if ok and type(info) == "string" and info ~= "" then return info end
    end
    return "Unknown"
end

local function DetectPlatform()
    pcall(function()
        if UserInputService.TouchEnabled and not UserInputService.MouseEnabled then
            Platform = "Mobile"
        elseif UserInputService.MouseEnabled then
            Platform = "Desktop"
        end
    end)
    pcall(function()
        if type(getgenv().OS) == "string" then
            Platform = getgenv().OS
        end
    end)
    return Platform
end

local function CheckCap(name, fn)
    local ok, result = pcall(fn)
    Capabilities[name] = ok and result == true
end

CheckCap("loadstring", function() return type(loadstring) == "function" end)
CheckCap("getgenv", function() return type(getgenv) == "function" end)
CheckCap("setthreadidentity", function() return type(setthreadidentity) == "function" end)
CheckCap("setidentity", function() return type(setidentity) == "function" end)

CheckCap("request", function() return type(request) == "function" end)
CheckCap("http_request", function() return type(http_request) == "function" end)
CheckCap("syn_request", function() return type(syn_request) == "function" end)
CheckCap("syn_request_method", function() return type(syn) == "table" and type(syn.request) == "function" end)
CheckCap("http_get", function() return type(http_get) == "function" end)
CheckCap("http_post", function() return type(http_post) == "function" end)

CheckCap("WebSocket", function() return type(WebSocket) == "table" and type(WebSocket.connect) == "function" end)

CheckCap("getscriptbytecode", function() return type(getscriptbytecode) == "function" end)
CheckCap("decompile", function() return type(decompile) == "function" end)
CheckCap("getscripthash", function() return type(getscripthash) == "function" end)
CheckCap("getscripts", function() return type(getscripts) == "function" end)
CheckCap("getnilinstances", function() return type(getnilinstances) == "function" end)

CheckCap("cloneref", function() return type(cloneref) == "function" end)
CheckCap("getinstances", function() return type(getinstances) == "function" end)
CheckCap("firesignal", function() return type(firesignal) == "function" end)

CheckCap("VirtualInputManager", function() return game:GetService("VirtualInputManager") ~= nil end)
CheckCap("keypress", function() return type(keypress) == "function" end)
CheckCap("screenshot", function() return type(screenshot) == "function" end)
CheckCap("takescreenshot", function() return type(takescreenshot) == "function" end)
CheckCap("screenshot_protocol", function() return type(http_get) == "function" end)
CheckCap("getscreenshot", function() return type(getscreenshot) == "function" end)
CheckCap("capturescreen", function() return type(capturescreen) == "function" end)
CheckCap("MCP_ScreenshotFn", function() return type(getgenv) == "function" and type(getgenv().MCP_ScreenshotFn) == "function" end)

ExecutorName = DetectExecutor()
DetectPlatform()

local function NormalizedResponse(body)
    return { Body = body, StatusCode = 200, Success = true }
end

local function HttpGetFallbackRequest(fetch, opts)
    local method = string.upper(tostring(opts.Method or "GET"))
    if method == "GET" then
        return NormalizedResponse(fetch(opts.Url))
    end

    if method == "POST" then
        if opts.Headers and opts.Headers.Authorization then
            error("http_get/http_post cannot send Authorization headers. Use syn_request, syn.request, request, or http_request for authenticated cloud bridges.")
        end
        if Capabilities.http_post then
            return NormalizedResponse(http_post(opts.Url, opts.Body or "", "application/json"))
        end
        if type(game.HttpPost) == "function" then
            return NormalizedResponse(game:HttpPost(opts.Url, opts.Body or "", "application/json"))
        end
    end

    error("This executor only exposes http_get for GET requests. Use syn_request, syn.request, request, or http_request for " .. method .. " requests.")
end

local HTTPGet = Capabilities.http_get and http_get or function(url)
    return game:HttpGet(url)
end

local HTTPRequest
if Capabilities.request then
    HTTPRequest = request
elseif Capabilities.http_request then
    HTTPRequest = http_request
elseif Capabilities.syn_request then
    HTTPRequest = syn_request
elseif Capabilities.syn_request_method then
    HTTPRequest = syn.request
elseif Capabilities.http_get then
    HTTPRequest = function(opts)
        return HttpGetFallbackRequest(HTTPGet, opts)
    end
else
    HTTPRequest = function(opts)
        return HttpGetFallbackRequest(HTTPGet, opts)
    end
end

local function BridgeBase()
    local url = BridgeURL:gsub("/$", "")
    if url:sub(1, 7) == "http://" or url:sub(1, 8) == "https://" then
        return url
    end
    return "http://" .. url
end

local AuthToken = getgenv().MCP_AUTH_TOKEN or getgenv().mcp_auth_token

local function AuthHeaders(extra)
    local headers = extra or {}
    headers["Content-Type"] = headers["Content-Type"] or "application/json"
    if AuthToken and AuthToken ~= "" then
        headers["Authorization"] = "Bearer " .. AuthToken
    end
    return headers
end

local function SetThreadIdentity(level)
    if Capabilities.setthreadidentity then
        setthreadidentity(level)
    elseif Capabilities.setidentity then
        setidentity(level)
    end
end

local function SafeDecompile(script)
    if Capabilities.decompile then
        return decompile(script)
    end
    return nil
end

local function SafeGetBytecode(script)
    if Capabilities.getscriptbytecode then
        return getscriptbytecode(script)
    end
    return nil
end

local base64_encode
do
    local b = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    base64_encode = base64encode or function(data)
        return ((data:gsub(".", function(x)
            local r, byt = "", x:byte()
            for i = 8, 1, -1 do r = r .. (byt % 2^i - byt % 2^(i-1) > 0 and "1" or "0") end
            return r
        end) .. "0000"):gsub("%d%d%d?%d?%d?%d?", function(x)
            if #x < 6 then return "" end
            local c = 0
            for i = 1, 6 do c = c + (x:sub(i, i) == "1" and 2^(6-i) or 0) end
            return b:sub(c + 1, c + 1)
        end) .. ({ "", "==", "=" })[#data % 3 + 1])
    end
end

local function SimpleJSONEncode(value, seen)
    seen = seen or {}
    local t = type(value)

    if t == "nil" then return "null"
    elseif t == "boolean" then return value and "true" or "false"
    elseif t == "number" then
        if value ~= value then return "null" end -- NaN
        if value == math.huge then return "1e999" end
        if value == -math.huge then return "-1e999" end
        return tostring(value)
    elseif t == "string" then
        local escaped = value:gsub("\\", "\\\\"):gsub('"', '\\"'):gsub("\n", "\\n"):gsub("\r", "\\r"):gsub("\t", "\\t")
        return '"' .. escaped .. '"'
    elseif t == "Instance" then
        local ok, fullName = pcall(function() return value:GetFullName() end)
        return '"' .. (ok and fullName or tostring(value)):gsub('"', '\\"') .. '"'
    elseif t ~= "table" then
        return '"' .. tostring(value):gsub('"', '\\"') .. '"'
    end

    if seen[value] then return '"<cyclic>"' end
    seen[value] = true

    local isArray = true
    local count = 0
    for k, _ in pairs(value) do
        count = count + 1
        if type(k) ~= "number" then isArray = false break end
    end

    local parts = {}
    if isArray and count > 0 then
        for _, v in ipairs(value) do
            table.insert(parts, SimpleJSONEncode(v, seen))
        end
        seen[value] = nil
        return "[" .. table.concat(parts, ",") .. "]"
    else
        for k, v in pairs(value) do
            local keyStr = type(k) == "string" and k or tostring(k)
            table.insert(parts, '"' .. keyStr:gsub('"', '\\"') .. '":' .. SimpleJSONEncode(v, seen))
        end
        seen[value] = nil
        return "{" .. table.concat(parts, ",") .. "}"
    end
end

local LuaEncode
do
    local ok, encoded = pcall(function()
        return loadstring(game:HttpGet("https://raw.githubusercontent.com/chadhyatt/LuaEncode/refs/heads/master/src/LuaEncode.lua"))()
    end)
    if ok and type(encoded) == "function" then
        LuaEncode = encoded
    else
        LuaEncode = function(value, _)
            return SimpleJSONEncode(value)
        end
    end
end

local SANITIZE_MAX_DEPTH = 8
local SANITIZE_MAX_ENTRIES = 60
local SANITIZE_MAX_STRING = 500

local function SanitizeForOutput(value, depth, seen)
    depth = depth or 0
    local vt = typeof(value)

    if vt == "Instance" then
        local ok, fullName = pcall(function() return value:GetFullName() end)
        return ok and fullName or tostring(value)
    elseif vt == "string" then
        if #value > SANITIZE_MAX_STRING then
            return string.sub(value, 1, SANITIZE_MAX_STRING)
                .. "...(+" .. (#value - SANITIZE_MAX_STRING) .. " chars omitted)"
        end
        return value
    elseif vt == "number" or vt == "boolean" or vt == "nil" then
        return value
    elseif vt ~= "table" then
        return tostring(value)
    end

    if depth >= SANITIZE_MAX_DEPTH then return "<table: max depth reached>" end
    seen = seen or {}
    if seen[value] then return "<cyclic table>" end
    seen[value] = true

    local result = {}
    local count = 0
    local omitted = 0
    for k, v in pairs(value) do
        if count >= SANITIZE_MAX_ENTRIES then
            omitted = omitted + 1
        else
            count = count + 1
            local key = k
            if typeof(k) ~= "string" and typeof(k) ~= "number" then
                key = tostring(k)
            end
            result[key] = SanitizeForOutput(v, depth + 1, seen)
        end
    end
    if omitted > 0 then
        result["__omitted"] = omitted .. " more entries omitted"
    end
    seen[value] = nil
    return result
end

local function GenerateSessionGuid()
    local ok, guid = pcall(function() return HttpService:GenerateGUID(false) end)
    if ok and type(guid) == "string" and guid ~= "" then return guid end
    return tostring(os.clock()) .. "-" .. tostring(math.random(1, 1000000000))
end

local function GetStableClientSessionId()
    if type(getgenv().MCP_ClientSessionId) ~= "string" or getgenv().MCP_ClientSessionId == "" then
        getgenv().MCP_ClientSessionId = GenerateSessionGuid()
    end
    return getgenv().MCP_ClientSessionId
end

local function GetRegistrationInfo()
    local player = Players.LocalPlayer
    local placeName = "Unknown"
    pcall(function()
        local productInfo = MarketplaceService:GetProductInfo(game.PlaceId)
        placeName = productInfo.Name
    end)
    return {
        type = "register",
        username = player and player.Name or "Unknown",
        userId = player and player.UserId or 0,
        placeId = game.PlaceId,
        jobId = game.JobId,
        placeName = placeName,
        sessionId = GetStableClientSessionId(),
        mobile = true,
        executor = ExecutorName,
        platform = Platform,
        capabilities = Capabilities,
    }
end

local Callbacks = {}
local RawCallbacks = {}

local function FormatResponse(message, id, isError)
    if isError then
        return { error = tostring(message), success = false, id = id }
    end
    local output = SanitizeForOutput(message)
    if typeof(output) ~= "table" then output = { output } end
    return {
        output = LuaEncode(output, { Prettify = false }),
        success = true,
        id = id,
    }
end

local function HandleMessage(data)
    if Callbacks[data.type] then
        local success, result = pcall(function() return Callbacks[data.type](data) end)
        if success and result == nil then return nil end
        if not success then return FormatResponse(result, data.id, true) end
        if RawCallbacks[data.type] then
            return { output = tostring(result), success = true, id = data.id }
        end
        return FormatResponse(result, data.id, false)
    end
    return nil
end

Callbacks["anti-afk"] = function(data)
    local action = data.action or "status"

    if action == "enable" then
        -- Clear the opt-out flag so a re-executed connector also stays protected.
        getgenv().MCP_DisableAntiAFK = nil
        local active = AntiAFKEnsure()
        return {
            action = "enable",
            active = active,
            message = active
                and "Anti-AFK enabled: Player.Idled handler connected and ready."
                or "Anti-AFK could not be enabled (no LocalPlayer available).",
        }
    elseif action == "disable" then
        AntiAFKDisable()
        getgenv().MCP_DisableAntiAFK = true
        return {
            action = "disable",
            active = false,
            message = "Anti-AFK disabled: Player.Idled handler disconnected.",
        }
    end

    local active = AntiAFKConnection ~= nil
    return {
        action = "status",
        active = active,
        message = active
            and "Anti-AFK is active: the Player.Idled handler is connected."
            or "Anti-AFK is inactive: the Player.Idled handler is not connected.",
    }
end

Callbacks["execute"] = function(data)
    task.defer(function()
        SetThreadIdentity(8)
        local fn, compileErr = loadstring(data.source)
        if not fn then
            warn("[MCP execute] Compile error: " .. tostring(compileErr))
            return
        end
        local ok, runErr = pcall(fn)
        if not ok then
            warn("[MCP execute] Runtime error: " .. tostring(runErr))
        end
    end)
end

Callbacks["get-data-by-code"] = function(data)
    SetThreadIdentity(8)
    local fn, compileErr = loadstring(data.source)
    if not fn then
        error("Compile error: " .. tostring(compileErr))
    end
    return table.pack(fn())
end

RawCallbacks["get-console-output"] = true
Callbacks["get-console-output"] = function(data)
    local limit = math.max(1, math.min(tonumber(data.limit) or 20, 200))
    local logsOrder = data.logsOrder or "NewestFirst"
    local filter = data.filter
    local hasFilter = type(filter) == "string" and filter ~= ""
    local summaryOnly = data.summaryOnly == true

    local logs = LogService:GetLogHistory()
    local results = {}
    local matchedCount = 0
    local countsByLevel = {}

    local function matchesFilter(logEntry)
        if not hasFilter then return true end
        return string.find(logEntry.message, filter, 1, true) ~= nil
    end

    local MAX_LOG_MSG = 500
    local function formatMsg(msg)
        local out = tostring(msg or "")
        if #out > MAX_LOG_MSG then
            out = string.sub(out, 1, MAX_LOG_MSG) .. "...(+" .. (#out - MAX_LOG_MSG) .. " chars omitted)"
        end
        return out
    end

    if logsOrder == "NewestFirst" then
        for i = #logs, 1, -1 do
            local entry = logs[i]
            if not matchesFilter(entry) then continue end
            matchedCount = matchedCount + 1
            local lvl = entry.messageType and entry.messageType.Name or "Unknown"
            countsByLevel[lvl] = (countsByLevel[lvl] or 0) + 1
            if #results < limit then table.insert(results, entry) end
        end
    else
        for _, entry in ipairs(logs) do
            if not matchesFilter(entry) then continue end
            matchedCount = matchedCount + 1
            local lvl = entry.messageType and entry.messageType.Name or "Unknown"
            countsByLevel[lvl] = (countsByLevel[lvl] or 0) + 1
            if #results < limit then table.insert(results, entry) end
        end
    end

    local lines = {}
    if summaryOnly then
        table.insert(lines, string.format("Matched %d logs.", matchedCount))
        for lvl, count in pairs(countsByLevel) do
            table.insert(lines, string.format("%s: %d", lvl, count))
        end
        return table.concat(lines, "\n")
    end

    table.insert(lines, string.format("Displaying %d/%d logs:", #results, matchedCount))
    for _, entry in ipairs(results) do
        table.insert(lines, string.format("[%s t=%s] %s",
            entry.messageType.Name, tostring(entry.timestamp), formatMsg(entry.message)))
    end
    return table.concat(lines, "\n")
end

Callbacks["get-game-info"] = function(data)
    local okInfo, productInfo = pcall(function() return MarketplaceService:GetProductInfo(game.PlaceId) end)
    productInfo = okInfo and productInfo or {}
    local creator = productInfo.Creator or {}
    local info = {
        PlaceId = game.PlaceId,
        GameId = game.GameId,
        PlaceVersion = game.PlaceVersion,
        PlaceName = productInfo.Name or "Unknown",
        Creator = creator.Name or "Unknown",
        CreatorType = tostring(creator.CreatorType or "Unknown"),
        CreatorId = creator.CreatorTargetId or 0,
        JobId = game.JobId,
        LocalPlayer = Players.LocalPlayer and Players.LocalPlayer.Name or "Unknown",
        PlayerCount = #Players:GetPlayers(),
        MaxPlayers = Players.MaxPlayers,
        IsStudio = RunService:IsStudio(),
        Mobile = true,
        Executor = ExecutorName,
        Platform = Platform,
    }
    pcall(function()
        local RobloxReplicatedStorage = cloneref(game:GetService("RobloxReplicatedStorage"))
        info.ServerType = RobloxReplicatedStorage.GetServerType:InvokeServer()
    end)
    if data.includeDescription == true then
        info.PlaceDescription = productInfo.Description
    end
    return info
end

Callbacks["search-instances"] = function(data)
    local rootInstance = loadstring("return " .. data.root)()
    local instances = rootInstance:QueryDescendants(data.selector)
    local limit = math.max(1, math.min(tonumber(data.limit) or 20, 100))
    local results = {}
    for i, inst in ipairs(instances) do
        if i > limit then break end
        local fullName = inst.Name
        pcall(function() fullName = inst:GetFullName() end)
        table.insert(results, {
            Name = inst.Name,
            ClassName = inst.ClassName,
            Path = fullName,
            DebugId = inst:GetDebugId(),
        })
    end
    return { count = #instances, limited = #instances > limit, results = results }
end

Callbacks["get-descendants-tree"] = function(data)
    local rootInstance = loadstring("return " .. data.root)()
    assert(typeof(rootInstance) == "Instance", "Root path did not resolve to a valid Instance.")
    local maxDepth = math.max(0, math.min(tonumber(data.maxDepth) or 2, 5))
    local maxChildren = math.max(1, math.min(tonumber(data.maxChildren) or 20, 30))
    local classFilter = data.classFilter or ""
    local hasFilter = classFilter ~= ""
    local summaryOnly = data.summaryOnly == true
    local MAX_NODES = 300
    local nodeBudget = MAX_NODES
    local budgetHit = false

    if summaryOnly then
        local classCounts = {}
        local visited, matched = 0, 0
        local function walk(inst, depth)
            if depth > maxDepth then return end
            for _, child in inst:GetChildren() do
                visited = visited + 1
                if not hasFilter or child:IsA(classFilter) then
                    matched = matched + 1
                    classCounts[child.ClassName] = (classCounts[child.ClassName] or 0) + 1
                end
                if depth < maxDepth then walk(child, depth + 1) end
            end
        end
        walk(rootInstance, 1)
        return {
            Root = { Name = rootInstance.Name, ClassName = rootInstance.ClassName, ChildCount = #rootInstance:GetChildren() },
            MaxDepth = maxDepth,
            ClassFilter = hasFilter and classFilter or nil,
            VisitedDescendants = visited,
            MatchedDescendants = matched,
            ClassCounts = classCounts,
        }
    end

    local function buildTree(inst, depth)
        if depth > maxDepth then return nil end
        local children = inst:GetChildren()
        local childNodes = {}
        local shown = 0
        local total = #children
        for _, child in ipairs(children) do
            if shown >= maxChildren then break end
            if nodeBudget <= 0 then budgetHit = true break end
            if hasFilter and not child:IsA(classFilter) then
                if depth < maxDepth then
                    local subtree = buildTree(child, depth + 1)
                    if subtree and subtree.Children and #subtree.Children > 0 then
                        table.insert(childNodes, subtree)
                        shown = shown + 1
                    end
                end
            else
                nodeBudget = nodeBudget - 1
                local node = { Name = child.Name, ClassName = child.ClassName, ChildCount = #child:GetChildren() }
                if depth < maxDepth and node.ChildCount > 0 then
                    local subtree = buildTree(child, depth + 1)
                    if subtree then node.Children = subtree.Children end
                end
                table.insert(childNodes, node)
                shown = shown + 1
            end
        end
        return {
            Name = inst.Name,
            ClassName = inst.ClassName,
            ChildCount = total,
            TruncatedAt = shown < total and shown or nil,
            Children = childNodes,
        }
    end

    local tree = buildTree(rootInstance, 0)
    if budgetHit and type(tree) == "table" then
        tree.Note = "Output capped at " .. MAX_NODES .. " nodes. Narrow with classFilter, lower maxDepth, or summaryOnly=true."
    end
    return tree
end

Callbacks["type-text-box"] = function(data)
    local path = data.path
    local text = data.string or data.text
    local enter = data.enter
    local useKeyPress = data.useKeyPress

    local textBox
    if typeof(path) == "string" then
        textBox = loadstring("return " .. path)()
    else
        textBox = path
    end

    assert(typeof(textBox) == "Instance", "Path did not resolve to a valid Instance.")
    assert(textBox:IsA("TextBox"), "Resolved Instance is not a TextBox.")

    textBox:CaptureFocus()
    task.wait(0.05)

    if useKeyPress and Capabilities.VirtualInputManager then
        local okVim, VirtualInputManager = pcall(function() return game:GetService("VirtualInputManager") end)
        if okVim and VirtualInputManager then
            local okType = pcall(function()
                for i = 1, #text do
                    VirtualInputManager:SendTextInput(text:sub(i, i), nil, game)
                    task.wait(0.01)
                end
            end)
            if not okType then
                textBox.Text = text
            end
        else
            textBox.Text = text
        end
    else
        textBox.Text = text
    end

    if enter then
        textBox:ReleaseFocus(true)
    else
        textBox:ReleaseFocus(false)
    end

    return { status = "success", message = "Successfully typed into TextBox." }
end

Callbacks["click-button"] = function(data)
    local path = data.path
    local action = data.Action or data.action

    local button
    if typeof(path) == "string" then
        local fn, err = loadstring("return " .. path)
        assert(fn, "Invalid button path: " .. tostring(err))
        button = fn()
    else
        button = path
    end

    assert(typeof(button) == "Instance", "Path did not resolve to a valid Instance.")
    assert(button:IsA("GuiButton"), "Resolved Instance is not a GuiButton.")

    if not Capabilities.firesignal then
        if Capabilities.VirtualInputManager then
            local okVim, VirtualInputManager = pcall(function() return game:GetService("VirtualInputManager") end)
            if okVim and VirtualInputManager then
                local cx = math.floor(button.AbsolutePosition.X + button.AbsoluteSize.X / 2)
                local cy = math.floor(button.AbsolutePosition.Y + button.AbsoluteSize.Y / 2 + 36)
                local okClick = pcall(function()
                    VirtualInputManager:SendMouseButtonEvent(cx, cy, 0, true, game, 1)
                    task.wait(0.05)
                    VirtualInputManager:SendMouseButtonEvent(cx, cy, 0, false, game, 1)
                end)
                if okClick then
                    return { status = "success", message = string.format("Simulated click at (%d, %d) on button (firesignal unavailable).", cx, cy) }
                end
            end
        end
        error("Your executor does not support 'firesignal' or VirtualInputManager click simulation.")
    end

    local Signals = { "Activated", "MouseButton1Down", "MouseButton2Down", "MouseButton1Click", "MouseButton2Click" }
    if action then
        assert(table.find(Signals, action), "Invalid action. Valid: " .. table.concat(Signals, ", "))
        firesignal(button[action])
    else
        for _, sig in ipairs(Signals) do
            pcall(function() firesignal(button[sig]) end)
        end
    end
    return { status = "success", message = "Successfully fired click signals on Button." }
end

RawCallbacks["get-script-content"] = true
Callbacks["get-script-content"] = function(data)
    local scriptObj = nil
    if type(data.debugId) == "string" and data.debugId ~= "" and type(getscripts) == "function" then
        for _, s in ipairs(getscripts()) do
            local okId, id = pcall(function() return s:GetDebugId() end)
            if okId and id == data.debugId then
                scriptObj = s
                break
            end
        end
    end
    if not scriptObj and type(data.source) == "string" and data.source ~= "" then
        local fn, err = loadstring(data.source)
        assert(fn, "Invalid script getter source: " .. tostring(err))
        scriptObj = fn()
    elseif not scriptObj and typeof(data.script) == "string" and data.script ~= "" then
        local fn, err = loadstring("return " .. data.script)
        assert(fn, "Invalid script path: " .. tostring(err))
        scriptObj = fn()
    elseif not scriptObj and typeof(data.script) == "Instance" then
        scriptObj = data.script
    end
    assert(typeof(scriptObj) == "Instance" and scriptObj:IsA("LuaSourceContainer"),
        "Path did not resolve to a LuaSourceContainer.")

    local source = SafeDecompile(scriptObj)
    if not source then
        local bytecode = SafeGetBytecode(scriptObj)
        if bytecode then
            return "-- Bytecode retrieved but decompiler not available on this executor.\n-- Bytecode length: " .. #bytecode .. " bytes"
        end
        error("Neither decompile() nor getscriptbytecode() is available on this executor. Script inspection is limited.")
    end

    local lines = string.split(source, "\n")
    local totalLines = #lines
    local maxLines = math.max(1, math.min(tonumber(data.maxLines) or 80, 2000))
    local startLine = data.startLine and math.max(1, math.min(math.floor(tonumber(data.startLine) or 1), totalLines)) or 1
    local reqEnd = data.endLine and math.max(startLine, math.min(math.floor(tonumber(data.endLine) or totalLines), totalLines)) or totalLines
    local endLine = math.min(reqEnd, startLine + maxLines - 1)
    local slice = {}
    for i = startLine, endLine do
        table.insert(slice, lines[i])
    end
    local footer = ""
    if endLine < reqEnd then
        footer = string.format("\n-- Output truncated to %d lines. Rerun with startLine=%d or a tighter range to continue.", maxLines, endLine + 1)
    end
    return string.format("-- Lines %d-%d of %d\n%s%s", startLine, endLine, totalLines, table.concat(slice, "\n"), footer)
end

Callbacks["script-grep"] = function(data)
    if not Capabilities.getscripts then
        error("getscripts() is not available on this executor. Script grep is unavailable.")
    end

    local pattern = data.pattern
    local limit = math.max(1, math.min(tonumber(data.limit) or 10, 50))
    local isRegex = data.regex == true
    local results = {}

    for _, script in ipairs(getscripts()) do
        if #results >= limit then break end
        local source = SafeDecompile(script)
        if source then
            local found = false
            if isRegex then
                found = pcall(string.find, source, pattern) and string.find(source, pattern) ~= nil
            else
                found = string.find(source, pattern, 1, true) ~= nil
            end
            if found then
                local name = script.Name
                pcall(function() name = script:GetFullName() end)
                table.insert(results, { Name = name, ClassName = script.ClassName })
            end
        end
    end

    return { count = #results, results = results }
end

RawCallbacks["describe-screen"] = true
Callbacks["describe-screen"] = function(data)
    local Workspace = game:GetService("Workspace")
        local maxItems = math.max(5, math.min(tonumber(data.maxItems) or 40, 120))
        local lines = {}
        local function add(s) table.insert(lines, s) end

        local cam = Workspace.CurrentCamera
        local vw, vh = 1280, 720
        if cam then
            pcall(function() vw = cam.ViewportSize.X; vh = cam.ViewportSize.Y end)
            if vw <= 0 then vw = 1280 end
            if vh <= 0 then vh = 720 end
        end

        local function quad(x, y)
            local col = (x < vw / 3) and "left" or (x > vw * 2 / 3) and "right" or "center"
            local row = (y < vh / 3) and "top" or (y > vh * 2 / 3) and "bottom" or "middle"
            if row == "middle" and col == "center" then return "center" end
            return row .. "-" .. col
        end

        add(string.format("SCREEN %dx%d (text view - executor cannot capture pixels)", math.floor(vw), math.floor(vh)))

        local player = Players.LocalPlayer
        local localHRP = nil
        if player then
            local hudParts = {}
            local char = player.Character
            if char then
                local hum = char:FindFirstChildOfClass("Humanoid")
                if hum then
                    table.insert(hudParts, string.format("HP %d/%d", math.floor(hum.Health), math.floor(hum.MaxHealth)))
                    table.insert(hudParts, string.format("walkspeed %d", math.floor(hum.WalkSpeed)))
                end
                localHRP = char:FindFirstChild("HumanoidRootPart")
                if localHRP then
                    local p = localHRP.Position
                    table.insert(hudParts, string.format("pos (%d, %d, %d)", math.floor(p.X), math.floor(p.Y), math.floor(p.Z)))
                end
                local tool = char:FindFirstChildOfClass("Tool")
                if tool then table.insert(hudParts, string.format("tool %q", tool.Name)) end
            end
            local ls = player:FindFirstChild("leaderstats")
            if ls then
                for _, stat in ls:GetChildren() do
                    local okv, v = pcall(function() return stat.Value end)
                    if okv then table.insert(hudParts, string.format("%s=%s", stat.Name, tostring(v))) end
                end
            end
            if #hudParts > 0 then add("HUD: " .. table.concat(hudParts, ", ")) end
        end

        local uiList = {}
        if player then
            local pg = player:FindFirstChildOfClass("PlayerGui")
            if pg then
                local function scan(parent, depth)
                    if depth > 6 or #uiList >= maxItems then return end
                    for _, child in parent:GetChildren() do
                        if #uiList >= maxItems then break end
                        local vis = true
                        pcall(function() vis = child.Visible end)
                        if vis then
                            local cls, text = nil, nil
                            if child:IsA("TextButton") then cls = "Button"; text = child.Text
                            elseif child:IsA("ImageButton") then cls = "ImageButton"
                            elseif child:IsA("TextLabel") then cls = "Label"; text = child.Text
                            elseif child:IsA("TextBox") then cls = "TextBox"; text = (child.Text ~= "" and child.Text) or child.PlaceholderText
                            end
                            if cls then
                                local where = ""
                                pcall(function()
                                    local ap, asz = child.AbsolutePosition, child.AbsoluteSize
                                    if asz.X > 0 and asz.Y > 0 then
                                        local cx, cy = ap.X + asz.X / 2, ap.Y + asz.Y / 2
                                        if cx >= 0 and cy >= 0 and cx <= vw and cy <= vh then
                                            where = " @ " .. quad(cx, cy)
                                        else
                                            where = " @ offscreen"
                                        end
                                    end
                                end)
                                local t = (text and text ~= "") and (" " .. string.format("%q", string.sub(text, 1, 40))) or ""
                                table.insert(uiList, string.format("[%s]%s%s", cls, t, where))
                            end
                        end
                        scan(child, depth + 1)
                    end
                end
                for _, gui in pg:GetChildren() do
                    if gui:IsA("ScreenGui") then
                        local en = false
                        pcall(function() en = gui.Enabled end)
                        if en then scan(gui, 0) end
                    end
                end
            end
        end
        add("")
        if #uiList > 0 then
            add(string.format("VISIBLE UI (%d):", #uiList))
            for _, u in uiList do add("  " .. u) end
        else
            add("VISIBLE UI: none detected")
        end

        local entities = {}
        local offCount = 0
        if cam then
            local candidates = {}
            for _, pl in Players:GetPlayers() do
                if pl ~= player and pl.Character then
                    local hrp = pl.Character:FindFirstChild("HumanoidRootPart")
                    if hrp then table.insert(candidates, { name = pl.Name, hrp = hrp, kind = "Player" }) end
                end
            end
            local scanned = 0
            local localChar = player and player.Character
            for _, m in Workspace:GetChildren() do
                if scanned >= 300 then break end
                scanned = scanned + 1
                if m:IsA("Model") and m ~= localChar then
                    local hum = m:FindFirstChildOfClass("Humanoid")
                    if hum then
                        local hrp = m:FindFirstChild("HumanoidRootPart") or m.PrimaryPart
                        if hrp then table.insert(candidates, { name = m.Name, hrp = hrp, kind = "NPC" }) end
                    end
                end
            end
            for _, c in candidates do
                if #entities >= maxItems then break end
                local okp, sv, onScreen = pcall(function()
                    local v, vis = cam:WorldToViewportPoint(c.hrp.Position)
                    return v, vis
                end)
                if okp and sv then
                    local dist = localHRP and math.floor((c.hrp.Position - localHRP.Position).Magnitude) or -1
                    if onScreen and sv.Z > 0 then
                        table.insert(entities, {
                            s = string.format("%s %q%s @ %s", c.kind, c.name, (dist >= 0 and (" dist " .. dist) or ""), quad(sv.X, sv.Y)),
                            d = dist,
                        })
                    else
                        offCount = offCount + 1
                    end
                end
            end
            table.sort(entities, function(a, b)
                local da = a.d >= 0 and a.d or 1e9
                local db = b.d >= 0 and b.d or 1e9
                return da < db
            end)
        end
        add("")
        if #entities > 0 then
            add(string.format("ON-SCREEN ENTITIES (%d, nearest first):", #entities))
            for _, e in entities do add("  " .. e.s) end
        else
            add("ON-SCREEN ENTITIES: none")
        end
        if offCount > 0 then add(string.format("(+%d more entities off-screen)", offCount)) end

        return table.concat(lines, "\n")
end

RawCallbacks["client-screenshot"] = true
Callbacks["client-screenshot"] = function(data)
    local maxWidth = tonumber(data.maxWidth) or 1280
    maxWidth = math.max(256, math.min(maxWidth, 2560))
    local quality = tonumber(data.quality) or 80
    quality = math.max(20, math.min(quality, 100))

    local screenshotData = nil
    local format = "png"

    -- Passing an undefined global (e.g. delta_screenshot) is just nil, and this
    -- avoids the array-with-nil-holes pitfall that ipairs would stop on.
    local function tryCapture(fn)
        if screenshotData or type(fn) ~= "function" then return end
        local ok, res = pcall(fn)
        if ok and type(res) == "string" and #res > 0 then
            screenshotData = res
        end
    end

    -- 1) User-supplied hook (set before loading the connector).
    tryCapture(getgenv and getgenv().MCP_ScreenshotFn)
    -- 2) Every known executor capture function (desktop + mobile).
    tryCapture(screenshot)
    tryCapture(takescreenshot)
    tryCapture(getscreenshot)
    tryCapture(capturescreen)
    tryCapture(delta_screenshot)
    if type(syn) == "table" then tryCapture(syn.screenshot) end

    -- 3) File-write executors: capture writes a file, read it back.
    if not screenshotData and type(writefile) == "function" and type(readfile) == "function" then
        local tempPath = "mcp_screenshot_temp.png"
        pcall(function()
            local function tryFile(fn)
                if screenshotData or type(fn) ~= "function" then return end
                local fileData = fn()
                if fileData then
                    writefile(tempPath, fileData)
                    screenshotData = readfile(tempPath)
                end
            end
            tryFile(screenshot)
            tryFile(takescreenshot)
            tryFile(getscreenshot)
            tryFile(capturescreen)
        end)
        pcall(function()
            if isfile and isfile(tempPath) then delfile(tempPath) end
        end)
    end

    -- 4) Custom URI schemes (some cloud/mobile executors).
    if not screenshotData and type(HTTPGet) == "function" then
        local schemes = { "screenshot://capture", "vsphone://screenshot", "delta://screenshot" }
        for _, uri in ipairs(schemes) do
            if not screenshotData then
                local ok, res = pcall(HTTPGet, uri)
                if ok and type(res) == "string" and #res > 100 then
                    screenshotData = res
                end
            end
        end
    end

    if not screenshotData then
        return HttpService:JSONEncode({
            error = "Client-side screenshot is not supported by this executor. Set getgenv().MCP_ScreenshotFn = function() return <base64 png> end before loading the connector to add support.",
            success = false,
        })
    end

    local base64Data
    if screenshotData:match("^data:image/") then
        base64Data = screenshotData
    elseif screenshotData:match("^[A-Za-z0-9+/=]+$") then
        base64Data = "data:image/" .. format .. ";base64," .. screenshotData
    else
        base64Data = "data:image/" .. format .. ";base64," .. base64_encode(screenshotData)
    end

    -- Upload to paste-void so the (possibly large) image comes back as a small
    -- URL instead of pushing full base64 through the mobile bridge, which is a
    -- common reason mobile screenshots fail. API accepts a data URI directly.
    local uploadOk, uploadResp = pcall(function()
        return HTTPRequest({
            Url = "https://pastevoid.lovable.app/api/upload-image",
            Method = "POST",
            Headers = { ["Content-Type"] = "application/json" },
            Body = HttpService:JSONEncode({ image = base64Data }),
        })
    end)
    if uploadOk and uploadResp and uploadResp.Body then
        local ok, parsed = pcall(function() return HttpService:JSONDecode(uploadResp.Body) end)
        if ok and type(parsed) == "table" then
            local url = parsed.directUrl or parsed.rawUrl or parsed.imageUrl or parsed.url
            if url then
                return HttpService:JSONEncode({
                    imageUrl = url,
                    mimeType = "image/" .. format,
                    success = true,
                    width = maxWidth,
                    source = "client-upload",
                })
            end
        end
    end

    return HttpService:JSONEncode({
        imageBase64 = base64Data,
        mimeType = "image/" .. format,
        success = true,
        width = maxWidth,
        source = "client",
    })
end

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

local function safeDecompileScript(script)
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

Callbacks["scan-anticheat"] = function(data)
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
                        if inst:IsA("ModuleScript") then extra.scriptType = "ModuleScript"
                        elseif inst:IsA("LocalScript") then extra.scriptType = "LocalScript"
                        elseif inst:IsA("Script") then extra.scriptType = "Script"
                        elseif inst:IsA("RemoteEvent") or inst:IsA("RemoteFunction") then extra.remoteType = inst.ClassName
                        elseif inst:IsA("BasePart") or inst:IsA("Model") then
                            local pos = nil
                            if inst:IsA("BasePart") then pos = inst.Position
                            elseif inst.PrimaryPart then pos = inst.PrimaryPart.Position end
                            if pos then extra.position = { x = math.floor(pos.X), y = math.floor(pos.Y), z = math.floor(pos.Z) } end
                        end
                    end)
                    table.insert(findings.nameMatches, {
                        name = name, className = inst.ClassName,
                        path = safeGetFullName(inst), matchedPattern = pattern,
                        extra = next(extra) ~= nil and extra or nil,
                    })
                end
                break
            end
        end
    end

    local Workspace = game:GetService("Workspace")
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
            local source = safeDecompileScript(script)
            if source then
                scriptsScanned += 1
                local matchedPatterns = {}
                for _, ac in AC_SOURCE_PATTERNS do
                    if string.find(source, ac.pattern, 1, true) then
                        if not matchedPatterns[ac.category] then
                            matchedPatterns[ac.category] = {}
                        end
                        table.insert(matchedPatterns[ac.category], { pattern = ac.pattern, severity = ac.severity })
                    end
                end

                if next(matchedPatterns) ~= nil then
                    local categories = {}
                    local maxSeverity = "low"
                    for category, matches in matchedPatterns do
                        table.insert(categories, category)
                        for _, m in matches do
                            if m.severity == "high" then maxSeverity = "high"
                            elseif m.severity == "medium" and maxSeverity ~= "high" then maxSeverity = "medium" end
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
                        scriptName = scriptName, scriptPath = scriptPath,
                        categories = categories, maxSeverity = maxSeverity,
                        matchedPatterns = matchedPatterns, snippet = snippet,
                    })
                end
            end
        end
        findings.summary.scriptsScanned = scriptsScanned
    end

    pcall(function()
        for _, root in searchRoots do
            for _, descendant in root:GetDescendants() do
                if descendant:IsA("RemoteEvent") or descendant:IsA("RemoteFunction") then
                    local name = string.lower(descendant.Name)
                    for _, kw in ipairs({ "report", "flag", "kick", "ban", "detect", "exploit", "cheat", "log", "alert", "notify", "webhook" }) do
                        if string.find(name, kw, 1, true) then
                            table.insert(findings.remoteReports, {
                                name = descendant.Name, className = descendant.ClassName,
                                path = safeGetFullName(descendant), matchedKeyword = kw,
                            })
                            break
                        end
                    end
                end
            end
        end
    end)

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
end

Callbacks["anticheat-bypass"] = function(data)
    local target = data.target or "auto"
    local bypassMode = data.mode == "aggressive" and "aggressive" or "safe"
    local Workspace = game:GetService("Workspace")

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

            local source = safeDecompileScript(script)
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
                    table.insert(scanResult, { name = scriptName, path = scriptPath, checks = detectedChecks })
                end
            end
        end
    end

    local reportRemotePaths = {}
    do
        local seenRemote = {}
        local roots = { game:GetService("ReplicatedStorage"), Workspace }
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
end

local SYSTEM_KEYWORDS = {
    quest = {"quest", "mission", "objective", "task", "daily", "challenge"},
    shop = {"shop", "store", "market", "buy", "purchase", "merchant", "vendor"},
    collection = {"collect", "gather", "harvest", "mine", "chop", "farm", "drop", "loot", "pickup"},
    submit = {"submit", "turnin", "turn_in", "deliver", "claim", "reward", "complete"},
    teleport = {"teleport", "portal", "warp", "travel", "fasttravel", "fast_travel"},
    npc = {"npc", "dialog", "talk", "conversation", "speaker"},
    zone = {"zone", "area", "region", "territory", "spawn", "safe"},
    currency = {"currency", "coin", "money", "cash", "gem", "diamond", "gold"},
    inventory = {"inventory", "backpack", "storage", "item", "tool", "equip"},
    upgrade = {"upgrade", "enhance", "enchant", "forge", "craft", "rebirth", "prestige"},
    pet = {"pet", "egg", "hatch", "companion", "creature"},
    trading = {"trade", "exchange", "swap"},
    leaderboard = {"leaderboard", "ranking", "topplayer"},
}

Callbacks["get-player-state"] = function(data)
    local player = Players.LocalPlayer
    if not player then return { error = "No local player found." } end

    local character = player.Character
    local humanoid = character and character:FindFirstChildOfClass("Humanoid")
    local rootPart = character and character:FindFirstChild("HumanoidRootPart")

    local leaderstats = nil
    local lsFolder = player:FindFirstChild("leaderstats")
    if lsFolder then
        leaderstats = {}
        for _, stat in lsFolder:GetChildren() do
            local val = nil
            pcall(function() val = stat.Value end)
            leaderstats[stat.Name] = { value = val, className = stat.ClassName }
        end
    end

    local attributes = nil
    pcall(function()
        local attrNames = player:GetAttributes()
        if next(attrNames) then
            attributes = {}
            for name, value in attrNames do attributes[name] = value end
        end
    end)

    local backpack = nil
    if player.Backpack then
        backpack = {}
        for _, item in player.Backpack:GetChildren() do
            table.insert(backpack, { name = item.Name, className = item.ClassName })
        end
    end

    local equippedTool = nil
    if character then
        local tool = character:FindFirstChildOfClass("Tool")
        if tool then equippedTool = tool.Name end
    end

    local playerDataFolders = {}
    for _, child in player:GetChildren() do
        if child:IsA("Folder") or child:IsA("Configuration") then
            local folderData = { name = child.Name, className = child.ClassName, children = {} }
            for _, subChild in child:GetChildren() do
                local val = nil
                pcall(function() val = subChild.Value end)
                table.insert(folderData.children, { name = subChild.Name, className = subChild.ClassName, value = val })
            end
            if #folderData.children > 0 then table.insert(playerDataFolders, folderData) end
        end
    end

    local visibleGuis = {}
    local playerGui = player:FindFirstChildOfClass("PlayerGui")
    if playerGui then
        for _, gui in playerGui:GetChildren() do
            if gui:IsA("ScreenGui") then
                local isVisible = false
                pcall(function() isVisible = gui.Enabled end)
                if isVisible then
                    table.insert(visibleGuis, { name = gui.Name, path = safeGetFullName(gui), childCount = #gui:GetChildren() })
                end
            end
        end
    end

    local nearby = {}
    local Workspace = game:GetService("Workspace")
    if rootPart then
        local pos = rootPart.Position
        for _, descendant in Workspace:GetDescendants() do
            if #nearby >= 15 then break end
            if descendant:IsA("BasePart") or descendant:IsA("Model") then
                local partPos = nil
                pcall(function()
                    if descendant:IsA("BasePart") then partPos = descendant.Position
                    elseif descendant:IsA("Model") and descendant.PrimaryPart then partPos = descendant.PrimaryPart.Position end
                end)
                if partPos then
                    local dist = (pos - partPos).Magnitude
                    if dist <= 50 then
                        local name = descendant.Name:lower()
                        local interesting = false
                        for _, keywords in pairs(SYSTEM_KEYWORDS) do
                            for _, kw in ipairs(keywords) do
                                if string.find(name, kw, 1, true) then interesting = true break end
                            end
                            if interesting then break end
                        end
                        local hasHumanoid = false
                        if descendant:IsA("Model") then
                            pcall(function() hasHumanoid = descendant:FindFirstChildOfClass("Humanoid") ~= nil end)
                        end
                        if interesting or hasHumanoid then
                            table.insert(nearby, {
                                name = descendant.Name, className = descendant.ClassName,
                                path = safeGetFullName(descendant), distance = math.floor(dist),
                                hasHumanoid = hasHumanoid,
                            })
                        end
                    end
                end
            end
        end
    end

    local camera = game:GetService("Workspace").CurrentCamera
    local cameraInfo = nil
    if camera then
        cameraInfo = { subject = nil, cameraType = nil }
        pcall(function()
            if camera.CameraSubject then cameraInfo.subject = tostring(camera.CameraSubject) end
            cameraInfo.cameraType = tostring(camera.CameraType)
        end)
    end

    return {
        player = {
            name = player.Name, userId = player.UserId,
            displayName = player.DisplayName, accountAge = player.AccountAge,
            team = player.Team and player.Team.Name or nil,
        },
        character = character and {
            name = character.Name,
            health = humanoid and humanoid.Health or nil,
            maxHealth = humanoid and humanoid.MaxHealth or nil,
            walkSpeed = humanoid and humanoid.WalkSpeed or nil,
            jumpPower = humanoid and humanoid.JumpPower or nil,
            state = humanoid and tostring(humanoid:GetState()) or nil,
            position = rootPart and {
                x = math.floor(rootPart.Position.X * 10) / 10,
                y = math.floor(rootPart.Position.Y * 10) / 10,
                z = math.floor(rootPart.Position.Z * 10) / 10,
            } or nil,
        } or nil,
        leaderstats = leaderstats,
        attributes = attributes,
        backpack = backpack,
        equippedTool = equippedTool,
        playerDataFolders = #playerDataFolders > 0 and playerDataFolders or nil,
        visibleGuis = #visibleGuis > 0 and visibleGuis or nil,
        nearby = #nearby > 0 and nearby or nil,
        camera = cameraInfo,
    }
end

Callbacks["get-game-guis"] = function(data)
    local player = Players.LocalPlayer
    if not player then return { error = "No local player found." } end

    local includeHidden = data.includeHidden == true
    local maxDepth = math.max(1, math.min(tonumber(data.maxDepth) or 3, 6))
    local limit = math.max(1, math.min(tonumber(data.limit) or 10, 30))
    local guiFilter = data.guiFilter or ""

    local playerGui = player:FindFirstChildOfClass("PlayerGui")
    if not playerGui then return { error = "No PlayerGui found." } end

    local results = {}
    local function scanGui(gui, depth)
        if #results >= limit or depth > maxDepth then return end
        for _, child in gui:GetChildren() do
            if #results >= limit then break end
            local isInteractive = child:IsA("GuiButton") or child:IsA("TextBox") or child:IsA("GuiObject")
            local hasText = false
            pcall(function() hasText = type(child.Text) == "string" and #child.Text > 0 end)
            if isInteractive or hasText then
                local entry = {
                    name = child.Name, className = child.ClassName,
                    path = safeGetFullName(child), depth = depth,
                }
                if hasText then pcall(function() entry.text = child.Text end) end
                if child:IsA("GuiButton") then entry.type = "button" end
                if child:IsA("TextBox") then entry.type = "textbox" end
                table.insert(results, entry)
            end
            if child:IsA("GuiContainer") or child:IsA("Frame") or child:IsA("ScrollingFrame") then
                scanGui(child, depth + 1)
            end
        end
    end

    for _, gui in playerGui:GetChildren() do
        if #results >= limit then break end
        if gui:IsA("ScreenGui") then
            local isVisible = false
            pcall(function() isVisible = gui.Enabled end)
            if includeHidden or isVisible then
                if guiFilter == "" or string.find(string.lower(gui.Name), string.lower(guiFilter), 1, true) then
                    table.insert(results, { name = gui.Name, className = gui.ClassName, path = safeGetFullName(gui), depth = 0, type = "screengui", enabled = isVisible })
                    scanGui(gui, 1)
                end
            end
        end
    end

    return { count = #results, guis = results }
end

Callbacks["trace-game-activity"] = function(data)
    local duration = math.max(1, math.min(tonumber(data.duration) or 5, 30))
    local player = Players.LocalPlayer
    if not player then return { error = "No local player found." } end

    local function snapshot()
        local char = player.Character
        local humanoid = char and char:FindFirstChildOfClass("Humanoid")
        local rootPart = char and char:FindFirstChild("HumanoidRootPart")
        local leaderstats = player:FindFirstChild("leaderstats")
        local stats = {}
        if leaderstats then
            for _, stat in leaderstats:GetChildren() do
                local val = nil
                pcall(function() val = stat.Value end)
                stats[stat.Name] = val
            end
        end
        local backpack = {}
        if player.Backpack then
            for _, item in player.Backpack:GetChildren() do
                table.insert(backpack, item.Name)
            end
        end
        local equipped = nil
        if char then
            local tool = char:FindFirstChildOfClass("Tool")
            if tool then equipped = tool.Name end
        end
        local visibleGuis = {}
        local playerGui = player:FindFirstChildOfClass("PlayerGui")
        if playerGui then
            for _, gui in playerGui:GetChildren() do
                if gui:IsA("ScreenGui") then
                    local vis = false
                    pcall(function() vis = gui.Enabled end)
                    if vis then table.insert(visibleGuis, gui.Name) end
                end
            end
        end
        return {
            stats = stats,
            backpack = backpack,
            equippedTool = equipped,
            position = rootPart and { x = math.floor(rootPart.Position.X), y = math.floor(rootPart.Position.Y), z = math.floor(rootPart.Position.Z) } or nil,
            health = humanoid and humanoid.Health or nil,
            visibleGuis = visibleGuis,
        }
    end

    local before = snapshot()
    task.wait(duration)
    local after = snapshot()

    local delta = { changes = {}, duration = duration }
    for key, val in before.stats do
        if after.stats[key] ~= val then
            delta.changes[key] = { before = val, after = after.stats[key] }
        end
    end
    if before.equippedTool ~= after.equippedTool then
        delta.changes.equippedTool = { before = before.equippedTool, after = after.equippedTool }
    end
    if before.health ~= after.health then
        delta.changes.health = { before = before.health, after = after.health }
    end
    local beforeGuis = table.concat(before.visibleGuis, ",")
    local afterGuis = table.concat(after.visibleGuis, ",")
    if beforeGuis ~= afterGuis then
        delta.changes.visibleGuis = { before = before.visibleGuis, after = after.visibleGuis }
    end
    if before.position and after.position then
        if before.position.x ~= after.position.x or before.position.y ~= after.position.y or before.position.z ~= after.position.z then
            delta.changes.position = { before = before.position, after = after.position }
        end
    end
    local beforeBackpack = table.concat(before.backpack, ",")
    local afterBackpack = table.concat(after.backpack, ",")
    if beforeBackpack ~= afterBackpack then
        delta.changes.backpack = { before = before.backpack, after = after.backpack }
    end

    return delta
end

Callbacks["find-game-systems"] = function(data)
    local maxResults = math.max(5, math.min(tonumber(data.maxResults) or 50, 200))
    local Workspace = game:GetService("Workspace")
    local ReplicatedStorage = game:GetService("ReplicatedStorage")
    local found = {}
    local seen = {}

    local function checkInstance(inst)
        if #found >= maxResults then return end
        local name = string.lower(inst.Name)
        for systemType, keywords in pairs(SYSTEM_KEYWORDS) do
            for _, kw in ipairs(keywords) do
                if string.find(name, kw, 1, true) then
                    local id = inst:GetDebugId()
                    if not seen[id] then
                        seen[id] = true
                        table.insert(found, {
                            name = inst.Name, className = inst.ClassName,
                            path = safeGetFullName(inst), systemType = systemType,
                            matchedKeyword = kw,
                        })
                    end
                    break
                end
            end
        end
    end

    for _, root in ipairs({ ReplicatedStorage, Workspace, game:GetService("StarterPlayer") }) do
        pcall(function()
            for _, descendant in root:GetDescendants() do
                checkInstance(descendant)
            end
        end)
    end

    local byType = {}
    for _, item in found do
        if not byType[item.systemType] then byType[item.systemType] = {} end
        table.insert(byType[item.systemType], item.name)
    end

    return { totalFound = #found, systems = found, byType = byType }
end

Callbacks["get-ai-script-context"] = function(data)
    data = type(data) == "table" and data or {}
    local goal = type(data.goal) == "string" and string.sub(data.goal, 1, 500) or ""
    local includeUi = data.includeUi ~= false
    local includeSystems = data.includeSystems ~= false
    local maxUiElements = math.max(5, math.min(tonumber(data.maxUiElements) or 20, 40))
    local maxSystems = math.max(5, math.min(tonumber(data.maxSystems) or 30, 60))

    local function observe(callbackName, payload)
        local callback = Callbacks[callbackName]
        if type(callback) ~= "function" then
            return { error = "Observation callback unavailable: " .. callbackName }
        end
        local ok, result = pcall(callback, payload)
        if ok then return result end
        return { error = "Observation failed: " .. tostring(result) }
    end

    local gameInfo = observe("get-game-info", { includeDescription = false })
    local playerState = observe("get-player-state", {})
    local guiContext = includeUi and observe("get-game-guis", {
        includeHidden = false,
        maxDepth = 3,
        limit = maxUiElements,
    }) or nil
    local systemContext = includeSystems and observe("find-game-systems", {
        maxResults = maxSystems,
    }) or nil

    return {
        kind = "read-only-ai-script-context",
        capturedAt = os.time(),
        requestedGoal = goal ~= "" and goal or nil,
        game = gameInfo,
        player = playerState,
        interface = guiContext,
        systems = systemContext,
        authoringGuidance = {
            "Base script suggestions on the observed names, paths, values, and UI elements in this snapshot.",
            "Treat observed instances as evidence, not guarantees: validate availability and type before using them.",
            "Prefer a small read-only probe before any game-state-changing action.",
            "Do not suggest security, anti-cheat, access-control, or remote-validation bypasses.",
        },
    }
end

Callbacks["decrypt-remote"] = function(data)
    local remotePath = data.remotePath or data.path
    local remote
    if typeof(remotePath) == "string" then
        local ok, result = pcall(function() return loadstring("return " .. remotePath)() end)
        if ok and typeof(result) == "Instance" then remote = result end
    else
        remote = remotePath
    end

    if not remote then
        return { error = "Could not resolve remote from path: " .. tostring(remotePath) }
    end

    local info = {
        name = remote.Name,
        className = remote.ClassName,
        path = safeGetFullName(remote),
        parentId = remote.Parent and remote.Parent.Name or nil,
    }

    pcall(function()
        local attrs = remote:GetAttributes()
        if next(attrs) then info.attributes = attrs end
    end)

    return info
end

local function IsAlive()
    local success, result = pcall(function()
        local response
        local thread = task.spawn(function()
            local ok, data = pcall(HTTPRequest, {
                Url = BridgeBase(),
                Method = "GET",
            })
            if ok then response = data end
        end)
        local start = os.clock()
        repeat task.wait(0.05) until response ~= nil or os.clock() - start > 5
        if response == nil then
            task.cancel(thread)
            return false
        end
        return response.StatusCode == 426 or response.StatusCode == 200
    end)
    return success and result or false
end

local function Connect()
    local retryDelay = 0.5
    local maxRetryDelay = 5
    local maxAttempts = 10
    local attempts = 0

    while not IsAlive() do
        attempts = attempts + 1
        if attempts >= maxAttempts then
            print("[Mobile MCP] Failed to connect to bridge server at " .. BridgeURL .. " after " .. maxAttempts .. " attempts")
            return false
        end
        task.wait(retryDelay)
        retryDelay = math.min(retryDelay * 1.5, maxRetryDelay)
    end

    local clientId = nil
    pcall(function()
        local regResponse = HTTPRequest({
            Url = BridgeBase() .. "/register",
            Method = "POST",
            Headers = AuthHeaders(),
            Body = HttpService:JSONEncode(GetRegistrationInfo()),
        })
        if regResponse.StatusCode == 200 and regResponse.Body then
            local regData = HttpService:JSONDecode(regResponse.Body)
            clientId = regData.clientId
        end
    end)

    if not clientId then
        print("[Mobile MCP] Failed to register with server")
        return false
    end

    print("[Mobile MCP] Connected! Client ID: " .. clientId)
    print("[Mobile MCP] Executor: " .. ExecutorName .. " | Platform: " .. Platform)

    local connected = true
    local configuredPollInterval = tonumber(getgenv().MCP_PollInterval)
    local pollInterval = math.clamp(configuredPollInterval or 0.35, 0.25, 10)
    local consecutiveFailures = 0
    local maxPollRetryDelay = 8

    while connected do
        local gotCommands = false
        local retryDelay = nil
        local success, err = pcall(function()
            local pollUrl = BridgeBase() .. "/poll"
            if clientId then
                pollUrl = pollUrl .. "?clientId=" .. clientId
            end
            local response = HTTPRequest({
                Url = pollUrl,
                Method = "GET",
                Headers = AuthHeaders(),
            })

            local statusCode = tonumber(response and response.StatusCode) or 0
            if statusCode ~= 204 and statusCode ~= 200 then
                if statusCode == 404 then
                    print("[Mobile MCP] Server no longer recognizes this client; re-registering...")
                    connected = false
                    return
                end
                consecutiveFailures = consecutiveFailures + 1
                retryDelay = math.min(0.5 * (2 ^ math.min(consecutiveFailures - 1, 4)), maxPollRetryDelay)
                if consecutiveFailures == 1 or consecutiveFailures % 5 == 0 then
                    print("[Mobile MCP] Poll returned status " .. tostring(statusCode) .. "; keeping session alive and retrying in " .. tostring(retryDelay) .. " seconds")
                end
                return
            end

            consecutiveFailures = 0

            if response.Body and response.Body ~= "" then
                local data = HttpService:JSONDecode(response.Body)
                local commands = {}
                if typeof(data) == "table" and data.type == nil and #data > 0 then
                    commands = data
                elseif typeof(data) == "table" and data.type ~= nil then
                    commands = { data }
                end

                for _, command in ipairs(commands) do
                    gotCommands = true
                    task.spawn(function()
                        local result = HandleMessage(command)
                        if result == nil then return end
                        pcall(function()
                            HTTPRequest({
                                Url = BridgeBase() .. "/respond",
                                Method = "POST",
                                Headers = AuthHeaders(),
                                Body = HttpService:JSONEncode(result),
                            })
                        end)
                    end)
                end
            end
        end)

        if not success then
            consecutiveFailures = consecutiveFailures + 1
            retryDelay = math.min(0.5 * (2 ^ math.min(consecutiveFailures - 1, 4)), maxPollRetryDelay)
            if consecutiveFailures == 1 or consecutiveFailures % 5 == 0 then
                print("[Mobile MCP] Poll request ended early; keeping session alive and retrying in " .. tostring(retryDelay) .. " seconds: " .. tostring(err))
            end
        end

        if not gotCommands and connected then
            task.wait(retryDelay or pollInterval)
        end
    end

    print("[Mobile MCP] Disconnected from server")
    return false
end

getgenv().DisableInitialScriptDecompMapping = true

print("[Mobile MCP] Starting mobile connector...")
print("[Mobile MCP] Bridge URL: " .. BridgeURL)
print("[Mobile MCP] Executor: " .. ExecutorName)
print("[Mobile MCP] Platform: " .. Platform)
print("[Mobile MCP] Capabilities:")
for name, available in pairs(Capabilities) do
    print("  " .. (available and "[OK]" or "[--]") .. " " .. name)
end

local reconnectDelay = 5
while getgenv().MCP_Loaded == true do
    local completed, connected = pcall(Connect)
    if completed and connected == true then
        reconnectDelay = 5
    else
        print("[Mobile MCP] Connection ended; retrying in " .. reconnectDelay .. " seconds...")
        task.wait(reconnectDelay)
        reconnectDelay = math.min(reconnectDelay * 2, 60)
    end
end
