import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Keep tests out of the real saved-data folder.
process.env.MCP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-measure-test-"));

const m = await import("../dist/tools/impl/testing/measure.js");

// ---------- parsing ----------
test("parseProbeOutput reads the number out of the serialized result", () => {
    assert.deepEqual(m.parseProbeOutput('{ "__MF__123__", ["n"] = 1 }'), { value: 123 });
    assert.deepEqual(m.parseProbeOutput('{\n\t[1] = "__MF__-4.5__",\n\tn = 1\n}'), { value: -4.5 });
    assert.deepEqual(m.parseProbeOutput('"__MF__1e3__"'), { value: 1000 });
});

test("parseProbeOutput reports probe errors and unreadable output", () => {
    assert.match(m.parseProbeOutput('{ "__MF_ERR__attempt to index nil with Value__" }').error, /attempt to index nil/);
    assert.match(m.parseProbeOutput('{ "__MF__nan__" }').error, /finite number/);
    assert.match(m.parseProbeOutput("hello").error, /could not read a number/);
});

test("error messages have the connector's string escapes removed", () => {
    assert.equal(m.parseActionOutput('{ "__MF_ERR__ui:set: no flag named \\"AutoSell\\"__" }').error, 'ui:set: no flag named "AutoSell"');
    assert.equal(m.parseProbeOutput('{ "__MF_ERR__line one\\nline two__" }').error, "line one line two");
});

test("parseActionOutput", () => {
    assert.deepEqual(m.parseActionOutput('{ "__MF_OK__" }'), { ok: true });
    assert.equal(m.parseActionOutput('{ "__MF_ERR__boom__" }').ok, false);
    assert.equal(m.parseActionOutput("nope").ok, false);
});

test("wrapProbe wraps bare expressions and keeps explicit returns", () => {
    assert.match(m.wrapProbe("game.PlaceId"), /return \(game\.PlaceId\)/);
    assert.match(m.wrapProbe("return 5"), /pcall\(function\(\) return 5\n/);
    assert.match(m.wrapProbe("return 5"), /__MF__/);
    assert.match(m.wrapAction("x = 1"), /__MF_OK__/);
});

// ---------- math ----------
test("slopePerMinute: 2 per second is 120 per minute, flat is 0, <2 samples is null", () => {
    const s = [0, 1000, 2000, 3000].map((t) => ({ t, v: t / 1000 * 2 }));
    assert.ok(Math.abs(m.slopePerMinute(s) - 120) < 1e-6);
    assert.equal(m.slopePerMinute([{ t: 0, v: 5 }, { t: 1000, v: 5 }, { t: 2000, v: 5 }]), 0);
    assert.equal(m.slopePerMinute([{ t: 0, v: 5 }]), null);
    assert.equal(m.slopePerMinute([{ t: 0, v: 1 }, { t: 0, v: 2 }]), null);
});

// ---------- orchestration on a virtual clock ----------
function world({ ratePerSec = 2, stopsOnDisable = true, failProbeAt = () => false, enableFails = false } = {}) {
    let clock = 0, value = 100, on = false, probes = 0, last = 0;
    const adv = (ms) => { if (on) value += ratePerSec * (ms / 1000); clock += ms; };
    const deps = {
        now: () => clock,
        sleep: async (ms) => adv(ms),
        probe: async () => {
            adv(150); probes += 1;
            if (failProbeAt(probes)) return { error: "probe exploded" };
            return { value };
        },
        run: async (which) => {
            adv(200);
            if (which === "enable") { if (enableFails) return { ok: false, error: "no such flag" }; on = true; }
            else if (stopsOnDisable) on = false;
            return { ok: true };
        },
    };
    return { deps, state: () => ({ on, value, probes }) };
}
const opts = { baselineSeconds: 10, durationSeconds: 30, settleSeconds: 6, intervalSeconds: 3 };

test("a working feature: baseline ~0, active ~120/min, stops after disable", async () => {
    const w = world();
    const r = await m.runMeasurement(opts, w.deps);
    assert.equal(r.ok, true);
    assert.ok(Math.abs(r.baseline.perMinute) < 1e-6, "baseline flat");
    assert.ok(Math.abs(r.active.perMinute - 120) < 5, `active ${r.active.perMinute}`);
    assert.ok(Math.abs(r.settle.perMinute) < 1e-6, "flat after disable");
    assert.ok(Math.abs(r.gainPerMinute - 120) < 5);
    assert.equal(r.stoppedAfterDisable, true);
    assert.equal(r.disableRan, true);
    assert.equal(w.state().on, false, "feature left OFF");
    assert.ok(r.samples.some((s) => s.phase === "baseline") && r.samples.some((s) => s.phase === "active") && r.samples.some((s) => s.phase === "settle"));
});

test("a feature that keeps running after disable is reported as NOT stopped", async () => {
    const r = await m.runMeasurement(opts, world({ stopsOnDisable: false }).deps);
    assert.equal(r.ok, true);
    assert.equal(r.stoppedAfterDisable, false);
    assert.match(m.formatMeasurement(r, "return x"), /NO, the value kept changing/);
});

test("a feature that changes nothing: ~0 gain and 'can't tell' about stopping", async () => {
    const r = await m.runMeasurement(opts, world({ ratePerSec: 0 }).deps);
    assert.ok(Math.abs(r.gainPerMinute) < 1e-6);
    assert.equal(r.stoppedAfterDisable, "n/a");
});

test("enable code failure: error reported and disable still runs", async () => {
    const w = world({ enableFails: true });
    const r = await m.runMeasurement(opts, w.deps);
    assert.equal(r.ok, false);
    assert.match(r.error, /enable code failed: no such flag/);
    assert.equal(r.disableRan, true);
});

test("three probe failures in a row abort the run", async () => {
    const r = await m.runMeasurement(opts, world({ failProbeAt: (n) => n >= 2 }).deps);
    assert.equal(r.ok, false);
    assert.match(r.error, /probe failed 3 times in a row/);
    assert.equal(r.failedSamples, 3);
});

test("probe dying while the feature is ON still turns the feature off", async () => {
    const w = world({ failProbeAt: (n) => n >= 6 });
    const r = await m.runMeasurement(opts, w.deps);
    assert.equal(r.ok, false);
    assert.equal(r.disableRan, true);
    assert.equal(w.state().on, false, "feature left OFF after the abort");
});

test("a single flaky reading is counted but does not fail the run", async () => {
    const r = await m.runMeasurement(opts, world({ failProbeAt: (n) => n === 4 }).deps);
    assert.equal(r.ok, true);
    assert.equal(r.failedSamples, 1);
});

test("the report states the numbers and is not a verdict", async () => {
    const r = await m.runMeasurement(opts, world().deps);
    const text = m.formatMeasurement(r, "return game.Players.LocalPlayer.leaderstats.Coins.Value");
    assert.match(text, /measure-feature: done/);
    assert.match(text, /Before \(feature off\)/);
    assert.match(text, /During \(feature on\)/);
    assert.match(text, /Gain over baseline: \+1[12]\d\.\d\/min/);
    assert.match(text, /Stopped after turning it off: yes/);
    assert.match(text, /Disable code ran at the end: yes/);
    assert.match(text, /not a verdict/);
});

// ---------- the real tool, against a simulated game client ----------
test("measure-feature tool end to end through the real registry and dispatcher", { timeout: 60000 }, async () => {
    const reg = await import("../dist/bridge/handlers/shared/registry.js");
    const comm = await import("../dist/bridge/handlers/shared/communication.js");
    const { createMcpServer } = await import("../dist/bridge/mcp-transport.js");
    const task = await import("../dist/tools/impl/task/store.js");
    await task.clearTask();
    comm.setInstanceRole("primary");
    reg.resetRegistry();
    const id = reg.registerClient({ username: "Sim", userId: 1, placeId: 9, jobId: "j", placeName: "SimGame", sessionId: "s", transport: "http" });
    reg.setPinnedClientId(id);
    const client = reg.getClientById(id);

    // Simulated game: a counter that climbs 5/second while the "feature" is on.
    let on = false, value = 0, lastTick = Date.now();
    const tick = () => { const now = Date.now(); if (on) value += 5 * (now - lastTick) / 1000; lastTick = now; };
    const seen = [];
    const loop = setInterval(() => {
        const cmds = client.pendingHttpCommands.splice(0);
        for (const raw of cmds) {
            const c = JSON.parse(raw); tick(); seen.push(c.source);
            let output;
            if (c.source.includes("ENABLE_FEATURE")) { on = true; output = '{ "__MF_OK__", ["n"] = 1 }'; }
            else if (c.source.includes("DISABLE_FEATURE")) { on = false; output = '{ "__MF_OK__", ["n"] = 1 }'; }
            else if (c.source.includes("__MF__")) output = `{ "__MF__${value.toFixed(3)}__", ["n"] = 1 }`;
            else output = "{}";
            comm.handleRobloxResponse({ id: c.id, output, success: true });
        }
    }, 20);
    try {
        const tool = createMcpServer()._registeredTools["measure-feature"];
        const res = await tool.handler({
            probe: "return stats.Coins", enableCode: "ENABLE_FEATURE()", disableCode: "DISABLE_FEATURE()",
            baselineSeconds: 2, durationSeconds: 4, settleSeconds: 2, intervalSeconds: 1, threadContext: 8,
        }, {});
        const text = res.content[0].text;
        assert.ok(!res.isError, text);
        const rate = Number(/During \(feature on\) .*rate \+?([0-9.]+)\/min/.exec(text)?.[1]);
        assert.ok(rate > 200 && rate < 400, `expected about 300/min (5 per second), got ${rate}\n${text}`);
        assert.match(text, /Before \(feature off\).*rate \+?0\.0\/min/);
        assert.match(text, /Stopped after turning it off: yes/);
        assert.equal(on, false, "the simulated feature was left off");
        assert.ok(
            seen.some((s) => /setthreadidentity[,(]\s*8\)/.test(s) && /setidentity[,(]\s*8\)/.test(s)),
            "uses the requested thread identity with mobile-safe guard",
        );
        assert.ok(seen.every((s) => !/pin|broadcast/i.test(s)), "all calls went to the single pinned client");
    }
    finally {
        clearInterval(loop);
        reg.clearPinnedClient();
        reg.resetRegistry();
        await task.clearTask();
    }
});

test("measure-feature rejects an over-long run and empty code", async () => {
    const { createMcpServer } = await import("../dist/bridge/mcp-transport.js");
    const tool = createMcpServer()._registeredTools["measure-feature"];
    const long = await tool.handler({ probe: "return 1", enableCode: "a()", disableCode: "b()", baselineSeconds: 60, durationSeconds: 150, settleSeconds: 30, intervalSeconds: 3, threadContext: 8 }, {});
    assert.equal(long.isError, true);
    assert.match(long.content[0].text, /Too long/);
    const empty = await tool.handler({ probe: "  ", enableCode: "a()", disableCode: "b()", baselineSeconds: 5, durationSeconds: 10, settleSeconds: 5, intervalSeconds: 3, threadContext: 8 }, {});
    assert.equal(empty.isError, true);
});

test("the AI Loop log describes a measure-feature call by what it measured", async () => {
    const { summarizeInput } = await import("../dist/tools/impl/task/activity-hook.js");
    assert.equal(summarizeInput({ probe: "return  game.Players.LocalPlayer\n.leaderstats.Coins.Value", enableCode: "x()" }), "return game.Players.LocalPlayer .leaderstats.Coins.Value");
    assert.equal(summarizeInput({}), "");
});
