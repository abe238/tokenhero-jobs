// Runs one command in the macOS sandbox. During a project's setup it also runs the only way out: a door that opens for the listed sites.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { connect } from "node:net";
import { rules } from "./protect.mjs";

const box = JSON.parse(process.argv[2]), env = { ...process.env };
let port;
if (box.sites.length) {
  const door = createServer((_, res) => { res.writeHead(403); res.end(); });
  door.on("connect", (req, client, head) => {
    const [host, p] = req.url.split(":");
    client.on("error", () => {});
    if (p !== "443" || !box.sites.includes(host.toLowerCase())) return client.end("HTTP/1.1 403 Not on the list\r\n\r\n");
    const site = connect(443, host, () => { client.write("HTTP/1.1 200 OK\r\n\r\n"); site.write(head); site.pipe(client).pipe(site); });
    site.on("error", () => client.destroy()); client.on("close", () => site.destroy());
  });
  await new Promise((r) => door.listen(0, "127.0.0.1", r));
  port = door.address().port;
  for (const k of ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"]) env[k] = `http://127.0.0.1:${port}`;
}
// A program can leave its group and outlive the command. Only something in the same sandbox may end it, so the shell around the command
// does: it says it is done, gets the numbers of the programs that are new, and the sandbox lets it end its own and no others.
// If this process can be reached from inside, the sandbox isn't doing its work, and nothing is ended.
const AROUND = 'exec 4<&0 </dev/null; ulimit -t 3600; /bin/sh -c "$1" 3>&- 4<&-; c=$?; echo done >&3; read -r new <&4; if [ -n "$new" ] && ! kill -0 "$2" 2>/dev/null; then kill -9 $new 2>/dev/null; fi; exit $c';
const mine = () => (spawnSync("/bin/ps", ["-axo", "pid=,uid="], { encoding: "utf8", maxBuffer: 16 << 20 }).stdout ?? "").trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number)).filter(([, uid]) => uid === process.getuid()).map(([pid]) => pid);
const before = new Set(mine());
const child = spawn("/usr/bin/sandbox-exec", ["-p", rules({ ...box, port }), "/bin/sh", "-c", AROUND, "sh", box.command, String(process.pid)], { cwd: box.repo, env, stdio: ["pipe", "inherit", "inherit", "pipe"], detached: true });
child.stdin.on("error", () => {}); child.stdio[3].once("data", () => child.stdin.end(mine().filter((p) => !before.has(p) && p !== child.pid && p !== process.pid).join(" ") + "\n"));
const kill = () => { try { process.kill(-child.pid, "SIGKILL"); } catch {} };
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => { kill(); process.exit(1); });
child.on("error", (e) => { console.error(e.message); process.exit(1); });
child.on("exit", (code) => { kill(); process.exit(code ?? 1); }); // nothing the command left behind keeps running
