// The one place that decides what a job may reach on the donor's computer. SAFETY.md explains it in plain words.
//
// Two kinds of programs run during a job, and neither is ours: the donor's agent, and the project's own setup and tests.
// Both can read and change the job's folder. The rest of the home folder is closed to them, and so is the network.
// The one exception: a project's setup may download from the package sites below.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run, safePath } from "./github.mjs";

export const PACKAGE_SITES = ["pypi.org", "files.pythonhosted.org", "registry.npmjs.org", "registry.yarnpkg.com", "proxy.golang.org", "sum.golang.org", "index.crates.io", "static.crates.io", "rubygems.org", "index.rubygems.org", "repo.maven.apache.org", "repo1.maven.org"];

// Compilers and package tools people keep in their home folder. They can be read, never changed. SAFETY.md tells donors so.
const TOOLS = [".nvm/versions", ".local/bin", ".local/share/uv/python", ".local/share/uv/tools", ".local/share/mise/installs", ".local/share/fnm", ".volta/bin", ".volta/tools", ".pyenv/versions", ".pyenv/shims", ".rbenv/versions", ".rbenv/shims", ".cargo/bin", ".rustup/toolchains", ".bun/bin", ".deno/bin", ".sdkman/candidates", "go/bin"];
const tools = () => TOOLS.map((t) => join(homedir(), t)).filter(existsSync).map((p) => realpathSync(p));
const SHARED = ["/private/tmp", "/private/var/tmp", "/private/var/folders", "/opt/homebrew/var", "/usr/local/var"]; // other programs leave their files here
const CLOSED = ["/Users", "/Volumes", ...SHARED];

/** Only what programs need to run. A token someone keeps in their environment is left out because it is not on this list. */
const KEEP = /^(PATH|USER|LOGNAME|SHELL|LANG|LC_\w+|TZ|TERM|TMPDIR|SSL_CERT_FILE|SSL_CERT_DIR|JAVA_HOME|DEVELOPER_DIR|SDKROOT)$/;
const cleanEnv = (...extra) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => KEEP.test(k) || extra.includes(k))), PATH: safePath() });
/** For the donor's agent: its login, and no API key. A key would cost money instead of using the plan. */
export const planEnv = () => cleanEnv("HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME");
const toml = (o) => `{${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}=${typeof v === "object" ? toml(v) : JSON.stringify(v)}`).join(",")}}`;

let works = null;
/** Without the sandbox nothing runs. It has only been built and tested on a Mac. */
export function sandboxProblem() {
  if (process.platform !== "darwin") return "TokenHero needs a Mac for now. Its sandbox has not been built for this system yet, and it does not run without one.";
  works ??= spawnSync("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)", "/usr/bin/true"]).status === 0;
  return works ? null : "macOS's sandbox can't start here, and TokenHero does not run without it. If an agent started this in its own sandbox, run it from Terminal instead.";
}

/** The agents bring their own sandbox. This turns it on, closes it further, and takes away the way out of it. */
export function guardAgent({ agent, args, repo, tmp }) {
  const own = { TMPDIR: tmp, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  if (agent === "claude") {
    const settings = {
      permissions: { allow: ["Bash", "Read", "Edit", "Write", "Glob", "Grep"], blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true },
      sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: true, filesystem: { denyRead: [...SHARED, join(homedir(), ".gitconfig"), join(homedir(), ".config/git")], allowRead: [...tools(), repo, tmp], allowWrite: [tmp], denyWrite: [join(repo, ".git")] }, network: { allowedDomains: [], strictAllowlist: true } },
    };
    return { env: { ...planEnv(), ...own, CLAUDE_CODE_TMPDIR: tmp }, args: [...args, "--permission-mode", "dontAsk", "--tools", "Bash,Read,Edit,Write,Glob,Grep", "--settings", JSON.stringify(settings)] };
  }
  const files = { ":root": "read", ...Object.fromEntries(CLOSED.map((p) => [p, "deny"])), ...Object.fromEntries(tools().map((t) => [t, "read"])), ":workspace_roots": { ".": "write", ".git": "read" }, [tmp]: "write" };
  return { env: { ...planEnv(), ...own }, args: [...args, "-c", 'approval_policy="never"', "-c", 'web_search="disabled"', "-c", 'default_permissions="tokenhero"', "-c", `permissions.tokenhero=${toml({ filesystem: files, network: { enabled: false } })}`] };
}

/** macOS sandbox rules for a project's own commands. The shape follows Anthropic's sandbox-runtime (Apache-2.0), see CREDITS.md. */
export function rules({ read, write, readonly = [], port }) {
  const q = (p) => JSON.stringify(p), sub = (l) => l.map((p) => `(subpath ${q(p)})`).join(" ");
  const parents = new Set(); for (const p of [...read, ...write]) for (let d = dirname(p); d !== "/"; d = dirname(d)) parents.add(d);
  return `(version 1)
(allow default)
(deny appleevent-send file-mount job-creation lsopen mach-lookup mach-priv-task-port mach-task-name network* process-info-setcontrol signal system-socket)
(deny process-info* (target others))
(allow process-info* (target same-sandbox))
(deny sysctl-read (sysctl-name-prefix "kern.proc"))
(deny file-ioctl (regex #"^/dev/bpf"))
(allow signal (target same-sandbox))
(allow mach-priv-task-port (target same-sandbox))
(allow mach-lookup (global-name "com.apple.logd") (global-name "com.apple.system.logger") (global-name "com.apple.system.notification_center") (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.opendirectoryd.membership") (global-name "com.apple.bsd.dirhelper") (global-name "com.apple.FontObjectsServer") (global-name "com.apple.fonts"))
${port ? `(allow network-outbound (remote ip "localhost:${port}"))\n(allow mach-lookup (global-name "com.apple.trustd.agent"))` : ""}
(deny file-read* ${sub(CLOSED)})
(allow file-read-metadata ${[...parents].map((p) => `(literal ${q(p)})`).join(" ")})
(allow file-read* ${sub([...read, ...write])})
(deny file-write*)
(allow file-write* ${sub(write)} (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (regex #"^/dev/fd/"))
(deny file-read* file-write* (literal "/dev/tty") (regex #"^/dev/(ttys|pty|ptmx)"))
${readonly.length ? `(deny file-write* ${sub(readonly)})` : ""}
(deny file-write-unlink ${write.map((p) => `(literal ${q(p)})`).join(" ")})
`;
}

/** Wraps a project's own setup or test command. Tests get no network at all. */
export function guardCommand(command, dir, { download = false } = {}) {
  const no = sandboxProblem(); if (no) throw new Error(no);
  const repo = realpathSync(dir), side = join(dirname(repo), "sandbox"), home = join(side, "home"), tmp = join(side, "tmp");
  for (const d of [home, tmp]) mkdirSync(d, { recursive: true });
  const rustup = join(homedir(), ".rustup");
  const env = { ...cleanEnv(), HOME: home, TMPDIR: tmp, CI: "1", ...(existsSync(rustup) ? { RUSTUP_HOME: rustup } : {}) };
  const box = { command, repo, sites: download ? PACKAGE_SITES : [], read: tools(), write: [repo, home, tmp], readonly: [join(repo, ".git")] };
  return { bin: process.execPath, args: [fileURLToPath(new URL("boxed.mjs", import.meta.url)), JSON.stringify(box)], env };
}

/**
 * Copies something a sandboxed program made to where only TokenHero can write. Links are copied as links, never followed.
 * The way there must be real folders too: a link in the middle could lead to the donor's own files.
 */
export function copyOut(root, rel, to) {
  const parts = rel.split("/").filter(Boolean);
  for (let n = 0; n <= parts.length; n++) {
    const p = join(root, ...parts.slice(0, n)), i = lstatSync(p);
    if (n < parts.length ? !i.isDirectory() : !(i.isDirectory() || i.isFile())) throw new Error("A folder of the project was replaced by something else, so TokenHero stopped.");
  }
  run("/bin/cp", ["-cRP", join(root, ...parts), to], { timeout: 600_000 });
}
