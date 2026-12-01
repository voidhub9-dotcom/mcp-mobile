export interface ScriptInput {
    path: string;
    source: string;
}
export type UseKind = "FireServer" | "InvokeServer" | "OnClientEvent" | "OnClientInvoke";
export interface RemoteUse {
    kind: UseKind;
    args: string;
    script: string;
    line: number;
    inFunction?: string;
}
export interface RemoteEntry {
    name: string;
    paths: string[];
    uses: RemoteUse[];
}
export interface RemoteMapResult {
    remotes: RemoteEntry[];
    viaVariable: RemoteUse[];
    scriptsScanned: number;
    scriptsWithRemotes: number;
}
export declare function mapRemotes(scripts: ScriptInput[], options?: {
    nameFilter?: string;
}): RemoteMapResult;
export declare function formatRemoteMap(result: RemoteMapResult, options?: {
    limit?: number;
    examples?: number;
    filter?: string;
}): string;
