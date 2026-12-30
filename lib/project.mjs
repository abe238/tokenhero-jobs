// What a project allows. Its own AGENTS-CONTRIBUTING.md is the yes: no file, no contribution.
// Format: https://github.com/matipojo/agents-contributing/blob/main/SPEC.md (version 1, draft)
import { fileAt, find, api } from "./github.mjs";

const scalar = (v) => {
  v = v.replace(/\s+#.*$/, "").trim();
  if (/^\[.*\]$/.test(v)) return v.slice(1, -1).split(",").map((x) => scalar(x)).filter((x) => x !== "");
  if (/^(['"]).*\1$/.test(v)) return v.slice(1, -1);
  return v === "true" ? true : v === "false" ? false : /^\d+$/.test(v) ? Number(v) : v;
};
/** The small part of YAML the format uses: maps two levels deep, and lists. Anything else is an error, never a guess. */
export function parseConsent(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text ?? "");
  if (!m) throw new Error("AGENTS-CONTRIBUTING.md has no settings block at the top");
  const root = {}, stack = [{ indent: -1, node: root }];
  let last = null;
  for (const raw of m[1].split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length, line = raw.trim();
    if (line.startsWith("- ")) {
      if (!last) throw new Error(`can't read this line: ${line}`);
      if (!Array.isArray(last.node[last.key])) last.node[last.key] = [];
      last.node[last.key].push(scalar(line.slice(2)));
      continue;
    }
    const kv = /^([\w-]+):(?:\s+(.*))?$/.exec(line);
    if (!kv) throw new Error(`can't read this line: ${line}`);
    while (stack.at(-1).indent >= indent) stack.pop();
    const node = stack.at(-1).node;
    if (kv[2]) { node[kv[1]] = scalar(kv[2]); last = null; } else { node[kv[1]] = {}; stack.push({ indent, node: node[kv[1]] }); last = { node, key: kv[1] }; }
  }
  return root;
}

/** The rules for a code change in this project, or the reason there can't be one. */
export function rulesFrom(text) {
  if (!text) return { ok: false, why: "The project has no AGENTS-CONTRIBUTING.md, so it has not asked for agents' help." };
  let c;
  try { c = parseConsent(text); } catch (e) { return { ok: false, why: e.message }; }
  if (c.version !== 1) return { ok: false, why: `Its AGENTS-CONTRIBUTING.md uses version ${c.version}, which TokenHero does not know.` };
  const h = c.help_pr;
  if (h?.enabled !== true) return { ok: false, why: "The project does not accept pull requests from agents." };
  const label = /^label:(.+)$/.exec(h.scope ?? "")?.[1];
  if (!label) return { ok: false, why: "The project has not said which label marks work for agents." };
  const list = (v) => (Array.isArray(v) ? v : v && typeof v === "string" ? [v] : []);
  return {
    ok: true, label, needsTests: list(h.require).includes("tests"),
    maxLines: Number(h.max_diff_lines) || 300,
    maxOpen: h.limits?.max_open_agent_contributions ?? c.limits?.max_open_agent_contributions ?? 1,
    forbidden: [".github/", "AGENTS-CONTRIBUTING.md", ...list(c.forbidden_paths), ...list(h.forbidden_paths)],
  };
}

/** Reads the project's rules as they are right now, and checks that its maintainer marked the issue. */
export function consent(repo, issueNumber) {
  const info = find(`repos/${repo}`);
  if (!info) return { ok: false, why: `Can't find ${repo}.` };
  if (info.archived) return { ok: false, why: "The project is archived." };
  const rules = rulesFrom(fileAt(repo, "AGENTS-CONTRIBUTING.md"));
  if (!rules.ok) return rules;
  const issue = find(`repos/${repo}/issues/${issueNumber}`);
  if (!issue || issue.state !== "open") return { ok: false, why: "The issue in the project is closed or missing." };
  if (!issue.labels.some((l) => l.name === rules.label)) return { ok: false, why: `The project's maintainer has not put the "${rules.label}" label on the issue.` };
  return { ...rules, branch: info.default_branch, issue: { number: issue.number, title: issue.title, body: issue.body ?? "", url: issue.html_url }, canPush: info.permissions?.push === true };
}

/** How many agent pull requests are open in the project, counted by the line every one of them carries. */
export const MARK = "agents-contributing: v1";
export const openAgentPRs = (repo) => api(`repos/${repo}/pulls?state=open&per_page=100`, { all: true }).filter((p) => (p.body ?? "").includes(MARK)).length;

/** Problems with a change, in plain words. */
export function outOfBounds(files, rules, isTest) {
  const p = [];
  const lines = files.reduce((n, f) => n + f.added + f.removed, 0);
  if (!files.length) p.push("Nothing was changed.");
  if (lines > rules.maxLines) p.push(`The change is ${lines} lines. The project allows ${rules.maxLines}.`);
  for (const f of files) {
    const hit = rules.forbidden.find((x) => (x.endsWith("/") ? f.path.startsWith(x) : f.path === x || f.path.startsWith(x + "/")));
    if (hit) p.push(`It changes ${f.path}, and the project keeps ${hit} off limits.`);
  }
  if (rules.needsTests && files.length && !files.some((f) => isTest(f.path))) p.push("The project requires a test, and none was added or changed.");
  return p;
}
