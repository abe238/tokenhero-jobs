// Works through jobs until the spare usage, the time or the jobs run out.
import { existsSync, mkdirSync, readFileSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ME, home, loadConfig, saveConfig, writeJson } from "./config.mjs";
import { readUsage } from "./usage.mjs";
import { decide, decideAmount, learnBurn } from "./decide.mjs";
import { QUIET_MIN, donorActive } from "./active.mjs";
import { sandboxProblem } from "./protect.mjs";
import { alive, clearStop, stopping } from "./stop.mjs";
import { NOT_LISTED, available, build, check, context, send, waitingForMe } from "./runner.mjs";

const held = (f) => { try { return readFileSync(f, "utf8"); } catch { return null; } };
/** Empty for a moment while another run writes it, or for good after a crash. */
const busy = (f) => { const t = held(f), pid = Number(t); return t !== null && (pid > 0 ? alive(pid) : Date.now() - (statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 10_000); };
/** Only one run at a time on this computer. A lock left by a crash is ignored. */
export function lock() {
  mkdirSync(home(), { recursive: true });
  const f = join(home(), "running.pid"), g = f + ".clearing";
  for (;;) {
    try {
      writeFileSync(f, String(process.pid), { flag: "wx" }); clearStop();
      const free = () => { process.off("exit", free); if (held(f) === String(process.pid)) { rmSync(f, { force: true }); clearStop(); } };
      process.on("exit", free); return free;
    } catch (e) { if (e.code !== "EEXIST") throw e; }
    if (busy(f)) return null;
    // Left by a crash. Only one of two runs that see this may clear it, or the second would throw away the lock of the first.
    try { mkdirSync(g); } catch (e) { if (e.code !== "EEXIST") throw e; if (Date.now() - (statSync(g, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 10_000) return null; try { rmdirSync(g); } catch {} continue; }
    try { if (!busy(f)) rmSync(f, { force: true }); } finally { try { rmdirSync(g); } catch {} }
  }
}

export const HOURLY_OFF = "Hourly work is switched off for everyone until the first jobs have gone well. You can still start it yourself.";
export async function work(cfg, { force = false, job, part, amount, max = Infinity, hourly = false, print = console.log } = {}) {
  const no = sandboxProblem(cfg.agent); if (no) { print(no); return { started: false, code: "sandbox", done: 0 }; }
  if (cfg.paused) { print(`You paused TokenHero. To start again: ${ME} resume`); return { started: false, code: "paused", done: 0 }; }
  // A donor who types `run` asked for it. Work that starts on its own waits until they are not using their agent.
  const inUse = () => hourly && donorActive(cfg.agent, Date.now() - QUIET_MIN * 60_000), wait = "You are using your agent, so TokenHero waits.";
  if (inUse()) { print(wait); return { started: false, code: "active", done: 0 }; }
  const ctx = Object.assign(context(cfg, print), { hourly });
  if (!ctx.listed) { print(NOT_LISTED); return { started: false, code: "not-listed", done: 0 }; }
  if (hourly && !ctx.rules.hourly) { print(HOURLY_OFF); return { started: false, code: "hourly-off", done: 0, startAt: Date.now() + 86_400_000 }; }
  let reading = readUsage(cfg), d = amount ? decideAmount(reading, cfg, Date.now(), amount) : decide(reading, force ? { ...cfg, start_hours: Infinity } : cfg, Date.now());
  // --force skips the waiting, never the part you keep, a used-up plan or paid usage.
  print(d.why); if (!d.go) return { started: false, code: d.code, done: 0, startAt: d.code === "early" ? d.startAt : undefined };
  const auto = cfg.send === "auto" && ctx.rules.auto, seen = new Set(), reset = d.resetsAt, mine = () => waitingForMe(ctx).filter((s) => !job || s.id === job); let done = 0, broke = false;
  if (auto) for (const s of mine()) { await new Promise((r) => setTimeout(r, 20)); if (stopping()) break; try { print(`Sent job ${s.id}: ${(await send(ctx, s.id)).url}`); } catch (e) { if (stopping()) break; print(`Job ${s.id} can't go out yet: ${e.message}`); } }
  while (done < max) {
    await new Promise((r) => setTimeout(r, 20)); if (stopping()) { print("You stopped it, so nothing was started."); break; }
    const { paused, reserve_pct } = loadConfig(); cfg.reserve_pct = reserve_pct; // the donor may have changed their mind during the last job
    if (paused) { print("You paused TokenHero, so it stops here."); break; }
    if (inUse()) { print(wait); break; }
    ctx.cfg = cfg; const next = available(ctx, { only: job }).find((x) => !seen.has(x.role + x.s.id));
    if (next && part && next.role !== part) { print(`Job ${job} has changed since you picked it, so nothing was started. Open TokenHero again to see what it needs now.`); break; }
    if (!next) { print(done ? "No more jobs for you right now." : "There is no job for you right now."); break; }
    seen.add(next.role + next.s.id); if (next.model) ctx.cfg = { ...cfg, model: next.model };
    ctx.runId = Math.random().toString(16).slice(2, 10).padEnd(8, "0"); ctx.usage = null;
    const t0 = Date.now(), budget = { stopAt: amount ? d.stopAt : 100 - cfg.reserve_pct, picked: Boolean(amount), resetsAt: d.resetsAt, until: d.resetsAt - 5 * 60_000 };
    const r = await (next.role === "build" ? build : check)(ctx, next.s, budget);
    if (r.skipped) { print(`Skipped job ${next.s.id}: ${r.skipped}`); continue; }
    if (r.done) done++;
    broke ||= Boolean(r.broke);
    const u = ctx.usage, told = u?.windows.length || u?.paid || u?.refused, over = job || stopping() || (r.stopped && !["time", "late"].includes(r.stopped));
    // Asking uses a bit of the plan, so only when another job could start.
    const mind = loadConfig(); cfg.reserve_pct = mind.reserve_pct;
    const end = over ? "" : mind.paused ? "You paused TokenHero, so it stops here." : inUse() ? wait : done >= max ? "" : null;
    const moved = u?.windows.some((x) => x.name === cfg.window && Math.abs(x.resetsAt - reset) > 10 * 60_000);
    let after = told ? u : null, unread = ""; if (end === null && !(u?.paid || u?.refused || moved)) try { after = readUsage(cfg); } catch (e) { unread = e.message; } // before another job starts, what the last one reported may be minutes old
    const burn = learnBurn(cfg, reading, after, (Date.now() - t0) / 60_000);
    if (burn !== cfg.burn_pct_per_hour) saveConfig({ burn_pct_per_hour: (cfg.burn_pct_per_hour = burn) });
    if (end !== null) { if (end) print(end); break; } // the donor picked this one and nothing more, or the last one stopped for a reason that counts for the next one too
    if (unread) { print(unread); broke = true; break; }
    reading = after; d = decide(reading, { ...cfg, start_hours: Infinity }, Date.now());
    if (!d.go) { print(d.why); break; }
    if (Math.abs(d.resetsAt - reset) > 10 * 60_000) { print("Your allowance has reset. What is in the new one is yours, so TokenHero stops here."); break; }
  }
  if (!auto) for (const s of mine()) print(`Job ${s.id} passed its checks and waits for your yes. Read it: ${ME} send ${s.id} --preview`);
  return { started: true, done, failed: broke && !done };
}

/** Circuit breaker for scheduled starts: after three bad ones in a row it tries once a day, until one works or a person runs `resume`.
 *  It also remembers when work can start, so most hours cost nothing at all. */
const FILE = () => join(home(), "scheduled.json");
export const breaker = {
  read: () => (existsSync(FILE()) ? JSON.parse(readFileSync(FILE(), "utf8")) : { bad: 0 }),
  start() { const s = this.read(), now = Date.now(); if (s.next > now || (s.bad >= 3 && now - Date.parse(s.at) < 86_400_000)) return false; writeJson(FILE(), { bad: s.bad + 1, at: new Date().toISOString() }); return true; }, // counted before the work, so a crash or a frozen computer counts too
  good(next) { writeJson(FILE(), { bad: 0, at: new Date().toISOString(), ...(next ? { next: Math.min(next, Date.now() + 86_400_000) } : {}) }); },
};
