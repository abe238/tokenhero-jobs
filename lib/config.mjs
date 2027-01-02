// Where TokenHero keeps its files on the donor's computer, and the settings they can change.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url))).version;
export const home = () => process.env.TOKENHERO_HOME || join(homedir(), ".tokenhero");

/** What a donor can really type. It is a small file that starts the program, and nothing is added to their PATH. */
export const ME = process.platform === "win32" ? "%USERPROFILE%\\.tokenhero\\bin\\tokenhero.cmd" : "~/.tokenhero/bin/tokenhero";

/** The least a donor keeps, whatever they choose. */
export const MIN_KEEP = 5;

export const DEFAULTS = {
  jobs_repo: "abe238/tokenhero-jobs",
  agent: "claude", // claude or codex
  model: null, // null uses the agent's own default for this runner, see lib/agents.mjs
  reserve_pct: 10, // always left for you, and never less than MIN_KEEP
  window: "seven_day", // the allowance that expires; see `tokenhero check` for the names your plan reports
  start_hours: null, // start this many hours before the reset; null works it out
  burn_pct_per_hour: 4, // first guess, replaced by what your own runs use
  send: "ask", // ask: you approve each pull request. auto: it goes out once the checks pass
  roles: ["check", "build"], // checking comes first, so finished work never waits for new work
  max_job_minutes: 45,
  paused: false,
};

export function savedConfig() {
  const file = join(home(), "config.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) ?? {} : {}; // a broken file must stop the run, not fall back to defaults
}
export const loadConfig = () => { const c = { ...DEFAULTS, ...savedConfig() }; if (typeof c.reserve_pct === "number" && c.reserve_pct >= 0 && c.reserve_pct < MIN_KEEP) c.reserve_pct = MIN_KEEP; return c; }; // older versions allowed less

export function writeJson(file, value) {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file + ".tmp", JSON.stringify(value, null, 2) + "\n");
  renameSync(file + ".tmp", file);
}

export function saveConfig(changes) {
  writeJson(join(home(), "config.json"), { ...savedConfig(), ...changes });
}

/** Checks a config someone edited by hand. Returns a list of problems in plain words. */
export function configProblems(c) {
  const p = [];
  const num = (k, lo, hi) => { if (typeof c[k] !== "number" || !(c[k] >= lo && c[k] <= hi)) p.push(`${k} must be a number from ${lo} to ${hi}`); };
  num("reserve_pct", MIN_KEEP, 100);
  num("max_job_minutes", 1, 120); // with setup and tests, this has to fit in the three hours a claim lasts
  num("burn_pct_per_hour", 0.1, 100);
  if (c.start_hours !== null) num("start_hours", 0, 168);
  if (c.model !== null && !(typeof c.model === "string" && /^[A-Za-z0-9][\w.:[\]-]{0,59}$/.test(c.model))) p.push("model must be the name of a model");
  if (!["claude", "codex"].includes(c.agent)) p.push("agent must be claude or codex");
  if (!["ask", "auto"].includes(c.send)) p.push("send must be ask or auto");
  if (!Array.isArray(c.roles) || !c.roles.length || c.roles.some((r) => !["build", "check"].includes(r))) p.push("roles must list build, check or both");
  if (!/^[\w.-]+\/[\w.-]+$/.test(c.jobs_repo)) p.push("jobs_repo must look like owner/name");
  return p;
}
