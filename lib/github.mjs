// All GitHub access goes through the donor's own `gh` login. TokenHero never sees a token.
import { spawnSync } from "node:child_process";
import { delimiter, isAbsolute } from "node:path";
import { ME } from "./config.mjs";

export const SIGN_IN = `You are not signed in to GitHub yet. Run this first: ${ME} gh auth login --web`, NO_GH = "GitHub's command line tool is missing. Setting up from https://tokenhero.org/start adds it.";

/** Only whole paths. With "./bin" or an empty entry, a file in the project could pose as git. */
export const safePath = () => (process.env.PATH ?? "").split(delimiter).filter((p) => isAbsolute(p)).join(delimiter) || "/usr/bin:/bin";

export function run(cmd, args, { input = "", cwd, env, timeout = 120_000, ok = [0], alone = false } = {}) {
  // A second Ctrl+C reaches every program of this terminal. It must not break off the message that takes a job or hands it back, so those go out from a group of their own.
  const r = spawnSync(cmd, args, { detached: alone && process.platform !== "win32", input, cwd, env: env ?? { ...process.env, PATH: safePath() }, timeout, encoding: "utf8", maxBuffer: 64 << 20 });
  if (cmd === "gh" && r.error?.code === "ENOENT") throw new Error(NO_GH);
  if (cmd === "gh" && r.status === 4 && !ok.includes(4)) throw new Error(SIGN_IN); // how gh says that nobody is signed in
  if (r.error) throw new Error(`${cmd}: ${r.error.message}`);
  if (!ok.includes(r.status)) throw new Error(`${cmd} ${args.slice(0, 3).join(" ")} failed (${r.status ?? r.signal}): ${(r.stderr || r.stdout).trim().slice(0, 600)}`);
  return { out: r.stdout, err: r.stderr, status: r.status };
}

export function api(path, { method = "GET", body, all = false, alone } = {}) {
  const args = ["api", path, "-X", method, "-H", "Accept: application/vnd.github+json"];
  if (all) args.push("--paginate", "--slurp");
  if (body) args.push("--input", "-");
  const { out } = run("gh", args, { input: body ? JSON.stringify(body) : "", alone });
  const data = out.trim() ? JSON.parse(out) : null;
  return all ? data.flat() : data;
}
/** Like api(), but a missing thing is null. Any other failure still throws. */
export function find(path) {
  try { return api(path); } catch (e) { if (/HTTP 404/.test(e.message)) return null; throw e; }
}
export const me = () => { const u = api("user"); return { login: u.login, id: u.id }; };
export const jobIssue = (repo, id) => api(`repos/${repo}/issues/${id}`);
export const jobComments = (repo, id) => api(`repos/${repo}/issues/${id}/comments?per_page=100`, { all: true });
export const jobIssues = (repo, state = "all") => api(`repos/${repo}/issues?labels=request&state=${state}&per_page=100`, { all: true }).filter((i) => !i.pull_request);
export const comment = (repo, id, body, alone) => api(`repos/${repo}/issues/${id}/comments`, { method: "POST", body: { body }, alone });
export function fileAt(repo, path, ref) {
  const f = find(`repos/${repo}/contents/${path}${ref ? `?ref=${ref}` : ""}`);
  return f?.content ? Buffer.from(f.content, "base64").toString("utf8") : null;
}
