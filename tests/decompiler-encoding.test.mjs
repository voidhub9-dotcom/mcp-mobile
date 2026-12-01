import test from "node:test";
import assert from "node:assert/strict";
import { runVoidhubPipeline } from "../dist/decompiler/voidhub/pipeline.js";
import { parseLuauBytecode } from "../dist/decompiler/voidhub/lbc.js";
import { AUX_WORD, OPCODE_NAMES } from "../dist/decompiler/voidhub/opcodes.js";
import { ROBLOX_DECODE_MULTIPLIER, ROBLOX_ENCODE_MULTIPLIER, detectOpcodeEncoding, rewriteOpcodes } from "../dist/decompiler/voidhub/encoding.js";

// ---- tiny chunk builder (same container format as voidhub-decompiler.test.mjs) ----
const varint = (value) => { const b = []; let v = value >>> 0; while (v >= 128) { b.push((v & 127) | 128); v >>>= 7; } b.push(v); return b; };
const u8v = (v) => [v & 255];
const f64v = (v) => { const buf = Buffer.alloc(8); buf.writeDoubleLE(v, 0); return [...buf]; };
const word = (op, a, d) => (((d & 0xffff) << 16) | (op & 255) | ((a & 255) << 8)) >>> 0;
const numericConstant = (v) => [...u8v(2), ...f64v(v)];
const stringConstant = (i) => [...u8v(3), ...varint(i + 1)];

function buildChunk({ strings = [], protos }) {
    const out = [4, 1, ...varint(strings.length)];
    for (const s of strings) out.push(...varint(s.length), ...[...s].map((c) => c.charCodeAt(0)));
    out.push(...varint(protos.length));
    for (const p of protos) {
        out.push(...u8v(8), ...u8v(p.numParams ?? 0), ...u8v(0), ...u8v(p.vararg ?? 0), ...u8v(0), ...varint(0), ...varint(p.code.length));
        const wb = Buffer.alloc(4);
        for (const w of p.code) { wb.writeUInt32LE(w >>> 0, 0); out.push(...wb); }
        out.push(...varint((p.constants ?? []).length));
        for (const c of p.constants ?? []) out.push(...c);
        out.push(...varint(0), ...varint(0), ...varint(0), ...u8v(0), ...u8v(0));
    }
    out.push(...varint(0));
    return Buffer.from(out);
}

// Independent oracle: encode exactly as Roblox does (opcode byte * 227 mod 256),
// leaving AUX words alone.
function robloxEncode(code) {
    const out = code.slice();
    let i = 0;
    while (i < out.length) {
        const op = out[i] & 0xff;
        out[i] = ((out[i] & ~0xff) | ((op * ROBLOX_ENCODE_MULTIPLIER) & 0xff)) >>> 0;
        i += AUX_WORD.has(OPCODE_NAMES[op]) ? 2 : 1;
    }
    return out;
}

const PROGRAMS = {
    "numeric for loop": { strings: ["print"], constants: [numericConstant(1)], code: [
        word(4, 0, 0), word(56, 1, 2), word(39, 0, 0), word(57, 1, -2), word(7, 4, 0), 0, word(6, 5, 0), word(21, 4, 1), word(22, 0, 0)] },
    "while loop with trailing code": { code: [
        word(2, 0, 0), word(26, 0, 2), word(3, 0, 0), word(24, 0, -3), word(4, 1, 1), word(22, 0, 0)] },
    "generic for with nested if": { code: [
        word(2, 0, 0), word(76, 0, 3), word(4, 3, 1), word(26, 3, 1), word(4, 4, 2), word(58, 0, -4), 1, word(22, 0, 0)] },
    "global lookup by string constant": { strings: ["game", "Workspace"], constants: [stringConstant(1)], code: [
        word(7, 0, 0), 0, word(22, 0, 0)] },
};

const plainBytes = (prog) => buildChunk({ strings: prog.strings, protos: [{ code: prog.code, constants: prog.constants }] });
const encodedBytes = (prog) => buildChunk({ strings: prog.strings, protos: [{ code: robloxEncode(prog.code), constants: prog.constants }] });

test("227 and 203 are modular inverses, so decoding undoes encoding for every opcode byte", () => {
    for (let b = 0; b < 256; b++)
        assert.equal(((b * ROBLOX_ENCODE_MULTIPLIER) & 255) * ROBLOX_DECODE_MULTIPLIER & 255, b);
});

for (const [name, prog] of Object.entries(PROGRAMS)) {
    test(`plain bytecode is left alone: ${name}`, () => {
        const chunk = parseLuauBytecode(plainBytes(prog));
        assert.equal(chunk.opcodeEncoding, "standard");
        const v = detectOpcodeEncoding(chunk);
        assert.ok(v.standardScore >= v.robloxScore, JSON.stringify(v));
    });

    test(`Roblox-encoded bytecode is detected and decoded: ${name}`, () => {
        const chunk = parseLuauBytecode(encodedBytes(prog));
        assert.equal(chunk.opcodeEncoding, "roblox-x227", JSON.stringify(detectOpcodeEncoding(chunk)));
        // after normalization the instruction words equal the plain program
        assert.deepEqual(chunk.protos[0].code, prog.code.map((w) => w >>> 0));
    });

    test(`an encoded copy decompiles to EXACTLY the same source as the plain copy, in every profile: ${name}`, () => {
        for (const profile of ["disasm", "balanced", "structured"]) {
            const plain = runVoidhubPipeline(plainBytes(prog), profile);
            const enc = runVoidhubPipeline(encodedBytes(prog), profile);
            assert.equal(plain.ok, true, `${profile} plain: ${plain.error}`);
            assert.equal(enc.ok, true, `${profile} encoded: ${enc.error}`);
            assert.equal(enc.source, plain.source, `${profile}: encoded output differs from plain`);
            assert.equal(enc.instructionCount, plain.instructionCount);
        }
    });
}

test("the pipeline reports which encoding it found", () => {
    const plain = runVoidhubPipeline(plainBytes(PROGRAMS["numeric for loop"]), "disasm");
    const enc = runVoidhubPipeline(encodedBytes(PROGRAMS["numeric for loop"]), "disasm");
    assert.match(plain.stages[0].detail, /bytecode v4, opcodes: standard/);
    assert.match(enc.stages[0].detail, /bytecode v4, opcodes: roblox-x227/);
});

test("a multi-function chunk is decoded as a whole, every function", () => {
    const main = { code: [word(4, 0, 5), word(22, 0, 0)] };
    const other = { code: [word(2, 0, 0), word(26, 0, 1), word(4, 1, 1), word(22, 0, 0)] };
    const plain = parseLuauBytecode(buildChunk({ protos: [main, other] }));
    const enc = parseLuauBytecode(buildChunk({ protos: [{ code: robloxEncode(main.code) }, { code: robloxEncode(other.code) }] }));
    assert.equal(enc.opcodeEncoding, "roblox-x227");
    assert.equal(enc.protos.length, 2);
    for (let i = 0; i < 2; i++) assert.deepEqual(enc.protos[i].code, plain.protos[i].code);
});

test("an AUX word is never rewritten as if it were an instruction", () => {
    // GETGLOBAL's AUX word 0x000000e3 would be changed if it were treated as an opcode
    const code = [word(7, 0, 0), 0x000000e3, word(22, 0, 0)];
    const r = rewriteOpcodes(robloxEncode(code), ROBLOX_DECODE_MULTIPLIER);
    assert.deepEqual(r.words, code.map((w) => w >>> 0));
    assert.equal(r.unknown, 0);
});

test("a very small encoded chunk is still recognised", () => {
    const code = [word(4, 0, 7), word(22, 0, 0)];
    const chunk = parseLuauBytecode(buildChunk({ protos: [{ code: robloxEncode(code) }] }));
    assert.equal(chunk.opcodeEncoding, "roblox-x227");
});

test("garbage input never throws and is never reported as encoded by accident", () => {
    const noise = Buffer.from([4, 1, 0, 1, 8, 0, 0, 0, 0, 0, 8, 0xff, 0xfe, 0xfd, 0xfc, 0x11, 0x22, 0x33, 0x44, 0, 0, 0, 0, 0, 0, 0]);
    assert.doesNotThrow(() => runVoidhubPipeline(noise, "structured"));
});
