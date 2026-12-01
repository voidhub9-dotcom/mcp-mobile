import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getRoutingClientId, resolveTargetClient } from "../../../bridge/handlers/shared/registry.js";
import { toolTextResponse } from "../../factory.js";
import { mergeKnowledge } from "../knowledge/store.js";
import { USER_STOP_MESSAGE, abortTask, addStep, beginTask, completeTask, formatTask, readActiveTask, setNow } from "./store.js";

const LOOP_CONTRACT =
    "Agent loop: Plan the next step -> Act (execute/click/fire) -> Observe (get-console-output / get-data-by-code / describe-screen) -> Verify the result -> record it with task-step. " +
    "Repeat until the goal is verified (then task-complete) or the iteration budget runs out (then stop and report). Save confirmed findings with remember-game as you go.";

export default function register(server: McpServer): void {
    server.registerTool("task-begin", {
        title: "Start a verified agent loop",
        description: "Begin a structured task loop with a goal and an iteration budget. Use this at the start of a multi-step job (build an auto-farm, reach a quest, etc.) so progress is tracked and the loop stops when the goal is verified or the budget is spent — instead of flailing. Then drive it with task-step, and finish with task-complete.",
        inputSchema: z.object({
            goal: z.string().describe("The concrete goal to reach, e.g. 'auto-collect coins and submit them at the NPC'."),
            maxIterations: z.number().describe("Iteration budget before the loop must stop (default 10, max 100).").optional().default(10),
            placeId: z.number().describe("placeId this task is for. Defaults to the active/pinned client's game.").optional(),
        }),
    }, async ({ goal, maxIterations, placeId }) => {
        if (!goal.trim())
            return toolTextResponse("Provide a non-empty goal.", {}, true);
        let resolvedPlaceId = placeId;
        if (resolvedPlaceId === undefined) {
            const target = resolveTargetClient(getRoutingClientId());
            if (target)
                resolvedPlaceId = target.placeId;
        }
        const task = await beginTask(goal, maxIterations, resolvedPlaceId);
        return toolTextResponse(`${LOOP_CONTRACT}\n\n${formatTask(task)}\n\nNext: plan and act on step 1, then call task-step.`);
    });

    server.registerTool("task-step", {
        title: "Record one loop iteration",
        description: "Record one iteration of the active task loop (what you planned, did, observed, and whether it verified) and get back whether to CONTINUE or STOP. The server enforces the stop conditions: it tells you to STOP when the iteration budget is spent so you don't loop forever. Call task-complete instead of task-step once the whole goal is verified.",
        inputSchema: z.object({
            verify: z.enum(["pass", "fail", "partial"]).describe("Did THIS step achieve what it intended? pass / fail / partial."),
            plan: z.string().describe("What this step was meant to do.").optional(),
            action: z.string().describe("What you actually did (tool/remote/code).").optional(),
            observation: z.string().describe("What you observed as the result.").optional(),
            note: z.string().describe("Anything worth remembering.").optional(),
        }),
    }, async ({ verify, plan, action, observation, note }) => {
        const outcome = await addStep({ verify, plan, action, observation, note });
        if (outcome.verdict === "no-task")
            return toolTextResponse("No active task. Call task-begin first.", {}, true);
        if (outcome.verdict === "not-running") {
            if (outcome.task.endReason === "user")
                return toolTextResponse(USER_STOP_MESSAGE, {}, true);
            return toolTextResponse(`The active task is already ${outcome.task.status}. Call task-begin to start a new one.`, {}, true);
        }
        const state = formatTask(outcome.task);
        if (outcome.verdict === "stop-budget") {
            return toolTextResponse(
                `STOP — iteration budget reached (${outcome.task.iteration}/${outcome.task.maxIterations}). Do NOT keep looping. ` +
                `Report honestly what works and what does not, then call task-complete (only if the goal is actually met) or task-abort.\n\n${state}`,
                {}, true);
        }
        const nudge = verify === "pass"
            ? "If the WHOLE goal is now verified, call task-complete. Otherwise plan the next step and continue."
            : "The step did not fully pass — diagnose, adjust, and try the next step.";
        return toolTextResponse(`CONTINUE — ${outcome.budgetLeft} iteration(s) left. ${nudge}\n\n${state}`);
    });

    server.registerTool("task-report", {
        title: "Tell the dashboard what you are doing now",
        description: "Narrate your current activity to the dashboard's live AI Loop view (shown as the pulsing 'Now' line and in the run log). Call it whenever you start something that takes a moment or change direction, e.g. 'Reading the Shop module to find the buy remote'. One short sentence. Your other tool calls are already logged automatically while a task is running; this adds the WHY. Needs an active task (task-begin).",
        inputSchema: z.object({
            message: z.string().describe("One short sentence: what you are doing right now and why (max 200 chars)."),
        }),
    }, async ({ message }) => {
        if (!message.trim())
            return toolTextResponse("Provide a non-empty message.", {}, true);
        const task = await setNow(message);
        if (!task) {
            const current = await readActiveTask();
            if (current && current.status === "aborted" && current.endReason === "user")
                return toolTextResponse(USER_STOP_MESSAGE, {}, true);
            return toolTextResponse("No running task to report to. Call task-begin first.", {}, true);
        }
        return toolTextResponse("Reported to the dashboard.");
    });

    server.registerTool("task-status", {
        title: "Show the active task loop",
        description: "Show the current agent loop: goal, iteration count vs budget, status, and recent steps. Use it to re-orient mid-task or after a reconnect.",
    }, async () => {
        const task = await readActiveTask();
        if (!task)
            return toolTextResponse("No active task. Call task-begin to start one.");
        return toolTextResponse(`${LOOP_CONTRACT}\n\n${formatTask(task, 12)}`);
    });

    server.registerTool("task-complete", {
        title: "Finish the task loop (verified)",
        description: "Mark the active task loop as done with a verified exit. Call this only when the goal is actually achieved and checked. If the task has a placeId, a note is saved to that game's knowledge so future sessions know it was solved.",
        inputSchema: z.object({
            summary: z.string().describe("Short summary of what was achieved (saved to game knowledge).").optional(),
        }),
    }, async ({ summary }) => {
        const task = await completeTask();
        if (!task)
            return toolTextResponse("No active task to complete. Call task-begin first.", {}, true);
        if (task.placeId) {
            const note = `Completed: ${task.goal}` + (summary?.trim() ? ` — ${summary.trim()}` : "");
            await mergeKnowledge(task.placeId, { notes: [note] });
        }
        return toolTextResponse(`Task ${task.id} marked done (verified).\n\n${formatTask(task, 12)}`);
    });

    server.registerTool("task-abort", {
        title: "Abort the task loop",
        description: "Abort the active task loop without a verified exit (blocked, wrong approach, or the user changed direction).",
    }, async () => {
        const task = await abortTask();
        if (!task)
            return toolTextResponse("No active task to abort.");
        return toolTextResponse(`Task ${task.id} aborted.\n\n${formatTask(task, 12)}`);
    });
}
