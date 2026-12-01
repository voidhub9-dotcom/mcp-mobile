import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.MCP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-remotes-test-"));
const { mapRemotes, formatRemoteMap } = await import("../dist/tools/impl/script/remote-map.js");

const FARM = `
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Remotes = ReplicatedStorage:WaitForChild("Remotes")
local Collect = Remotes:WaitForChild("Collect")
local Players = game:GetService("Players")

local function collectNearest(coin)
    Collect:FireServer(coin.Name, true)
end

local function submit()
    Remotes.Submit:FireServer()
end

Remotes.CoinSpawned.OnClientEvent:Connect(function(coinId, position)
    collectNearest(workspace.Coins[coinId])
end)

local function buy(item)
    local ok, result = pcall(function()
        return Remotes["Buy Item"]:InvokeServer(item.Name, 1)
    end)
    return result
end
-- Remotes.Fake:FireServer("in a comment")
local s = "Remotes.AlsoFake:FireServer(1)"
`;
const HUD = `
local Remotes = game:GetService("ReplicatedStorage").Remotes
Remotes.CoinSpawned.OnClientEvent:Connect(onCoin)
Remotes.GetStats.OnClientInvoke = function(kind, detail) return 1 end
game:GetService("ReplicatedStorage"):WaitForChild("Remotes"):WaitForChild("Collect"):FireServer(coin.Name, false)
local function fire(remote, ...) remote:FireServer(...) end
`;
const OTHER = "print('no remotes here')";
const scripts = [
    { path: "ReplicatedStorage.Controllers.Farm", source: FARM },
    { path: "StarterPlayer.StarterPlayerScripts.Hud", source: HUD },
    { path: "Workspace.Boring", source: OTHER },
];
const r = mapRemotes(scripts);
const get = (n) => r.remotes.find((x) => x.name === n);

test("finds every real remote and ignores comments and strings", () => {
    const names = r.remotes.map((x) => x.name).sort();
    assert.deepEqual(names, ["Buy Item", "Collect", "CoinSpawned", "GetStats", "Submit"].sort());
    assert.ok(!names.includes("Fake") && !names.includes("AlsoFake"));
    assert.equal(r.scriptsScanned, 3);
    assert.equal(r.scriptsWithRemotes, 2);
});

test("resolves aliases and full paths, through WaitForChild and GetService chains", () => {
    assert.deepEqual(get("Collect").paths, ["ReplicatedStorage.Remotes.Collect"]);
    assert.deepEqual(get("Submit").paths, ["ReplicatedStorage.Remotes.Submit"]);
    assert.deepEqual(get("Buy Item").paths, ["ReplicatedStorage.Remotes.Buy Item"]);
    assert.deepEqual(get("CoinSpawned").paths, ["ReplicatedStorage.Remotes.CoinSpawned"]);
});

test("extracts the exact arguments as written and the calling function", () => {
    const uses = get("Collect").uses;
    assert.equal(uses.length, 2);
    const a = uses.find((u) => u.args === "coin.Name, true");
    assert.ok(a);
    assert.equal(a.kind, "FireServer");
    assert.equal(a.inFunction, "collectNearest");
    assert.equal(a.script, "ReplicatedStorage.Controllers.Farm");
    assert.ok(uses.some((u) => u.args === "coin.Name, false"), "second call site, other script, GetService chain");
    assert.equal(get("Submit").uses[0].args, "");
    assert.equal(get("Submit").uses[0].inFunction, "submit");
});

test("bracket names with spaces and InvokeServer inside pcall", () => {
    const u = get("Buy Item").uses[0];
    assert.equal(u.kind, "InvokeServer");
    assert.equal(u.args, "item.Name, 1");
    assert.equal(u.inFunction, "buy");
});

test("client handlers: parameter lists, named handlers and OnClientInvoke", () => {
    const spawned = get("CoinSpawned").uses;
    assert.ok(spawned.some((u) => u.kind === "OnClientEvent" && u.args === "coinId, position"));
    assert.ok(spawned.some((u) => u.kind === "OnClientEvent" && u.args === "-> onCoin"));
    const stats = get("GetStats").uses[0];
    assert.equal(stats.kind, "OnClientInvoke");
    assert.equal(stats.args, "kind, detail");
});

test("calls through a parameter are reported separately, not as a remote named `remote`", () => {
    assert.ok(!r.remotes.some((x) => x.name === "remote"));
    assert.equal(r.viaVariable.length, 1);
    assert.match(r.viaVariable[0].args, /remote:FireServer\(\.\.\.\)/);
});

test("results are ordered by how often a remote is used, ties alphabetically", () => {
    const counts = r.remotes.map((x) => x.uses.length);
    assert.deepEqual(counts, [...counts].sort((a, b) => b - a));
    assert.deepEqual(r.remotes.slice(0, 2).map((x) => x.name), ["CoinSpawned", "Collect"]);
});

test("nameFilter narrows by name or path, case-insensitively", () => {
    assert.deepEqual(mapRemotes(scripts, { nameFilter: "COLLECT" }).remotes.map((x) => x.name), ["Collect"]);
    assert.deepEqual(mapRemotes(scripts, { nameFilter: "buy" }).remotes.map((x) => x.name), ["Buy Item"]);
    assert.equal(mapRemotes(scripts, { nameFilter: "nothing-matches" }).remotes.length, 0);
});

test("the report is readable and honest about what it cannot see", () => {
    const text = formatRemoteMap(r);
    assert.match(text, /5 remote\(s\) used by 2 of 3 client script\(s\)/);
    assert.match(text, /Only client-side scripts are visible/);
    assert.match(text, /1\. CoinSpawned  \[RemoteEvent\]/);
    assert.match(text, /2\. Collect  \[RemoteEvent\]  2 use\(s\) in 2 script\(s\)/);
    assert.match(text, /Buy Item  \[RemoteFunction\]/);
    assert.match(text, /FireServer\(coin\.Name, true\)/);
    assert.match(text, /in collectNearest/);
    assert.match(text, /Called through a variable/);
});

test("the report respects limit and example caps", () => {
    const text = formatRemoteMap(r, { limit: 2 });
    assert.match(text, /3 more remote\(s\) not shown/);
    const many = Array.from({ length: 10 }, (_, i) => `Remotes.R:FireServer(${i})`).join("\n");
    const out = formatRemoteMap(mapRemotes([{ path: "S", source: "local Remotes = game:GetService('ReplicatedStorage').Remotes\n" + many }]), { examples: 3 });
    assert.match(out, /\+7 more call shape\(s\)/);
});

test("an anonymous handler reports the named function around it", () => {
    const out = mapRemotes([{ path: "S", source: "local R = game:GetService('ReplicatedStorage').Remotes\nlocal function setup()\n  task.spawn(function()\n    R.Ping:FireServer()\n  end)\nend" }]);
    assert.equal(out.remotes[0].uses[0].inFunction, "setup");
});

test("empty and remote-free inputs do not crash", () => {
    assert.equal(mapRemotes([]).remotes.length, 0);
    assert.match(formatRemoteMap(mapRemotes([{ path: "X", source: "print(1)" }])), /No remote calls found/);
    assert.doesNotThrow(() => mapRemotes([{ path: "X", source: "x:FireServer(" }, { path: "Y", source: "((((" }]));
});

test("a cyclic alias does not hang", () => {
    const out = mapRemotes([{ path: "X", source: "local a = b\nlocal b = a\na:FireServer(1)" }]);
    assert.ok(out.remotes.length + out.viaVariable.length >= 0);
});
