// An hourly look at whether it is time. It is a timer, not a program that stays running, so it can't loop by itself.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { home } from "./config.mjs";

export const LABEL = "org.tokenhero.hourly";
const TAG = "# tokenhero";
const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const plistFile = () => join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const domain = () => `gui/${process.getuid()}`;

export function plist({ node, script, path, dir }) {
  const str = (s) => `<string>${xml(s)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key>${str(LABEL)}
<key>ProgramArguments</key><array>${[node, script, "run", "--scheduled"].map(str).join("")}</array>
<key>StartInterval</key><integer>3600</integer>
<key>RunAtLoad</key><false/>
<key>ProcessType</key><string>Background</string>
<key>EnvironmentVariables</key><dict><key>PATH</key>${str(path)}<key>TOKENHERO_HOME</key>${str(dir)}</dict>
<key>StandardOutPath</key>${str(join(dir, "scheduled.log"))}
<key>StandardErrorPath</key>${str(join(dir, "scheduled.log"))}
</dict></plist>
`;
}
/** A path to node that survives an upgrade. */
const node = () => ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"].find(existsSync) ?? process.execPath;
const cleanPath = () => [...new Set([dirname(node()), ...(process.env.PATH ?? "").split(":").filter((p) => p.startsWith("/") && !/node_modules|_npx/.test(p))])].join(":");
const crontab = () => { const r = spawnSync("crontab", ["-l"], { encoding: "utf8" }); return r.status === 0 ? r.stdout.split("\n").filter((l) => l && !l.includes(TAG)) : []; };
function setCrontab(lines) { const r = spawnSync("crontab", ["-"], { input: lines.join("\n") + "\n", encoding: "utf8" }); if (r.status) throw new Error(`crontab: ${r.stderr}`); }

export function scheduleOn(script) {
  mkdirSync(home(), { recursive: true });
  if (process.platform === "darwin") {
    mkdirSync(dirname(plistFile()), { recursive: true });
    spawnSync("launchctl", ["bootout", `${domain()}/${LABEL}`]);
    writeFileSync(plistFile(), plist({ node: node(), script, path: cleanPath(), dir: home() }));
    const r = spawnSync("launchctl", ["bootstrap", domain(), plistFile()], { encoding: "utf8" });
    if (r.status) { rmSync(plistFile(), { force: true }); throw new Error(`launchctl: ${r.stderr}`); }
  } else if (process.platform === "linux") {
    setCrontab([...crontab(), `17 * * * * PATH='${cleanPath()}' TOKENHERO_HOME='${home()}' '${node()}' '${script}' run --scheduled >> '${join(home(), "scheduled.log")}' 2>&1 ${TAG}`]);
  } else throw new Error("The hourly schedule works on macOS and Linux for now. Ask your own scheduler to run `tokenhero run --scheduled` every hour.");
}
export function scheduleOff() {
  if (process.platform === "darwin") { rmSync(plistFile(), { force: true }); spawnSync("launchctl", ["bootout", `${domain()}/${LABEL}`]); } // file first, or it would come back at the next login
  else if (process.platform === "linux") setCrontab(crontab());
}
export const scheduled = () => (process.platform === "darwin" ? spawnSync("launchctl", ["print", `${domain()}/${LABEL}`]).status === 0 : (spawnSync("crontab", ["-l"], { encoding: "utf8" }).stdout ?? "").includes(TAG));
