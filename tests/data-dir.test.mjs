import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The data folder is decided once at startup, so each case runs in its own process.
const mod = new URL("../dist/shared/data-dir.js", import.meta.url).href;
function status(env) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-home-"));
    const out = execFileSync(process.execPath, ["--input-type=module", "-e",
        `const d = await import(${JSON.stringify(mod)}); console.log(JSON.stringify(d.dataDirStatus()));`],
        { env: { PATH: process.env.PATH, HOME: home, ...env }, encoding: "utf8" });
    return { home, s: JSON.parse(out.trim().split("\n").pop()) };
}

test("default: home folder, persistent, no warning", () => {
    const { home, s } = status({});
    assert.equal(s.dir, path.join(home, ".roblox-mcp"));
    assert.equal(s.source, "home"); assert.equal(s.persistent, true); assert.equal(s.warning, null);
});

test("MCP_DATA_DIR wins", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-data-"));
    const { s } = status({ MCP_DATA_DIR: dir, RAILWAY_VOLUME_MOUNT_PATH: "/should/not/be/used" });
    assert.equal(s.dir, dir); assert.equal(s.source, "MCP_DATA_DIR"); assert.equal(s.persistent, true);
});

test("an attached Railway volume is used automatically", () => {
    const vol = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-vol-"));
    const { s } = status({ RAILWAY_PROJECT_ID: "p", RAILWAY_VOLUME_MOUNT_PATH: vol });
    assert.equal(s.dir, path.join(vol, "roblox-mcp")); assert.equal(s.source, "railway-volume");
    assert.equal(s.persistent, true); assert.equal(s.warning, null);
});

test("Railway without a volume warns that saved data is erased on redeploy", () => {
    const { s } = status({ RAILWAY_PROJECT_ID: "p" });
    assert.equal(s.persistent, false); assert.equal(s.onRailway, true);
    assert.match(s.warning, /erased on every redeploy/);
});

test("an unwritable folder is reported (and checking it never hangs or creates anything)", () => {
    const { s } = status({ MCP_DATA_DIR: "/dev/null/x" });
    assert.equal(s.writable, false);
    assert.match(s.warning, /not writable/);
});
