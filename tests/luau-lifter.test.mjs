// VoidHub Luau lifter: decompiles genuine Luau compiler output back to readable Luau.
//
// The bytecode listings below are copied from Luau's own compiler tests
// (tests/Compiler.test.cpp, MIT License, Copyright (c) 2019-2025 Roblox
// Corporation) and assembled with tests/helpers/luau-listing.mjs, so the
// decompiler is checked against what the real compiler emits for known source.
import test from "node:test";
import assert from "node:assert/strict";
import { assembleListing } from "./helpers/luau-listing.mjs";
import { decompileChunkToLuau } from "../dist/decompiler/voidhub/lift/decompile.js";
import { OPCODE_NAMES } from "../dist/decompiler/voidhub/opcodes.js";

const op = (name) => OPCODE_NAMES.indexOf(name);

function decompile(listing, options) {
    const { chunk } = assembleListing(listing, options);
    const result = decompileChunkToLuau(chunk);
    assert.equal(result.unstructured, 0, `unexpected unstructured jumps in:\n${result.source}`);
    return result.source.trim();
}

const CASES = [
    {
        name: "numeric for: the index register is the loop variable",
        source: "for i=1,5 do print(i) end",
        listing: `
LOADN R2 1
LOADN R0 5
LOADN R1 1
FORNPREP R0 L1
L0: GETIMPORT R3 1 [print]
MOVE R4 R2
CALL R3 1 0
FORNLOOP R0 L0
L1: RETURN R0 0`,
        expected: "for v2 = 1, 5 do\n    print(v2)\nend",
    },
    {
        name: "generic for over pairs()",
        source: "for k,v in pairs({}) do print(k,v) end",
        listing: `
GETIMPORT R0 1 [pairs]
NEWTABLE R1 0 0
CALL R0 1 3
FORGPREP_NEXT R0 L1
L0: GETIMPORT R5 3 [print]
MOVE R6 R3
MOVE R7 R4
CALL R5 2 0
L1: FORGLOOP R0 L0 2
RETURN R0 0`,
        expected: "for v3, v4 in pairs({}) do\n    print(v3, v4)\nend",
    },
    {
        name: "generic for over a function call with one variable",
        source: 'for word in string.gmatch("Hello Lua user", "%a+") do print(word) end',
        listing: `
GETIMPORT R0 2 [string.gmatch]
LOADK R1 K3 ['Hello Lua user']
LOADK R2 K4 ['%a+']
CALL R0 2 3
FORGPREP R0 L1
L0: GETIMPORT R5 6 [print]
MOVE R6 R3
CALL R5 1 0
L1: FORGLOOP R0 L0 1
RETURN R0 0`,
        expected: 'for v3 in string.gmatch("Hello Lua user", "%a+") do\n    print(v3)\nend',
    },
    {
        name: "method calls, imports and property writes",
        source: "local part = Instance.new('Part', workspace) part.Size = Vector3.new(1, 2, 3) return part.Size.Z * part:GetMass()",
        listing: `
GETIMPORT R0 2 [Instance.new]
LOADK R1 K3 ['Part']
GETIMPORT R2 5 [workspace]
CALL R0 2 1
GETIMPORT R1 7 [Vector3.new]
LOADN R2 1
LOADN R3 2
LOADN R4 3
CALL R1 3 1
SETTABLEKS R1 R0 K8 ['Size']
GETTABLEKS R2 R0 K8 ['Size']
GETTABLEKS R2 R2 K9 ['Z']
NAMECALL R3 R0 K10 ['GetMass']
CALL R3 1 1
MUL R1 R2 R3
RETURN R1 1`,
        expected: 'local v0 = Instance.new("Part", workspace)\nv0.Size = Vector3.new(1, 2, 3)\nreturn v0.Size.Z * v0:GetMass()',
    },
    {
        name: "array constructor with a vararg tail (SETLIST to top)",
        source: "return {1,2,3,...}",
        listing: `
NEWTABLE R0 0 3
LOADN R1 1
LOADN R2 2
LOADN R3 3
GETVARARGS R4 -1
SETLIST R0 R1 -1 [1]
RETURN R0 1`,
        expected: "return {1, 2, 3, ...}",
    },
    {
        name: "`and` condition chain",
        source: "local a, b, c = ... if a < b and b < c then return 5 end",
        listing: `
GETVARARGS R0 3
JUMPIFNOTLT R0 R1 L0
JUMPIFNOTLT R1 R2 L0
LOADN R3 5
RETURN R3 1
L0: RETURN R0 0`,
        expected: "local v0, v1, v2 = ...\nif v0 < v1 and v1 < v2 then\n    return 5\nend",
    },
    {
        name: "`or` condition chain",
        source: "local a, b, c = ... if a < b or b < c then return 5 end",
        listing: `
GETVARARGS R0 3
JUMPIFLT R0 R1 L0
JUMPIFNOTLT R1 R2 L1
L0: LOADN R3 5
RETURN R3 1
L1: RETURN R0 0`,
        expected: "local v0, v1, v2 = ...\nif v0 < v1 or v1 < v2 then\n    return 5\nend",
    },
    {
        name: "if-expression with elseif",
        source: "result = if condition1 then 10 elseif condition2 then 20 elseif condition3 then 30 else 40",
        listing: `
GETIMPORT R1 1 [condition1]
JUMPIFNOT R1 L0
LOADN R0 10
JUMP L3
L0: GETIMPORT R1 3 [condition2]
JUMPIFNOT R1 L1
LOADN R0 20
JUMP L3
L1: GETIMPORT R1 5 [condition3]
JUMPIFNOT R1 L2
LOADN R0 30
JUMP L3
L2: LOADN R0 40
L3: SETGLOBAL R0 K6 ['result']
RETURN R0 0`,
        expected: "result = if condition1 then 10 elseif condition2 then 20 elseif condition3 then 30 else 40",
    },
    {
        name: "`a and b` value through jumps",
        source: "return a and true and b",
        listing: `
GETIMPORT R0 1 [a]
JUMPIFNOT R0 L0
GETIMPORT R0 3 [b]
L0: RETURN R0 1`,
        expected: "return a and b",
    },
    {
        name: "`c and x or y` value",
        source: "return 1 - (value < 0 and -value or value) * 1 / (1 - cutoff)",
        params: 2,
        listing: `
ORK R2 R1 K0 [0.5]
SUB R0 R0 R2
LOADN R7 0
JUMPIFNOTLT R0 R7 L0
MINUS R6 R0
JUMPIF R6 L1
L0: MOVE R6 R0
L1: MULK R5 R6 K1 [1]
SUBRK R6 K1 [1] R2
DIV R4 R5 R6
SUBRK R3 K1 [1] R4
RETURN R3 1`,
        expected: "local v2 = a2 or 0.5\na1 = a1 - v2\nreturn 1 - (a1 < 0 and -a1 or a1) * 1 / (1 - v2)",
    },
    {
        name: "repeat-until with break and a captured local",
        source: "local i = 0 repeat local j j = i foo(function() return j end) i = i + 1 if bar then break end until i < 5 return 0",
        listing: `
LOADN R0 0
L0: LOADNIL R1
MOVE R1 R0
GETIMPORT R2 1 [foo]
NEWCLOSURE R3 P0
CAPTURE REF R1
CALL R2 1 0
ADDK R0 R0 K2 [1]
GETIMPORT R2 4 [bar]
JUMPIFNOT R2 L1
CLOSEUPVALS R1
JUMP L3
L1: LOADN R2 5
JUMPIFLT R0 R2 L2
CLOSEUPVALS R1
JUMPBACK L0
L2: CLOSEUPVALS R1
L3: LOADN R1 0
RETURN R1 1`,
        expected: "local v0 = 0\nrepeat\n    local v1 = v0\n    foo(function(...) end)\n    v0 = v0 + 1\n    if bar then\n        break\n    end\nuntil v0 < 5\nreturn 0",
    },
    {
        name: "while loop with an inner break",
        source: "while true do if math.random() < 0.5 then break end end",
        listing: `
L0: GETIMPORT R0 2 [math.random]
CALL R0 0 1
LOADK R1 K3 [0.5]
JUMPIFLT R0 R1 L1
JUMPBACK L0
L1: RETURN R0 0`,
        expected: "while not (math.random() < 0.5) do\nend",
    },
    {
        name: "comparison turned into a boolean with LOADB",
        source: "local obj = ... local b = obj == 1 return b",
        listing: `
GETVARARGS R0 1
JUMPXEQKN R0 K0 L0 [1]
LOADB R1 0 +1
L0: LOADB R1 1
L1: RETURN R1 1`,
        expected: "return ... == 1",
    },
    {
        name: "compound assignment on an indexed call result",
        source: "foo()[bar()] += 5",
        listing: `
GETIMPORT R0 1 [foo]
CALL R0 0 1
GETIMPORT R1 3 [bar]
CALL R1 0 1
GETTABLE R2 R0 R1
ADDK R2 R2 K4 [5]
SETTABLE R2 R0 R1
RETURN R0 0`,
        expected: "local v0 = foo()\nlocal v1 = bar()\nv0[v1] = v0[v1] + 5",
    },
];

for (const c of CASES) {
    test(`lifter: ${c.name}`, () => {
        assert.equal(decompile(c.listing, { numParams: c.params ?? 0 }), c.expected, `source was: ${c.source}`);
    });
}

test("lifter: a local function that calls itself becomes `local function`", () => {
    // local function f(n) return f(n) end  (child proto is a stub; the self capture is what matters)
    const source = decompile(`
NEWCLOSURE R0 P0
CAPTURE VAL R0
GETVARARGS R1 1
CALL R0 1 0
RETURN R0 0`);
    assert.equal(source, "local function v0(...) end\nv0(...)");
});

test("lifter: nested functions see the parent's variable names as upvalues", () => {
    const { chunk } = assembleListing(`
GETVARARGS R0 1
NEWCLOSURE R1 P0
CAPTURE VAL R0
RETURN R1 1`);
    // Child: return upvalue0 + 1
    const child = chunk.protos[1];
    child.code = [
        // GETUPVAL R0 U0
        op("GETUPVAL"),
        // ADDK R0 R0 K0
        op("ADDK"),
        // RETURN R0 1
        (op("RETURN") | (2 << 16)) >>> 0,
    ];
    child.constants = [{ type: "number", value: 1 }];
    child.numUpvalues = 1;
    const { source } = decompileChunkToLuau(chunk);
    assert.equal(source.trim(), "local v0 = ...\nreturn function(...)\n    return v0 + 1\nend");
});

test("lifter: constant-packed tables keep their constant fields", () => {
    const { chunk } = assembleListing(`
DUPTABLE R0 0
RETURN R0 1`);
    chunk.protos[0].constants = [
        { type: "tableWithConstants", keys: [1, 2], constants: [3, -1] },
        { type: "string", value: "speed" },
        { type: "string", value: "name" },
        { type: "number", value: 16 },
    ];
    const { source } = decompileChunkToLuau(chunk);
    assert.equal(source.trim(), "return {speed = 16}");
});

test("lifter: debug-info local names are used and never folded away", () => {
    const { chunk } = assembleListing(`
LOADN R0 5
GETIMPORT R1 1 [print]
MOVE R2 R0
CALL R1 1 0
RETURN R0 0`);
    chunk.protos[0].locals = [{ name: "speed", startPc: 1, endPc: 6, register: 0 }];
    const { source } = decompileChunkToLuau(chunk);
    assert.equal(source.trim(), "local speed = 5\nprint(speed)");
});
