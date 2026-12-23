import path from "node:path";
import { DATA_DIR } from "../../../shared/data-dir.js";
import fs from "node:fs/promises";
import { writeJsonAtomic, withFileTransaction } from "../../../shared/atomic-json.js";

// Persistent, per-game knowledge so a new session on the same game starts warm
// instead of re-discovering everything. Keyed by placeId, stored next to the
// other roblox-mcp state in the user's home dir.
export const KNOWLEDGE_DIR = path.join(DATA_DIR, "game-knowledge");

// Union-merged free-text fact lists (flow is an ordered sequence and is replaced
// as a whole when provided). Everything is plain strings so the model can write
// human-readable facts without learning a schema.
const UNION_FIELDS = ["notes", "systems", "remotes", "scripts", "values"] as const;
type UnionField = (typeof UNION_FIELDS)[number];
const MAX_PER_FIELD = 300;

export interface GameKnowledge {
    placeId: number;
    gameName?: string;
    updatedAt: string;
    notes: string[];
    systems: string[];
    remotes: string[];
    scripts: string[];
    values: string[];
    flow: string[];
}

export interface KnowledgePatch {
    gameName?: string;
    notes?: string[];
    systems?: string[];
    remotes?: string[];
    scripts?: string[];
    values?: string[];
    flow?: string[];
}

function filePath(placeId: number): string {
    return path.join(KNOWLEDGE_DIR, `${placeId}.json`);
}

function emptyKnowledge(placeId: number): GameKnowledge {
    return {
        placeId,
        updatedAt: new Date().toISOString(),
        notes: [],
        systems: [],
        remotes: [],
        scripts: [],
        values: [],
        flow: [],
    };
}

function normalizeStringArray(value: unknown): string[] {
    if (!Array.isArray(value))
        return [];
    const out: string[] = [];
    for (const item of value) {
        const s = typeof item === "string" ? item.trim() : String(item ?? "").trim();
        if (s)
            out.push(s);
    }
    return out;
}

export async function readKnowledge(placeId: number): Promise<GameKnowledge | null> {
    try {
        const raw = await fs.readFile(filePath(placeId), "utf8");
        const parsed = JSON.parse(raw) as Partial<GameKnowledge>;
        const base = emptyKnowledge(placeId);
        return {
            placeId,
            gameName: typeof parsed.gameName === "string" ? parsed.gameName : undefined,
            updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : base.updatedAt,
            notes: normalizeStringArray(parsed.notes),
            systems: normalizeStringArray(parsed.systems),
            remotes: normalizeStringArray(parsed.remotes),
            scripts: normalizeStringArray(parsed.scripts),
            values: normalizeStringArray(parsed.values),
            flow: normalizeStringArray(parsed.flow),
        };
    }
    catch {
        return null;
    }
}

export async function mergeKnowledge(placeId: number, patch: KnowledgePatch): Promise<GameKnowledge> {
    return withFileTransaction(filePath(placeId), async () => {
        const current = (await readKnowledge(placeId)) ?? emptyKnowledge(placeId);
        if (patch.gameName && patch.gameName.trim())
            current.gameName = patch.gameName.trim();
        for (const field of UNION_FIELDS) {
            const additions = normalizeStringArray(patch[field as UnionField]);
            for (const item of additions) {
                if (!current[field].includes(item))
                    current[field].push(item);
            }
            if (current[field].length > MAX_PER_FIELD)
                current[field] = current[field].slice(current[field].length - MAX_PER_FIELD);
        }
        // flow is an ordered sequence: replace wholesale when the caller provides it.
        if (patch.flow !== undefined)
            current.flow = normalizeStringArray(patch.flow).slice(0, MAX_PER_FIELD);
        current.updatedAt = new Date().toISOString();
        await writeJsonAtomic(filePath(placeId), current);
        return current;
    });
}

export async function clearKnowledge(placeId: number): Promise<boolean> {
    try {
        await fs.unlink(filePath(placeId));
        return true;
    }
    catch {
        return false;
    }
}

export async function listKnowledge(): Promise<GameKnowledge[]> {
    try {
        const entries = await fs.readdir(KNOWLEDGE_DIR);
        const items: GameKnowledge[] = [];
        for (const entry of entries) {
            const match = entry.match(/^(\d+)\.json$/);
            if (!match)
                continue;
            const k = await readKnowledge(Number(match[1]));
            if (k && !isKnowledgeEmpty(k))
                items.push(k);
        }
        items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        return items;
    }
    catch {
        return [];
    }
}

function section(title: string, items: string[]): string | null {
    if (items.length === 0)
        return null;
    return `${title}:\n` + items.map((i) => `  - ${i}`).join("\n");
}

export function formatKnowledge(k: GameKnowledge): string {
    const header = `Saved knowledge for ${k.gameName ?? "game"} (place ${k.placeId}), updated ${k.updatedAt}:`;
    const parts = [
        section("Game loop / flow", k.flow),
        section("Systems", k.systems),
        section("Remotes", k.remotes),
        section("Key scripts", k.scripts),
        section("Values / offsets", k.values),
        section("Notes", k.notes),
    ].filter((p): p is string => p !== null);
    if (parts.length === 0)
        return `${header}\n  (empty — nothing saved yet)`;
    return `${header}\n\n${parts.join("\n\n")}`;
}

export function isKnowledgeEmpty(k: GameKnowledge): boolean {
    return (
        k.notes.length === 0 &&
        k.systems.length === 0 &&
        k.remotes.length === 0 &&
        k.scripts.length === 0 &&
        k.values.length === 0 &&
        k.flow.length === 0
    );
}
