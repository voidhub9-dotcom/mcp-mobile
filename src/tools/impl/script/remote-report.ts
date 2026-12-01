import { formatRemoteMap, mapRemotes, type ScriptInput } from "./remote-map.js";

export interface RemoteReportParams {
    nameFilter?: string;
    limit?: number;
    examples?: number;
}

const clampInt = (v: unknown, fallback: number, min: number, max: number): number => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
};

// Shared by the MCP tool (primary) and the /api/tool relay route.
export function buildRemoteReport(scripts: ScriptInput[], params: RemoteReportParams, partialNote?: string): string {
    const limit = clampInt(params.limit, 40, 1, 200);
    const examples = clampInt(params.examples, 4, 1, 10);
    const filter = params.nameFilter?.trim() || undefined;
    const result = mapRemotes(scripts, { nameFilter: filter });
    const text = formatRemoteMap(result, { limit, examples, filter });
    return partialNote ? `${partialNote}\n\n${text}` : text;
}
