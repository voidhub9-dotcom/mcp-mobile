import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.MCP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-script-tools-test-"));

const reg = await import("../dist/bridge/handlers/shared/registry.js");
const comm = await import("../dist/bridge/handlers/shared/communication.js");
const store = await import("../dist/bridge/handlers/shared/script-source-store.js");
const cc = await import("../dist/tools/impl/script/compile-check.js");
const { createMcpServer } = await import("../dist/bridge/mcp-transport.js");
const tools = createMcpServer()._registeredTools;
const run = async (name, args) => { const r = await tools[name].handler(args, {}); return { text: r.content.map((c) => c.text).join(""), isError: !!r.isError }; };

// ---------------- compile-check helpers ----------------
test("luaLongString picks a delimiter that cannot occur in the code", () => {
    assert.equal(cc.luaLongString("print(1)"), "[[\nprint(1)]]");
    assert.equal(cc.luaLongString("local t = a[b[1]]"), "[=[\nlocal t = a[b[1]]]=]");
    assert.equal(cc.luaLongString("x = [==[ ]=] ]] ]==]").startsWith("[==="), true, "needs level 3 when ]] ]=] ]==] all appear");
    const tricky = "a = ']]'\nb = ']=]'\nc = ']==]'";
    const lit = cc.luaLongString(tricky);
    const eq = lit.match(/^\[(=*)\[/)[1];
    assert.ok(!tricky.includes("]" + eq + "]"), "the closing delimiter never appears inside the code");
});

test("the wrapper compiles the code without running it and returns markers", () => {
    const w = cc.buildCompileWrapper("print('hi')");
    assert.match(w, /loadstring\(__cs\)/);
    assert.ok(!/__f\(\)/.test(w), "the compiled chunk is never called");
    assert.match(w, /__CS_OK__/);
    assert.match(w, /__CS_ERR__/);
    assert.match(w, /^local __cs = \[\[\nprint\('hi'\)\]\]/);
});

test("parseCompileOutput: ok, error with line, cleaned escapes, unexpected", () => {
    assert.deepEqual(cc.parseCompileOutput('{ "__CS_OK__", ["n"] = 1 }'), { status: "ok" });
    const e = cc.parseCompileOutput('{ "__CS_ERR__[string \\"x\\"]:7: Expected identifier when parsing expression, got \'=\'__" }');
    assert.equal(e.status, "error");
    assert.equal(e.line, 7);
    assert.equal(e.message, "Expected identifier when parsing expression, got '='");
    assert.equal(cc.parseCompileOutput("nonsense").status, "skipped");
    assert.match(cc.parseCompileOutput('{ "__CS_ERR__loadstring is not available on this executor__" }').message, /loadstring is not available/);
});

// ---------------- simulated game client ----------------
function simulateClient(respond) {
    comm.setInstanceRole("primary");
    reg.resetRegistry();
    const id = reg.registerClient({ username: "Sim", userId: 1, placeId: 4242, jobId: "job-1", placeName: "SimGame", sessionId: "s1", transport: "http" });
    reg.setPinnedClientId(id);
    const client = reg.getClientById(id);
    const seen = [];
    const loop = setInterval(() => {
        for (const raw of client.pendingHttpCommands.splice(0)) {
            const c = JSON.parse(raw);
            seen.push(c.source);
            comm.handleRobloxResponse({ id: c.id, output: respond(c.source), success: true });
        }
    }, 15);
    return { id, seen, stop: () => { clearInterval(loop); reg.clearPinnedClient(); reg.resetRegistry(); } };
}

// ---------------- check-script ----------------
test("check-script: clean script that compiles", async () => {
    const sim = simulateClient(() => '{ "__CS_OK__", ["n"] = 1 }');
    try {
        const r = await run("check-script", { code: "local Hub = { Running = true }\nwhile Hub.Running do task.wait(0.1) end", forDelivery: false, compile: true });
        assert.equal(r.isError, false, r.text);
        assert.match(r.text, /0 error\(s\), 0 warning\(s\).*compiles in the game/);
        assert.match(r.text, /No problems found/);
        assert.equal(sim.seen.length, 1);
        assert.match(sim.seen[0], /local Hub = \{ Running = true \}/, "the script text was sent to the game");
        assert.match(sim.seen[0], /loadstring\(__cs\)/);
    }
    finally { sim.stop(); }
});

test("check-script: static error is reported and marks the call as failed", async () => {
    const sim = simulateClient(() => '{ "__CS_OK__" }');
    try {
        const r = await run("check-script", { code: "while true do end", forDelivery: false, compile: true });
        assert.equal(r.isError, true);
        assert.match(r.text, /ERROR L001\s+line 1/);
        assert.match(r.text, /compiles in the game/);
    }
    finally { sim.stop(); }
});

test("check-script: compile error from the game shows the exact line", async () => {
    const sim = simulateClient(() => '{ "__CS_ERR__[string \\"x\\"]:2: Expected identifier when parsing expression, got \'=\'__" }');
    try {
        const r = await run("check-script", { code: "local a = 1\nlocal b = = 2", forDelivery: false, compile: true });
        assert.equal(r.isError, true);
        assert.match(r.text, /COMPILE ERROR \(from the game's own Luau compiler\): Expected identifier/);
        assert.match(r.text, /line 2: local b = = 2/);
    }
    finally { sim.stop(); }
});

test("check-script: with no game connected the static checks still run", async () => {
    comm.setInstanceRole("primary");
    reg.resetRegistry();
    const r = await run("check-script", { code: "local n = workpsace.Name", forDelivery: false, compile: true });
    assert.match(r.text, /compile check skipped/);
    assert.match(r.text, /no game connected/);
    assert.match(r.text, /WARN\s+L006.*workspace/);
});

test("check-script: forDelivery, compile off, oversized and empty input", async () => {
    const d = await run("check-script", { code: "-- note\nqueue_on_teleport('x')", forDelivery: true, compile: false });
    assert.match(d.text, /L004/); assert.match(d.text, /L009/); assert.match(d.text, /compile check turned off/);
    const big = await run("check-script", { code: "x=1\n".repeat(80_000), forDelivery: false, compile: true });
    assert.match(big.text, /limited to 200000/);
    const empty = await run("check-script", { code: "   ", forDelivery: false, compile: true });
    assert.equal(empty.isError, true);
});

// ---------------- map-remotes ----------------
const FARM = `
local Remotes = game:GetService("ReplicatedStorage"):WaitForChild("Remotes")
local function collect(c) Remotes.Collect:FireServer(c.Name, true) end
Remotes.Coin.OnClientEvent:Connect(function(id, pos) collect(workspace.Coins[id]) end)
`;

test("map-remotes reads the received script sources of the pinned client", async () => {
    const sim = simulateClient(() => "{}");
    const identity = { clientId: sim.id, placeId: 4242, jobId: "job-1" };
    try {
        store.upsertScriptSources(identity, { hasFinishedMapping: true, sourcesToMap: 2, processedSources: 2, scripts: [
            { debugId: "a", path: "ReplicatedStorage.Farm", source: FARM },
            { debugId: "b", path: "Workspace.Other", source: "print(1)" },
        ] });
        const r = await run("map-remotes", { limit: 40, examples: 4, allowIncomplete: false });
        assert.equal(r.isError, false, r.text);
        assert.match(r.text, /2 remote\(s\) used by 1 of 2 client script\(s\)/);
        assert.match(r.text, /Collect  \[RemoteEvent\]/);
        assert.match(r.text, /FireServer\(c\.Name, true\)/);
        assert.match(r.text, /in collect/);
        assert.match(r.text, /OnClientEvent\(id, pos\)/);
        const f = await run("map-remotes", { nameFilter: "coll", limit: 40, examples: 4, allowIncomplete: false });
        assert.match(f.text, /1 remote\(s\)/);
        assert.ok(!/Coin\b/.test(f.text.split("\n").slice(3).join("\n").replace("Collect", "")), "filter removes the other remote");
    }
    finally { store.clearScriptSourceIndex(sim.id); sim.stop(); }
});

test("map-remotes: refuses while sources are still uploading, unless allowIncomplete", async () => {
    const sim = simulateClient(() => "{}");
    const identity = { clientId: sim.id, placeId: 4242, jobId: "job-1" };
    try {
        store.upsertScriptSources(identity, { hasFinishedMapping: false, sourcesToMap: 50, processedSources: 1, scripts: [{ debugId: "a", path: "RS.Farm", source: FARM }] });
        const blocked = await run("map-remotes", { limit: 40, examples: 4, allowIncomplete: false });
        assert.equal(blocked.isError, true);
        assert.match(blocked.text, /still receiving/i);
        const partial = await run("map-remotes", { limit: 40, examples: 4, allowIncomplete: true });
        assert.equal(partial.isError, false);
        assert.match(partial.text, /PARTIAL: only 1 of 50/);
        assert.match(partial.text, /Collect/);
    }
    finally { store.clearScriptSourceIndex(sim.id); sim.stop(); }
});

test("map-remotes without a client says so instead of crashing", async () => {
    comm.setInstanceRole("primary");
    reg.resetRegistry();
    const r = await run("map-remotes", { limit: 40, examples: 4, allowIncomplete: false });
    assert.equal(r.isError, true);
});
