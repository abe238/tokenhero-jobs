#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULTS, ME, VERSION, configProblems, home, loadConfig, saveConfig } from "../lib/config.mjs";
import { readUsage } from "../lib/usage.mjs";
import { sandboxProblem } from "../lib/protect.mjs";
import { decide } from "../lib/decide.mjs";
import { available, context, history, send, waitingForMe } from "../lib/runner.mjs";
import { breaker, lock, work } from "../lib/loop.mjs";
import { scheduleOff, scheduleOn, scheduled } from "../lib/schedule.mjs";
import { sync } from "../lib/sync.mjs";
import { run } from "../lib/github.mjs";
import { about } from "../lib/say.mjs";

const HELP = `TokenHero ${VERSION}: give the AI usage you would lose to work people asked for.

Start each of these with: ${ME}

  setup              get ready: choose your agent, what you keep, and hourly checks
  check              what you have left, when it resets, and when work would start
  jobs               jobs your agent could do now
  run [--job N]      work now if it is time   (--force: don't wait for the reset)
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
  if (root !== app) { rmSync(app, { recursive: true, force: true }); mkdirSync(app, { recursive: true }); for (const f of ["bin", "lib", "skill", "package.json"]) cpSync(join(root, f), join(app, f), { recursive: true }); }
  for (const d of skillDirs()) { mkdirSync(d, { recursive: true }); cpSync(join(root, "skill", "SKILL.md"), join(d, "SKILL.md")); }
  return join(app, "bin", "tokenhero.mjs");
}

const commands = {
  setup() {
    const no = sandboxProblem(); if (no) throw new Error(no);
    for (const [bin, a, fix] of [["git", ["--version"], "Install git first."], ["gh", ["auth", "status"], "Install GitHub's command line tool (https://cli.github.com) and run `gh auth login`."]]) { try { run(bin, a); } catch { throw new Error(fix); } }
    const has = (b) => { try { run(b, ["--version"]); return true; } catch { return false; } };
    const agent = value("agent") ?? ["claude", "codex"].find(has);
    if (!agent) throw new Error("TokenHero needs Claude Code or Codex on this computer, signed in to your plan.");
    const change = { agent, ...(value("keep") ? { reserve_pct: Number(value("keep")) } : {}) };
    const bad = configProblems({ ...loadConfig(), ...change }); if (bad.length) throw new Error(bad.join("; "));
    saveConfig(change); breaker.good(); const script = install(), c = cfg();
    if (flag("hourly")) scheduleOn(script);
    console.log(`Ready. Your ${agent === "claude" ? "Claude Code" : "Codex"} will do the work, and it stops when ${c.reserve_pct}% of your plan is left.`);
    console.log(scheduled() ? "It looks every hour whether your reset is close. Nothing else runs in between." : "Nothing runs on its own yet. For hourly checks: " + ME + " setup --hourly");
    console.log(c.send === "ask" ? "You approve every pull request before it goes out." : "Pull requests go out once other people's agents have checked them.");
    console.log(`From now on, tell your agent "work on TokenHero", or run: ${ME} check`);
  },
  check() {
    const c = cfg(), r = readUsage(c), d = decide(r, c, Date.now()), hourly = !scheduled() ? "off" : breaker.read().bad >= 3 ? "down to one a day after three failures in a row. The reason is in " + join(home(), "scheduled.log") + ". When it is fixed: " + ME + " resume" : "on";
    if (flag("json")) return console.log(JSON.stringify({ reading: r, decision: d, hourly }));
    for (const w of r.windows) console.log(`${w.name.replace("_", " ")}: ${`${w.used}% used`}, resets ${when(w.resetsAt)}`);
    console.log(d.why); if (d.startAt && !d.go) console.log(`Work would start ${when(d.startAt)}.`);
    console.log(`Hourly checks are ${hourly}.`);
  },
  jobs() {
    const list = available(context(cfg()));
    if (!list.length) console.log("There is no job for you right now.");
    for (const { role, s } of list) console.log(`${s.id}  ${role === "build" ? "build" : "check"}  ${s.title}  (${s.request.repo})`);
  },
  async run() {
    const release = lock(); if (!release) return console.log("TokenHero is already working on this computer.");
    try {
      if (!flag("scheduled")) return void (await work(cfg(), { force: flag("force"), job: value("job") && number(value("job"), "--job"), max: value("max") ? number(value("max"), "--max") : undefined }));
      if (!breaker.start()) return; // quiet: this happens every hour until a person looks
      const { startAt, code, failed } = await work(cfg(), { hourly: true, print: (t) => console.log(`${new Date().toISOString()} ${t}`) });
      if (code === "sandbox" || failed) throw new Error("This hourly check did not work. The reason is above.");
      breaker.good(startAt);
    } catch (e) {
      if (flag("scheduled") && breaker.read().bad >= 3) console.error(`${new Date().toISOString()} Three hourly checks failed in a row, so it now tries once a day. When the problem below is fixed: ${ME} resume`);
      throw e;
    } finally { release(); }
  },
  send() {
    const ctx = context(cfg());
    if (!args[1]) { const l = waitingForMe(ctx); return console.log(l.length ? l.map((s) => `${s.id}  ${s.title}`).join("\n") : "Nothing is waiting for your yes."); }
    const r = send(ctx, number(args[1], "send"), { preview: flag("preview") });
    console.log(flag("preview") ? `To: ${r.repo}\nTitle: ${r.title}\n\n${r.body}\n\n----- The change -----\n${r.diff}\nTo send it: ${ME} send ${args[1]}` : `Sent: ${r.url}`);
  },
  history() {
    const h = history(); if (!h.length) return console.log("Nothing yet. Your first job is still ahead.");
    for (const e of h) console.log(`${e.at.slice(0, 10)}  job ${e.id}  ${e.kind}: ${e.result}${e.tokens ? `, ${about(e.tokens)}` : ""}${e.url ? `  ${e.url}` : ""}${e.reason ? `  (${e.reason})` : ""}`);
  },
  pause() { saveConfig({ paused: true }); console.log("Paused. Nothing new will start."); },
  resume() { saveConfig({ paused: false }); breaker.good(); console.log("TokenHero can work again."); },
  set() {
    const [, k, v] = args; if (!(k in DEFAULTS) || v === undefined) throw new Error(`Use: set KEY VALUE. Settings: ${Object.keys(DEFAULTS).join(", ")}`);
    let val; try { val = JSON.parse(v); } catch { val = v; }
    const p = configProblems({ ...loadConfig(), [k]: val }); if (p.length) throw new Error(p.join("; "));
    saveConfig({ [k]: val }); breaker.good(); console.log(`${k} is now ${JSON.stringify(val)}.`);
  },
  remove() { scheduleOff(); for (const d of skillDirs()) rmSync(d, { recursive: true, force: true }); rmSync(home(), { recursive: true, force: true }); console.log("TokenHero is off this computer. Your past work stays on GitHub."); },
  // For the people who run TokenHero itself.
  sync() {
    const rules = JSON.parse(readFileSync(join(root, "tokenhero.json"), "utf8"));
    const { failed } = sync(cfg(), rules, { out: value("out") ?? join(root, "docs") }); if (failed) process.exitCode = 1;
  },
};

try {
  if (!cmd || ["help", "--help", "-h"].includes(cmd)) console.log(HELP);
  else if (["--version", "-v"].includes(cmd)) console.log(VERSION);
  else if (Object.hasOwn(commands, cmd)) await commands[cmd]();
  else { console.error(`There is no "${cmd}" command.\n\n${HELP}`); process.exitCode = 2; }
} catch (e) { console.error(e.message); process.exitCode = 1; }
