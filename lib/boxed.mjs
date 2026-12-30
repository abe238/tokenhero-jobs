// Runs one command in the macOS sandbox. During a project's setup it also runs the only way out: a door that opens for the listed sites.
import { spawn } from "node:child_process";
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
const child = spawn("/usr/bin/sandbox-exec", ["-p", rules({ ...box, port }), "/bin/sh", "-c", box.command], { cwd: box.repo, env, stdio: ["ignore", "inherit", "inherit"], detached: true });
const kill = () => { try { process.kill(-child.pid, "SIGKILL"); } catch {} };
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => { kill(); process.exit(1); });
child.on("error", (e) => { console.error(e.message); process.exit(1); });
child.on("exit", (code) => { kill(); process.exit(code ?? 1); }); // nothing the command left behind keeps running
