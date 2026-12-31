// When TokenHero is killed, the agent it started stops too, with what the agent started.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const wait = (ms) => new Promise((r) => setTimeout(r, ms)), size = (f) => (existsSync(f) ? readFileSync(f).length : 0);
for (const agent of ["claude", "codex", "pi"]) for (const signal of ["SIGKILL", "SIGINT", "SIGHUP"]) test(`${agent} stops when TokenHero ends by ${signal}`, { skip: !["darwin", "linux"].includes(process.platform) }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "th-leash-")), bin = join(dir, "agent"), marks = ["one", "two"].map((n) => join(dir, n)); mkdirSync(join(dir, "repo"));
  // It ignores a polite stop, and has a program of its own. It ends by itself after 20 seconds, so a failing test leaves nothing behind.
  writeFileSync(bin, `#!/bin/sh\ntrap '' TERM INT HUP\nbeat() { i=0; while [ $i -lt 100 ]; do echo x >> "$1"; sleep 0.2; i=$((i+1)); done; }\nbeat '${marks[0]}' &\nbeat '${marks[1]}'\n`, { mode: 0o755 });
  const code = `import { runAgent } from ${JSON.stringify(new URL("../lib/agents.mjs", import.meta.url).href)}; runAgent({ agent: "${agent}", kind: "build", prompt: "", repoDir: ${JSON.stringify(join(dir, "repo"))}, jobDir: ${JSON.stringify(dir)}, until: Date.now() + 60000 });`;
  const hero = spawn(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, [`TOKENHERO_${agent.toUpperCase()}`]: bin, CODEX_HOME: dir }, stdio: "ignore" });
  try {
    for (let i = 0; i < 100 && !marks.every(size); i++) await wait(100);
    assert.ok(marks.every(size), "the agent and its program run"); hero.kill(signal); await wait(3500);
    const before = marks.map(size); await wait(1000); assert.deepEqual(marks.map(size), before, "nothing goes on after TokenHero is gone");
  } finally { hero.kill("SIGKILL"); rmSync(dir, { recursive: true, force: true }); }
});
test("nothing stays behind after an ordinary job", { skip: !["darwin", "linux"].includes(process.platform) }, async () => {
  const { runAgent } = await import("../lib/agents.mjs"), dir = mkdtempSync(join(tmpdir(), "th-leash-")), bin = join(dir, "agent"), keep = process.env.TOKENHERO_CLAUDE; mkdirSync(join(dir, "repo"));
  const count = () => spawnSync("ps", ["-axo", "ppid=,command="], { encoding: "utf8" }).stdout.split("\n").filter((l) => l.trim().startsWith(`${process.pid} `) && l.includes("leash.mjs")).length;
  writeFileSync(bin, "#!/bin/sh\ncat > /dev/null\nsleep 0.5\n", { mode: 0o755 }); process.env.TOKENHERO_CLAUDE = bin;
  try {
    const run = runAgent({ agent: "claude", kind: "build", prompt: "", repoDir: join(dir, "repo"), jobDir: dir, until: Date.now() + 60000 }); await wait(200); assert.equal(count(), 1); await run; await wait(300); assert.equal(count(), 0);
  } finally { if (keep === undefined) delete process.env.TOKENHERO_CLAUDE; else process.env.TOKENHERO_CLAUDE = keep; rmSync(dir, { recursive: true, force: true }); }
});
test("the agent doesn't go on without the program that watches over it", { skip: !["darwin", "linux"].includes(process.platform) }, async () => {
  const { runAgent } = await import("../lib/agents.mjs"), dir = mkdtempSync(join(tmpdir(), "th-leash-")), bin = join(dir, "agent"), mark = join(dir, "mark"), keep = process.env.TOKENHERO_CLAUDE; mkdirSync(join(dir, "repo"));
  writeFileSync(bin, `#!/bin/sh\ni=0; while [ $i -lt 100 ]; do echo x >> '${mark}'; sleep 0.2; i=$((i+1)); done\n`, { mode: 0o755 }); process.env.TOKENHERO_CLAUDE = bin;
  try {
    const run = runAgent({ agent: "claude", kind: "build", prompt: "", repoDir: join(dir, "repo"), jobDir: dir, until: Date.now() + 60000 }); for (let i = 0; i < 100 && !size(mark); i++) await wait(100);
    const line = spawnSync("ps", ["-axo", "ppid=,pid=,command="], { encoding: "utf8" }).stdout.split("\n").map((l) => l.trim().split(/\s+/)).find((l) => l[0] === String(process.pid) && l.join(" ").includes("leash.mjs"));
    process.kill(Number(line[1]), "SIGKILL"); const r = await run; assert.equal(r.ok, false); assert.match(r.error, /watches over it ended/); const before = size(mark); await wait(700); assert.equal(size(mark), before);
  } finally { if (keep === undefined) delete process.env.TOKENHERO_CLAUDE; else process.env.TOKENHERO_CLAUDE = keep; rmSync(dir, { recursive: true, force: true }); }
});
