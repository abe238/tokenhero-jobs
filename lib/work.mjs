// The parts of a job that are plain code, so their results don't depend on what an agent says.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./github.mjs";
import { guardCommand } from "./protect.mjs";

export const git = (dir, ...args) => run("git", ["-C", dir, ...args], { timeout: 300_000 }).out.trim();

/** For GitHub: uses the donor's `gh` login, whatever else git is set up with, and never waits for a password. */
export const remote = (dir, ...args) => git(dir, "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", ...args);

export function clone(repo, dir) {
  rmSync(dir, { recursive: true, force: true }); mkdirSync(join(dir, ".."), { recursive: true });
  run("gh", ["repo", "clone", repo, dir, "--no-upstream", "--", "--quiet"], { timeout: 600_000 });
}

/** Runs a project's own command in the sandbox. */
export function sh(command, dir, { minutes = 10, download = false } = {}) {
  const { bin, args, env } = guardCommand(command, dir, { download });
  const r = spawnSync(bin, args, { cwd: dir, encoding: "utf8", timeout: minutes * 60_000, maxBuffer: 64 << 20, input: "", env });
  const output = ((r.stdout ?? "") + (r.stderr ?? "")).trim();
  return { ok: r.status === 0, timedOut: r.error?.code === "ETIMEDOUT", tail: output.split("\n").slice(-6).join("\n").slice(-600) };
}
export function setup(project, dir) {
  for (const c of project.setup ?? []) { const r = sh(c, dir, { minutes: 15, download: true }); if (!r.ok) throw new Error(`Setting up the project failed at "${c}": ${r.tail}`); }
}

export const testMatcher = (project) => (path) => (project.test_paths ?? []).some((p) => (p.endsWith("/") ? path.startsWith(p) : path === p));

/** The files a change touches between two commits. */
export function changed(dir, base, head) {
  const raw = run("git", ["-C", dir, "diff", "--numstat", "-z", "--no-renames", base, head]).out;
  return raw.split("\0").filter(Boolean).map((l) => { const [a, r, path] = l.split("\t"); return { path, added: a === "-" ? 0 : +a, removed: r === "-" ? 0 : +r, binary: a === "-" }; });
}

/**
 * Runs the project's tests three times: as it was, with only the new tests, and with the whole change.
 * A fix is proven when the new tests fail without it and pass with it.
 */
export function prove(project, dir, base, head) {
  const isTest = testMatcher(project), files = changed(dir, base, head);
  const tests = files.filter((f) => isTest(f.path)), code = files.filter((f) => !isTest(f.path));
  const at = (rev) => { git(dir, "checkout", "--quiet", "--force", "--detach", rev); git(dir, "clean", "-fdq", ...(project.keep ?? []).flatMap((k) => ["-e", k])); };
  const result = { command: project.test, before: null, new_tests_alone: null, after: null, proven: false };
  try {
    at(base); const r0 = sh(project.test, dir); result.before = r0.ok ? "passed" : "failed";
    if (tests.length && code.length) {
      git(dir, "checkout", "--quiet", head, "--", ...tests.filter((f) => exists(dir, head, f.path)).map((f) => f.path));
      const r1 = sh(project.test, dir); result.new_tests_alone = r1.timedOut ? "timed out" : r1.ok ? "passed" : "failed"; result.failure = r1.ok ? undefined : r1.tail;
    }
    at(head); const r2 = sh(project.test, dir); result.after = r2.ok ? "passed" : "failed"; if (!r2.ok) result.failure = r2.tail;
    result.proven = result.before === "passed" && result.new_tests_alone === "failed" && result.after === "passed";
  } finally { at(head); }
  return result;
}
const exists = (dir, rev, path) => spawnSync("git", ["-C", dir, "cat-file", "-e", `${rev}:${path}`]).status === 0;

export const proofLine = (p) => !p ? "" : p.proven ? "The new test fails without the change and passes with it." :
  p.after !== "passed" ? "The project's tests do not pass with this change." : p.before !== "passed" ? "The project's tests already failed before this change." :
  p.new_tests_alone === "timed out" ? "The new test took too long without the change, so it proves nothing." :
  p.new_tests_alone === "passed" ? "The new test passes even without the change, so it proves nothing." : "The project's tests pass. The change has no new test.";

export function saveJob(jobDir, job) { mkdirSync(jobDir, { recursive: true }); writeFileSync(join(jobDir, "job.json"), JSON.stringify(job, null, 2)); }
