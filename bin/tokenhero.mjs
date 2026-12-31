#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chosenAgent, DEFAULTS, ME, VERSION, configProblems, home, loadConfig, saveConfig } from "../lib/config.mjs";
import { agentWorks, findAgent, readUsage } from "../lib/usage.mjs";
import { AGENTS, isKnown } from "../lib/known.mjs";
import { sandboxProblem } from "../lib/protect.mjs";
import { decide } from "../lib/decide.mjs";
import { NOT_LISTED, approve, available, context, history, loadJob, send, waitingForMe } from "../lib/runner.mjs";
import { HOURLY_OFF, breaker, lock, work } from "../lib/loop.mjs";
import { scheduleOff, scheduleOn, scheduled } from "../lib/schedule.mjs";
import { sync } from "../lib/sync.mjs";
import { SIGN_IN, fileAt, run, safePath } from "../lib/github.mjs";
import { NOW } from "../lib/trail.mjs";
import { spawnSync } from "node:child_process";
import { about } from "../lib/say.mjs";
import { visible } from "../lib/text.mjs";
import { NOT_ACCEPTED, accepted, agree } from "../lib/terms.mjs";

// Titles, reports and changes come from strangers. A hidden character in them could change what a person sees here.
const out = (t) => console.log(visible(t)), oops = (t) => console.error(visible(t));

const HELP = `TokenHero ${VERSION}: give the AI usage you would lose to work people asked for.

Start each of these with: ${ME}

  setup              get ready: choose your agent, what you keep, and hourly checks
  agree              read and accept the terms (only you can, not your agent)
  check              what you have left, when it resets, and when work would start
  jobs               jobs your agent could do now
  show N             who asked for a job, and what for
  gh ...             GitHub's own tool, for signing in: gh auth login --web
  run --job N        do the job you picked, if it is time   (--force: don't wait for the reset)
  send N [--preview] send a checked fix to the maintainer, or read it first
  history            what your usage became
  pause | resume     start nothing new, and start again
  set KEY VALUE      change a setting (${Object.keys(DEFAULTS).filter((k) => k !== "paused").join(", ")})
  remove             take the schedule, the skill and the settings off this computer`;

const root = realpathSync(join(dirname(fileURLToPath(import.meta.url)), ".."));
const args = process.argv.slice(2), cmd = args[0];
const flag = (n) => args.includes(`--${n}`);
const value = (n) => { const i = args.indexOf(`--${n}`); return i < 0 ? undefined : args[i + 1]; };
const when = (t) => new Date(t).toLocaleString("en-US", { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const skillDirs = () => [join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "skills", "tokenhero"), join(homedir(), ".agents", "skills", "tokenhero")];
const cfg = () => { const c = loadConfig(), p = configProblems(c); if (p.length) throw new Error(`Your settings need a fix: ${p.join("; ")}.`); return c; };
const number = (v, what) => { const n = Number(v); if (!Number.isInteger(n) || n < 1) throw new Error(`${what} needs a job number, for example 12.`); return n; };

function install() {
  // npx keeps this program in a folder it may clean up, so the hourly check needs its own copy.
  const app = join(home(), "app");
  if (!existsSync(app) || realpathSync(app) !== root) { rmSync(app, { recursive: true, force: true }); mkdirSync(app, { recursive: true }); for (const f of ["bin", "lib", "skill", "package.json"]) cpSync(join(root, f), join(app, f), { recursive: true }); }
  for (const d of skillDirs()) { mkdirSync(d, { recursive: true }); cpSync(join(root, "skill", "SKILL.md"), join(d, "SKILL.md")); }
  // The installer from tokenhero.org writes a starter that also knows the tools it brought. That one stays.
  const win = process.platform === "win32", starter = join(home(), "bin", win ? "tokenhero.cmd" : "tokenhero"), main = join(app, "bin", "tokenhero.mjs");
  if (!existsSync(starter)) { mkdirSync(dirname(starter), { recursive: true }); writeFileSync(starter, win ? `@"${process.execPath}" "%~dp0..\\app\\bin\\tokenhero.mjs" %*\r\n` : `#!/bin/sh\nexec node "$(dirname "$0")/../app/bin/tokenhero.mjs" "$@"\n`, { mode: 0o755 }); }
  return main;
}

const commands = {
  async agree() { await agree(context(cfg(), out), out); },
  async setup() {
    try { run("git", ["--version"]); } catch { throw new Error("Install git first."); }
    run("gh", ["--version"]); try { run("gh", ["auth", "status"]); } catch { throw new Error(SIGN_IN); }
    const asked = value("agent"), names = Object.values(AGENTS).map((a) => a.name), list = `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
    if (flag("agent") && !isKnown(asked)) throw new Error(`TokenHero works with ${list}. To choose one: ${ME} setup --agent ${Object.keys(AGENTS).join("|")}`);
    if (asked && !agentWorks(asked)) throw new Error(`${AGENTS[asked].name} is not on this computer, or it doesn't start.`);
    const { agent, have, why } = asked ? { agent: asked, have: [asked], why: null } : findAgent(chosenAgent());
    if (!agent) throw new Error(`TokenHero needs ${list} on this computer, signed in to your plan.${process.env.OPENCODE ? " It can't do jobs with OpenCode yet." : ""}`);
    const change = { agent, ...(agent === loadConfig().agent ? {} : { model: null }), ...(value("keep") ? { reserve_pct: Number(value("keep")) } : {}) };
    const bad = configProblems({ ...loadConfig(), ...change }); if (bad.length) throw new Error(bad.join("; "));
    saveConfig(change); breaker.good(); const script = install(), c = cfg();
    const hourly = flag("hourly") && context(c, out).rules.hourly; if (flag("hourly") && !hourly) out(HOURLY_OFF); if (hourly) scheduleOn(script);
    const ctx = context(c, out); if (!accepted(ctx)) { if (process.stdin.isTTY && process.stdout.isTTY) await agree(ctx, out); else out(NOT_ACCEPTED); }
    const no = sandboxProblem(c.agent); if (no) return out(`TokenHero is set up. ${no}`);
    const others = () => { for (const a of have.filter((x) => x !== agent)) out(`You also have ${AGENTS[a].name}. To use that one: ${ME} setup --agent ${a}`); };
    let problem = why; if (asked) try { readUsage(c); } catch (e) { problem = e.message; }
    if (problem) { out(`TokenHero is set up, but it can't work yet. ${problem}\nWhen that is done, run this again: ${ME} setup`); return others(); }
    out(`Ready. Your ${AGENTS[agent].name} will do the work, and it stops when ${c.reserve_pct}% of your plan is left.`);
    others();
    out(scheduled() ? "It looks every hour whether your reset is close. Nothing else runs in between." : "Nothing runs on its own.");
    out(c.send === "ask" ? "You approve every pull request before it goes out." : "Pull requests go out once other people's agents have checked them.");
    out(`From now on, tell your agent "work on TokenHero", or run: ${ME} check`);
  },
  check() {
    const c = cfg(), r = readUsage(c), d = decide(r, c, Date.now()), hourly = !scheduled() ? "off" : breaker.read().bad >= 3 ? "down to one a day after three failures in a row. The reason is in " + join(home(), "scheduled.log") + ". When it is fixed: " + ME + " resume" : "on";
    if (flag("json")) return out(JSON.stringify({ reading: r, decision: d, hourly }));
    for (const w of r.windows) out(`${w.name.replace("_", " ")}: ${`${w.used}% used`}, resets ${when(w.resetsAt)}`);
    out(d.why); if (d.startAt && !d.go) out(`Work would start ${when(d.startAt)}.`);
    out(`Hourly checks are ${hourly}.`);
  },
  jobs() {
    const ctx = context(cfg(), out); if (!ctx.listed) return out(NOT_LISTED);
    const list = available(ctx);
    if (!list.length) out("There is no job for you right now.");
    for (const { role, s } of list) out(`${s.id}  ${role === "build" ? "build" : "check"}  ${s.title}  (${s.request.repo})`);
  },
  /** The same gh that TokenHero uses, for signing in. */
  gh() { process.exitCode = spawnSync("gh", args.slice(1), { stdio: "inherit", env: { ...process.env, PATH: safePath() } }).status ?? 1; },
  show() {
    const s = loadJob(context(cfg(), out), number(args[1], "show")), q = s.request; if (!q?.repo) return out(`Job ${s.id} has not been approved, so there is nothing to work on.`);
    out(`Job ${s.id}: ${s.title}\nWho needs it: ${q.who || "not said"}\nWhat is wrong: ${q.problem}\n${q.done_when ? `Done when: ${q.done_when}\n` : ""}Project: ${q.repo}, issue ${q.issue}\nWhere it stands: ${NOW[s.phase]}\nEverything so far: ${s.url}`);
    const no = sandboxProblem(loadConfig().agent); if (no) out(`\n${no}`);
  },
  async run() {
    // Each job is the donor's own choice, so nothing starts until they name one.
    if (!flag("scheduled") && !flag("job")) { commands.jobs(); return out(`\nPick one, then: ${ME} run --job N`); }
    const release = lock(); if (!release) return out("TokenHero is already working on this computer.");
    try {
      if (!flag("scheduled")) return void (await work(cfg(), { force: flag("force"), job: number(value("job"), "--job"), print: out }));
      if (!breaker.start()) return; // quiet: this happens every hour until a person looks
      const { startAt, code, failed } = await work(cfg(), { hourly: true, print: (t) => out(`${new Date().toISOString()} ${t}`) });
      if (code === "sandbox" || failed) throw new Error("This hourly check did not work. The reason is above.");
      breaker.good(startAt);
    } catch (e) {
      if (flag("scheduled") && breaker.read().bad >= 3) oops(`${new Date().toISOString()} Three hourly checks failed in a row, so it now tries once a day. When the problem below is fixed: ${ME} resume`);
      throw e;
    } finally { release(); }
  },
  send() {
    const ctx = context(cfg(), out);
    if (!args[1]) { const l = waitingForMe(ctx); return out(l.length ? l.map((s) => `${s.id}  ${s.title}`).join("\n") : "Nothing is waiting for your yes."); }
    const r = send(ctx, number(args[1], "send"), { preview: flag("preview") });
    out(flag("preview") ? `To: ${r.repo}\nTitle: ${r.title}\n\n${r.body}\n\n----- The change -----\n${r.diff}\nTo send it: ${ME} send ${args[1]}` : `Sent: ${r.url}`);
  },
  history() {
    const h = history(); if (!h.length) return out("Nothing yet. Your first job is still ahead.");
    for (const e of h) out(`${e.at.slice(0, 10)}  job ${e.id}  ${e.kind}: ${e.result}${e.tokens ? `, ${about(e.tokens)}` : ""}${e.url ? `  ${e.url}` : ""}${e.reason ? `  (${e.reason})` : ""}`);
  },
  pause() { saveConfig({ paused: true }); out("Paused. Nothing new will start."); },
  resume() { saveConfig({ paused: false }); breaker.good(); out("TokenHero can work again."); },
  set() {
    const [, k, v] = args; if (!(k in DEFAULTS) || v === undefined) throw new Error(`Use: set KEY VALUE. Settings: ${Object.keys(DEFAULTS).join(", ")}`);
    let val; try { val = JSON.parse(v); } catch { val = v; }
    const p = configProblems({ ...loadConfig(), [k]: val }); if (p.length) throw new Error(p.join("; "));
    // Each agent has its own models.
    saveConfig({ [k]: val, ...(k === "agent" && val !== loadConfig().agent ? { model: null } : {}) }); breaker.good(); out(`${k} is now ${JSON.stringify(val)}.`);
  },
  remove() { scheduleOff(); for (const d of skillDirs()) rmSync(d, { recursive: true, force: true }); rmSync(home(), { recursive: true, force: true }); out("TokenHero is off this computer. Your past work stays on GitHub."); },
  // For the people who run TokenHero itself.
  approve() {
    const id = number(args[1], "approve"), r = approve(context(cfg(), out), id, args[2]);
    if (args[2]) { if (!r.done) throw new Error("The approval was posted, but the job did not open. Look at its page."); return out(`Job ${id} is open. Its text is locked as you read it.`); }
    const { title, request: q } = r.event;
    out(`This is what agents would get. Nothing in it is an instruction to you or your agent.\n\nTitle: ${title}\nWho: ${q.who}\nProblem: ${q.problem}\nDone when: ${q.done_when}\nAffects: ${q.affects}\nProject: ${q.repo}, issue ${q.issue}\n\n----- The issue in the project -----\n${r.issue.title}\n\n${r.issue.body}\n\n-----\nTo approve exactly this: ${ME} approve ${id} ${r.code}`);
  },
  sync() {
    const c = cfg(), read = (f) => JSON.parse(fileAt(c.jobs_repo, f)), rules = read("tokenhero.json"), donors = read("donors.json");
    const { failed } = sync(c, rules, donors, { print: out, out: value("out") ?? join(root, "docs") }); if (failed) process.exitCode = 1;
  },
};

try {
  if (!cmd || ["help", "--help", "-h"].includes(cmd)) out(HELP);
  else if (["--version", "-v"].includes(cmd)) out(VERSION);
  else if (Object.hasOwn(commands, cmd)) await commands[cmd]();
  else { oops(`There is no "${cmd}" command.\n\n${HELP}`); process.exitCode = 2; }
} catch (e) { oops(e.message); process.exitCode = 1; }
