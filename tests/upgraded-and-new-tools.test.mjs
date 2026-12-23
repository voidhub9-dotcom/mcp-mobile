import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { callCatalogTool, getMcpToolCatalog } from "../dist/tools/catalog.js";
import { threadIdentityPreamble, stripClientStamp } from "../dist/tools/factory.js";
import {
  registerClient,
  resetRegistry,
  setActiveClientId,
  setPinnedClientId,
  clearPinnedClient,
  getActiveClients,
} from "../dist/bridge/handlers/shared/registry.js";
import { handleRobloxResponse } from "../dist/bridge/handlers/shared/communication.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

/**
 * Helper that registers a simulated WebSocket client and responds to every
 * dispatched bridge message with a callback receiving `(msg) => responseObj`.
 */
function withSimulatedClient(responder) {
  resetRegistry();
  const fakeWs = {
    readyState: 1, // WebSocket.OPEN
    close() {},
    send(raw) {
      const msg = JSON.parse(String(raw));
      Promise.resolve(responder(msg)).then((reply) => {
        if (reply !== undefined) {
          handleRobloxResponse({ id: msg.id, ...reply });
        }
      });
    },
  };
  const clientId = registerClient({
    username: "VerifyBot",
    userId: 424242,
    placeId: 777001,
    jobId: "job-verify-1",
    placeName: "Verify Arena",
    transport: "ws",
    ws: fakeWs,
    mobile: true,
    executor: "Delta",
    platform: "iOS",
    capabilities: {
      loadstring: true,
      decompile: true,
      getscripts: true,
      hookmetamethod: true,
      firesignal: true,
      VirtualInputManager: true,
    },
  });
  setActiveClientId(clientId);

  return {
    clientId,
    async stop() {
      resetRegistry();
    },
  };
}

test("catalog includes all 58 registered tools with all 5 new tools categorized", async () => {
  const catalog = await getMcpToolCatalog();
  assert.equal(catalog.length, 58);
  const byName = new Map(catalog.map((t) => [t.name, t]));
  for (const name of [
    "inspect-instance",
    "inspect-module",
    "watch-instance",
    "fire-remote",
    "interact-world",
  ]) {
    const entry = byName.get(name);
    assert.ok(entry, `Expected tool ${name} in catalog`);
    assert.notEqual(entry.category, "Other");
  }
});

test("threadIdentityPreamble guards setthreadidentity/setidentity safely and stripClientStamp strips prefixes", () => {
  const pre = threadIdentityPreamble(8);
  assert.match(pre, /type\(setthreadidentity\)=="function"/);
  assert.match(pre, /type\(setidentity\)=="function"/);
  assert.equal(
    stripClientStamp('[client=abc place=Test job=123]\n{"ok":true}'),
    '{"ok":true}',
  );
  assert.equal(stripClientStamp('{"ok":true}'), '{"ok":true}');
});

test("new tools (inspect-instance, inspect-module, fire-remote, interact-world, watch-instance) dispatch safe Luau and validate inputs", async () => {
  const seen = [];
  const sim = withSimulatedClient((msg) => {
    seen.push(msg);
    return { output: JSON.stringify({ ok: true, type: msg.type }) };
  });

  try {
    // 1. inspect-instance
    const r1 = await callCatalogTool("inspect-instance", {
      path: "game.Workspace.ShopNPC",
      includeConnections: true,
    });
    assert.equal(r1.isError, false);
    assert.match(seen.at(-1).source, /CollectionService/);
    assert.match(seen.at(-1).source, /getconnections/);
    assert.match(seen.at(-1).source, /setidentity/);

    // 2. inspect-module (validation + require + search-gc)
    const badMod = await callCatalogTool("inspect-module", { mode: "search-gc" });
    assert.equal(badMod.isError, true);
    const r2 = await callCatalogTool("inspect-module", {
      mode: "require",
      path: "game.ReplicatedStorage.ShopData",
      keyFilter: "Sword",
    });
    assert.equal(r2.isError, false);
    assert.match(seen.at(-1).source, /pcall\(require, mod\)/);

    // 3. fire-remote (validation + dryRun + JSON args)
    const badFire = await callCatalogTool("fire-remote", {});
    assert.equal(badFire.isError, true);
    const r3 = await callCatalogTool("fire-remote", {
      remotePath: "game.ReplicatedStorage.Remotes.Collect",
      args: ["Coin1", 5, true],
      dryRun: true,
    });
    assert.equal(r3.isError, false);
    assert.match(seen.at(-1).source, /dryRun = true/);
    assert.match(seen.at(-1).source, /"Coin1", 5, true/);

    // 4. interact-world (validation + teleport + prompt)
    const badInteract = await callCatalogTool("interact-world", { action: "prompt" });
    assert.equal(badInteract.isError, true);
    const r4 = await callCatalogTool("interact-world", {
      action: "teleport",
      position: [10, 20, 30],
    });
    assert.equal(r4.isError, false);
    assert.match(seen.at(-1).source, /Vector3\.new\(10, 20, 30\)/);
    const r4b = await callCatalogTool("interact-world", {
      action: "prompt",
      path: "game.Workspace.Chest",
    });
    assert.equal(r4b.isError, false);
    assert.match(seen.at(-1).source, /fireproximityprompt/);

    // 5. watch-instance
    const r5 = await callCatalogTool("watch-instance", {
      path: "game.Workspace.Drops",
      duration: 2,
      watchDescendants: true,
    });
    assert.equal(r5.isError, false);
    assert.match(seen.at(-1).source, /DescendantAdded/);
    assert.match(seen.at(-1).source, /c:Disconnect\(\)/);
  } finally {
    await sim.stop();
  }
});

test("upgraded remote-spy and decrypt-remote use safe idempotent hooks without recursion", async () => {
  const seen = [];
  const sim = withSimulatedClient((msg) => {
    seen.push(msg);
    return { output: JSON.stringify({ ok: true }) };
  });

  try {
    const spyStart = await callCatalogTool("remote-spy", {
      operation: "start",
      direction: "all",
      nameFilter: "Buy",
    });
    assert.equal(spyStart.isError, false);
    const spySrc = seen.at(-1).source;
    assert.match(spySrc, /GetFullName\(\)/);
    assert.match(spySrc, /OnClientEvent/);
    assert.match(spySrc, /genv\.MCP_RemoteSpy/);
    assert.doesNotMatch(spySrc, /^setthreadidentity\(/m);

    const spyStop = await callCatalogTool("remote-spy", { operation: "stop" });
    assert.equal(spyStop.isError, false);
    assert.match(seen.at(-1).source, /spy\.active = false/);

    const decHook = await callCatalogTool("decrypt-remote", {
      operation: "hook",
      remoteName: "SecretRemote",
      duration: 2,
    });
    assert.equal(decHook.isError, false);
    const decSrc = seen.at(-1).source;
    assert.match(decSrc, /origTrampoline = hookfunction/);
    assert.match(decSrc, /return origTrampoline\(self, \.\.\.\)/);
    assert.match(decSrc, /state\.active = false/);
  } finally {
    await sim.stop();
  }
});

test("upgraded get-loadstring preserves https:// and supports mobile vs desktop connectors", async () => {
  const mobileRes = await callCatalogTool("get-loadstring", {
    bridgeHost: "https://my-app.up.railway.app",
    connector: "mobile",
  });
  assert.equal(mobileRes.isError, false);
  assert.match(mobileRes.text, /getgenv\(\)\.BridgeURL = "https:\/\/my-app\.up\.railway\.app"/);
  assert.match(mobileRes.text, /https:\/\/my-app\.up\.railway\.app\/mobile-connector\.luau/);

  const desktopRes = await callCatalogTool("get-loadstring", {
    bridgeHost: "192.168.1.5:16384",
    connector: "desktop",
  });
  assert.equal(desktopRes.isError, false);
  assert.match(desktopRes.text, /getgenv\(\)\.BridgeURL = "192\.168\.1\.5:16384"/);
  assert.match(desktopRes.text, /http:\/\/192\.168\.1\.5:16384\/script\.luau/);
});

test("remember-game clear=true and recall-game listAll=true work end to end", async () => {
  const testPlaceId = 999888777;
  await callCatalogTool("remember-game", { placeId: testPlaceId, clear: true });

  const saved = await callCatalogTool("remember-game", {
    placeId: testPlaceId,
    gameName: "Verify Test Game",
    notes: ["Confirmed remote flow"],
  });
  assert.equal(saved.isError, false);
  assert.match(saved.text, /Verify Test Game/);

  const listed = await callCatalogTool("recall-game", { listAll: true });
  assert.equal(listed.isError, false);
  assert.match(listed.text, /999888777/);

  const cleared = await callCatalogTool("remember-game", { placeId: testPlaceId, clear: true });
  assert.equal(cleared.isError, false);
  assert.match(cleared.text, /Cleared saved knowledge/);
});

test("pinned client routing is honoured by capabilities, connector health, and session alerts", async () => {
  resetRegistry();
  const c1 = registerClient({
    username: "PinnedPlayer",
    userId: 1,
    placeId: 1001,
    jobId: "job-1",
    placeName: "Place One",
    transport: "http",
    mobile: true,
    executor: "Delta",
    platform: "iOS",
  });
  const c2 = registerClient({
    username: "OtherPlayer",
    userId: 2,
    placeId: 2002,
    jobId: "job-2",
    placeName: "Place Two",
    transport: "http",
  });

  setPinnedClientId(c1);
  // Even if active client flips to c2, pin wins:
  setActiveClientId(c2);
  assert.equal(getActiveClients().length, 2);

  const caps = await callCatalogTool("get-client-capabilities", {});
  assert.equal(caps.isError, false);
  assert.match(caps.text, /PinnedPlayer/);

  const health = await callCatalogTool("get-connector-health", {});
  assert.equal(health.isError, false);
  assert.match(health.text, /PinnedPlayer/);

  const alerts = await callCatalogTool("get-session-alerts", {});
  assert.equal(alerts.isError, false);
  assert.match(alerts.text, /PinnedPlayer/);

  clearPinnedClient();
  resetRegistry();
});

test("mobile-connector.luau fixes get-script-content, RawCallbacks, and VirtualInputManager", () => {
  const src = fs.readFileSync(path.join(repoRoot, "connector-src", "mobile-connector.luau"), "utf8");
  const root = fs.readFileSync(path.join(repoRoot, "mobile-connector.luau"), "utf8");
  assert.equal(src, root, "root mobile-connector.luau matches connector-src/mobile-connector.luau");
  assert.match(src, /RawCallbacks\["get-script-content"\]\s*=\s*true/);
  assert.match(src, /data\.source/);
  assert.match(src, /data\.debugId/);
  assert.doesNotMatch(src, /Instance\.new\("VirtualInputManager"\)/);
  assert.match(src, /game:GetService\("VirtualInputManager"\)/);
});
