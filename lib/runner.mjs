// One donor's side: take a job, do it, prove it, hand it on.
import { donorActive } from "./active.mjs";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VERSION, home } from "./config.mjs";
import { api, comment, fileAt, find, jobComments, jobIssue, jobIssues, me, run } from "./github.mjs";
import { fold } from "./state.mjs";
import { MARK, consent, openAgentPRs, outOfBounds } from "./project.mjs";
import { changed, clone, git, proofLine, prove, remote, saveJob, setup, testMatcher } from "./work.mjs";
import { calm, runAgent } from "./agents.mjs";
import { gitState, nestedRepo } from "./protect.mjs";
import { compose, about, agentName } from "./say.mjs";

const LEASE_HOURS = 3;
const WORKER = readFileSync(new URL("../skill/worker.md", import.meta.url), "utf8");
export const say = (ctx, id, event) => comment(ctx.cfg.jobs_repo, id, compose(event));
export const loadJob = (ctx, id) => fold(jobIssue(ctx.cfg.jobs_repo, id), jobComments(ctx.cfg.jobs_repo, id), Date.now(), ctx.rules);
export const loadProject = (ctx, repo) => { const t = fileAt(ctx.cfg.jobs_repo, `projects/${repo.replace("/", "__")}.json`); return t ? JSON.parse(t) : null; };

export function context(cfg, print = console.log) {
  const rules = fileAt(cfg.jobs_repo, "tokenhero.json");
  return { cfg, login: me(), rules: { checksNeeded: rules ? JSON.parse(rules).checks_needed : 2 }, print, runId: randomBytes(4).toString("hex") };
}
function remember(entry) { mkdirSync(home(), { recursive: true }); appendFileSync(join(home(), "history.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n"); }

/** Jobs this donor could do now, checks first, then the job that has waited longest. */
export function available(ctx, { only } = {}) {
  const jobs = jobIssues(ctx.cfg.jobs_repo, "open").filter((i) => !only || i.number === only)
    .map((i) => fold(i, i.comments ? jobComments(ctx.cfg.jobs_repo, i.number) : [], Date.now(), ctx.rules));
  const { agent, model } = ctx.cfg, out = [];
  // What this donor handed back in the last days is for someone else, unless they name the job. Otherwise it would come back every hour.
  const tried = (s, kind) => !only && s.timeline.slice(s.timeline.findLastIndex((e) => ["submitted", "retry"].includes(e.type)) + 1).some((e) => e.type === "released-claim" && e.kind === kind && ![quiet.active, quiet.short].includes(e.reason) && e.by === ctx.login && Date.now() - Date.parse(e.at) < 3 * 86_400_000);
  for (const role of ctx.cfg.roles) for (const s of jobs.sort((a, b) => a.id - b.id)) {
    if (role === "build" && s.phase === "open" && s.request.repo && !tried(s, "build")) out.push({ role, s });
    if (role === "check" && s.phase === "checking" && s.checks.length + s.checking.length < s.checks_needed && !tried(s, "check")) {
      const same = s.practice ? [...s.checks, ...s.checking].some((x) => x.agent === agent && x.model === (model ?? x.model)) : s.build.by === ctx.login || [...s.checks, ...s.checking].some((x) => x.by === ctx.login);
      if (!same) out.push({ role, s });
    }
  }
  return out;
}

function claim(ctx, s, kind) {
  const e = { type: "claim", kind, run: ctx.runId, hours: LEASE_HOURS, agent: ctx.cfg.agent, model: ctx.cfg.model, v: VERSION };
  ctx.claimedAt = Date.now(); say(ctx, s.id, e);
  const now = loadJob(ctx, s.id); // someone may have been a second faster; the earliest claim counts
  return kind === "build" ? now.lease?.run === ctx.runId : now.checking.some((x) => x.run === ctx.runId);
}

const where = (ctx, s) => { const jobDir = join(home(), "jobs", `${s.id}-${ctx.runId}`); return { jobDir, dir: join(jobDir, "repo") }; };
const agentJob = (ctx, kind, s, extra, w, budget) => {
  const job = { kind, id: s.id, request: s.request, lessons: s.lessons.map((l) => l.text), ...extra };
  saveJob(w.jobDir, job);
  // The claim lasts three hours, and the tests after the agent can take 30 minutes. Setup may have used up the time before the reset, too.
  const until = Math.min(Date.now() + ctx.cfg.max_job_minutes * 60_000, budget.until ?? Infinity, ctx.claimedAt + LEASE_HOURS * 3_600_000 - 40 * 60_000);
  return runAgent({ agent: ctx.cfg.agent, model: ctx.cfg.model, kind, prompt: `${WORKER}\n## The job\n\n\`\`\`json\n${JSON.stringify(job, null, 2)}\n\`\`\`\n`, repoDir: w.dir, jobDir: w.jobDir, window: ctx.cfg.window, stopAt: budget.stopAt, until, busy: ctx.hourly ? ((from) => () => donorActive(ctx.cfg.agent, from))(Date.now()) : undefined });
};

/** Any failure after a claim hands the job back with the reason, so it is never stuck. */
async function holding(ctx, s, kind, fn) {
  const w = where(ctx, s), t0 = Date.now(), minutes = () => Math.round((Date.now() - t0) / 60_000);
  const back = (reason, lesson = "", failed = false) => { say(ctx, s.id, { type: "release", kind, run: ctx.runId, reason, lesson, failed }); remember({ id: s.id, kind, result: "handed back", reason }); ctx.print(`Handed back job ${s.id}: ${reason}`); return { done: false, reason }; };
  try { return await fn(w, back, minutes); }
  catch (e) { return { ...back(`The donor's computer had a problem: ${tidy(e.message)}`), broke: true }; }
  finally { for (const d of [w.dir, join(w.jobDir, "sandbox")]) rmSync(d, { recursive: true, force: true }); }
}
// A donor's folder names are nobody's business, and comments are public.
export const tidy = (t) => String(t).replaceAll(process.env.HOME || "\0", "~").replace(/\/(private\/)?(tmp|var\/folders)\/\S+/g, "a temporary folder").split("\n")[0].slice(0, 300);

const quiet = { active: "The donor started using their agent, so TokenHero made room.", short: "It reached the part of the shorter allowance the donor keeps.", late: "Getting the project ready took too long, so the agent was not started.", reserve: "It reached the part of the plan the donor keeps.", time: "It ran out of time.", paid: "The plan ran out, and TokenHero stops there." };

export async function build(ctx, s, budget) {
  const project = loadProject(ctx, s.request.repo);
  if (!project) return { done: false, skipped: `${s.request.repo} is not on the project list.` };
  const rules = consent(s.request.repo, s.request.issue);
  if (!rules.ok) return { done: false, skipped: rules.why };
  if (openAgentPRs(s.request.repo) >= rules.maxOpen) return { done: false, skipped: `${s.request.repo} already has as many agent pull requests as it wants.` };
  if (!claim(ctx, s, "build")) return { done: false, skipped: "Someone else took it first." };
  ctx.print(`Working on job ${s.id}: ${s.title}`);
  return holding(ctx, s, "build", async (w, back, minutes) => {
    clone(s.request.repo, w.dir); git(w.dir, "checkout", "--quiet", rules.branch);
    const base = git(w.dir, "rev-parse", "HEAD"), before = gitState(w.dir); setup(project, w.dir);
    const r = await agentJob(ctx, "build", s, { issue: rules.issue, project: { repo: project.repo, about: project.about, test: project.test, test_paths: project.test_paths }, rules: { max_lines: rules.maxLines, forbidden: rules.forbidden, needs_tests: rules.needsTests }, base }, w, budget);
    ctx.usage = r.usage;
    if (gitState(w.dir) !== before || nestedRepo(w.dir)) return back("Something changed the repository's git settings, so TokenHero stopped.", "", true);
    if (!r.ok) return back(quiet[r.stopped] ?? `The agent stopped early: ${tidy(r.error)}`, "", r.stopped === "time");
    if (r.report.status !== "done") return back(r.report.plain, r.report.lesson, true);
    if (git(w.dir, "rev-parse", "HEAD") !== base) git(w.dir, "reset", "--soft", base); // if the agent committed, make it one commit
    git(w.dir, "add", "-A"); for (const k of project.keep ?? []) git(w.dir, "reset", "--quiet", "--", k);
    if (/^:\d+ 160000 /m.test(git(w.dir, "diff", "--cached", "--raw"))) return back("The agent added a repository inside the repository.", "Don't create a git repository inside the project.", true);
    if (!git(w.dir, "diff", "--cached", "--name-only")) return back("The agent finished without changing anything.", r.report.lesson, true);
    git(w.dir, "commit", "--quiet", "-m", r.report.title.replace(/\s+/g, " ").slice(0, 100), "-m", `${r.report.summary}\n\nFixes #${s.request.issue}`);
    const sha = git(w.dir, "rev-parse", "HEAD"), files = changed(w.dir, base, sha), lines = files.reduce((n, f) => n + f.added + f.removed, 0);
    const bad = outOfBounds(files, rules, testMatcher(project));
    if (bad.length) return back(bad.join(" "), bad.join(" "), true);
    const proof = prove(project, w.dir, base, sha);
    if (proof.after !== "passed" || (rules.needsTests && !proof.proven)) return back(proofLine(proof), `${proofLine(proof)} ${r.report.notes}`.trim(), true);
    const branch = `tokenhero/${s.id}-${ctx.runId}`;
    const repo = rules.own === ctx.login ? s.request.repo : api(`repos/${s.request.repo}/forks`, { method: "POST", body: { default_branch_only: true } }).full_name;
    if (repo !== s.request.repo) await until(() => find(`repos/${repo}`), 60);
    remote(w.dir, "push", "--quiet", `https://github.com/${repo}.git`, `${sha}:refs/heads/${branch}`);
    const e = { type: "submitted", run: ctx.runId, agent: ctx.cfg.agent, model: r.model, repo, branch, sha, base, title: r.report.title, summary: r.report.summary, plain: r.report.plain, notes: r.report.notes, proof: { ...proof, failure: undefined }, files: files.map((f) => f.path), lines, tokens: r.tokens, minutes: minutes() };
    say(ctx, s.id, e);
    if (loadJob(ctx, s.id).build?.run !== ctx.runId) { ctx.print(`Job ${s.id} took too long, so the build no longer counts.`); return { done: false, reason: "too late" }; }
    remember({ id: s.id, kind: "build", result: "built", tokens: r.tokens });
    ctx.print(`Built job ${s.id} with ${about(r.tokens)}. ${proofLine(proof)}`);
    return { done: true };
  });
}
async function until(fn, seconds) { for (let i = 0; i < seconds; i += 3) { if (fn()) return; await new Promise((r) => setTimeout(r, 3000)); } throw new Error("GitHub took too long to make the fork"); }

export async function check(ctx, s, budget) {
  const project = loadProject(ctx, s.request.repo);
  if (!project) return { done: false, skipped: `${s.request.repo} is not on the project list.` };
  const rules = consent(s.request.repo, s.request.issue);
  if (!rules.ok) return { done: false, skipped: rules.why };
  if (!claim(ctx, s, "check")) return { done: false, skipped: "Enough people are already checking it." };
  ctx.print(`Checking job ${s.id}: ${s.title}`);
  return holding(ctx, s, "check", async (w, back, minutes) => {
    const b = s.build;
    // A build that is gone can't be checked by anyone, so it goes back to be built again instead of waiting forever.
    if (find(`repos/${b.repo}/git/ref/heads/${b.branch}`)?.object.sha !== b.sha) { say(ctx, s.id, { type: "checked", run: ctx.runId, agent: ctx.cfg.agent, model: ctx.cfg.model, sha: b.sha, pass: false, plain: "The branch no longer holds the change that was submitted.", findings: [], tokens: 0, minutes: 0 }); return { done: true, pass: false }; }
    clone(s.request.repo, w.dir); remote(w.dir, "fetch", "--quiet", `https://github.com/${b.repo}.git`, `refs/heads/${b.branch}`);
    if (git(w.dir, "rev-parse", "FETCH_HEAD") !== b.sha) return back("The branch no longer holds the change that was submitted.");
    // The base has to be a commit the project really has, or the comparison would hide something.
    git(w.dir, "merge-base", "--is-ancestor", b.base, "origin/HEAD"); git(w.dir, "merge-base", "--is-ancestor", b.base, b.sha);
    git(w.dir, "checkout", "--quiet", "--detach", b.sha); const before = gitState(w.dir); setup(project, w.dir);
    const proof = prove(project, w.dir, b.base, b.sha);
    const r = await agentJob(ctx, "check", s, { project: { repo: project.repo, about: project.about, test: project.test, test_paths: project.test_paths }, base: b.base, head: b.sha, claimed: { title: b.title, summary: b.summary, notes: b.notes }, proof }, w, budget);
    ctx.usage = r.usage;
    if (gitState(w.dir) !== before || nestedRepo(w.dir)) return back("Something changed the repository's git settings, so TokenHero stopped.", "", true);
    if (!r.ok) return back(quiet[r.stopped] ?? `The agent stopped early: ${tidy(r.error)}`);
    // The project's rules are measured again here. What the builder's computer said about them is not enough.
    const bad = outOfBounds(changed(w.dir, b.base, b.sha), rules, testMatcher(project));
    const pass = r.report.pass && proof.after === "passed" && (proof.proven || !rules.needsTests) && !bad.length;
    const e = { type: "checked", run: ctx.runId, agent: ctx.cfg.agent, model: r.model, sha: b.sha, pass, plain: r.report.plain, findings: [...bad, ...r.report.findings].slice(0, 8), proof: { ...proof, failure: undefined }, tokens: r.tokens, minutes: minutes() };
    say(ctx, s.id, e);
    if (!loadJob(ctx, s.id).timeline.some((x) => x.type === "checked" && x.run === ctx.runId)) { ctx.print(`Job ${s.id} took too long, so the check no longer counts.`); return { done: false, reason: "too late" }; }
    remember({ id: s.id, kind: "check", result: pass ? "passed" : "failed", tokens: r.tokens });
    ctx.print(`Check ${pass ? "passed" : "failed"} for job ${s.id}. ${r.report.plain}`);
    return { done: true, pass };
  });
}

export function prText(ctx, s, rules) {
  const b = s.build, who = s.practice ? "" : " by other people";
  return `${b.summary}

Fixes #${s.request.issue}

**Who asked for this:** ${calm(s.request.who) || "@" + s.asked_by}
${b.notes ? `\n**Worth a close look:** ${b.notes}\n` : ""}
**What was tested:** ${proofLine(b.proof)} \`${b.proof.command}\` was run on a clean copy. ${s.checks.length} other agents${who} then tried to prove the change wrong and did not find a reason to stop it.

**AI disclosure:** this change was written by ${agentName(b)} and checked by ${s.checks.map(agentName).join(" and ")}, using usage their owner${s.practice ? "" : "s"} would have lost. ${ctx.cfg.send === "ask" ? `@${ctx.login} approved sending it.` : "No person read it before it was sent."} Close it freely if it doesn't help.

Everything that happened on this job: ${s.url}

${MARK} type=pr provider=${b.agent === "claude" ? "anthropic" : "openai"} model=${b.model} runner=tokenhero-${VERSION} from=${ctx.login}`;
}

/** Opens the pull request. Only for the builder, only when every check passed, and only if the project still agrees. */
export function send(ctx, id, { preview = false } = {}) {
  const s = loadJob(ctx, id);
  if (s.phase !== "ready") throw new Error(`Job ${id} is ${s.phase}, not ready to send.`);
  if (s.build.by !== ctx.login) throw new Error(`Job ${id} was built by ${s.build.by}, and only they can send it.`);
  const rules = consent(s.request.repo, s.request.issue);
  if (!rules.ok) throw new Error(rules.why);
  if (openAgentPRs(s.request.repo) >= rules.maxOpen) throw new Error(`${s.request.repo} already has as many agent pull requests as it wants. Try again later.`);
  const head = find(`repos/${s.build.repo}/git/ref/heads/${s.build.branch}`);
  if (head?.object.sha !== s.build.sha) throw new Error("The branch changed after it was checked, so it can't be sent.");
  const body = prText(ctx, s, rules);
  if (preview) return { title: s.build.title, body, repo: s.request.repo, diff: run("gh", ["api", `repos/${s.build.repo}/compare/${s.build.base}...${s.build.sha}`, "-H", "Accept: application/vnd.github.diff"]).out };
  const pr = api(`repos/${s.request.repo}/pulls`, { method: "POST", body: { title: s.build.title, head: `${s.build.repo.split("/")[0]}:${s.build.branch}`, base: rules.branch, body, maintainer_can_modify: true } });
  say(ctx, id, { type: "sent", run: s.build.run, repo: s.request.repo, number: pr.number });
  remember({ id, kind: "send", result: "sent", url: pr.html_url });
  return { url: pr.html_url, number: pr.number };
}
export const waitingForMe = (ctx) => jobIssues(ctx.cfg.jobs_repo, "open").filter((i) => i.comments).map((i) => fold(i, jobComments(ctx.cfg.jobs_repo, i.number), Date.now(), ctx.rules)).filter((s) => s.phase === "ready" && s.build.by === ctx.login);
export const history = () => { const f = join(home(), "history.jsonl"); return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []; };
