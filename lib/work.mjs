// The parts of a job that are plain code, so their results don't depend on what an agent says.
//
// The real git folder (`git` in the job's folder) is never inside a sandbox. Agents and project code get a fresh copy, and git never runs
// in a copy again once one of them has touched it. What the agent leaves is copied out, looked through, and only then given to git.
import { STOPPED, heardStop, stopping } from "./stop.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { run, safePath } from "./github.mjs";
import { copy, copyOut, guardCommand } from "./protect.mjs";
import { listsLibraries, look } from "./policy.mjs";

/** Git without the donor's own settings: a shared hooks folder or a filter could start a program from the project. Only address rewrites stay. */
function gitEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
  let n = 0; for (let i = 0; i < Number(process.env.GIT_CONFIG_COUNT || 0); i++) if (/^url\./i.test(process.env[`GIT_CONFIG_KEY_${i}`] ?? "")) { env[`GIT_CONFIG_KEY_${n}`] = process.env[`GIT_CONFIG_KEY_${i}`]; env[`GIT_CONFIG_VALUE_${n++}`] = process.env[`GIT_CONFIG_VALUE_${i}`]; }
  return { ...env, PATH: safePath(), GIT_CONFIG_COUNT: String(n), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_LITERAL_PATHSPECS: "1", GIT_TERMINAL_PROMPT: "0" };
}
const SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.protectHFS=true", "-c", "core.quotePath=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false"];
const raw = (args, env = {}, ok) => run("git", [...SAFE, ...args], { timeout: 600_000, env: { ...gitEnv(), ...env }, ok });
export const git = (dir, ...args) => raw(["-C", dir, ...args]).out.trim();
/** For GitHub: uses the donor's `gh` login, whatever else git is set up with, and never waits for a password. */
const LOGIN = ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"];
export const remote = (dir, ...args) => git(dir, ...LOGIN, ...args);

export const CHANGE = "refs/heads/tokenhero-change"; // where the change lives in the real git folder
export function clone(repo, w) { rmSync(w.jobDir, { recursive: true, force: true }); mkdirSync(w.jobDir, { recursive: true }); raw([...LOGIN, "clone", "--quiet", "--bare", "--template=", `https://github.com/${repo}.git`, w.git]); }

/** A fresh copy of one commit where sandboxed programs may work, with what setup made. It is finished elsewhere and then moved into place. */
export function place(w, project, rev, { from, paths = [], ready = "ready" } = {}) {
  const stage = join(w.jobDir, `stage-${randomBytes(4).toString("hex")}`), box = join(w.jobDir, "sandbox");
  raw(["clone", "--quiet", "--no-hardlinks", "--no-checkout", "--template=", w.git, stage]); git(stage, "remote", "remove", "origin"); git(stage, "checkout", "--quiet", "--detach", rev);
  if (paths.length) git(stage, "checkout", "--quiet", from, "--", ...paths);
  (project.keep ?? []).forEach((k, i) => {
    const made = join(w.jobDir, ready, String(i)), parts = k.split("/"), to = join(stage, k); if (!existsSync(made)) return;
    for (let n = 1; n < parts.length; n++) { const d = join(stage, ...parts.slice(0, n)); if (existsSync(d) && !lstatSync(d).isDirectory()) throw new Error(`${k} is not a normal folder in this project`); }
    rmSync(to, { recursive: true, force: true }); mkdirSync(dirname(to), { recursive: true }); copy(made, to);
  });
  const fresh = `${stage}-box`; mkdirSync(join(fresh, "tmp"), { recursive: true });
  if (existsSync(join(w.jobDir, ready, "home"))) copy(join(w.jobDir, ready, "home"), join(fresh, "home")); else mkdirSync(join(fresh, "home"));
  for (const [a, b] of [[stage, w.dir], [fresh, box]]) { rmSync(b, { recursive: true, force: true }); renameSync(a, b); } // if something put a folder back in between, this fails and the job ends
}
/** Runs a project's own command in the sandbox. */
export function sh(command, dir, { minutes = 10, download = false } = {}) {
  const { bin, args, env } = guardCommand(command, dir, { download });
  const r = spawnSync(bin, args, { cwd: dir, encoding: "utf8", timeout: minutes * 60_000, maxBuffer: 64 << 20, input: "", env });
  if (r.status === STOPPED && !r.error) { heardStop(); throw new Error("stopped"); }
  const output = ((r.stdout ?? "") + (r.stderr ?? "")).trim();
  return { ok: r.status === 0, timedOut: r.error?.code === "ETIMEDOUT", tail: output.split("\n").slice(-6).join("\n").slice(-600) };
}
// The only folders of a job that a command or an agent can write to. What TokenHero keeps next to them is its own.
const writable = (w) => [w.dir, join(w.jobDir, "sandbox"), join(w.jobDir, "agent-tmp")];
/** Runs the project's setup on the project's own code, before the change is anywhere near it, and keeps what it made. A change to the libraries gets a second setup of its own, kept apart. */
export function setup(project, w, rev, ready = "ready") {
  rmSync(join(w.jobDir, ready), { recursive: true, force: true }); place(w, project, rev, { ready });
  for (const c of project.setup ?? []) { const r = sh(c, w.dir, { minutes: 15, download: true }); if (!r.ok) throw new Error(`Setting up the project failed at "${c.split("\n")[0].slice(0, 100)}": ${r.tail}`); }
  mkdirSync(join(w.jobDir, ready)); copyOut(join(w.jobDir, "sandbox"), "home", join(w.jobDir, ready, "home"), writable(w));
  (project.keep ?? []).forEach((k, i) => { if (existsSync(join(w.dir, k))) copyOut(w.dir, k, join(w.jobDir, ready, String(i)), writable(w)); });
}

export const testMatcher = (project) => (path) => (project.test_paths ?? []).some((p) => (p.endsWith("/") ? path.startsWith(p) : path === p));

/** The files a change touches between two commits, and what is in them. A project's own settings can't hide lines from this. */
export function changed(dir, base, head) {
  const diff = (...a) => raw(["-C", dir, "diff", "--no-ext-diff", "--no-textconv", "--no-renames", ...a]).out, size = new Map();
  for (const l of diff("--text", "--numstat", "-z", base, head).split("\0").filter(Boolean)) { const [a, r, path] = l.split("\t"); size.set(path, [Number(a) || 0, Number(r) || 0]); }
  const parts = diff("--raw", "--no-abbrev", "-z", base, head).split("\0").filter(Boolean), files = [];
  for (let i = 0; i < parts.length; i += 2) {
    const [old, mode] = parts[i].slice(1).split(" "), path = parts[i + 1], [added, removed] = size.get(path) ?? [0, 0];
    const lines = mode === "000000" || parts.length > 600 ? [] : addedLines(diff("--text", "-U0", base, head, "--", path));
    files.push({ path, added, removed, mode, program: old !== mode && mode === "100755" || old === "100755" && mode === "100644", ...look(lines), lines });
  }
  return files;
}
function addedLines(text) { let inside = false; return text.split("\n").filter((l) => { if (l.startsWith("@@")) { inside = true; return false; } return inside && l.startsWith("+"); }).map((l) => l.slice(1)); }
export const diffText = (dir, base, head) => raw(["-C", dir, "diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--text", base, head]).out;

/** Takes what the agent left, without its git folder, and makes it one commit in the real one. Returns {sha} or {problem}. */
export function collect(w, project, base, message) {
  const out = join(w.jobDir, "out"), env = { GIT_DIR: w.git, GIT_WORK_TREE: out, GIT_INDEX_FILE: join(w.jobDir, "index") }, g = (...a) => raw(["-c", "core.bare=false", ...a], env).out.trim();
  copyOut(w.jobDir, "repo", out, writable(w)); rmSync(join(out, ".git"), { recursive: true, force: true });
  for (const k of project.keep ?? []) rmSync(join(out, k), { recursive: true, force: true });
  if (hasRepo(out)) return { problem: "The agent added a repository inside the repository." };
  g("read-tree", base); g("add", "--all", "--", "."); const tree = g("write-tree");
  if (tree === g("rev-parse", `${base}^{tree}`)) return { problem: "The agent finished without changing anything." };
  const who = (k) => spawnSync("git", ["config", "--get", k], { cwd: homedir(), encoding: "utf8", env: { ...process.env, PATH: safePath() } }).stdout?.trim();
  const name = who("user.name"), email = who("user.email"); if (!name || !email) throw new Error("Git doesn't know your name and email yet. Set them with `git config --global user.name` and `user.email`");
  const sha = g("-c", `user.name=${name}`, "-c", `user.email=${email}`, "commit-tree", tree, "-p", base, "-m", message); g("update-ref", CHANGE, sha);
  return { sha };
}
/** Looks for a git folder below the top, under any spelling a Mac would accept. */
function hasRepo(dir) { return readdirSync(dir, { withFileTypes: true }).some((e) => /^\.git$/i.test(e.name.replace(/[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g, "")) || (e.isDirectory() && hasRepo(join(dir, e.name)))); }

/**
 * Runs the project's tests three times, each in a fresh copy: as it was, with only the new tests, and with the whole change.
 * A fix is proven when the new tests fail without it and pass with it.
 */
export function prove(project, w, base, head) {
  const isTest = testMatcher(project), files = changed(w.git, base, head), there = files.filter((f) => isTest(f.path) && f.mode !== "000000").map((f) => f.path);
  const test = (rev, more) => { place(w, project, rev, more); return sh(project.test, w.dir); };
  const result = { command: project.test, before: null, new_tests_alone: null, after: null, proven: false };
  result.before = test(base).ok ? "passed" : "failed";
  if (there.length && files.some((f) => !isTest(f.path))) { const r = test(base, { from: head, paths: there }); result.new_tests_alone = r.timedOut ? "timed out" : r.ok ? "passed" : "failed"; result.failure = r.ok ? undefined : r.tail; }
  if (files.some((f) => listsLibraries(f.path))) {
    try { setup(project, w, head, w.withChange = "ready-change"); } catch (e) { if (stopping()) throw e; return { ...result, after: "failed", failure: `The new list of libraries could not be installed. ${e.message}` }; }
  }
  const r = test(head, { ready: w.withChange }); result.after = r.ok ? "passed" : "failed"; if (!r.ok) result.failure = r.tail;
  result.proven = result.before === "passed" && result.new_tests_alone === "failed" && result.after === "passed";
  return result;
}

export const proofLine = (p) => !p ? "" : p.proven ? "The new test failed without the change and passed with it." :
  p.after !== "passed" ? "The project's tests do not pass with this change." : p.before !== "passed" ? "The project's tests already failed before this change." :
  p.new_tests_alone === "timed out" ? "The new test took too long without the change, so it proves nothing." :
  p.new_tests_alone === "passed" ? "The new test passes even without the change, so it proves nothing." : "The project's tests pass. The change has no new test.";

export function saveJob(jobDir, job) { mkdirSync(jobDir, { recursive: true }); writeFileSync(join(jobDir, "job.json"), JSON.stringify(job, null, 2)); }
