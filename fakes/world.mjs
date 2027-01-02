// Whole jobs, from the command line, against a small stand-in for GitHub and an agent that does what each case needs.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fold, teamRules } from "../lib/state.mjs";
import { compose } from "../lib/say.mjs";
import { digestOf } from "../lib/project.mjs";

export const here = new URL(".", import.meta.url).pathname, BIN = join(here, "../bin/tokenhero.mjs");
const CONSENT = "---\nversion: 1\nhelp_pr:\n  enabled: true\n  scope: label:agents:fix-wanted\n  output: pr\n  require: [tests, disclosure]\n  max_diff_lines: 100\nlimits:\n  max_open_agent_contributions: 1\nforbidden_paths: [package.json]\n---\n";
export const TEAM = JSON.stringify({ checks_needed: 2, min_version: "0.1.0", auto: true, hourly: true, site: "https://hero.example/" }), DONORS = JSON.stringify({ donors: [{ id: 1, login: "ann" }, { id: 2, login: "bob" }, { id: 3, login: "cy", trusted: true }] });
export function world(labels = ["request", "approved"], command = "node test/app.test.js") {
  const root = mkdtempSync(join(tmpdir(), "th-test-")), bin = join(root, "bin"); mkdirSync(bin);
  copyFileSync(join(here, "fake-gh.mjs"), join(bin, "gh")); chmodSync(join(bin, "gh"), 0o755);
  const cfg = join(root, "gitconfig");
  writeFileSync(cfg, "[user]\n name = Test\n email = test@example.invalid\n[init]\n defaultBranch = main\n");
  const env0 = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: cfg, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${root}/.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/", FAKE_GH: join(root, "db.json"), TOKENHERO_CLAUDE: join(bin, "agent"), ANTHROPIC_API_KEY: "paid-key", CLAUDE_CONFIG_DIR: join(root, "claude") };
  const repo = (name, files) => {
    const w = join(root, "w-" + name.replace("/", "-")); for (const [p, t] of Object.entries(files)) { mkdirSync(join(w, p, ".."), { recursive: true }); writeFileSync(join(w, p), t); }
    const g = (...a) => { const r = spawnSync("git", a, { cwd: w, env: env0, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); };
    g("init", "-q"); g("add", "-A"); g("commit", "-qm", "start"); g("clone", "-q", "--bare", w, join(root, name + ".git"));
  };
  repo("maker/app", { "app.js": 'exports.hi = (n) => `Hello, ${n.normalize("NFD").replace(/[^ -~]/g, "?")}`;\n', "test/app.test.js": 'if (require("../app.js").hi("Bo") !== "Hello, Bo") process.exit(1);\n', "package.json": "{}\n", "AGENTS-CONTRIBUTING.md": CONSENT });
  repo("hero/jobs", { "tokenhero.json": TEAM, "donors.json": DONORS, "projects/maker__app.json": JSON.stringify({ repo: "maker/app", about: "Greets people", test: command, test_paths: ["test/"] }) });
  const issue = (n, l, body, login) => ({ number: n, title: "Names lose accents", state: "open", html_url: `https://github.com/hero/jobs/issues/${n}`, user: { login }, created_at: new Date(Date.now() - 1e6).toISOString(), labels: l.map((name) => ({ name })), body, log: [] });
  const db = { root, clock: Date.now() - 60_000, repos: { "maker/app": { pulls: [], issues: { 3: issue(3, ["agents:fix-wanted"], "names", "maker") } }, "hero/jobs": { pulls: [], issues: { 7: issue(7, labels, "### Who needs this?\n\nA clinic\n\n### What is wrong?\n\nNames print wrong\n\n### Issue in the project\n\nhttps://github.com/maker/app/issues/3", "nora") } } } };
  const seven = db.repos["hero/jobs"].issues[7], three = db.repos["maker/app"].issues[3], ok = (i) => ({ type: "approved", title: i.title, request: { who: "A clinic", problem: "Names print wrong", repo: "maker/app", issue: 3, digest: digestOf(three) } });
  const at = new Date(Date.now() - 9e5).toISOString(); if (labels.includes("approved")) seven.log.push({ id: 0, body: compose(ok(seven)), user: { login: "hero", id: 4 }, author_association: "OWNER", created_at: at, updated_at: at });
  const write = (d) => writeFileSync(join(root, "db.json"), JSON.stringify(d)); write(db);
  const read = () => JSON.parse(readFileSync(join(root, "db.json"), "utf8"));
  // The agent gets a clean environment, so a stand-in finds its instructions in a file next to it.
  const environ = (who, more = {}) => { writeFileSync(join(bin, "agent"), `#!/bin/sh\n${Object.entries(more).filter(([k]) => k.startsWith("FAKE_")).map(([k, v]) => `export ${k}='${v}'\n`).join("")}exec "${process.execPath}" "${join(here, "fake-agent.mjs")}" "$@"\n`, { mode: 0o755 }); return environ0(who, more); };
  const environ0 = (who, more) => ({ ...env0, FAKE_USER: who, TOKENHERO_HOME: join(root, "home-" + who), ...more });
  const th = (who, args, more = {}) => { const h = join(root, "home-" + who); if (!existsSync(join(h, "config.json"))) { mkdirSync(h, { recursive: true }); writeFileSync(join(h, "config.json"), JSON.stringify({ jobs_repo: "hero/jobs", max_job_minutes: 1 })); } const r = spawnSync(process.execPath, [BIN, ...args], { env: environ(who, more), encoding: "utf8", timeout: 90_000 }); return { code: r.status, out: r.stdout + r.stderr }; };
  const job = () => { const i = read().repos["hero/jobs"].issues[7]; return fold(i, i.log, read().clock, { ...teamRules(TEAM, DONORS) }); };
  return { root, th, job, read, write, environ, end: () => rmSync(root, { recursive: true, force: true }) };
}
export const scene = (name, fn, labels, command) => test(name, async () => { const w = world(labels, command); try { await fn(w); } finally { w.end(); } });
