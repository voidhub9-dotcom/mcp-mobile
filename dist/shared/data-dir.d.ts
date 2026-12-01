export declare const ON_RAILWAY: boolean;
export declare const DATA_DIR: string;
export declare const DATA_DIR_PERSISTENT: boolean;
export interface DataDirStatus {
    dir: string;
    persistent: boolean;
    onRailway: boolean;
    writable: boolean;
    source: "MCP_DATA_DIR" | "railway-volume" | "home";
    warning: string | null;
}
export declare function dataDirStatus(): DataDirStatus;
