import path from "node:path";
import { DATA_DIR } from "../../../shared/data-dir.js";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import { writeJsonAtomic, withFileTransaction } from "../../../shared/atomic-json.js";

// A single persisted "agent loop" per server: Goal -> Plan -> Act -> Observe ->
// Verify -> (Remember) -> Done, with hard stop conditions (verified exit, or
// the iteration budget). This gives the AI a backbone that converges and stops
// instead of looping forever or declaring success early.
const TASK_FILE = path.join(DATA_DIR, "active-task.json");
const MAX_STEPS = 200;
const MAX_ACTIVITY = 80;
const DEFAULT_MAX_ITERATIONS = 10;
const ITERATION_CEILING = 100;

export type VerifyResult = "pass" | "fail" | "partial";
export type TaskStatus = "running" | "done" | "aborted";
// Why a task ended: the AI verified the goal ("done"), ran out of attempts
// ("budget"), ended it itself ("ai"), or the user pressed Stop ("user").
export type EndReason = "done" | "budget" | "ai" | "user";
// A running task with no activity for this long is shown as quiet: the AI has
// probably stopped, and the dashboard must not keep claiming it is working.
export const QUIET_AFTER_SEC = 90;

export interface TaskStep {
    n: number;
    plan?: string;
    action?: string;
    observation?: string;
    verify: VerifyResult;
    note?: string;
    at: string;
}

export interface ActivityEvent {
    at: string;
    tool: string;
    summary: string;
    ok: boolean;
}

export interface Task {
    id: string;
    goal: string;
    placeId?: number;
    createdAt: string;
    updatedAt: string;
    maxIterations: number;
    iteration: number;
    status: TaskStatus;
    endReason?: EndReason;
    verifiedExit: boolean;
    steps: TaskStep[];
    // Live feed: what the AI is doing right now (task-report) and every tool call
    // it makes while the task runs (recorded automatically by the activity hook).
    now?: string;
    nowAt?: string;
    activity?: ActivityEvent[];
}

function clampIterations(value: unknown): number {
    const n = Math.floor(Number(value));
    if (!Number.isFinite(n) || n <= 0)
        return DEFAULT_MAX_ITERATIONS;
    return Math.min(n, ITERATION_CEILING);
}

export async function readActiveTask(): Promise<Task | null> {
    try {
        const raw = await fs.readFile(TASK_FILE, "utf8");
        return JSON.parse(raw) as Task;
    }
    catch {
        return null;
    }
}

export async function beginTask(goal: string, maxIterations: unknown, placeId?: number): Promise<Task> {
    return withFileTransaction(TASK_FILE, async () => {
        const now = new Date().toISOString();
        const task: Task = {
            id: crypto.randomUUID().slice(0, 8),
            goal: goal.trim(),
            placeId: placeId && placeId > 0 ? placeId : undefined,
            createdAt: now,
            updatedAt: now,
            maxIterations: clampIterations(maxIterations),
            iteration: 0,
            status: "running",
            verifiedExit: false,
            steps: [],
        };
        await writeJsonAtomic(TASK_FILE, task);
        return task;
    });
}

export interface StepInput {
    plan?: string;
    action?: string;
    observation?: string;
    verify: VerifyResult;
    note?: string;
}

export interface StepOutcome {
    task: Task;
    verdict: "continue" | "stop-budget" | "no-task" | "not-running";
    budgetLeft: number;
}

export async function addStep(input: StepInput): Promise<StepOutcome> {
    return withFileTransaction(TASK_FILE, async () => {
        const task = await readActiveTaskUnlocked();
        if (!task)
            return { task: null as unknown as Task, verdict: "no-task", budgetLeft: 0 };
        if (task.status !== "running")
            return { task, verdict: "not-running", budgetLeft: 0 };
        task.iteration += 1;
        task.steps.push({
            n: task.iteration,
            plan: input.plan?.trim() || undefined,
            action: input.action?.trim() || undefined,
            observation: input.observation?.trim() || undefined,
            verify: input.verify,
            note: input.note?.trim() || undefined,
            at: new Date().toISOString(),
        });
        if (task.steps.length > MAX_STEPS)
            task.steps = task.steps.slice(task.steps.length - MAX_STEPS);
        task.updatedAt = new Date().toISOString();
        const budgetLeft = Math.max(0, task.maxIterations - task.iteration);
        let verdict: StepOutcome["verdict"] = "continue";
        if (task.iteration >= task.maxIterations) {
            task.status = "aborted";
            task.endReason = "budget";
            verdict = "stop-budget";
        }
        await writeJsonAtomic(TASK_FILE, task);
        return { task, verdict, budgetLeft };
    });
}

function pushActivity(task: Task, event: ActivityEvent): void {
    const list = task.activity ?? [];
    list.push(event);
    task.activity = list.length > MAX_ACTIVITY ? list.slice(list.length - MAX_ACTIVITY) : list;
}

// Record one tool call on the running task. No-op when no task is running, so
// normal (non-loop) use of the MCP never touches the file.
export async function recordActivity(tool: string, summary: string, ok: boolean): Promise<void> {
    await withFileTransaction(TASK_FILE, async () => {
        const task = await readActiveTaskUnlocked();
        if (!task || task.status !== "running")
            return;
        pushActivity(task, { at: new Date().toISOString(), tool, summary: summary.slice(0, 140), ok });
        task.updatedAt = new Date().toISOString();
        await writeJsonAtomic(TASK_FILE, task);
    });
}

// The AI narrates what it is doing right now; shown as the live "Now" line.
export async function setNow(message: string): Promise<Task | null> {
    return withFileTransaction(TASK_FILE, async () => {
        const task = await readActiveTaskUnlocked();
        if (!task || task.status !== "running")
            return null;
        const text = message.trim().slice(0, 200);
        task.now = text;
        task.nowAt = new Date().toISOString();
        pushActivity(task, { at: task.nowAt, tool: "report", summary: text, ok: true });
        task.updatedAt = task.nowAt;
        await writeJsonAtomic(TASK_FILE, task);
        return task;
    });
}

export async function completeTask(): Promise<Task | null> {
    return withFileTransaction(TASK_FILE, async () => {
        const task = await readActiveTaskUnlocked();
        if (!task)
            return null;
        task.status = "done";
        task.endReason = "done";
        task.verifiedExit = true;
        task.updatedAt = new Date().toISOString();
        await writeJsonAtomic(TASK_FILE, task);
        return task;
    });
}

export async function abortTask(reason: "ai" | "user" = "ai"): Promise<Task | null> {
    return withFileTransaction(TASK_FILE, async () => {
        const task = await readActiveTaskUnlocked();
        if (!task)
            return null;
        if (task.status === "running") {
            task.status = "aborted";
            task.endReason = reason;
        }
        task.updatedAt = new Date().toISOString();
        await writeJsonAtomic(TASK_FILE, task);
        return task;
    });
}

// Remove the task entirely (the dashboard's Clear). Also lifts a user stop.
export async function clearTask(): Promise<boolean> {
    return withFileTransaction(TASK_FILE, async () => {
        try {
            await fs.unlink(TASK_FILE);
            return true;
        }
        catch {
            return false;
        }
    });
}

export function idleSeconds(task: Task, now = Date.now()): number {
    const last = new Date(task.updatedAt).getTime();
    return Number.isFinite(last) ? Math.max(0, Math.floor((now - last) / 1000)) : 0;
}

// The text an AI gets once the user has pressed Stop. Used to refuse tool calls.
export const USER_STOP_MESSAGE =
    "STOPPED BY THE USER. They pressed Stop on the dashboard's AI Loop. Stop working now: do not call more tools and do not call task-begin. " +
    "Tell the user you stopped and wait for their next instruction (they can press Clear on the dashboard or ask you to start new work).";

// Read inside an existing file transaction (no extra lock).
async function readActiveTaskUnlocked(): Promise<Task | null> {
    try {
        const raw = await fs.readFile(TASK_FILE, "utf8");
        return JSON.parse(raw) as Task;
    }
    catch {
        return null;
    }
}

export function formatTask(task: Task, recentSteps = 6): string {
    const header =
        `Task ${task.id} [${task.status}${task.verifiedExit ? ", verified" : ""}] — ${task.goal}\n` +
        `Iteration ${task.iteration}/${task.maxIterations}` +
        (task.placeId ? ` | place ${task.placeId}` : "");
    if (task.steps.length === 0)
        return `${header}\n(no steps recorded yet)`;
    const shown = task.steps.slice(-recentSteps);
    const lines = shown.map((s) => {
        const mark = s.verify === "pass" ? "PASS" : s.verify === "fail" ? "FAIL" : "PARTIAL";
        const bits = [
            s.plan ? `plan: ${s.plan}` : null,
            s.action ? `act: ${s.action}` : null,
            s.observation ? `obs: ${s.observation}` : null,
            s.note ? `note: ${s.note}` : null,
        ].filter(Boolean);
        return `  #${s.n} [${mark}] ${bits.join(" | ")}`;
    });
    const omitted = task.steps.length - shown.length;
    const head = omitted > 0 ? `${header}\n(${omitted} earlier step(s) omitted)` : header;
    return `${head}\n${lines.join("\n")}`;
}
