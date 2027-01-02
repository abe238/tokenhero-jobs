#!/usr/bin/env node
// A tiny GitHub in one JSON file, answering the calls TokenHero makes through `gh`. Only for tests.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
const FILE = process.env.FAKE_GH, db = JSON.parse(readFileSync(FILE, "utf8")), a = process.argv.slice(2);
const save = () => writeFileSync(FILE, JSON.stringify(db));
const git = (repo, ...x) => spawnSync("git", ["-C", `${db.root}/${repo}.git`, ...x], { encoding: "utf8" });
const missing = () => { console.error("gh: Not Found (HTTP 404)"); process.exit(1); };
if (a[0] === "--version") process.exit(0);
if (process.env.FAKE_SIGNED_OUT) process.exit(a[0] === "auth" ? 1 : 4);
if (a[0] === "auth" && a[1] === "status") process.exit(0);
if (a[0] === "repo" && a[1] === "clone") process.exit(spawnSync("git", ["clone", "-q", `${db.root}/${a[2]}.git`, a[3]], { stdio: "inherit" }).status);
const [path] = a[1].split("?"), method = a[a.indexOf("-X") + 1], all = a.includes("--slurp"), body = a.includes("--input") ? JSON.parse(readFileSync(0, "utf8")) : null;
const IDS = { ann: 1, bob: 2, cy: 3, hero: 4, maker: 5, nora: 6 }, user = process.env.FAKE_USER, reply = (v) => { writeFileSync(1, JSON.stringify(all ? [v] : v)); process.exit(0); };
if (path === "user") reply({ login: user, id: IDS[user] ?? 99 });
let m = /^repos\/([^/]+\/[^/]+)(?:\/(.*))?$/.exec(path); if (!m) missing();
const repo = db.repos[m[1]], rest = m[2] ?? ""; if (!repo) missing();
const now = () => new Date((db.clock = (db.clock ?? Date.now()) + 1000)).toISOString();
if (!rest) reply({ default_branch: "main", archived: false, owner: { login: m[1].split("/")[0] }, permissions: { push: m[1].startsWith(user + "/") || db.pushers?.includes(user) } });
if (rest === "issues") reply(Object.values(repo.issues).map((i) => ({ ...i, comments: i.log.length })).filter((i) => i.labels.some((l) => l.name === "request")));
// A slow connection: making a fork, and every comment after it.
const mark = `${db.root}/slow`; if (process.env.FAKE_SLOW && (rest === "forks" || (method === "POST" && existsSync(mark)))) { writeFileSync(mark, rest); await new Promise((r) => setTimeout(r, 2000)); }
let n;
if ((n = /^issues\/(\d+)$/.exec(rest))) { const i = repo.issues[n[1]]; i ? reply(i) : missing(); }
if ((n = /^issues\/(\d+)\/comments$/.exec(rest))) {
  const log = repo.issues[n[1]].log; if (method !== "POST") reply(log);
  if (db.before_comment) { log.push({ ...db.before_comment, id: (db.next = (db.next ?? 0) + 1), created_at: now() }); delete db.before_comment; }
  const at = now(), c = { id: (db.next = (db.next ?? 0) + 1), body: body.body, user: { login: user, id: IDS[user] ?? 99 }, author_association: m[1].startsWith(user + "/") ? "OWNER" : "NONE", created_at: at, updated_at: at };
  log.push(c); save(); reply(c);
}
if ((n = /^issues\/comments\/(\d+)$/.exec(rest))) reply(Object.values(repo.issues).flatMap((i) => i.log).find((c) => c.id === +n[1]) ?? missing());
if ((n = /^contents\/(.+)$/.exec(rest))) { const r = git(m[1], "show", `main:${n[1]}`); r.status ? missing() : reply({ content: Buffer.from(r.stdout).toString("base64") }); }
if ((n = /^git\/ref\/heads\/(.+)$/.exec(rest))) { const r = git(m[1], "rev-parse", "--verify", `refs/heads/${n[1]}`); r.status ? missing() : reply({ object: { sha: r.stdout.trim() } }); }
if (rest === "forks") { const name = `${user}/${m[1].split("/")[1]}`; if (!db.repos[name]) { spawnSync("git", ["clone", "-q", "--bare", `${db.root}/${m[1]}.git`, `${db.root}/${name}.git`]); db.repos[name] = { issues: {}, pulls: [] }; save(); } reply({ full_name: name }); }
if (rest === "pulls") { if (method !== "POST") reply(repo.pulls.filter((p) => p.state === "open")); const p = { number: 100 + repo.pulls.length, state: "open", merged_at: null, html_url: `https://github.com/${m[1]}/pull/${100 + repo.pulls.length}`, ...body }; repo.pulls.push(p); save(); reply(p); }
if ((n = /^pulls\/(\d+)$/.exec(rest))) { const p = repo.pulls.find((p) => p.number === +n[1]) ?? missing(); reply({ ...p, head: { label: p.head, sha: p.head_sha ?? git(p.head.split(":")[0] + "/" + m[1].split("/")[1], "rev-parse", p.head.split(":")[1]).stdout.trim() } }); }
if ((n = /^issues\/(\d+)\/labels$/.exec(rest))) { repo.issues[n[1]].labels.push(...body.labels.map((name) => ({ name }))); save(); reply([]); }
if (rest === "releases") reply(repo.releases ?? []);
if ((n = /^compare\/(.+)\.\.\.(.+)$/.exec(rest))) reply({ status: repo.contains?.[n[2]] ? "ahead" : "diverged" });
missing();
