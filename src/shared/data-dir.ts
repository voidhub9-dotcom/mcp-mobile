import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// One place that decides where saved state lives (game knowledge, the AI Loop
// task, settings). Order: MCP_DATA_DIR, then an attached Railway Volume, then the
// home folder as before. Railway wipes its container disk on every deploy, so
// without a Volume (or MCP_DATA_DIR pointing at one) saved state is lost.
const EXPLICIT = process.env.MCP_DATA_DIR?.trim() || null;
const VOLUME = process.env.RAILWAY_VOLUME_MOUNT_PATH?.trim() || null;

export const ON_RAILWAY = Boolean(process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_ENVIRONMENT_NAME);

export const DATA_DIR: string = EXPLICIT
    ? path.resolve(EXPLICIT)
    : VOLUME
        ? path.join(path.resolve(VOLUME), "roblox-mcp")
        : path.join(os.homedir(), ".roblox-mcp");

// Persistent unless we are on Railway with neither a Volume nor MCP_DATA_DIR
// (an explicit MCP_DATA_DIR is trusted: the owner chose where it lives).
export const DATA_DIR_PERSISTENT: boolean = !ON_RAILWAY || EXPLICIT !== null || VOLUME !== null;

export interface DataDirStatus {
    dir: string;
    persistent: boolean;
    onRailway: boolean;
    writable: boolean;
    source: "MCP_DATA_DIR" | "railway-volume" | "home";
    warning: string | null;
}

// Writable means: the folder exists and is writable, or its nearest existing
// parent is a writable directory (so it can be created on first save). Checked
// without creating anything, because recursive mkdir can hang on odd paths.
function canWrite(dir: string): boolean {
    let current = dir;
    for (let i = 0; i < 64; i++) {
        try {
            if (!fs.statSync(current).isDirectory())
                return false;
            fs.accessSync(current, fs.constants.W_OK);
            return true;
        }
        catch (err) {
            if ((err as NodeJS.ErrnoException).code !== "ENOENT")
                return false;
            const parent = path.dirname(current);
            if (parent === current)
                return false;
            current = parent;
        }
    }
    return false;
}

export function dataDirStatus(): DataDirStatus {
    const writable = canWrite(DATA_DIR);
    const source = EXPLICIT ? "MCP_DATA_DIR" : VOLUME ? "railway-volume" : "home";
    let warning: string | null = null;
    if (!writable)
        warning = `Saved-data folder ${DATA_DIR} is not writable, so game knowledge and the AI Loop cannot be saved.`;
    else if (!DATA_DIR_PERSISTENT)
        warning = "Saved data (game knowledge, AI Loop, settings) is on Railway's temporary disk and is erased on every redeploy. Attach a Railway Volume (or set MCP_DATA_DIR to a folder on one) to keep it.";
    return { dir: DATA_DIR, persistent: DATA_DIR_PERSISTENT, onRailway: ON_RAILWAY, writable, source, warning };
}
