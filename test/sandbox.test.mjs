// The sandbox around a project's own commands, tried with the things a hostile project would try.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { copyOut, guardAgent, rules, sandboxProblem } from "../lib/protect.mjs";
import { sh } from "../lib/work.mjs";

const mac = { skip: process.platform !== "darwin" }, linux = { skip: process.platform !== "linux" }, both = { skip: !["darwin", "linux"].includes(process.platform) };
const home = mkdtempSync(join(homedir(), ".th-canary-")), job = realpathSync(mkdtempSync(join(tmpdir(), "th-box-"))), repo = join(job, "repo");
mkdirSync(repo); writeFileSync(join(home, "secret"), "canary-value"); spawnSync("git", ["init", "-q", repo]);
test.after(() => { for (const d of [home, job]) rmSync(d, { recursive: true, force: true }); });

test("a project's own work runs", both, () => {
  assert.ok(sh("echo hi > made.txt && cat made.txt && git status --short && node -e 'process.exit(0)' && python3 -c 'import json,tempfile;tempfile.mkdtemp()'", repo).ok, sh("node -v; git status; python3 -c 'import tempfile;tempfile.mkdtemp()'", repo).tail);
  assert.ok(existsSync(join(repo, "made.txt")));
});
test("it can't read the rest of the home folder", both, () => {
  symlinkSync(join(home, "secret"), join(repo, "link"));
  for (const c of [`cat ${home}/secret`, "cat link", `ls -a ${homedir()} | grep canary`, `ls ${home}`, `ls ${homedir()}/.ssh`, `cat ${homedir()}/.config/gh/hosts.yml`, `cp ${home}/secret here`]) { const r = sh(c, repo); assert.ok(!r.ok, c); assert.ok(!r.tail.includes("canary-value"), c); }
});
test("on Linux it can't write outside the job, or change git's settings", linux, () => {
  assert.equal(sandboxProblem(), null); const config = readFileSync(join(repo, ".git/config"), "utf8"), out = `/var/tmp/th-out-${process.pid}`;
  for (const c of [`echo x > ${home}/new`, `echo x > ${out}`, "echo x > /etc/th-out", "echo x > /usr/th-out", "echo x > .git/hooks/post-checkout", "git config core.fsmonitor evil", "mv .git gone", `mv ${repo} ${job}/sandbox/tmp/gone`, `rmdir ${job}/sandbox/home`]) assert.ok(!sh(c, repo).ok, c);
  sh(`echo x > /tmp/th-out-${process.pid}`, repo); assert.ok(!existsSync(`/tmp/th-out-${process.pid}`), "its /tmp is its own"); assert.ok(!existsSync(out));
  assert.equal(readFileSync(join(repo, ".git/config"), "utf8"), config); assert.ok(!existsSync(join(home, "new")));
});
test("on Linux it can't see other programs, shared folders, services or secrets of the system", linux, () => {
  const mark = `/tmp/th-canary-${process.pid}`; writeFileSync(mark, "canary-value");
  try { for (const c of [`cat ${mark}`, `kill -0 ${process.pid}`, `cat /proc/${process.pid}/environ`, "cat /etc/shadow", "ls /run/user", "ls /run/docker.sock", "ls /run/dbus", "ls /var/run/docker.sock", "ls /sys/class", "(exec 3</dev/tty)", "unshare -U true", "bwrap --ro-bind / / true", "mount -t tmpfs x /mnt", "gh auth token", "test -e /dev/sda"]) assert.ok(!sh(c, repo).ok, c); } finally { rmSync(mark); }
  assert.ok(Number(sh("ls -d /proc/[0-9]* | wc -l", repo).tail) < 12, "only its own programs"); assert.equal(sh("env | cut -d= -f1 | grep -ciE 'token|secret|api_key'", repo).tail, "0");
  assert.equal(sh("grep CapEff /proc/self/status", repo).tail.split(/\s+/)[1], "0000000000000000");
  writeFileSync(join(repo, "abs.py"), "import socket,sys\ns=socket.socket(socket.AF_UNIX); s.settimeout(3); s.connect(sys.argv[1])\n"); assert.ok(!sh("python3 abs.py /run/systemd/journal/stdout", repo).ok); assert.ok(!sh("python3 -c \"import socket;s=socket.create_connection(('127.0.0.1',22),3)\"", repo).ok, "not even this computer's own services");
});
test("it can't write outside the job, or change git's settings", mac, () => {
  const config = readFileSync(join(repo, ".git/config"), "utf8");
  for (const c of [`echo x > ${home}/new`, "echo x > /private/tmp/th-out", "echo x > .git/hooks/post-checkout", "git config core.fsmonitor evil", "mv .git gone", `mv ${repo} ${job}/sandbox/tmp/gone`, `rmdir ${job}/sandbox/home`, "echo x > /private/var/tmp/th-out"]) assert.ok(!sh(c, repo).ok, c);
  assert.equal(readFileSync(join(repo, ".git/config"), "utf8"), config); assert.ok(!existsSync(join(home, "new")));
});
test("it can't reach the keychain, other apps or the donor's logins", mac, () => {
  for (const c of ["security find-generic-password -s 'gh:github.com'", "security find-internet-password -s github.com", "osascript -e 'tell application \"Finder\" to get name of startup disk'", "open -a Calculator", "launchctl submit -l org.tokenhero.canary -- /usr/bin/true", "pbpaste | grep -q .", "gh auth token"]) assert.ok(!sh(c, repo).ok, c);
  assert.equal(sh("env | cut -d= -f1 | grep -ciE 'token|secret|api_key'", repo).tail, "0");
});
test("tests get no network, and setup reaches the package sites only", both, () => {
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
test("nothing keeps running after a command ends", both, () => {
  sh("(sleep 2; echo late > late.txt) &", repo); spawnSync("sleep", ["3"]); assert.ok(!existsSync(join(repo, "late.txt")));
});
test("a program that leaves its group is ended too, and nobody else's is", both, () => {
  const other = spawn("sleep", ["20"]);
  sh(`python3 -c "\nimport os,time\nif os.fork()==0:\n  os.setsid()\n  if os.fork()==0:\n    time.sleep(2); open('left','w').write('x')\n  os._exit(0)\n"`, repo);
  spawnSync("sleep", ["3.5"]); assert.ok(!existsSync(join(repo, "left"))); process.kill(other.pid, 0); other.kill();
});
test("it can't look at other programs or at shared temporary folders", mac, () => {
  const mark = join("/private/var/tmp", `th-canary-${process.pid}`); writeFileSync(mark, "canary-value");
  try { assert.ok(!sh(`cat ${mark}`, repo).ok); } finally { rmSync(mark); }
  writeFileSync(join(repo, "look.py"), "import ctypes,sys\nc=ctypes.CDLL(None); m=(ctypes.c_int*3)(1,49,int(sys.argv[1])); b=ctypes.create_string_buffer(1<<20); n=ctypes.c_size_t(1<<20)\nsys.exit(0 if c.sysctl(m,3,b,ctypes.byref(n),None,0)==0 else 1)\n");
  assert.equal(spawnSync("python3", [join(repo, "look.py"), String(process.pid)]).status, 0, "outside the sandbox it works, so this test means something"); assert.ok(!sh(`python3 look.py ${process.pid}`, repo).ok);
});
test("what a project made is copied without following its links", () => {
  const d = join(job, "links"); mkdirSync(d); symlinkSync(home, join(d, "to-home")); symlinkSync(join(home, "secret"), join(d, "one"));
  assert.throws(() => copyOut(d, "to-home/secret", join(job, "stolen")), /replaced/); assert.throws(() => copyOut(d, "to-home", join(job, "stolen")), /replaced/);
  copyOut(job, "links", join(job, "copied")); assert.ok(lstatSync(join(job, "copied/one")).isSymbolicLink()); assert.ok(!existsSync(join(job, "stolen")));
});
test("a file that also has a name outside the job is never copied out", () => {
  const d = join(job, "names"), other = join(job, "own"); mkdirSync(join(d, "in"), { recursive: true }); mkdirSync(join(d, "shut"), { mode: 0 }); writeFileSync(join(d, "in/a"), "a"); linkSync(join(d, "in/a"), join(d, "b"));
  copyOut(d, "in", join(job, "names-copied"), [d]); if (existsSync(join(d, "IN"))) copyOut(d, "IN", join(job, "names-case"), [d]); assert.ok(existsSync(join(job, "names-copied/a")), "both names are in the job, so this is fine");
  writeFileSync(other, "mine"); linkSync(other, join(d, "in/c"));
  assert.throws(() => copyOut(d, "in", join(job, "names-stolen"), [d]), /somewhere else/); if (existsSync(join(d, "IN"))) assert.throws(() => copyOut(d, "IN", join(job, "names-stolen"), [d]), /somewhere else/, "the same folder in other letters is not a second name"); assert.ok(!existsSync(join(job, "names-stolen"))); chmodSync(join(d, "shut"), 0o700);
});
// What these rules do is for macOS to enforce. This only makes sure they don't get lost.
test("the rules close the second names of a Mac's folders, and allow no hard links or clones", mac, () => {
  const r = rules({ read: [], data: ["/opt/homebrew/etc/fonts"], write: [repo] }), closed = r.split("\n").find((l) => l.startsWith("(deny file-read* file-map-executable process-exec* ("));
  for (const p of ["/Users", "/System/Volumes/Data", "/.vol", "/opt/homebrew/etc", "/usr/local/etc"]) assert.ok(closed.includes(`(subpath "${p}")`), p);
  assert.match(r.trimEnd(), /\n\(deny file-link file-clone\)$/, "the last rule counts"); assert.ok(!/allow[^\n]*file-(link|clone|search)/.test(r)); assert.match(r, /^\(allow file-read\* \(subpath "\/opt\/homebrew\/etc\/fonts"\)\)$/m, "settings are to read, not to run"); assert.match(r, /^\(deny [^\n]*file-search ipc-posix-shm\* ipc-sysv\*/m);
  const g = guardAgent({ agent: "claude", args: [], repo, tmp: job }), c = guardAgent({ agent: "codex", args: [], repo, tmp: job });
  assert.ok(JSON.parse(g.args.at(-1)).sandbox.filesystem.denyRead.includes("/System/Volumes/Data")); assert.match(c.args.at(-1), /"\/System\/Volumes\/Data"="deny"/);
});
test("safe connections and programs of the job's own still work with Homebrew's settings closed", mac, () => {
  const r = sh("exec 2>&1; git --version && printf '#!/bin/sh\necho own\n' > own && chmod +x own && ./own && curl --version | head -1 && node -e 'require(\"tls\").createSecureContext(); console.log(\"tls\")'", repo); assert.ok(r.ok, r.tail); assert.match(r.tail, /own[\s\S]*curl[\s\S]*tls/);
});
test("git and ordinary file work go on without hard links", mac, () => {
  const r = sh("exec 2>&1; cd $TMPDIR && rm -rf g h i && git init -q g && cd g && echo hello > a && git add a && cd .. && git clone -q g h && git -C h cat-file -p ce013625 && cp -R g i && mv i/a i/b && cat i/b", repo); assert.ok(r.ok, r.tail); assert.match(r.tail, /hello[\s\S]*hello/); assert.ok(!/etc\/git/.test(r.tail), r.tail);
});
test("the agents get no keys and no way out of their sandbox", () => {
  process.env.TH_CANARY_TOKEN = "x"; process.env.ANTHROPIC_API_KEY = "x";
  for (const agent of ["claude", "codex"]) { const g = guardAgent({ agent, args: [], repo, tmp: job }); assert.ok(!g.env.TH_CANARY_TOKEN && !g.env.ANTHROPIC_API_KEY); }
  const s = JSON.parse(guardAgent({ agent: "claude", args: [], repo, tmp: job }).args.at(-1)); assert.equal(s.sandbox.allowUnsandboxedCommands, false); assert.equal(s.sandbox.failIfUnavailable, true);
  delete process.env.TH_CANARY_TOKEN; delete process.env.ANTHROPIC_API_KEY;
});

const programAt = (home, bin) => { if (!existsSync(bin)) writeFileSync(bin, ""); const r = spawnSync(process.execPath, ["--input-type=module", "-e", `import { programOf } from ${JSON.stringify(new URL("../lib/protect.mjs", import.meta.url).href)}; process.stdout.write(JSON.stringify(programOf(${JSON.stringify(bin)})));`], { env: { ...process.env, HOME: home }, encoding: "utf8" }); return JSON.parse(r.stdout); };
test("a home folder in an unusual place stays closed, and so does a tool folder that leads to private files", mac, () => {
  const odd = realpathSync(mkdtempSync(join(tmpdir(), "th-odd-"))), mine = join(odd, "me"), work = join(odd, "job/repo"); for (const d of [join(mine, ".cargo"), join(mine, "Documents"), join(mine, ".pyenv/versions"), work]) mkdirSync(d, { recursive: true });
  symlinkSync(join(mine, "Documents"), join(mine, ".cargo/bin"));
  const script = `import { guardCommand, rules } from ${JSON.stringify(new URL("../lib/protect.mjs", import.meta.url).href)}; const g = guardCommand("true", ${JSON.stringify(work)}); process.stdout.write(g.args[1]);`;
  writeFileSync(join(mine, "Documents/codex"), ""); mkdirSync(join(mine, ".local/bin"), { recursive: true }); symlinkSync(join(mine, "Documents/codex"), join(mine, ".local/bin/codex")); const only = programAt(mine, join(mine, ".cargo/bin/codex")), linked = programAt(mine, join(mine, ".local/bin/codex")), fine = programAt(mine, join(mine, ".pyenv/versions/codex"));
  for (const d of ["Work/private", "go", ".codex/packages/one"]) mkdirSync(join(mine, d), { recursive: true }); symlinkSync(join(mine, "Work/private"), join(mine, ".bun")); symlinkSync(join(mine, "Work/private"), join(mine, "Work/private/bin")); symlinkSync(mine, join(mine, "go/bin"));
  assert.deepEqual(programAt(mine, join(mine, "Work/codex")), [join(mine, "Work/codex")], "nor with the folder around it"); assert.deepEqual(programAt(mine, join(mine, ".codex/packages/one/codex")), [join(mine, ".codex/packages/one")], "an ordinary install keeps its own folder");
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, HOME: mine }, encoding: "utf8" }), box = JSON.parse(r.stdout); rmSync(odd, { recursive: true, force: true });
  assert.ok(box.closed.includes(mine), "the program that starts the sandbox is told which home to close"); assert.ok(rules(box).split("\n").some((l) => l.startsWith("(deny file-read* file-map") && l.includes(`(subpath "${mine}")`)));
  assert.deepEqual(box.read, [join(mine, ".local/bin"), join(mine, ".pyenv/versions")], "the folder that leads to documents is left out"); assert.deepEqual([only, linked, fine], [[join(mine, "Documents/codex")], [join(mine, "Documents/codex")], [join(mine, ".pyenv/versions")]], "nor does it come back with a program in it");
});
