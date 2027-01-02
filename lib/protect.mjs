// The one place that decides what a job may reach on the donor's computer. SAFETY.md explains it in plain words.
//
// Two kinds of programs run during a job, and neither is ours: the donor's agent, and the project's own setup and tests.
// Both can read and change the job's folder. The rest of the home folder is closed to them, and so is the network.
// The one exception: a project's setup may download from the package sites below.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run, safePath } from "./github.mjs";
import { stopFile } from "./stop.mjs";

export const PACKAGE_SITES = ["pypi.org", "files.pythonhosted.org", "registry.npmjs.org", "registry.yarnpkg.com", "proxy.golang.org", "sum.golang.org", "index.crates.io", "static.crates.io", "rubygems.org", "index.rubygems.org", "repo.maven.apache.org", "repo1.maven.org"];

// Compilers and package tools people keep in their home folder. They can be read, never changed. SAFETY.md tells donors so.
const TOOLS = [".nvm/versions", ".local/bin", ".local/share/uv/python", ".local/share/uv/tools", ".local/share/mise/installs", ".local/share/fnm", ".volta/bin", ".volta/tools", ".pyenv/versions", ".pyenv/shims", ".rbenv/versions", ".rbenv/shims", ".cargo/bin", ".rustup/toolchains", ".bun/bin", ".deno/bin", ".sdkman/candidates", "go/bin"];
const LINUX = process.platform === "linux", there = (l) => l.filter((p) => existsSync(p));
// Homebrew keeps the settings of its programs in one folder, and some hold a password. Only what programs need for safe connections and for fonts stays open.
const SETTINGS = LINUX ? [] : ["/opt/homebrew/etc", "/usr/local/etc"];
const list = (d) => { try { return readdirSync(d); } catch { return []; } };
const openSettings = () => there(SETTINGS).flatMap((d) => there([join(d, "ca-certificates"), join(d, "fonts"), ...list(d).filter((n) => /^openssl(@[\d.]+)?$/.test(n)).flatMap((n) => ["cert.pem", "certs", "openssl.cnf"].map((f) => join(d, n, f)))]));
// A tool folder can be a link. One that leads to a closed folder, or to one around it, would open that whole folder, so it is left out.
const around = (p, c) => p === "/" || p === c || c.startsWith(p + "/");
// The same goes for one that leads to somewhere else inside a closed folder, such as your documents. It has to be a tool folder itself.
const tools = () => {
  const own = TOOLS.map((t) => join(HOME, t)), closed = [HOME, ...CLOSED];
  return [...new Set(there(own).map((p) => realpathSync(p)))].filter((p) => !closed.some((c) => around(p, c)) && !SETTINGS.some((c) => around(c, p)) && (own.some((o) => around(o, p)) || !closed.some((c) => around(c, p))));
};
const SHARED = LINUX ? there(["/tmp", "/var/tmp"]) : ["/private/tmp", "/private/var/tmp", "/private/var/folders", "/opt/homebrew/var", "/usr/local/var", ...SETTINGS]; // other programs leave their files here
const HOME = existsSync(homedir()) ? realpathSync(homedir()) : homedir();
const SECOND_NAMES = LINUX ? [] : ["/System/Volumes/Data", "/.vol"]; // on a Mac, everything above can also be written with one of these in front
const CLOSED = LINUX ? there([...new Set([homedir(), "/home", "/root", "/mnt", "/media", "/srv", "/run/user", "/run/media", "/var/lib", "/var/www", "/var/backups"]), ...SHARED]) : [...(HOME.startsWith("/Users/") ? [] : [HOME]), "/Users", "/Volumes", ...SHARED, ...SECOND_NAMES];

/** Only what programs need to run. A token someone keeps in their environment is left out because it is not on this list. */
const KEEP = /^(PATH|USER|LOGNAME|SHELL|LANG|LC_\w+|TZ|TERM|TMPDIR|SSL_CERT_FILE|SSL_CERT_DIR|JAVA_HOME|DEVELOPER_DIR|SDKROOT)$/, WINDOWS = /^(SYSTEMROOT|SYSTEMDRIVE|COMSPEC|PATHEXT|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|TEMP|TMP|WINDIR|USERNAME)$/i;
const cleanEnv = (...extra) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => KEEP.test(k) || (process.platform === "win32" && WINDOWS.test(k)) || extra.includes(k))), PATH: safePath() });
/** For the donor's agent: its login, and no API key. A key would cost money instead of using the plan. */
export const planEnv = () => cleanEnv("HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME");
const toml = (o) => `{${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}=${typeof v === "object" ? toml(v) : JSON.stringify(v)}`).join(",")}}`;

let works = null;
/** Without the sandbox nothing runs. Returns why a job can't run on this computer, with this agent, or null. */
export function sandboxProblem(agent) {
  if (process.platform === "win32") return "TokenHero can't do jobs on Windows itself yet, because its sandbox has not been built for it, and it does no job without one. You can still look at jobs here.";
  if (LINUX) {
    works ??= { no: linuxProblem() }; if (works.no) return works.no;
    // Codex's own sandbox was tried on Linux with the settings below, Claude Code's was not. TOKENHERO_CLAUDE names a stand-in, in our tests.
    return agent === "claude" && !process.env.TOKENHERO_CLAUDE ? "On Linux, TokenHero does jobs with Codex only for now. Claude Code's sandbox has not been tried here yet." : null;
  }
  if (process.platform !== "darwin") return "TokenHero's sandbox has not been built for this system yet, and it does no job without one.";
  works ??= spawnSync("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)", "/usr/bin/true"]).status === 0;
  return works ? null : "macOS's sandbox can't start here, and TokenHero does not run without it. If an agent started this in its own sandbox, run it from Terminal instead.";
}

function linuxProblem() {
  // From WSL a program can start Windows programs, which no Linux sandbox holds. Its settings file can turn that off.
  if (/microsoft/i.test(readFileSync("/proc/version", "utf8")) || process.env.WSL_DISTRO_NAME) return "TokenHero can't do jobs in WSL yet, because its sandbox has not been tried there. You can still look at jobs here.";
  const r = spawnSync("bwrap", [...boxArgs({ read: [], write: [] }), "/bin/sh", "-c", "exit 7"], { env: cleanEnv(), encoding: "utf8" });
  if (r.status === 7) return null;
  if (r.error?.code === "ENOENT") return "TokenHero's sandbox needs bubblewrap. Install the package `bubblewrap` with your system's package manager, then try again.";
  return `The sandbox can't start on this computer, and TokenHero does no job without it. ${/disable-userns/.test(r.stderr) ? "Its bubblewrap is too old: version 0.8 or newer is needed." : /permission denied|not permitted|user namespace/i.test(r.stderr) ? "This system doesn't let bubblewrap make its own space. On Ubuntu, its AppArmor profile for bwrap has to be switched on." : ""} It said: ${r.stderr.trim().split("\n")[0].slice(0, 200)}`;
}

/** On Linux, Codex starts itself again inside its sandbox, so the folder with its program has to be readable there. Never a whole home or settings folder. */
export function programOf(bin) {
  const found = bin.startsWith("/") ? bin : safePath().split(":").map((d) => join(d, bin)).find(existsSync); if (!found) return [];
  const real = realpathSync(found), pack = /^.*\/node_modules\/@openai(?=\/)/.exec(real)?.[0], dir = pack ?? dirname(real);
  // A tool folder that was left out because it leads to private files must not come back this way.
  const open = tools(), leftOut = there(TOOLS.map((t) => join(HOME, t))).map((p) => realpathSync(p)).some((p) => !open.includes(p) && (around(dir, p) || (around(p, dir) && !around(p, HOME)))); // one that leads to the whole home folder says nothing about the folders in it
  return leftOut || [homedir(), join(homedir(), ".codex"), process.env.CODEX_HOME, "/"].includes(dir) ? [real] : [dir];
}

/** The agents bring their own sandbox. This turns it on, closes it further, and takes away the way out of it. */
export function guardAgent({ agent, args, repo, tmp }) {
  const own = { TMPDIR: tmp, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1" };
  if (agent === "claude") {
    const settings = {
      permissions: { allow: ["Bash", "Read", "Edit", "Write", "Glob", "Grep"], blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true },
      sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: true, filesystem: { denyRead: [...SHARED, ...SECOND_NAMES, join(homedir(), ".gitconfig"), join(homedir(), ".config/git")], allowRead: [...tools(), ...openSettings(), repo, tmp], allowWrite: [tmp], denyWrite: [join(repo, ".git")] }, network: { allowedDomains: [], strictAllowlist: true } },
    };
    return { env: { ...planEnv(), ...own, CLAUDE_CODE_TMPDIR: tmp }, args: [...args, "--permission-mode", "dontAsk", "--tools", "Bash,Read,Edit,Write,Glob,Grep", "--settings", JSON.stringify(settings)] };
  }
  // On a Mac everything is open to read and the private places are closed. On Linux it starts closed, because Codex can't reopen a folder inside a closed one there.
  const open = LINUX ? { ":minimal": "read", ...Object.fromEntries(there([...SYSTEM, ...programOf(process.env.TOKENHERO_CODEX || "codex")]).map((p) => [p, "read"])) } : { ":root": "read", ...Object.fromEntries(CLOSED.map((p) => [p, "deny"])) };
  const files = { ...open, ...Object.fromEntries([...tools(), ...openSettings()].map((t) => [t, "read"])), ":workspace_roots": { ".": "write", ".git": "read" }, [tmp]: "write" };
  return { env: { ...planEnv(), ...own }, args: [...args, "-c", 'approval_policy="never"', "-c", 'web_search="disabled"', "-c", 'default_permissions="tokenhero"', "-c", `permissions.tokenhero=${toml({ filesystem: files, network: { enabled: false } })}`] };
}

/**
 * macOS sandbox rules for a project's own commands. A hard link is a second name for the same file, and these rules go by names, so no
 * hard links are made in there at all, and no quick copies (clones), which can take a whole folder along with a closed one inside it. Git copies instead, and so do most package tools. The shape follows Anthropic's sandbox-runtime (Apache-2.0), see CREDITS.md. */
export function rules({ read, data = [], write, readonly = [], port, closed = CLOSED }) {
  const q = (p) => JSON.stringify(p), sub = (l) => l.map((p) => `(subpath ${q(p)})`).join(" ");
  const parents = new Set(); for (const p of [...read, ...data, ...write]) for (let d = dirname(p); d !== "/"; d = dirname(d)) parents.add(d);
  return `(version 1)
(allow default)
(deny appleevent-send file-mount file-search ipc-posix-shm* ipc-sysv* job-creation lsopen mach-lookup mach-priv-task-port mach-task-name network* process-info-setcontrol signal system-socket)
(allow ipc-posix-shm-read* (ipc-posix-name "apple.shm.notification_center"))
(deny process-info* (target others))
(allow process-info* (target same-sandbox))
(deny sysctl-read (sysctl-name-prefix "kern.proc"))
(deny file-ioctl (regex #"^/dev/bpf"))
(allow signal (target same-sandbox))
(allow mach-priv-task-port (target same-sandbox))
(allow mach-lookup (global-name "com.apple.logd") (global-name "com.apple.system.logger") (global-name "com.apple.system.notification_center") (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.opendirectoryd.membership") (global-name "com.apple.bsd.dirhelper") (global-name "com.apple.FontObjectsServer") (global-name "com.apple.fonts"))
${port ? `(allow network-outbound (remote ip "localhost:${port}"))\n(allow mach-lookup (global-name "com.apple.trustd.agent"))` : ""}
(deny file-read* file-map-executable process-exec* ${sub(closed)})
${parents.size ? `(allow file-read-metadata ${[...parents].map((p) => `(literal ${q(p)})`).join(" ")})` : ""}
${read.length + write.length ? `(allow file-read* file-map-executable process-exec* ${sub([...read, ...write])})` : ""}
${data.length ? `(allow file-read* ${sub(data)})` : ""}
(deny file-write*)
(allow file-write* ${sub(write)} (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (regex #"^/dev/fd/"))
(deny file-read* file-write* (literal "/dev/tty") (regex #"^/dev/(ttys|pty|ptmx)"))
${readonly.length ? `(deny file-write* ${sub(readonly)})` : ""}
(deny file-write-unlink ${write.map((p) => `(literal ${q(p)})`).join(" ")})
(deny file-link file-clone)
`;
}

// Linux: the sandbox starts empty, and only this is put in. Nothing in it is the donor's own, and none of it can be changed.
const SYSTEM = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/opt", "/nix/store", "/etc/alternatives", "/etc/ssl", "/etc/pki", "/etc/ca-certificates", "/etc/ld.so.cache", "/etc/ld.so.conf", "/etc/ld.so.conf.d", "/etc/passwd", "/etc/group", "/etc/nsswitch.conf", "/etc/hosts", "/etc/localtime", "/etc/mime.types", "/etc/fonts", "/etc/java"];
export const INSIDE = "/run/tokenhero"; // where the way out of a setup is found inside
/** Bubblewrap's arguments, for a project's own commands. No network, no other programs in sight, and it ends when the command does. */
export function boxArgs({ read, write, readonly = [], door }) {
  const [tmp] = write.slice(-1);
  return ["--unshare-user", "--unshare-all", "--disable-userns", "--die-with-parent", "--new-session", "--cap-drop", "ALL",
    ...SYSTEM.flatMap((p) => ["--ro-bind-try", p, p]), "--proc", "/proc", "--dev", "/dev",
    ...(tmp ? ["--bind", tmp, "/tmp"] : ["--tmpfs", "/tmp"]),
    ...read.flatMap((p) => ["--ro-bind-try", p, p]), ...write.flatMap((p) => ["--bind", p, p]), ...readonly.flatMap((p) => ["--ro-bind-try", p, p]),
    ...(door ? ["--ro-bind", door, INSIDE] : []), "--remount-ro", "/"];
}

/** Wraps a project's own setup or test command. Tests get no network at all. */
export function guardCommand(command, dir, { download = false } = {}) {
  const no = sandboxProblem(); if (no) throw new Error(no);
  const repo = realpathSync(dir), side = join(dirname(repo), "sandbox"), home = join(side, "home"), tmp = join(side, "tmp");
  for (const d of [home, tmp]) mkdirSync(d, { recursive: true });
  const rustup = join(homedir(), ".rustup");
  const env = { ...cleanEnv(), HOME: home, TMPDIR: tmp, CI: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1", ...(existsSync(rustup) ? { RUSTUP_HOME: rustup } : {}) };
  // The program that starts the sandbox already has the job's home folder as its own, so it is told here what is closed.
  const box = { command, repo, closed: CLOSED, stop: stopFile(), pid: process.pid, sites: download ? PACKAGE_SITES : [], read: tools(), data: openSettings(), write: [repo, home, tmp], readonly: [join(repo, ".git")] };
  return { bin: process.execPath, args: [fileURLToPath(new URL("boxed.mjs", import.meta.url)), JSON.stringify(box)], env };
}

/** Copies without following links. On a Mac it shares the space on disk until one of the two changes. */
export const copy = (from, to) => run("cp", [process.platform === "darwin" ? "-cRP" : "-RP", from, to], { timeout: 600_000 });
/**
 * Copies something a sandboxed program made to where only TokenHero can write. Links are copied as links, never followed.
 * The way there must be real folders too: a link in the middle could lead to the donor's own files.
 * A file that also has a name outside the job (a hard link) is not the job's own, so it is refused. `places` are the folders the job can write to, where all of its names should be.
 */
export function copyOut(root, rel, to, places = [root]) {
  const parts = rel.split("/").filter(Boolean);
  for (let n = 0; n <= parts.length; n++) {
    const p = join(root, ...parts.slice(0, n)), i = lstatSync(p);
    if (n < parts.length ? !i.isDirectory() : !(i.isDirectory() || i.isFile())) throw new Error("A folder of the project was replaced by something else, so TokenHero stopped.");
  }
  const from = join(root, ...parts);
  if (sharedOutside(from, places)) throw new Error("A file of the project is also a file somewhere else on this computer, so TokenHero stopped.");
  copy(from, to);
}
// Exact numbers: a Mac has files whose numbers are too long for an ordinary one.
function* linked(p, closed = (e) => { throw e; }) {
  let i, names = []; try { i = lstatSync(p, { bigint: true }); } catch (e) { closed(e); return; }
  if (i.isFile() && i.nlink > 1n) yield [`${i.dev}:${i.ino}`, Number(i.nlink)];
  if (i.isDirectory()) try { names = readdirSync(p); } catch (e) { closed(e); }
  for (const n of names) yield* linked(join(p, n), closed);
}
function sharedOutside(from, places) {
  const all = new Map(), here = new Map(), more = (m, id) => m.set(id, (m.get(id) ?? 0) + 1), missing = (m) => [...all].some(([id, n]) => m.get(id) < n);
  for (const [id, n] of linked(from)) { all.set(id, n); more(here, id); }
  if (!missing(here)) return false; // most often every name is right here
  const whole = new Map([...all.keys()].map((id) => [id, 0])); // a name is never counted twice, so this starts again. A folder in the job that can't be opened counts for nothing
  for (const dir of places) for (const [id] of linked(dir, () => {})) if (all.has(id)) more(whole, id);
  return missing(whole);
}
