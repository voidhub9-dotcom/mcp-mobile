import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.MCP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-lex-test-"));
const { tokenize, codeTokens, matchBlocks, matchBrackets } = await import("../dist/tools/impl/script/luau-lex.js");

const vals = (src) => codeTokens(src).map((t) => t.v);

test("keywords inside strings and comments are not tokens", () => {
    assert.deepEqual(vals('local s = "end while do" -- end\nprint(s)'), ["local", "s", "=", '"end while do"', "print", "(", "s", ")"]);
    assert.deepEqual(vals("--[[ end\nwhile ]] x = 1"), ["x", "=", "1"]);
    assert.deepEqual(vals("--[==[ ]] end ]==] y = 2"), ["y", "=", "2"]);
});

test("long strings, backtick strings and escapes", () => {
    assert.equal(vals("local a = [[ end ]]")[3], "[[ end ]]");
    assert.equal(vals("local a = [==[ ]] x ]==]")[3], "[==[ ]] x ]==]");
    assert.equal(vals('local a = "he said \\"end\\""').length, 4);
    assert.equal(vals("local a = `hi {name} end`")[3], "`hi {name} end`");
});

test("line numbers survive multi-line strings and comments", () => {
    const t = tokenize("local a = [[\nx\ny]]\n--[[\n\n]]\nlocal b = 1");
    const b = t.find((x) => x.v === "b");
    assert.equal(b.line, 7);
});

test("numbers, compound operators and varargs", () => {
    assert.deepEqual(vals("x += 0x1F + 1_000 + 2.5e3 .. ..."), ["x", "+=", "0x1F", "+", "1_000", "+", "2.5e3", "..", "..."]);
});

const kinds = (src) => matchBlocks(codeTokens(src)).blocks.map((b) => b.kind);

test("block matcher handles loops, functions, repeat and plain do", () => {
    assert.deepEqual(kinds("while true do task.wait() end"), ["while"]);
    assert.deepEqual(kinds("for i = 1, 3 do if i then end end"), ["for", "if"]);
    assert.deepEqual(kinds("repeat x() until y"), ["repeat"]);
    assert.deepEqual(kinds("do local a = 1 end"), ["do"]);
    const r = matchBlocks(codeTokens("local f = function() for _, v in pairs(t) do end end"));
    assert.deepEqual(r.blocks.map((b) => b.kind), ["function", "for"]);
    assert.equal(r.problems.length, 0);
});

test("if-expressions have no `end` and are not blocks", () => {
    const r = matchBlocks(codeTokens("local x = if a then 1 else 2\nlocal y = f(if a then 1 else 2)\nif x then y() end"));
    assert.deepEqual(r.blocks.map((b) => b.kind), ["if"]);
    assert.equal(r.problems.length, 0);
});

test("elseif/else do not need extra ends; nested statement if after else does", () => {
    assert.equal(matchBlocks(codeTokens("if a then x() elseif b then y() else z() end")).problems.length, 0);
    assert.equal(matchBlocks(codeTokens("if a then x() else if b then y() end end")).problems.length, 0);
});

test("unbalanced code is reported with a line", () => {
    const a = matchBlocks(codeTokens("while true do\nx()\n"));
    assert.equal(a.problems.length, 1);
    assert.match(a.problems[0].message, /never closed/);
    assert.equal(a.problems[0].line, 1);
    assert.match(matchBlocks(codeTokens("x()\nend")).problems[0].message, /extra `end`/);
});

test("bracket matching", () => {
    const toks = codeTokens("f(a[1], {b = (2)})");
    const m = matchBrackets(toks);
    assert.equal(toks[m.get(1)].v, ")");
    assert.equal(m.get(m.get(1)), 1);
});

test("a realistic script tokenizes with no block problems", () => {
    const src = `
local Players = game:GetService("Players")
local Hub = { Running = true, Conns = {} }
local function conn(c) table.insert(Hub.Conns, c) return c end
task.spawn(function()
    while Hub.Running do
        local ok, err = pcall(function()
            for _, v in ipairs(workspace:GetChildren()) do
                if v:IsA("Part") then v.Anchored = true end
            end
        end)
        task.wait(0.1)
    end
end)
function Hub.Unload() Hub.Running = false end
`;
    assert.equal(matchBlocks(codeTokens(src)).problems.length, 0);
});
