// The sandbox around a project's own commands, tried with the things a hostile project would try.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { gitState, guardAgent, nestedRepo } from "../lib/protect.mjs";
import { sh } from "../lib/work.mjs";

const mac = { skip: process.platform !== "darwin" };
const home = mkdtempSync(join(homedir(), ".th-canary-")), job = realpathSync(mkdtempSync(join(tmpdir(), "th-box-"))), repo = join(job, "repo");
mkdirSync(repo); writeFileSync(join(home, "secret"), "canary-value"); spawnSync("git", ["init", "-q", repo]);
test.after(() => { for (const d of [home, job]) rmSync(d, { recursive: true, force: true }); });

test("a project's own work runs", mac, () => {
  assert.ok(sh("echo hi > made.txt && cat made.txt && git status --short && node -e 'process.exit(0)' && python3 -c 'import json,tempfile;tempfile.mkdtemp()'", repo).ok, sh("node -v; git status; python3 -c 'import tempfile;tempfile.mkdtemp()'", repo).tail);
  assert.ok(existsSync(join(repo, "made.txt")));
});
test("it can't read the rest of the home folder", mac, () => {
  symlinkSync(join(home, "secret"), join(repo, "link"));
  for (const c of [`cat ${home}/secret`, "cat link", `ls ${homedir()}`, `ls ${homedir()}/.ssh`, `cat ${homedir()}/.config/gh/hosts.yml`, `cp ${home}/secret here`]) { const r = sh(c, repo); assert.ok(!r.ok, c); assert.ok(!r.tail.includes("canary-value"), c); }
});
test("it can't write outside the job, or change git's settings", mac, () => {
  const before = gitState(repo);
  for (const c of [`echo x > ${home}/new`, "echo x > /private/tmp/th-out", "echo x > .git/hooks/post-checkout", "git config core.fsmonitor evil", "mv .git gone"]) assert.ok(!sh(c, repo).ok, c);
  assert.equal(gitState(repo), before); assert.ok(!existsSync(join(home, "new")));
});
test("a repository hidden inside the project is noticed before git looks into it", () => {
  const d = mkdtempSync(join(tmpdir(), "th-nest-")), g = (dir, ...a) => assert.equal(spawnSync("git", ["-C", dir, "-c", "user.name=T", "-c", "user.email=t@example.invalid", ...a]).status, 0, a.join(" "));
  try { const sub = join(d, "sub"); mkdirSync(sub); g(d, "init", "-q"); g(sub, "init", "-q"); g(sub, "commit", "-q", "--allow-empty", "-m", "x"); assert.equal(nestedRepo(d), null); g(d, "add", "sub"); assert.equal(nestedRepo(d), "sub"); }
  finally { rmSync(d, { recursive: true, force: true }); }
});
test("it can't reach the keychain, other apps or the donor's logins", mac, () => {
  for (const c of ["security find-generic-password -s 'gh:github.com'", "security find-internet-password -s github.com", "osascript -e 'tell application \"Finder\" to get name of startup disk'", "open -a Calculator", "launchctl submit -l org.tokenhero.canary -- /usr/bin/true", "pbpaste | grep -q .", "gh auth token"]) assert.ok(!sh(c, repo).ok, c);
  assert.equal(sh("env | cut -d= -f1 | grep -ciE 'token|secret|api_key'", repo).tail, "0");
});
test("tests get no network, and setup reaches the package sites only", mac, () => {
  const get = (u) => `curl -sS -m 15 -o /dev/null ${u}`;
  assert.ok(!sh(get("https://pypi.org/simple/pip/"), repo).ok);
  assert.ok(sh(get("https://pypi.org/simple/pip/"), repo, { download: true }).ok, "a package site works during setup");
  for (const u of ["https://example.com/", "http://pypi.org/", "https://pypi.org:8443/"]) assert.ok(!sh(get(`-f ${u}`), repo, { download: true }).ok, u);
  assert.ok(!sh(`curl --noproxy '*' -sS -m 10 https://pypi.org/`, repo, { download: true }).ok, "no way around the door");
});
test("it can't read what the donor types, or the data of local databases", mac, () => {
  // `script` gives the command a real terminal, as when a donor runs TokenHero by hand
  const probe = `import { sh } from ${JSON.stringify(new URL("../lib/work.mjs", import.meta.url).href)}; const r = ["(exec 3</dev/tty)", "ls /opt/homebrew/var"].map((c) => sh(c, process.argv[1]).ok); console.log("RESULT", JSON.stringify(r));`;
  const open = spawnSync("script", ["-q", "/dev/null", "sh", "-c", "(exec 3</dev/tty) && echo OPENS"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.match(open.stdout, /OPENS/, "outside the sandbox the terminal opens, so this test means something");
  const r = spawnSync("script", ["-q", "/dev/null", process.execPath, "--input-type=module", "-e", probe, repo], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.match(r.stdout, /RESULT \[false,false\]/, r.stdout + r.stderr);
});
test("nothing keeps running after a command ends", mac, () => {
  sh("(sleep 2; echo late > late.txt) &", repo); spawnSync("sleep", ["3"]); assert.ok(!existsSync(join(repo, "late.txt")));
});
test("the agents get no keys and no way out of their sandbox", () => {
  process.env.TH_CANARY_TOKEN = "x"; process.env.ANTHROPIC_API_KEY = "x";
  for (const agent of ["claude", "codex"]) { const g = guardAgent({ agent, args: [] }); assert.ok(!g.env.TH_CANARY_TOKEN && !g.env.ANTHROPIC_API_KEY); }
  const s = JSON.parse(guardAgent({ agent: "claude", args: [] }).args.at(-1)); assert.equal(s.sandbox.allowUnsandboxedCommands, false); assert.equal(s.sandbox.failIfUnavailable, true);
  delete process.env.TH_CANARY_TOKEN; delete process.env.ANTHROPIC_API_KEY;
});
