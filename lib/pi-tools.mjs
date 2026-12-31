// Runs inside Pi, which has no sandbox of its own. TokenHero starts Pi with all of its tools off, and gives it these two instead.
// Every command goes into the same sandbox as a project's tests, so nothing the model does can reach Pi's sign-in, the home folder or the network.
import { spawn } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { guardCommand } from "./protect.mjs";

export const PLAN = "openai-codex"; // the one sign-in in Pi that says how much of a plan is left. Everything else could cost money.
const KEEP = 30_000, MINUTES = 10; // characters of output, and how long one command may take

/** @param job {node, usage, report, schema, repo, tmp}. Without a repo there are no tools: then it only asks how much of the plan is left. */
export function command(job, line, signal, minutes = MINUTES) {
  return new Promise((resolve) => {
    const g = guardCommand(line, job.repo, { tmp: job.tmp }), child = spawn(job.node, g.args, { cwd: job.repo, env: g.env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let text = "", cut = false, late = false;
    const more = (d) => { text += d; if (text.length > KEEP) { text = text.slice(-KEEP); cut = true; } }, stop = () => child.kill("SIGTERM"); // boxed.mjs then ends everything the command started. It also does that when Pi itself is gone
    const timer = setTimeout(() => { late = true; stop(); }, minutes * 60_000);
    if (signal?.aborted) stop(); else signal?.addEventListener("abort", stop, { once: true });
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8"); // a letter can arrive in two pieces
    child.stdout.on("data", more); child.stderr.on("data", more); child.on("error", (e) => more(e.message));
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, text: `${cut ? "(the beginning is left out)\n" : ""}${text}${late ? `\nStopped after ${minutes} minutes.` : ""}\nexit code ${code ?? 1}` }); });
  });
}

export default function (pi) {
  const job = JSON.parse(process.env.TOKENHERO_BOX), say = (text) => [{ type: "text", text }], mine = job.repo ? ["bash", "report"] : [];
  const put = (file, value) => { writeFileSync(file + ".tmp", JSON.stringify(value)); renameSync(file + ".tmp", file); };
  const leave = (why) => { process.stderr.write(why + "\n"); process.exit(3); };
  // Checked before every request: only the plan pays, and only these tools are there.
  pi.on("before_provider_request", (_, ctx) => {
    if (ctx.model?.provider !== PLAN) leave("Pi would have used something other than the plan.");
    const other = pi.getActiveTools().filter((t) => !mine.includes(t)); if (other.length) leave(`Pi has tools TokenHero didn't give it: ${other.join(", ")}`);
  });
  let over = false; // after the report nothing more is done, so what was reported is what is there
  pi.on("tool_call", (e) => (over ? { block: true, reason: "You handed in your report. Stop here." } : mine.includes(e.toolName) ? undefined : { block: true, reason: "Only bash and report are allowed here." }));
  pi.on("provider_stream_event", (e) => { if (e.provider === PLAN && e.data?.type === "codex.rate_limits") put(job.usage, e.data); });
  if (!job.repo) return;
  pi.registerTool({
    name: "bash", label: "bash", description: `Run a shell command in the project's folder. It can read and change this folder and $TMPDIR, and nothing else on this computer. There is no network. Returns the last ${KEEP} characters and the exit code. A command may take ${MINUTES} minutes.`,
    parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"], additionalProperties: false },
    async execute(_, { command: line }, signal) { return { content: say((await command(job, line, signal)).text), details: {} }; },
  });
  pi.registerTool({
    name: "report", label: "report", description: "Hand in your report. Do this once, as the last thing. Without it the work is lost.", parameters: job.schema,
    async execute(_, report) { over = true; put(job.report, report); return { content: say("Handed in."), details: {}, terminate: true }; },
  });
}
