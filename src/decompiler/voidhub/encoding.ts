/**
 * VoidHub decompiler: opcode-encoding detection.
 *
 * Plain Luau bytecode stores each opcode as written in the public definition.
 * The bytecode a Roblox client holds has every opcode byte multiplied by 227
 * (mod 256), so reading it as plain misreads EVERY instruction. 203 is the
 * modular inverse of 227 mod 256, so multiplying the stored byte by 203 undoes
 * the encoding.
 *
 * This module does not assume which one it is looking at. It decodes the whole
 * chunk both ways, scores how much structural sense each reading makes, and
 * switches to the encoded reading only when it is strictly better. Plain
 * bytecode therefore always stays plain.
 */

import type { LuauChunk } from "./lbc.js";
import { AUX_WORD, OPCODE_NAMES, decodeInstructions, jumpTargetIndex } from "./opcodes.js";

export type OpcodeEncoding = "standard" | "roblox-x227";

export const ROBLOX_ENCODE_MULTIPLIER = 227;
// 227 * 203 = 46081 = 180 * 256 + 1, so 203 is the inverse of 227 modulo 256.
export const ROBLOX_DECODE_MULTIPLIER = 203;

const decodeByte = (byte: number, multiplier: number): number => (byte * multiplier) & 0xff;

export interface Reading {
    words: number[];
    unknown: number;
    known: number;
}

// Rewrite the opcode byte of every instruction word (never the AUX words that
// follow some opcodes, which are raw data). Alignment depends on the decoded
// opcode, so this walks sequentially.
export function rewriteOpcodes(code: readonly number[], multiplier: number): Reading {
    const words = code.slice();
    let unknown = 0;
    let known = 0;
    let i = 0;
    while (i < words.length) {
        const op = decodeByte(words[i]! & 0xff, multiplier);
        const name = OPCODE_NAMES[op];
        words[i] = ((words[i]! & ~0xff) | op) >>> 0;
        if (name === undefined) {
            unknown += 1;
            i += 1;
            continue;
        }
        known += 1;
        i += AUX_WORD.has(name) ? 2 : 1;
    }
    return { words, unknown, known };
}

// How much structural sense a reading makes. Real compiler output has known
// opcodes, intact AUX alignment, jumps that land on instruction starts, and
// every function ending in RETURN.
export function scoreCode(code: readonly number[], multiplier: number, isVararg: boolean): { score: number; unknown: number } {
    const reading = rewriteOpcodes(code, multiplier);
    let score = reading.known - reading.unknown * 8;
    const decoded = decodeInstructions(reading.words);
    const auxIndexes = new Set<number>();
    for (const ins of decoded)
        if (AUX_WORD.has(ins.opName))
            auxIndexes.add(ins.index + 1);
    for (const ins of decoded) {
        const target = jumpTargetIndex(ins);
        if (target === undefined)
            continue;
        if (target < 0 || target >= reading.words.length || auxIndexes.has(target))
            score -= 5;
    }
    const last = decoded[decoded.length - 1];
    if (last && last.opName === "RETURN")
        score += 3;
    if (isVararg && decoded[0] && decoded[0].opName === "PREPVARARGS")
        score += 3;
    return { score, unknown: reading.unknown };
}

export interface EncodingVerdict {
    encoding: OpcodeEncoding;
    standardScore: number;
    robloxScore: number;
    standardUnknown: number;
    robloxUnknown: number;
}

export function detectOpcodeEncoding(chunk: LuauChunk): EncodingVerdict {
    let standardScore = 0;
    let robloxScore = 0;
    let standardUnknown = 0;
    let robloxUnknown = 0;
    for (const proto of chunk.protos) {
        const plain = scoreCode(proto.code, 1, proto.isVararg !== 0);
        const encoded = scoreCode(proto.code, ROBLOX_DECODE_MULTIPLIER, proto.isVararg !== 0);
        standardScore += plain.score;
        robloxScore += encoded.score;
        standardUnknown += plain.unknown;
        robloxUnknown += encoded.unknown;
    }
    // Switch only when the encoded reading is clearly better and no worse on
    // unknown opcodes. Ties stay standard.
    const useRoblox = robloxScore > standardScore && robloxUnknown <= standardUnknown;
    return { encoding: useRoblox ? "roblox-x227" : "standard", standardScore, robloxScore, standardUnknown, robloxUnknown };
}

// Detects the encoding and, if it is the Roblox one, rewrites every proto's
// code to standard opcodes so the rest of the pipeline never has to know.
export function normalizeOpcodeEncoding(chunk: LuauChunk): EncodingVerdict {
    const verdict = detectOpcodeEncoding(chunk);
    if (verdict.encoding === "roblox-x227")
        for (const proto of chunk.protos)
            proto.code = rewriteOpcodes(proto.code, ROBLOX_DECODE_MULTIPLIER).words;
    chunk.opcodeEncoding = verdict.encoding;
    return verdict;
}
