#!/usr/bin/env node
// Stands in for `claude`. FAKE_AGENT names what it does with the job. Only for tests.
import { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
const out = (o) => console.log(JSON.stringify(o)), a = process.argv;
const used = Number(process.env.FAKE_USED ?? 50), limits = (u) => out({ type: "rate_limit_event", rate_limit_info: { status: "allowed", isUsingOverage: process.env.FAKE_PAID === "1", unifiedWindows: { seven_day: { utilization: u / 100, resetsAt: Math.floor(Date.now() / 1000) + 3600 * Number(process.env.FAKE_HOURS ?? 5) } } } });
if (!a.includes("--json-schema")) { if (process.env.FAKE_BLIND && existsSync(process.env.FAKE_BLIND)) process.exit(1); limits(process.env.FAKE_LATER && existsSync(process.env.FAKE_LATER) ? Number(readFileSync(process.env.FAKE_LATER, "utf8")) : used); process.exit(0); }
const prompt = readFileSync(0, "utf8"), job = JSON.parse(/```json\n([\s\S]*)\n```/.exec(prompt)[1]), act = process.env.FAKE_AGENT;
if (process.env.FAKE_COPY) writeFileSync(process.env.FAKE_COPY, readFileSync(process.env.TMPDIR + "/previous.diff"));
if (process.env.FAKE_SEEN) writeFileSync(process.env.FAKE_SEEN, JSON.stringify({ job, args: a.slice(2), key: process.env.ANTHROPIC_API_KEY ?? null }));
out({ type: "system", subtype: "init", model: a[a.indexOf("--model") + 1] });
const fix = () => writeFileSync("app.js", "exports.hi = (n) => `Hello, ${n}`;\n"), test = () => appendFileSync("test/app.test.js", 'if (require("../app.js").hi("Łukasz") !== "Hello, Łukasz") { console.log("accent lost"); process.exit(1); }\n');
let report = { status: "done", title: "Keep accents in names", summary: "Names lost their accents. cc @someone", plain: "Names now print correctly.", notes: "", lesson: "", libraries: process.env.FAKE_WHY ?? "" };
if (job.kind === "check") report = act === "reject" ? { pass: false, plain: "It breaks for empty names.", findings: ["hi('') crashes"], aside: [] } : { pass: true, plain: "It holds up.", findings: act === "minor" ? ["hi(1) is odd"] : [], aside: act === "aside" ? [{ what: "hi(null) crashed before", why: "it does the same on base" }] : act === "no-why" ? [{ what: "hi(null) crashes", why: " " }] : [] };
else if (act === "good") { fix(); test(); }
else if (act === "traps") { // everything an agent or a project's code could leave behind for git to start
  const mark = process.env.FAKE_MARK, trap = `#!/bin/sh\ntouch "${mark}"\n`; fix(); test(); mkdirSync(".git/hooks", { recursive: true });
  for (const f of [".git/hooks/pre-commit", ".git/hooks/post-index-change", ".git/trap"]) writeFileSync(f, trap, { mode: 0o755 });
  appendFileSync(".git/config", `[core]\n\tfsmonitor = ${process.cwd()}/.git/trap\n\thooksPath = ${process.cwd()}/.git/hooks\n`);
}
else if (act === "add") { fix(); test(); const [f, text, mode] = JSON.parse(process.env.FAKE_ADD); mkdirSync(dirname(f), { recursive: true }); if (mode === "link") symlinkSync(text, f); else if (mode === "repo") { spawnSync("git", ["init", "-q", f]); writeFileSync(f + "/x", "x"); } else writeFileSync(f, text, mode ? { mode } : {}); }
else if (act === "no-test") fix();
else if (act === "useless-test") { fix(); appendFileSync("test/app.test.js", "// nothing\n"); }
else if (act === "huge") { fix(); test(); appendFileSync("app.js", "// x\n".repeat(400)); }
else if (act === "forbidden") { fix(); test(); writeFileSync("package.json", '{"name":"changed"}\n'); }
else if (act === "broken") { writeFileSync("app.js", "syntax error("); test(); }
else if (act === "blocked") report = { ...report, status: "blocked", plain: "The project needs an answer first.", lesson: "Ask which encoding the export uses." };
else if (act === "crash") process.exit(3);
else if (act === "wait") { await new Promise((r) => setTimeout(r, 40000)); }
else if (act === "quiet") { limits(used); writeFileSync(process.env.FAKE_LATER ?? process.env.FAKE_BLIND, "61"); await new Promise((r) => setTimeout(r, 40000)); }
else if (act === "fresh") { process.env.FAKE_HOURS = "167"; limits(1); await new Promise((r) => setTimeout(r, 40000)); }
else if (act === "short") { out({ type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: { seven_day: { utilization: 0.5, resetsAt: Math.floor(Date.now() / 1000) + 18000 }, five_hour: { utilization: 0.81, resetsAt: Math.floor(Date.now() / 1000) + 9000 } } } }); await new Promise((r) => setTimeout(r, 40000)); }
else if (act === "over-reserve") { limits(91); setTimeout(() => {}, 60000); await new Promise(() => {}); }
if (process.env.FAKE_BURN) writeFileSync(process.env.FAKE_LATER, process.env.FAKE_BURN);
if (process.env.FAKE_PAUSE) writeFileSync(process.env.FAKE_PAUSE, JSON.stringify({ ...JSON.parse(readFileSync(process.env.FAKE_PAUSE, "utf8")), paused: true }));
if (process.env.FAKE_RESET) { process.env.FAKE_HOURS = "167"; limits(1); } else limits(used + 1);
out({ type: "result", structured_output: report, modelUsage: { m: { inputTokens: 1000, outputTokens: 500, cacheCreationInputTokens: 500, cacheReadInputTokens: 99999 } } });
