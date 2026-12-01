import { type ScriptInput } from "./remote-map.js";
export interface RemoteReportParams {
    nameFilter?: string;
    limit?: number;
    examples?: number;
}
export declare function buildRemoteReport(scripts: ScriptInput[], params: RemoteReportParams, partialNote?: string): string;
