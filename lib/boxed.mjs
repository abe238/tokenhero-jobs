// Runs one command in the sandbox. During a project's setup it also runs the only way out: a door that opens for the listed sites.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { INSIDE, boxArgs, rules } from "./protect.mjs";
import { STOPPED, alive, stopFor } from "./stop.mjs";

const box = JSON.parse(process.argv[2]), env = { ...process.env }, linux = process.platform === "linux", PORT = 3128;
let port, door;
if (box.sites.length) {
  const server = createServer((_, res) => { res.writeHead(403); res.end(); });
  server.on("connect", (req, client, head) => {
    const [host, p] = req.url.split(":");
    client.on("error", () => {});
    if (p !== "443" || !box.sites.includes(host.toLowerCase())) return client.end("HTTP/1.1 403 Not on the list\r\n\r\n");
    const site = connect(443, host, () => { client.write("HTTP/1.1 200 OK\r\n\r\n"); site.write(head); site.pipe(client).pipe(site); });
    site.on("error", () => client.destroy()); client.on("close", () => site.destroy());
  });
  // On Linux the sandbox has no network at all, so the door is a file inside it. On a Mac it is the one address it may call.
  if (linux) { door = mkdtempSync(join(tmpdir(), "th-door-")); process.on("exit", () => rmSync(door, { recursive: true, force: true })); await new Promise((r) => server.listen(join(door, "door"), r)); port = PORT; }
  else { await new Promise((r) => server.listen(0, "127.0.0.1", r)); port = server.address().port; }
  for (const k of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"]) env[k] = `http://127.0.0.1:${port}`;
}
const child = linux ? inLinux() : inMac();
const kill = () => { try { process.kill(-child.pid, "SIGKILL"); } catch {} };
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => { kill(); process.exit(STOPPED); });
setInterval(() => { if (stopFor(box.stop, box.pid) || (box.pid && !alive(box.pid))) { kill(); process.exit(STOPPED); } }, 300).unref();
child.on("error", (e) => { console.error(e.message); process.exit(1); });
child.on("exit", (code) => { kill(); process.exit(code === STOPPED ? 1 : code ?? 1); }); // nothing the command left behind keeps running

/** Everything in there has its own list of programs, and the system ends them all when the command is over. */
function inLinux() {
  const relay = fileURLToPath(new URL("relay.mjs", import.meta.url)), node = process.execPath;
  const first = door ? `mkfifo "$TMPDIR/.open"; "$2" "$3" ${INSIDE}/door ${PORT} > "$TMPDIR/.open" & read -r _ < "$TMPDIR/.open"; rm -f "$TMPDIR/.open"; ` : "";
  return spawn("bwrap", [...boxArgs({ ...box, door, read: [...box.read, ...(door ? [relay, node] : [])] }), "--chdir", box.repo, "/bin/sh", "-c", `ulimit -t 3600; ${first}/bin/sh -c "$1"`, "sh", box.command, node, relay], { cwd: box.repo, env, stdio: ["ignore", "inherit", "inherit"], detached: true });
}
function inMac() {
  // A program can leave its group and outlive the command. Only something in the same sandbox may end it, so the shell around the command
  // does: it says it is done, gets the numbers of the programs that are new, and the sandbox lets it end its own and no others.
  // If this process can be reached from inside, the sandbox isn't doing its work, and nothing is ended.
  const AROUND = 'exec 4<&0 </dev/null; ulimit -t 3600; /bin/sh -c "$1" 3>&- 4<&-; c=$?; echo done >&3; read -r new <&4; if [ -n "$new" ] && ! kill -0 "$2" 2>/dev/null; then kill -9 $new 2>/dev/null; fi; exit $c';
  const mine = () => (spawnSync("/bin/ps", ["-axo", "pid=,uid="], { encoding: "utf8", maxBuffer: 16 << 20 }).stdout ?? "").trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number)).filter(([, uid]) => uid === process.getuid()).map(([pid]) => pid);
  const before = new Set(mine());
  const child = spawn("/usr/bin/sandbox-exec", ["-p", rules({ ...box, port }), "/bin/sh", "-c", AROUND, "sh", box.command, String(process.pid)], { cwd: box.repo, env, stdio: ["pipe", "inherit", "inherit", "pipe"], detached: true });
  child.stdin.on("error", () => {}); child.stdio[3].once("data", () => child.stdin.end(mine().filter((p) => !before.has(p) && p !== child.pid && p !== process.pid).join(" ") + "\n"));
  return child;
}
