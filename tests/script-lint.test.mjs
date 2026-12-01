import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.MCP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-lint-test-"));
const { lintScript, formatReport } = await import("../dist/tools/impl/script/script-lint.js");

const ids = (src, opts) => lintScript(src, opts).issues.map((i) => `${i.id}:${i.severity}`);
const has = (src, id, sev, opts) => ids(src, opts).includes(`${id}:${sev}`);

// ---------- L001 / L010: loops ----------
test("L001 error: infinite loop that never yields", () => {
    assert.ok(has("while true do end", "L001", "error"));
    assert.ok(has("while true do hrp.CFrame = target end", "L001", "error"));
    assert.ok(has("while true do pcall(function() remote:FireServer(1) end) end", "L001", "error"));
    assert.ok(has("repeat local a = 1 until false", "L001", "error"));
    assert.ok(has("local function step() x = 1 end\nwhile true do step() end", "L001", "error"), "user function that never yields");
});

test("L001 is a warning when the busy loop can break", () => {
    assert.ok(has("while true do if done then break end end", "L001", "warn"));
});

test("no L001 when the loop yields, directly or through a function", () => {
    assert.ok(!ids("while true do task.wait(0.1) break end").some((x) => x.startsWith("L001")));
    assert.ok(!ids("while true do wait(1) break end").some((x) => x.startsWith("L001")));
    assert.ok(!ids("local function step() task.wait(1) end\nwhile true do step() break end").some((x) => x.startsWith("L001")));
    assert.ok(!ids("local function a() task.wait() end\nlocal function b() a() end\nwhile true do b() break end").some((x) => x.startsWith("L001")), "transitive yield");
    assert.ok(!ids("while true do RunService.Heartbeat:Wait() break end").some((x) => x.startsWith("L001")));
    assert.ok(!ids("while true do local ok = pcall(function() return remote:InvokeServer() end) break end").some((x) => x.startsWith("L001")), "InvokeServer yields");
});

test("no L001 when the loop calls something we cannot see into", () => {
    assert.ok(!ids("while true do Hub.update() end").some((x) => x.startsWith("L001")));
    assert.ok(!ids("while true do someModule.tick() end").some((x) => x.startsWith("L001")));
});

test("an aliased task library still counts as yielding (found in real code)", () => {
    assert.ok(!ids("local lib = { taskLibrary = task }\nwhile true do lib.taskLibrary.wait(1) break end").some((x) => x.startsWith("L001")));
    assert.ok(!ids("local c = {}\nc.thread = c.taskLibrary.spawn(function()\n  while true do\n    c.taskLibrary.wait(c.interval)\n    pcall(d)\n  end\nend)").some((x) => x.startsWith("L001")));
    assert.ok(has("while true do lib.waiting(1) end", "L001", "error") === false, "a different name is not wait");
});

test("a while-true inside a stored thread can be cancelled, so no L010", () => {
    assert.ok(!has("local t = task.spawn(function() while true do task.wait(1) end end)", "L010", "warn"));
    assert.ok(!has("c.thread = c.taskLibrary.spawn(function() while true do task.wait(1) end end)", "L010", "warn"));
    assert.ok(has("task.spawn(function() while true do task.wait(1) end end)", "L010", "warn"), "a thread nobody holds cannot be stopped");
});

test("known library and instance calls still count as non-yielding", () => {
    assert.ok(has("while true do local a = math.floor(1) end", "L001", "error"));
    assert.ok(has("while true do hrp:PivotTo(cf) end", "L001", "error"));
    assert.ok(has("while true do local v = Vector3.new(1, 2, 3) end", "L001", "error"));
    assert.ok(!ids("while true do Module.new() end").some((x) => x.startsWith("L001")), "a user table's `new` is not Vector3.new");
});

test("no L001 for loops that are not infinite", () => {
    assert.deepEqual(ids("while Hub.Running do local a = 1 end").filter((x) => x.startsWith("L001")), []);
    assert.deepEqual(ids("for i = 1, 10 do local a = 1 end"), []);
});

test("L010 warn: while true with no way out", () => {
    assert.ok(has("while true do task.wait(1) end", "L010", "warn"));
});

test("no L010 with a break, a return, or a flag loop", () => {
    assert.ok(!has("while true do task.wait(1) if x then break end end", "L010", "warn"));
    assert.ok(!has("local function f() while true do task.wait(1) if x then return end end end", "L010", "warn"));
    assert.ok(!has("while Hub.Running do task.wait(1) end", "L010", "warn"));
});

test("a break in a nested loop does not count as an exit for the outer loop", () => {
    assert.ok(has("while true do task.wait(1) for i = 1, 3 do break end end", "L010", "warn"));
});

// ---------- L002 ----------
test("L002 warn: remote fired every frame", () => {
    assert.ok(has("while Hub.Running do remote:FireServer(1) task.wait() end", "L002", "warn"));
    assert.ok(has("while Hub.Running do remote:FireServer(1) task.wait(0) end", "L002", "warn"));
    assert.ok(has("while Hub.Running do remote:FireServer(1) RunService.Heartbeat:Wait() end", "L002", "warn"));
});

test("no L002 with a real cooldown", () => {
    assert.ok(!ids("while Hub.Running do remote:FireServer(1) task.wait(0.15) end").some((x) => x.startsWith("L002")));
});

// ---------- L003 ----------
test("L003: unprotected InvokeServer warns, protected does not", () => {
    assert.ok(has("local r = remote:InvokeServer(1)", "L003", "warn"));
    assert.ok(!ids("local ok, r = pcall(function() return remote:InvokeServer(1) end)").some((x) => x.startsWith("L003")));
    assert.ok(!ids("local ok, r = pcall(remote.InvokeServer, remote, 1)").some((x) => x.startsWith("L003")));
});

test("L003 info only when FireServer is repeated unprotected", () => {
    assert.deepEqual(ids("a:FireServer(1)\nb:FireServer(2)").filter((x) => x.startsWith("L003")), []);
    assert.ok(has("a:FireServer(1)\nb:FireServer(2)\nc:FireServer(3)", "L003", "info"));
    assert.deepEqual(ids("pcall(function() a:FireServer(1) b:FireServer(2) c:FireServer(3) end)").filter((x) => x.startsWith("L003")), []);
});

// ---------- L005 ----------
test("L005: connections that can never be disconnected", () => {
    assert.ok(has("Players.PlayerAdded:Connect(function() end)", "L005", "warn"));
    assert.ok(!ids("local c = Players.PlayerAdded:Connect(function() end)\nc:Disconnect()").some((x) => x.startsWith("L005")));
});

// ---------- L006 / L007: typos ----------
test("L006: a likely typo of a known global", () => {
    assert.ok(has("local n = workpsace.Name", "L006", "warn"));
    assert.ok(has("getgnev().x = 1", "L006", "warn"));
    const msg = lintScript("local n = workpsace.Name").issues.find((i) => i.id === "L006").message;
    assert.match(msg, /workspace/);
});

test("no L006 for declared names, members, table keys or unrelated globals", () => {
    assert.deepEqual(ids("local workpsace = 1\nprint(workpsace)").filter((x) => x.startsWith("L006")), []);
    assert.deepEqual(ids("local t = { workpsace = 1 }\nprint(t.workpsace, t.getgnev)").filter((x) => x.startsWith("L006")), []);
    assert.deepEqual(ids("print(myGlobalCounter, totallyUnrelated)").filter((x) => x.startsWith("L006")), []);
    assert.deepEqual(ids("local function workpsace() end\nworkpsace()").filter((x) => x.startsWith("L006")), []);
    assert.deepEqual(ids("local function f(workpsace) return workpsace end").filter((x) => x.startsWith("L006")), []);
    assert.deepEqual(ids("for workpsace in pairs(t) do print(workpsace) end").filter((x) => x.startsWith("L006")), []);
});

test("L007 error: GetService with a mistyped service name", () => {
    assert.ok(has('local P = game:GetService("Playrs")', "L007", "error"));
    assert.match(lintScript('game:GetService("Playrs")').issues[0].fix, /Players/);
    assert.deepEqual(ids('game:GetService("Players")').filter((x) => x.startsWith("L007")), []);
    assert.deepEqual(ids('game:GetService("SomeBrandNewService")').filter((x) => x.startsWith("L007")), []);
});

// ---------- L008 ----------
test("L008: too many locals in one function", () => {
    const big = Array.from({ length: 190 }, (_, i) => `local a${i} = ${i}`).join("\n");
    assert.ok(has(big, "L008", "warn"));
    const split = Array.from({ length: 10 }, (_, f) => `local function f${f}()\n${Array.from({ length: 30 }, (_, i) => `local b${i} = ${i}`).join("\n")}\nend`).join("\n");
    assert.deepEqual(ids(split).filter((x) => x.startsWith("L008")), []);
});

// ---------- L004 / L009 / L011 ----------
test("delivery rules only apply when asked", () => {
    const src = "-- farm\nqueue_on_teleport('x')\nprint(1)";
    assert.deepEqual(ids(src).filter((x) => /L004|L009/.test(x)), []);
    assert.ok(has(src, "L004", "warn", { forDelivery: true }));
    assert.ok(has(src, "L009", "error", { forDelivery: true }));
});

test("L011: unbalanced blocks are reported with a line", () => {
    const r = lintScript("local a = 1\nwhile true do\ntask.wait()\n");
    const e = r.issues.find((i) => i.id === "L011");
    assert.ok(e);
    assert.equal(e.line, 2);
});

// ---------- no false alarms on real structure ----------
const HUB = `
if getgenv().VoidHubGame then pcall(getgenv().VoidHubGame.Unload) end
local Hub = { Running = true, Conns = {}, Log = {} }
getgenv().VoidHubGame = Hub
local Players, RunService, VirtualUser = game:GetService("Players"), game:GetService("RunService"), game:GetService("VirtualUser")
local LP = Players.LocalPlayer
local function conn(c) table.insert(Hub.Conns, c) return c end
local function log(s) table.insert(Hub.Log, 1, os.date("%X ") .. s) if #Hub.Log > 50 then table.remove(Hub.Log) end end
conn(LP.Idled:Connect(function() VirtualUser:CaptureController() VirtualUser:ClickButton2(Vector2.new()) end))
local Window = {}
task.spawn(function()
    while Hub.Running do
        local ok, err = pcall(function()
            local r = workspace:FindFirstChild("Coins")
            if r then
                for _, v in ipairs(r:GetChildren()) do
                    pcall(function() game:GetService("ReplicatedStorage").Remotes.Collect:FireServer(v.Name) end)
                end
            end
        end)
        if not ok then log("loop: " .. tostring(err)) end
        task.wait(0.1)
    end
end)
function Hub.Unload()
    Hub.Running = false
    for _, c in ipairs(Hub.Conns) do pcall(function() c:Disconnect() end) end
    pcall(function() Window:Destroy() end)
    getgenv().VoidHubGame = nil
end
return Hub
`;
test("a well-formed hub script produces no issues at all", () => {
    assert.deepEqual(lintScript(HUB, { forDelivery: true }).issues, []);
});

test("comments and strings that mention bad code are ignored", () => {
    const src = '-- while true do end\nlocal s = "while true do end workpsace"\nprint(s)';
    assert.deepEqual(lintScript(src).issues, []);
});

test("the report names the line, the problem and the fix", () => {
    const src = "local a = 1\nwhile true do end";
    const text = formatReport(lintScript(src), { status: "skipped", message: "no game connected" }, src);
    assert.match(text, /1 error\(s\)/);
    assert.match(text, /ERROR L001\s+line 2/);
    assert.match(text, /fix: Add `task\.wait/);
    assert.match(text, /compile check skipped/);
    assert.match(text, /heuristic/);
});

test("the report shows the compile error line from the game's compiler", () => {
    const src = "local a = 1\nlocal b = = 2";
    const text = formatReport(lintScript(src), { status: "error", message: "Expected identifier when parsing expression, got '='", line: 2 }, src);
    assert.match(text, /COMPILE ERROR/);
    assert.match(text, /line 2: local b = = 2/);
});
