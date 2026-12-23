import { readJsonBody } from "../../body.js";
import { DEEPSEEK_API_KEY, DEEPSEEK_MODEL, } from "../../../config.js";
import { SERVER_INSTRUCTIONS } from "../../../bridge/mcp-transport.js";
import { runAgentLoop } from "../../../deepseek/agent.js";
function jsonOk(res, data) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
}
function jsonErr(res, error) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error }));
}
export async function POST(req, res) {
    try {
        const body = await readJsonBody(req);
        const { message, history, apiKey, model } = body;
        if (!message || typeof message !== "string") {
            return jsonErr(res, "Missing 'message' field.");
        }
        const messages = [
            {
                role: "system",
                content: SERVER_INSTRUCTIONS,
            },
        ];
        if (history && Array.isArray(history)) {
            for (const msg of history) {
                if (msg.role === "user" || msg.role === "assistant") {
                    messages.push({ role: msg.role, content: msg.content });
                }
            }
        }
        messages.push({ role: "user", content: message });
        const effectiveKey = apiKey || DEEPSEEK_API_KEY || undefined;
        const effectiveModel = model || DEEPSEEK_MODEL;
        const result = await runAgentLoop(messages, effectiveKey, effectiveModel);
        return jsonOk(res, {
            response: result.content,
            toolCalls: result.toolCallsMade,
            ...(result.error ? { error: result.error } : {}),
        });
    }
    catch (err) {
        return jsonErr(res, `DeepSeek chat failed: ${err.message || err}`);
    }
}
