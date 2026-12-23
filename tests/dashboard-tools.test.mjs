import assert from "node:assert/strict";
import test from "node:test";
import { Readable } from "node:stream";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { registerAllTools } from "../dist/tools/index.js";
import { getMcpToolCatalog } from "../dist/tools/catalog.js";
import { GET as getToolsRoute } from "../dist/http/routes/api/tools.js";
import { POST as postToolRoute } from "../dist/http/routes/api/tool.js";
import { GET as getMcpInfoRoute } from "../dist/http/routes/mcp-info.js";
import { registerClient, resetRegistry, getPinnedClientId } from "../dist/bridge/handlers/shared/registry.js";

function createMockRes() {
  let status = 200;
  let headers = {};
  let body = "";
  return {
    writeHead(code, hdrs = {}) {
      status = code;
      headers = hdrs;
    },
    end(chunk = "") {
      body += typeof chunk === "string" ? chunk : String(chunk);
    },
    get status() { return status; },
    get headers() { return headers; },
    get body() { return body; },
    json() { return JSON.parse(body); },
  };
}

function createJsonReq(payload, method = "POST") {
  const raw = JSON.stringify(payload);
  const req = Readable.from([Buffer.from(raw, "utf8")]);
  req.method = method;
  req.headers = { "content-type": "application/json", host: "localhost:16384" };
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

function collectRegisteredToolNamesFromServer() {
  const names = [];
  const server = new McpServer({ name: "test-probe", version: "1.0.0" });
  const original = server.registerTool.bind(server);
  server.registerTool = (...args) => {
    if (typeof args[0] === "string") names.push(args[0]);
    return original(...args);
  };
  registerAllTools(server);
  return names.sort();
}

test("GET /api/tools exposes every registered MCP tool with categories and schemas", async () => {
  const expectedNames = collectRegisteredToolNamesFromServer();
  const res = createMockRes();
  await getToolsRoute({ headers: { host: "localhost:16384" } }, res);

  assert.equal(res.status, 200);
  const payload = res.json();
  assert.equal(payload.count, expectedNames.length);
  assert.equal(payload.tools.length, expectedNames.length);

  const actualNames = payload.tools.map((t) => t.name).sort();
  assert.deepEqual(actualNames, expectedNames);

  for (const tool of payload.tools) {
    assert.ok(tool.title && typeof tool.title === "string", `${tool.name} has title`);
    assert.notEqual(tool.category, "Other", `${tool.name} is placed in a named category`);
    assert.equal(typeof tool.requiresClient, "boolean", `${tool.name} has requiresClient flag`);
    assert.equal(typeof tool.inputSchema, "object", `${tool.name} has inputSchema`);
  }
});

test("POST /api/tool executes server/offline MCP tools without requiring an active client", async () => {
  resetRegistry();

  const listRes = createMockRes();
  await postToolRoute(createJsonReq({ type: "list-clients", args: {} }), listRes);
  assert.equal(listRes.status, 200);
  const listData = listRes.json();
  assert.equal(listData.error, undefined);
  assert.match(listData.result, /No active Roblox clients|connected/i);

  const checkRes = createMockRes();
  await postToolRoute(
    createJsonReq({
      type: "check-script",
      args: {
        code: "while true do\n  print('freeze')\nend",
        compile: false,
      },
    }),
    checkRes,
  );
  const checkData = checkRes.json();
  assert.ok(checkData.error || checkData.result, "check-script returned a response");
  assert.match(checkData.error || checkData.result, /L001|infinite|yield/i);

  const loadstringRes = createMockRes();
  await postToolRoute(createJsonReq({ type: "get-loadstring", args: {} }), loadstringRes);
  const loadstringData = loadstringRes.json();
  assert.equal(loadstringData.error, undefined);
  assert.match(loadstringData.result, /loadstring|HttpGet/i);
});

test("POST /api/tool preserves tool args.clientId separately from targetClientId", async () => {
  resetRegistry();
  const clientId = registerClient({
    username: "TestPlayer",
    userId: 12345,
    placeId: 99999,
    jobId: "job-abc",
    placeName: "Test Place",
    transport: "http",
  });

  const pinRes = createMockRes();
  await postToolRoute(
    createJsonReq({
      type: "pin-client",
      targetClientId: clientId,
      args: { clientId },
    }),
    pinRes,
  );
  const pinData = pinRes.json();
  assert.equal(pinData.error, undefined);
  assert.equal(getPinnedClientId(), clientId);

  const unpinRes = createMockRes();
  await postToolRoute(createJsonReq({ type: "unpin-client", args: {} }), unpinRes);
  assert.equal(unpinRes.json().error, undefined);
  assert.equal(getPinnedClientId(), undefined);

  resetRegistry();
});

test("POST /api/tool rejects unknown tool names cleanly", async () => {
  const res = createMockRes();
  await postToolRoute(createJsonReq({ type: "nonexistent-tool-xyz", args: {} }), res);
  assert.equal(res.status, 200);
  assert.match(res.json().error, /Unknown tool type/i);
});

test("GET /mcp-info dynamically renders the accurate tool count and every registered tool", async () => {
  const catalog = await getMcpToolCatalog();
  const res = createMockRes();
  const req = { headers: { host: "localhost:16384" }, socket: {} };
  await getMcpInfoRoute(req, res, new URL("http://localhost:16384/mcp-info"));

  assert.equal(res.status, 200);
  assert.match(res.body, new RegExp(`Available Tools \\(${catalog.length}\\)`));
  for (const tool of catalog) {
    assert.ok(
      res.body.includes(`>${tool.name}<`),
      `/mcp-info should list registered tool "${tool.name}"`,
    );
  }
});
