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
    const run = runAgent({ agent: "claude", kind: "build", prompt: "", repoDir: join(dir, "repo"), jobDir: dir, until: Date.now() + 60000 }); await wait(200); assert.equal(count(), 1); const t = Date.now(); await run; assert.ok(Date.now() - t < 10_000, "it ends when the agent ends"); await wait(300); assert.equal(count(), 0);
  } finally { if (keep === undefined) delete process.env.TOKENHERO_CLAUDE; else process.env.TOKENHERO_CLAUDE = keep; rmSync(dir, { recursive: true, force: true }); }
});
test("the agent never runs without its watcher, not even at the first moment", { skip: !["darwin", "linux"].includes(process.platform) }, async () => {
  const dirs = await Promise.all([1, 2, 3, 4].map(async () => {
    const dir = mkdtempSync(join(tmpdir(), "th-leash-")), bin = join(dir, "agent"); mkdirSync(join(dir, "repo"));
    writeFileSync(bin, `#!/bin/sh\ntrap '' TERM\ni=0; while [ $i -lt 100 ]; do echo x >> '${dir}/mark'; sleep 0.2; i=$((i+1)); done\n`, { mode: 0o755 });
    // TokenHero is killed as soon as it has started its first program, whichever that is.
    const code = `import cp from "node:child_process"; import { syncBuiltinESMExports } from "node:module"; const real = cp.spawn; cp.spawn = (...a) => { real(...a); process.kill(process.pid, "SIGKILL"); }; syncBuiltinESMExports();
      const { runAgent } = await import(${JSON.stringify(new URL("../lib/agents.mjs", import.meta.url).href)}); runAgent({ agent: "claude", kind: "build", prompt: "", repoDir: ${JSON.stringify(join(dir, "repo"))}, jobDir: ${JSON.stringify(dir)}, until: Date.now() + 60000 });`;
    await new Promise((r) => spawn(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, TOKENHERO_CLAUDE: bin }, stdio: "ignore" }).on("exit", (code, signal) => { r(signal); })).then((signal) => assert.equal(signal, "SIGKILL", "it got as far as starting a program")); return dir;
  }));
  await wait(4500); const marks = dirs.map((d) => join(d, "mark")), before = marks.map(size); await wait(700); assert.deepEqual(marks.map(size), before); for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
test("the agent doesn't go on without the program that watches over it", { skip: !["darwin", "linux"].includes(process.platform) }, async () => {
  const { runAgent } = await import("../lib/agents.mjs"), dir = mkdtempSync(join(tmpdir(), "th-leash-")), bin = join(dir, "agent"), mark = join(dir, "mark"), keep = process.env.TOKENHERO_CLAUDE; mkdirSync(join(dir, "repo"));
  writeFileSync(bin, `#!/bin/sh\ni=0; while [ $i -lt 100 ]; do echo x >> '${mark}'; sleep 0.2; i=$((i+1)); done\n`, { mode: 0o755 }); process.env.TOKENHERO_CLAUDE = bin;
  try {
    const run = runAgent({ agent: "claude", kind: "build", prompt: "", repoDir: join(dir, "repo"), jobDir: dir, until: Date.now() + 60000 }); for (let i = 0; i < 100 && !size(mark); i++) await wait(100);
    const line = spawnSync("ps", ["-axo", "ppid=,pid=,command="], { encoding: "utf8" }).stdout.split("\n").map((l) => l.trim().split(/\s+/)).find((l) => l[0] === String(process.pid) && l.join(" ").includes("leash.mjs"));
    assert.ok(line, "the watcher runs"); process.kill(Number(line[1]), "SIGKILL"); const r = await run; assert.equal(r.ok, false); assert.match(r.error, /watches over it ended/); const before = size(mark); await wait(700); assert.equal(size(mark), before);
  } finally { if (keep === undefined) delete process.env.TOKENHERO_CLAUDE; else process.env.TOKENHERO_CLAUDE = keep; rmSync(dir, { recursive: true, force: true }); }
});
test("what the agent's own programs write after it ended still counts", { skip: !["darwin", "linux"].includes(process.platform) }, async () => {
  const { runAgent } = await import("../lib/agents.mjs"), dir = mkdtempSync(join(tmpdir(), "th-leash-")), bin = join(dir, "agent"), keep = process.env.TOKENHERO_CLAUDE; mkdirSync(join(dir, "repo"));
  writeFileSync(bin, `#!/bin/sh\n(sleep 0.7; echo '${JSON.stringify({ type: "result", structured_output: { plain: "late" } })}') &\nexit 0\n`, { mode: 0o755 }); process.env.TOKENHERO_CLAUDE = bin;
  try { const r = await runAgent({ agent: "claude", kind: "build", prompt: "", repoDir: join(dir, "repo"), jobDir: dir, until: Date.now() + 60000 }); assert.equal(r.report?.plain, "late", r.error); assert.equal(r.ok, true); }
  finally { if (keep === undefined) delete process.env.TOKENHERO_CLAUDE; else process.env.TOKENHERO_CLAUDE = keep; rmSync(dir, { recursive: true, force: true }); }
});
