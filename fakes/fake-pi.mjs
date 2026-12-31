#!/usr/bin/env node
// Stands in for `pi`. It loads the real pi-tools.mjs and does with its two tools what a model would. Only for tests.
import { readFileSync } from "node:fs";
const a = process.argv, out = (o) => console.log(JSON.stringify(o)), on = {}, tools = {}, used = Number(process.env.FAKE_USED ?? 50);
if (process.env.FAKE_PI_OUT === "1" && !a.includes("--version")) { console.error("No API key found for openai-codex."); process.exit(1); }
if (a.includes("--version")) { console.log("1.12.0"); process.exit(0); }
const ctx = { model: { provider: process.env.FAKE_PI_PROVIDER || a[a.indexOf("--provider") + 1] } };
(await import(a[a.indexOf("-e") + 1])).default({ on: (n, f) => { on[n] = f; }, registerTool: (t) => { tools[t.name] = t; }, getActiveTools: () => [...Object.keys(tools), ...(process.env.FAKE_PI_TOOL ? [process.env.FAKE_PI_TOOL] : [])] });
const plan = (u) => { on.before_provider_request({}, ctx); on.provider_stream_event({ provider: "openai-codex", data: { type: "codex.rate_limits", rate_limits: { allowed: true, limit_reached: false, primary: { used_percent: u, window_minutes: 10080, reset_at: Math.floor(Date.now() / 1000) + 18000 }, secondary: null }, credits: { has_credits: false } } }); };
plan(used); if (!tools.bash) process.exit(0);
const job = JSON.parse(/```json\n([\s\S]*)\n```/.exec(readFileSync(0, "utf8"))[1]), sh = (command) => tools.bash.execute("1", { command });
if (process.env.FAKE_AGENT === "over-reserve") { plan(96); await new Promise((r) => setTimeout(r, 40000)); }
if (job.kind === "build") await sh("cat > app.js <<'X'\nexports.hi = (n) => `Hello, ${n}`;\nX\ncat >> test/app.test.js <<'X'\nif (require(\"../app.js\").hi(\"Łukasz\") !== \"Hello, Łukasz\") { console.log(\"accent lost\"); process.exit(1); }\nX\n");
await tools.report.execute("2", job.kind === "check" ? { pass: true, plain: "It holds up.", findings: [], aside: [] } : { status: "done", title: "Keep accents in names", summary: "Names lost their accents.", plain: "Names now print correctly.", notes: "", lesson: "", libraries: "" });
out({ type: "message_update", message: "x".repeat(2000) }); out({ type: "message_end", message: { role: "assistant", model: "gpt-6.2-sol", stopReason: "toolUse", usage: { input: 1000, output: 500, cacheRead: 99999, cacheWrite: 0 } } });
// What can go wrong after the report: the model calls more tools, or its next request fails although Pi itself ends normally.
if (process.env.FAKE_PI_AFTER === "report") { const why = on.tool_call({ toolName: "report" }); if (!why?.block) await tools.report.execute("3", { pass: true, plain: "Another one.", findings: [], aside: [] }); }
else if (process.env.FAKE_PI_AFTER) out({ type: "message_end", message: { role: "assistant", model: "gpt-6.2-sol", stopReason: process.env.FAKE_PI_AFTER, errorMessage: "connection lost", usage: { input: 10, output: 0, cacheRead: 0, cacheWrite: 0 } } });
