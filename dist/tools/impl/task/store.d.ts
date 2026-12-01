export type VerifyResult = "pass" | "fail" | "partial";
export type TaskStatus = "running" | "done" | "aborted";
export type EndReason = "done" | "budget" | "ai" | "user";
export declare const QUIET_AFTER_SEC = 90;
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
    now?: string;
    nowAt?: string;
    activity?: ActivityEvent[];
}
export declare function readActiveTask(): Promise<Task | null>;
export declare function beginTask(goal: string, maxIterations: unknown, placeId?: number): Promise<Task>;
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
export declare function addStep(input: StepInput): Promise<StepOutcome>;
export declare function recordActivity(tool: string, summary: string, ok: boolean): Promise<void>;
export declare function setNow(message: string): Promise<Task | null>;
export declare function completeTask(): Promise<Task | null>;
export declare function abortTask(reason?: "ai" | "user"): Promise<Task | null>;
export declare function clearTask(): Promise<boolean>;
export declare function idleSeconds(task: Task, now?: number): number;
export declare const USER_STOP_MESSAGE: string;
export declare function formatTask(task: Task, recentSteps?: number): string;
