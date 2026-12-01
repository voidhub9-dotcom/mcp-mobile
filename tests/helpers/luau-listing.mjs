// Assembles Luau bytecode listings (the text format printed by Luau's own
// BytecodeBuilder::dumpFunction, as used in Luau's Compiler.test.cpp) into an
// in-memory LuauChunk the VoidHub decompiler can read. Lets the tests run the
// decompiler on genuine compiler output without needing the compiler.
import { OPCODE_NAMES } from "../../dist/decompiler/voidhub/opcodes.js";

const AUX = new Set([
    "GETGLOBAL", "SETGLOBAL", "GETIMPORT", "GETTABLEKS", "SETTABLEKS", "NAMECALL",
    "JUMPIFEQ", "JUMPIFLE", "JUMPIFLT", "JUMPIFNOTEQ", "JUMPIFNOTLE", "JUMPIFNOTLT",
    "NEWTABLE", "SETLIST", "FORGLOOP", "LOADKX", "FASTCALL2", "FASTCALL2K", "FASTCALL3",
    "JUMPXEQKNIL", "JUMPXEQKB", "JUMPXEQKN", "JUMPXEQKS", "CALLFB",
    "GETUDATAKS", "SETUDATAKS", "NAMECALLUDATA",
]);

function opcode(name) {
    const index = OPCODE_NAMES.indexOf(name);
    if (index < 0)
        throw new Error(`unknown opcode ${name}`);
    return index;
}

function tokenize(rest) {
    // Split operands, keeping [...] constant dumps as one token.
    const tokens = [];
    let i = 0;
    while (i < rest.length) {
        const ch = rest[i];
        if (ch === " ") {
            i++;
            continue;
        }
        if (ch === "[") {
            const close = rest.lastIndexOf("]");
            tokens.push(rest.slice(i, close + 1));
            i = close + 1;
            continue;
        }
        let j = i;
        while (j < rest.length && rest[j] !== " ")
            j++;
        tokens.push(rest.slice(i, j));
        i = j;
    }
    return tokens;
}

function parseConstantDump(text) {
    const inner = text.slice(1, -1);
    if (inner === "nil")
        return { type: "nil" };
    if (inner === "true" || inner === "false")
        return { type: "boolean", value: inner === "true" };
    if (/^'/.test(inner)) {
        const body = inner.replace(/^'/, "").replace(/'(\.\.\.)?$/, "");
        return { type: "string", value: body };
    }
    if (/^-?[\d.]+(e[-+]?\d+)?$|^-?(inf|nan)$/i.test(inner))
        return { type: "number", value: Number(inner) };
    if (/^-?[\d.e+-]+, /.test(inner)) {
        const [x, y, z] = inner.split(",").map((v) => Number(v.trim()));
        return { type: "vector", x, y, z };
    }
    return { type: "pathOrName", value: inner };
}

const reg = (t) => Number(t.slice(1));

/**
 * Assemble one listing. Returns { chunk } where chunk.protos[0] is the listed
 * function and closures point at empty stub functions.
 */
export function assembleListing(listing, { numParams = 0, isVararg = 1 } = {}) {
    const lines = listing.split("\n").map((l) => l.trim().replace(/^\d+:\s*/, "")).filter((l) => l && !l.startsWith("REMARK") && !l.startsWith("--"));
    const parsed = lines.map((line) => {
        const m = /^(?:L(\d+):\s*)?([A-Z_0-9]+)\s*(.*)$/.exec(line);
        if (!m)
            throw new Error(`cannot parse line: ${line}`);
        return { label: m[1] !== undefined ? Number(m[1]) : undefined, op: m[2], tokens: tokenize(m[3]) };
    });
    // Pass 1: word positions.
    const labelPc = new Map();
    let pc = 0;
    for (const p of parsed) {
        p.pc = pc;
        if (p.label !== undefined)
            labelPc.set(p.label, pc);
        pc += AUX.has(p.op) ? 2 : 1;
    }
    const codeLength = pc;

    const constants = [];
    const strings = [];
    const protos = [];
    const children = [];
    const stub = (name) => {
        const index = protos.length + 1;
        protos.push({
            index, maxStackSize: 1, numParams: 0, numUpvalues: 0, isVararg: 1, flags: 0,
            code: [opcode("RETURN") | (1 << 16)], constants: [], children: [], lineDefined: 0,
            debugName: name, locals: [], upvalueNames: [],
        });
        return index;
    };
    const setConstant = (index, value) => {
        if (constants[index] === undefined)
            constants[index] = value;
    };
    const extraString = (value) => {
        // Strings for import paths live after the listed constants.
        const existing = constants.findIndex((c) => c && c.type === "string" && c.value === value);
        if (existing >= 0)
            return existing;
        const index = Math.max(1000, constants.length);
        constants[index] = { type: "string", value };
        return index;
    };
    const constantFromDump = (index, dump, kind) => {
        const c = parseConstantDump(dump);
        if (kind === "closure") {
            setConstant(index, { type: "closure", protoIndex: stub(c.type === "string" ? c.value : c.value ?? undefined) });
            return;
        }
        if (kind === "table") {
            setConstant(index, { type: "table", keys: [] });
            return;
        }
        if (c.type === "pathOrName") {
            setConstant(index, { type: "string", value: c.value });
            return;
        }
        setConstant(index, c);
    };

    const code = new Array(codeLength).fill(0);
    // A closure's upvalue count is the number of CAPTURE lines after it.
    const capturesAfter = (p) => {
        let n = 0;
        for (let i = parsed.indexOf(p) + 1; i < parsed.length && parsed[i].op === "CAPTURE"; i++)
            n++;
        return n;
    };
    for (const p of parsed) {
        const t = p.tokens;
        let a = 0, b = 0, c = 0, d = 0, aux = 0, e;
        const target = (tok) => labelPc.get(Number(tok.slice(1))) - (p.pc + 1);
        const kIndex = (tok) => Number(tok.slice(1));
        switch (p.op) {
            case "LOADNIL": case "CLOSEUPVALS": case "PREPVARARGS":
                a = /^R/.test(t[0] ?? "") ? reg(t[0]) : Number(t[0] ?? 0);
                break;
            case "LOADB":
                a = reg(t[0]); b = Number(t[1]); c = t[2] ? Number(t[2].replace("+", "")) : 0;
                break;
            case "LOADN":
                a = reg(t[0]); d = Number(t[1]);
                break;
            case "LOADK":
                a = reg(t[0]); d = kIndex(t[1]); constantFromDump(d, t[2]);
                break;
            case "LOADKX":
                a = reg(t[0]); aux = kIndex(t[1]); constantFromDump(aux, t[2]);
                break;
            case "MOVE": case "NOT": case "MINUS": case "LENGTH":
                a = reg(t[0]); b = reg(t[1]);
                break;
            case "GETGLOBAL": case "SETGLOBAL":
                a = reg(t[0]); aux = kIndex(t[1]); constantFromDump(aux, t[2]);
                break;
            case "GETUPVAL": case "SETUPVAL":
                a = reg(t[0]); b = Number(t[1].slice(1));
                break;
            case "GETIMPORT": {
                a = reg(t[0]); d = Number(t[1]);
                const path = t[2].slice(1, -1).split(".");
                const ids = path.map(extraString);
                const id = (path.length << 30) | ((ids[0] ?? 0) << 20) | ((ids[1] ?? 0) << 10) | (ids[2] ?? 0);
                // Import ids only hold 10-bit indices: remap the strings below 1024.
                aux = id >>> 0;
                setConstant(d, { type: "import", id: aux });
                break;
            }
            case "GETTABLE": case "SETTABLE": case "ADD": case "SUB": case "MUL": case "DIV": case "IDIV":
            case "MOD": case "POW": case "AND": case "OR": case "CONCAT":
                a = reg(t[0]); b = reg(t[1]); c = reg(t[2]);
                break;
            case "GETTABLEKS": case "SETTABLEKS": case "NAMECALL":
                a = reg(t[0]); b = reg(t[1]); aux = kIndex(t[2]); constantFromDump(aux, t[3]);
                break;
            case "GETTABLEN": case "SETTABLEN":
                a = reg(t[0]); b = reg(t[1]); c = Number(t[2]) - 1;
                break;
            case "NEWCLOSURE": {
                a = reg(t[0]);
                d = children.length;
                children.push(stub(undefined));
                protos[protos.length - 1].numUpvalues = capturesAfter(p);
                break;
            }
            case "CALL":
                a = reg(t[0]); b = Number(t[1]) + 1; c = Number(t[2]) + 1;
                break;
            case "CALLFB":
                a = reg(t[0]); b = Number(t[1]) + 1; c = Number(t[2]) + 1;
                break;
            case "RETURN":
                a = reg(t[0]); b = Number(t[1]) + 1;
                break;
            case "GETVARARGS":
                a = reg(t[0]); b = Number(t[1]) + 1;
                break;
            case "JUMP": case "JUMPBACK":
                d = target(t[0]);
                break;
            case "JUMPX":
                e = target(t[0]);
                break;
            case "JUMPIF": case "JUMPIFNOT": case "FORNPREP": case "FORNLOOP": case "FORGPREP":
            case "FORGPREP_INEXT": case "FORGPREP_NEXT":
                a = reg(t[0]); d = target(t[1]);
                break;
            case "JUMPIFEQ": case "JUMPIFLE": case "JUMPIFLT": case "JUMPIFNOTEQ": case "JUMPIFNOTLE": case "JUMPIFNOTLT":
                a = reg(t[0]); aux = reg(t[1]); d = target(t[2]);
                break;
            case "ADDK": case "SUBK": case "MULK": case "DIVK": case "IDIVK": case "MODK": case "POWK": case "ANDK": case "ORK":
                a = reg(t[0]); b = reg(t[1]); c = kIndex(t[2]); constantFromDump(c, t[3]);
                break;
            case "SUBRK": case "DIVRK":
                a = reg(t[0]); b = kIndex(t[1]); constantFromDump(b, t[2]); c = reg(t[3]);
                break;
            case "NEWTABLE":
                a = reg(t[0]); aux = Number(t[2]);
                break;
            case "DUPTABLE":
                a = reg(t[0]); d = Number(t[1]); setConstant(d, { type: "table", keys: [] });
                break;
            case "SETLIST":
                a = reg(t[0]); b = reg(t[1]); c = Number(t[2]) + 1; aux = Number(t[3].slice(1, -1));
                break;
            case "FORGLOOP":
                a = reg(t[0]); d = target(t[1]); aux = (Number(t[2]) | (t[3] === "[inext]" ? 0x80000000 : 0)) >>> 0;
                break;
            case "DUPCLOSURE":
                a = reg(t[0]); d = kIndex(t[1]); constantFromDump(d, t[2], "closure");
                if (constants[d]?.type === "closure")
                    protos[constants[d].protoIndex - 1].numUpvalues = capturesAfter(p);
                break;
            case "CAPTURE":
                a = t[0] === "VAL" ? 0 : t[0] === "REF" ? 1 : 2; b = Number(t[1].slice(1));
                break;
            case "JUMPXEQKNIL":
                a = reg(t[0]); d = target(t[1]); aux = t[2] === "NOT" ? 0x80000000 : 0;
                break;
            case "JUMPXEQKB":
                a = reg(t[0]); aux = Number(t[1]) | (t[3] === "NOT" ? 0x80000000 : 0); d = target(t[2]);
                break;
            case "JUMPXEQKN": case "JUMPXEQKS": {
                a = reg(t[0]);
                const k = kIndex(t[1]);
                d = target(t[2]);
                const not = t[3] === "NOT";
                constantFromDump(k, not ? t[4] : t[3]);
                aux = (k | (not ? 0x80000000 : 0)) >>> 0;
                break;
            }
            case "FASTCALL": case "FASTCALL1": case "FASTCALL2": case "FASTCALL2K": case "FASTCALL3": case "COVERAGE":
            case "NOP": case "BREAK": case "FASTPCALL":
                break;
            default:
                throw new Error(`assembler does not support ${p.op}`);
        }
        const op = opcode(p.op);
        code[p.pc] = e !== undefined
            ? ((op | ((e & 0xffffff) << 8)) >>> 0)
            : ((op | ((a & 255) << 8) | (d !== 0 ? ((d & 0xffff) << 16) : (((b & 255) << 16) | ((c & 255) << 24)))) >>> 0);
        if (AUX.has(p.op))
            code[p.pc + 1] = aux >>> 0;
    }

    // Import ids hold 10-bit constant indices: move the extra strings into free low slots.
    const remap = new Map();
    for (let i = 1000; i < constants.length; i++) {
        if (!constants[i])
            continue;
        let slot = 0;
        while (constants[slot] !== undefined || [...remap.values()].includes(slot))
            slot++;
        remap.set(i, slot);
    }
    for (const [from, to] of remap)
        constants[to] = constants[from];
    constants.length = Math.min(constants.length, 1000);
    for (let i = 0; i < constants.length; i++) {
        if (constants[i] === undefined)
            constants[i] = { type: "nil" };
    }
    const fixImport = (id) => {
        const count = id >>> 30;
        const parts = [(id >>> 20) & 1023, (id >>> 10) & 1023, id & 1023];
        return parts;
    };
    void fixImport;
    for (const p of parsed) {
        if (p.op !== "GETIMPORT")
            continue;
        const path = p.tokens[2].slice(1, -1).split(".");
        const ids = path.map((name) => constants.findIndex((c) => c && c.type === "string" && c.value === name));
        const id = ((path.length << 30) | ((ids[0] ?? 0) << 20) | ((ids[1] ?? 0) << 10) | (ids[2] ?? 0)) >>> 0;
        code[p.pc + 1] = id;
        const d = (code[p.pc] >> 16) & 0xffff;
        constants[d] = { type: "import", id };
    }

    const main = {
        index: 0, maxStackSize: 255, numParams, numUpvalues: 0, isVararg, flags: 0,
        code, constants, children, lineDefined: 0, debugName: undefined, locals: [], upvalueNames: [],
    };
    const allStrings = constants.filter((c) => c && c.type === "string").map((c) => c.value);
    return {
        chunk: {
            bytecodeVersion: 6, typeVersion: 3, strings: allStrings, protos: [main, ...protos],
            mainIndex: 0, headerSize: 0, consumedBytes: 0,
        },
    };
}
