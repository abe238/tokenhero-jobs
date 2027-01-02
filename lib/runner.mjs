// One donor's side: take a job, do it, prove it, hand it on.
import { donorActive } from "./active.mjs";
import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ME, VERSION, home } from "./config.mjs";
import { api, comment, fileAt, find, jobComments, jobIssue, jobIssues, me } from "./github.mjs";
import { fold, parseRequest, sameModel, teamRules } from "./state.mjs";
import { MARK, consent, openAgentPRs } from "./project.mjs";
import { libraryNote, listsLibraries, notices, outOfBounds, sensitive } from "./policy.mjs";
import { CHANGE, changed, clone, collect, diffText, git, place, proofLine, prove, remote, saveJob, setup, testMatcher } from "./work.mjs";
import { runAgent } from "./agents.mjs";
import { stoppedFirst, goOn, stopping } from "./stop.mjs";
import { calm } from "./text.mjs";
import { TERMS, accepted, NOT_ACCEPTED, projectAccepted } from "./terms.mjs";
import { compose, about, agentName } from "./say.mjs";

const LEASE_HOURS = 3;
const WORKER = readFileSync(new URL("../skill/worker.md", import.meta.url), "utf8");
export const say = (ctx, id, event) => comment(ctx.cfg.jobs_repo, id, compose(event), ["claim", "release", "sent"].includes(event.type));
export const loadJob = (ctx, id) => fold(jobIssue(ctx.cfg.jobs_repo, id), jobComments(ctx.cfg.jobs_repo, id), Date.now(), ctx.rules);
/** What the team wrote about a project: how to set it up and test it. */
export function loadProject(ctx, repo) {
  const t = fileAt(ctx.cfg.jobs_repo, `projects/${repo.replace("/", "__")}.json`); if (!t) return null;
  const p = JSON.parse(t), inside = (k) => typeof k === "string" && /^[\w.@-]+(\/[\w.@-]+)*$/.test(k) && !k.split("/").some((x) => x === ".." || x === "." || /^\.git$/i.test(x));
  if (p.repo !== repo || !(p.keep ?? []).every(inside)) throw new Error(`The project file for ${repo} has a mistake in it.`);
  return p;
}

const older = (a, b) => { const n = (v) => v.split(".").map((x) => parseInt(x, 10) || 0), [x, y] = [n(a), n(b)]; for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0); return false; };
export function context(cfg, print = console.log) {
  const rules = teamRules(fileAt(cfg.jobs_repo, "tokenhero.json"), fileAt(cfg.jobs_repo, "donors.json")), { login, id } = me(), d = rules.donors.get(id);
  if (older(VERSION, rules.minVersion)) throw new Error(`This copy of TokenHero (${VERSION}) is too old to take part. ${process.platform === "win32" ? "How to update it: https://tokenhero.org/start" : `To update it, and keep your settings: curl -fsSL https://tokenhero.org/install.sh | sh && ${ME} setup`}`);
  return { cfg, login, id, listed: Boolean(d && d.until > Date.now()), rules, print, runId: randomBytes(4).toString("hex") };
}
export const NOT_LISTED = "Jobs aren't open to everyone yet, so there is none for you to take for now. You can read them all at https://jobs.tokenhero.org.";
function remember(entry) { mkdirSync(home(), { recursive: true }); appendFileSync(join(home(), "history.jsonl"), JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n"); }

/** Every approved job. What a stranger put in one of them can't stop the others from being read. */
function jobs(ctx) {
  return jobIssues(ctx.cfg.jobs_repo, "open").filter((i) => i.comments && (i.labels ?? []).some((l) => (l.name ?? l) === "approved")).flatMap((i) => {
    try { return [fold(i, jobComments(ctx.cfg.jobs_repo, i.number), Date.now(), ctx.rules)]; } catch (e) { ctx.print(`Job ${i.number} can't be read, so it is left out: ${tidy(e.message)}`); return []; }
  }).sort((a, b) => a.id - b.id);
}
/** A practice job needs two checks by different AIs or models. Someone with Claude alone, who chose no model, gets one that hasn't checked it yet. */
const freshModel = (taken, { agent, model }) => (agent === "claude" && !model ? ["sonnet", "opus"].find((m) => !taken.some((x) => x.agent === "claude" && String(x.model ?? "sonnet").includes(m))) : undefined);
/** Jobs this donor could do now, checks first, then the job that has waited longest. */
export function available(ctx, { only } = {}) {
  if (!ctx.listed) return [];
  if (!accepted(ctx)) throw new Error(NOT_ACCEPTED);
  const all = jobs(ctx), { agent, model } = ctx.cfg, out = [];
  const held = all.find((s) => s.id !== only && !s.practice && [s.lease, ...s.checking].some((x) => x?.by === ctx.login));
  ctx.note = held ? `You hold job ${held.id} already, and each donor holds one at a time. It is free again when that one ends, at most ${LEASE_HOURS} hours after it started.` : null; if (held) { ctx.print(ctx.note); return []; }
  // What this donor handed back in the last days is for someone else, unless they name the job. Otherwise it would come back every hour.
  const tried = (s, kind) => !only && s.timeline.slice(s.timeline.findLastIndex((e) => ["submitted", "retry"].includes(e.type)) + 1).some((e) => e.type === "released-claim" && e.kind === kind && e.reason !== PAUSED && e.by === ctx.login && Date.now() - Date.parse(e.at) < 3 * 86_400_000);
  const trusted = ctx.rules.donors.get(ctx.id)?.trusted;
  for (const role of ctx.cfg.roles) for (const s of all.filter((s) => !only || s.id === only)) {
    if (role === "build" && s.phase === "open" && s.request.repo && !tried(s, "build")) out.push({ role, s });
    const taken = [...s.checks, ...s.checking];
    if (role === "check" && s.phase === "checking" && taken.length < s.checks_needed && !tried(s, "check") && (trusted || taken.length < s.checks_needed - 1 || taken.some((x) => x.trusted))) {
      const pick = s.practice ? freshModel(taken, ctx.cfg) : undefined;
      const same = pick ? false : s.practice ? taken.some((x) => (agent !== "claude" && !model ? x.agent === agent : sameModel(x, { agent, model }))) : s.build.by === ctx.login || taken.some((x) => x.by === ctx.login);
      if (!same) out.push({ role, s, model: pick });
    }
  }
  return out;
}

function claim(ctx, s, kind) {
  const e = { type: "claim", kind, run: ctx.runId, hours: LEASE_HOURS, agent: ctx.cfg.agent, model: ctx.cfg.model, v: VERSION, ...(ctx.rules.terms ? { terms: ctx.rules.terms } : {}) };
  ctx.claimedAt = Date.now(); say(ctx, s.id, e);
  let now; try { now = loadJob(ctx, s.id); } // someone may have been a second faster; the earliest claim counts
  catch (e) { try { say(ctx, s.id, { type: "release", kind, run: ctx.runId, reason: BROKE, failed: false }); } catch {} throw e; }
  return kind === "build" ? now.lease?.run === ctx.runId : now.checking.some((x) => x.run === ctx.runId);
}

const where = (ctx, s) => { const jobDir = join(home(), "jobs", `${s.id}-${ctx.runId}`); return { jobDir, dir: join(jobDir, "repo"), git: join(jobDir, "git") }; };
/** Leaves only the record of the job: what was asked and what the agent said. */
const tidyUp = (w) => { if (existsSync(w.jobDir)) for (const e of readdirSync(w.jobDir, { withFileTypes: true })) if (e.isDirectory() || e.name.startsWith("index")) rmSync(join(w.jobDir, e.name), { recursive: true, force: true }); };
const agentJob = (ctx, kind, s, extra, w, budget) => {
  const { digest, ...request } = s.request, job = { kind, id: s.id, request, lessons: s.lessons.map((l) => l.text), ...extra };
  saveJob(w.jobDir, job);
  // The claim lasts three hours, and the tests after the agent can take 30 minutes. Setup may have used up the time before the reset, too.
  const until = Math.min(Date.now() + ctx.cfg.max_job_minutes * 60_000, budget.until ?? Infinity, ctx.claimedAt + LEASE_HOURS * 3_600_000 - 40 * 60_000);
  return runAgent({ agent: ctx.cfg.agent, model: ctx.cfg.model, kind, prompt: `${WORKER}\n## The job\n\n\`\`\`json\n${JSON.stringify(job, null, 2).replace(/`/g, "\\u0060")}\n\`\`\`\n`, repoDir: w.dir, jobDir: w.jobDir, window: ctx.cfg.window, stopAt: budget.stopAt, picked: budget.picked, resetsAt: budget.resetsAt, until, busy: ctx.hourly ? ((from) => () => donorActive(ctx.cfg.agent, from))(Date.now()) : undefined });
};

/** Any failure after a claim hands the job back with the reason, so it is never stuck. */
async function holding(ctx, s, kind, fn) {
  const w = where(ctx, s), t0 = Date.now(), minutes = () => Math.round((Date.now() - t0) / 60_000);
  const back = async (reason, lesson = "", failed = false, open = reason) => {
    await new Promise((r) => setTimeout(r, 20)); // a Ctrl+C that came while a command ran is only heard now
    if (stopping()) [reason, lesson, failed, open] = [quiet.asked, "", false, PAUSED]; // what it broke off is nobody's failure
    say(ctx, s.id, { type: "release", kind, run: ctx.runId, reason: open, lesson, failed }); remember({ id: s.id, kind, result: "handed back", reason }); ctx.print(`Handed back job ${s.id}: ${reason}`); return { done: false, reason }; };
  try { return await fn(w, back, minutes); }
  catch (e) { return { ...await back(`This computer had a problem: ${tidy(e.message)}`, "", false, BROKE), broke: !stopping() }; }
  finally { tidyUp(w); }
}
// A donor's folder names are nobody's business, and comments are public.
export const tidy = (t) => String(t).replaceAll(homedir(), "~").replaceAll(process.env.HOME || "\0", "~").replace(/\/(Users|home)\/[^/\s]+/g, "~").replace(/\/(private\/)?(tmp|var\/folders)\/\S+/g, "a temporary folder").split("\n")[0].slice(0, 300);

// What happened on the donor's computer, and how they use their plan, is told to them alone. The job's page gets one of these.
const PAUSED = "TokenHero paused on the donor's computer, so the job is free again.", BROKE = "TokenHero could not finish on the donor's computer, so the job is free again.";
const early = async (back, r) => ({ stopped: r.stopped, ...await back(quiet[r.stopped] ?? `The agent stopped early: ${tidy(r.error)}`, "", r.stopped === "time", ["time", "late"].includes(r.stopped) ? quiet[r.stopped] : quiet[r.stopped] ? PAUSED : BROKE) });
const quiet = { reset: "Your allowance reset during the job, and the new one is yours.", asked: "You stopped it.", picked: "It reached the amount you picked for this step, so what it had is not kept.", blind: "Your plan use could not be read for five minutes, so it stopped.", active: "The donor started using their agent, so TokenHero made room.", short: "It reached the part of the shorter allowance the donor keeps.", late: "Getting the project ready took too long, so the agent was not started.", reserve: "It reached the part of the plan the donor keeps.", time: "It ran out of time.", paid: "The plan ran out, and TokenHero stops there." };
const NEVER = "Without the maintainer's own yes for that exact file, TokenHero refuses any change to where libraries come from (such as .npmrc), build and install scripts, automatic checks, git and agent settings, links, binary files, new programs, and any line with hidden characters.";
const forAgent = (project) => ({ repo: project.repo, about: project.about, test: project.test, test_paths: project.test_paths });

/** Gets the branch as it is on GitHub into the real git folder, and measures it here. Nothing of the project runs for this. */
function fetchChange(w, s, rules, project) {
  const b = s.build;
  remote(w.git, "-c", "fetch.fsckObjects=true", "fetch", "--quiet", "--no-tags", `https://github.com/${b.repo}.git`, `+refs/heads/${b.branch}:${CHANGE}`);
  if (git(w.git, "rev-parse", CHANGE) !== b.sha) return { gone: true, bad: ["The branch no longer holds the change that was submitted."], files: [] };
  // Where the change starts comes from the project itself. A builder who names an older commit could hide part of it.
  const files = changed(w.git, b.base, b.sha), one = git(w.git, "merge-base", `refs/heads/${rules.branch}`, b.sha) === b.base && git(w.git, "rev-list", "--count", `${b.base}..${b.sha}`) === "1";
  return { files, bad: [...(one ? [] : ["The change is not one commit on top of the project's own code."]), ...outOfBounds(files, rules, testMatcher(project))] };
}

/** The change the checkers turned down last time, so the next agent can repair it instead of starting from nothing. It has to keep the same rules as any other. */
function lastTry(w, s, rules, project) {
  if (!s.build) return null;
  try { return fetchChange(w, s, rules, project).bad.length ? null : diffText(w.git, s.build.base, s.build.sha); } catch { return null; } // gone or unreadable: start over
  finally { git(w.git, "update-ref", "-d", CHANGE); }
}

export async function build(ctx, s, budget) {
  const project = loadProject(ctx, s.request.repo);
  if (!project) return { done: false, skipped: `${s.request.repo} is not on the project list.` };
  const rules = consent(s.request.repo, s.request.issue, s.request.digest);
  if (!rules.ok) return { done: false, skipped: rules.why };
  const unaccepted = projectAccepted(ctx.rules.terms, project); if (unaccepted) return { done: false, skipped: unaccepted };
  if (openAgentPRs(s.request.repo) >= rules.maxOpen) return { done: false, skipped: `${s.request.repo} already has as many agent pull requests as it wants.` };
  const first = await stoppedFirst(); if (first) return first;
  if (!claim(ctx, s, "build")) return { done: false, skipped: "Someone else took it first." };
  ctx.print(`Working on job ${s.id}: ${s.title}`);
  return holding(ctx, s, "build", async (w, back, minutes) => {
    clone(s.request.repo, w); const base = git(w.git, "rev-parse", `refs/heads/${rules.branch}`);
    const last = lastTry(w, s, rules, project); await goOn(); setup(project, w, base); await goOn(); place(w, project, base);
    if (last) { mkdirSync(join(w.jobDir, "agent-tmp"), { recursive: true }); writeFileSync(join(w.jobDir, "agent-tmp/previous.diff"), last); }
    const r = await agentJob(ctx, "build", s, { issue: rules.issue, previous_change: last ? "$TMPDIR/previous.diff" : null, project: forAgent(project), rules: { max_lines: rules.maxLines, forbidden: rules.forbidden, allowed_by_the_maintainer: rules.allowed, never: NEVER, needs_tests: rules.needsTests }, base }, w, budget);
    ctx.usage = r.usage;
    if (!r.ok) return early(back, r);
    if (r.report.status !== "done") return back(r.report.plain, r.report.lesson, true);
    const { sha, problem } = collect(w, project, base, `${r.report.title.replace(/\s+/g, " ").slice(0, 100)}\n\n${r.report.summary}\n\nFixes #${s.request.issue}`);
    if (problem) return back(problem, r.report.lesson || problem, true);
    const files = changed(w.git, base, sha), lines = files.reduce((n, f) => n + f.added + f.removed, 0), bad = outOfBounds(files, rules, testMatcher(project));
    if (bad.length) return back(bad.slice(0, 5).join(" "), bad.slice(0, 5).join(" "), true);
    const libraries = files.some((f) => listsLibraries(f.path)) ? r.report.libraries?.trim() : "";
    if (libraries === undefined || (!libraries && files.some((f) => listsLibraries(f.path)))) return back("The change touches the project's libraries and doesn't say why.", "Say in `libraries` why each new library is needed, or do it without one.", true);
    await goOn(); const proof = prove(project, w, base, sha); await goOn();
    if (proof.after !== "passed" || (rules.needsTests && !proof.proven)) return back(proofLine(proof), `${proofLine(proof)} ${tidy((proof.failure ?? "").replace(/\s+/g, " "))} ${r.report.notes}`.trim(), true);
    const branch = `tokenhero/${s.id}-${ctx.runId}`;
    const repo = rules.own === ctx.login ? s.request.repo : api(`repos/${s.request.repo}/forks`, { method: "POST", body: { default_branch_only: true } }).full_name;
    if (repo !== s.request.repo) await until(() => find(`repos/${repo}`), 60);
    await goOn(); remote(w.git, "push", "--quiet", `https://github.com/${repo}.git`, `${sha}:refs/heads/${branch}`);
    const e = { type: "submitted", run: ctx.runId, agent: ctx.cfg.agent, model: r.model, repo, branch, sha, base, title: r.report.title, summary: r.report.summary, plain: r.report.plain, notes: r.report.notes, libraries, proof: { ...proof, failure: undefined }, files: files.map((f) => f.path), lines, tokens: r.tokens, minutes: minutes() };
    await goOn(); say(ctx, s.id, e);
    if (loadJob(ctx, s.id).build?.run !== ctx.runId) { ctx.print(`Job ${s.id} took too long, so the build no longer counts.`); return { done: false, reason: "too late" }; }
    remember({ id: s.id, kind: "build", result: "built", tokens: r.tokens });
    ctx.print(`Built job ${s.id} with ${about(r.tokens)}. ${proofLine(proof)}`);
    return { done: true };
  });
}
async function until(fn, seconds) { for (let i = 0; i < seconds; i += 3) { await goOn(); if (fn()) return; await new Promise((r) => setTimeout(r, 3000)); } throw new Error("GitHub took too long to make the fork"); }

export async function check(ctx, s, budget) {
  const project = loadProject(ctx, s.request.repo);
  if (!project) return { done: false, skipped: `${s.request.repo} is not on the project list.` };
  const rules = consent(s.request.repo, s.request.issue, s.request.digest);
  if (!rules.ok) return { done: false, skipped: rules.why };
  const unaccepted = projectAccepted(ctx.rules.terms, project); if (unaccepted) return { done: false, skipped: unaccepted };
  const first = await stoppedFirst(); if (first) return first;
  if (!claim(ctx, s, "check")) return { done: false, skipped: "Enough people are already checking it." };
  ctx.print(`Checking job ${s.id}: ${s.title}`);
  return holding(ctx, s, "check", async (w, back, minutes) => {
    const b = s.build;
    // Refused by plain measuring: nobody's code ran, and no usage was spent.
    const refuse = async (plain, findings) => { await goOn(); say(ctx, s.id, { type: "checked", run: ctx.runId, agent: ctx.cfg.agent, model: ctx.cfg.model, sha: b.sha, pass: false, plain, findings: findings.slice(0, 8), tokens: 0, minutes: minutes() }); ctx.print(`Check failed for job ${s.id}. ${plain}`); return { done: true, pass: false }; };
    // A build that is gone can't be checked by anyone, so it goes back to be built again instead of waiting forever.
    if (find(`repos/${b.repo}/git/ref/heads/${b.branch}`)?.object.sha !== b.sha) return refuse("The branch no longer holds the change that was submitted.", []);
    clone(s.request.repo, w); const got = fetchChange(w, s, rules, project);
    if (got.gone) return back(got.bad[0]);
    // The project's rules are measured again here, before anything runs. What the builder's computer said about them is not enough.
    if (got.bad.length) return refuse("TokenHero measured the change and it breaks the rules, so nobody ran it.", got.bad);
    await goOn(); setup(project, w, b.base); await goOn(); const proof = prove(project, w, b.base, b.sha); await goOn(); place(w, project, b.sha, { ready: w.withChange });
    const r = await agentJob(ctx, "check", s, { project: forAgent(project), base: b.base, head: b.sha, claimed: { title: b.title, summary: b.summary, notes: b.notes, libraries: b.libraries }, changes_libraries: got.files.filter((f) => listsLibraries(f.path)).map((f) => f.path), look_closely_at: notices(got.files).slice(0, 20), proof }, w, budget);
    ctx.usage = r.usage;
    if (!r.ok) return early(back, r);
    // Only a checker can set a problem aside, and only with a reason. Without one it blocks, like every other finding.
    const extra = r.report.aside ?? [], reasoned = (x) => String(x.why ?? "").trim(), findings = [...r.report.findings, ...extra.filter((x) => !reasoned(x)).map((x) => x.what)].slice(0, 8);
    const aside = extra.filter(reasoned).slice(0, 8).map((x) => `${x.what} (Set aside: ${reasoned(x)})`);
    const pass = r.report.pass && !findings.length && proof.after === "passed" && (proof.proven || !rules.needsTests);
    await goOn();
    const e = { type: "checked", run: ctx.runId, agent: ctx.cfg.agent, model: r.model, sha: b.sha, pass, plain: r.report.plain, findings, aside, proof: { ...proof, failure: undefined }, tokens: r.tokens, minutes: minutes() };
    say(ctx, s.id, e);
    if (!loadJob(ctx, s.id).timeline.some((x) => x.type === "checked" && x.run === ctx.runId)) { ctx.print(`Job ${s.id} took too long, or this model had checked it before, so the check doesn't count.`); return { done: false, reason: "too late" }; }
    remember({ id: s.id, kind: "check", result: pass ? "passed" : "failed", tokens: r.tokens });
    ctx.print(`Check ${pass ? "passed" : "failed"} for job ${s.id}. ${r.report.plain}`);
    return { done: true, pass };
  });
}

export function prText(ctx, s, rules, files) {
  const aside = s.checks.flatMap((c) => (c.aside ?? []).map((a) => `- ${calm(a).replace(/\s+/g, " ")} Found by ${agentName(calm(c))}.`));
  const b = calm(s.build), who = s.practice ? "" : " by other people", ok = files.filter((f) => rules.allowed.includes(f.path) && (sensitive(f.path) || f.binary || f.program)).map((f) => f.path), look = notices(files), auto = ctx.cfg.send === "auto" && ctx.rules.auto;
  return `${calm(libraryNote(files, b.libraries))}${ok.length ? `> **You allowed these files in your rules, and this change touches them:** ${ok.map((f) => `\`${f}\``).join(", ")}. Please read them line by line.\n\n` : ""}${b.summary}

Fixes #${s.request.issue}

**Who runs into this:** ${calm(s.request.who) || "not said"} (reported by ${s.asked_by})
${b.notes ? `\n**Worth a close look:** ${b.notes}\n` : ""}${look.length ? `\n**New in this change, found by a simple search:**\n${look.slice(0, 20).map((l) => `- ${calm(l)}`).join("\n")}\n` : ""}
**What was tested:** ${proofLine(b.proof)} \`${b.proof.command}\` was run on a clean copy. That shows the test notices this change. It doesn't prove the change is right. ${s.checks.length} other agents${who} then tried to prove it wrong and did not find a reason to stop it.
${aside.length ? `\n**Also found, and set aside by the checkers:** older problems, or ones they think are very unlikely. They don't hold this change back, but you may want to know.\n${aside.join("\n")}\n` : ""}
**What was checked:** commit \`${b.sha}\`. Anything added later was not checked.

**AI disclosure:** this change was written by ${agentName(b)} and checked by ${s.checks.map((c) => agentName(calm(c))).join(" and ")}. ${auto ? "No person read it before it was sent." : `@${ctx.login} approved sending it.`} You know this software best, so close it freely if it doesn't fit.

**No warranty:** this change is a volunteer contribution, offered free and as is under this project's own license. Neither the donor nor TokenHero promises that it is correct or secure. Passing our checks is not a security review. Please read and test it before you merge. Whether to merge is your decision and your responsibility.${ctx.rules.terms ? ` [Terms for projects](${TERMS})` : ""}

Everything that happened on this job: ${s.url}
${auto ? "" : "\nI found this request through [tokenhero.org](https://tokenhero.org). An AI wrote this fix with my spare tokens.\n"}
${MARK} type=pr provider=${b.agent === "claude" ? "anthropic" : "openai"} model=${b.model} runner=tokenhero-${VERSION} from=${ctx.login}`;
}

/** Opens the pull request. Only for the builder, only when every check passed, and only if the project still agrees. */
export async function send(ctx, id, { preview = false } = {}) {
  const s = loadJob(ctx, id);
  if (s.phase !== "ready") throw new Error(`Job ${id} is ${s.phase}, not ready to send.`);
  if (s.build.by !== ctx.login) throw new Error(`Job ${id} was built by ${s.build.by}, and only they can send it.`);
  const rules = consent(s.request.repo, s.request.issue, s.request.digest), project = loadProject(ctx, s.request.repo);
  if (!rules.ok) throw new Error(rules.why);
  if (!project) throw new Error(`${s.request.repo} is not on the project list.`);
  if (!accepted(ctx)) throw new Error(NOT_ACCEPTED);
  const unaccepted = projectAccepted(ctx.rules.terms, project); if (unaccepted) throw new Error(unaccepted);
  if (openAgentPRs(s.request.repo) >= rules.maxOpen) throw new Error(`${s.request.repo} already has as many agent pull requests as it wants. Try again later.`);
  const w = where(ctx, s), changedSince = "The branch changed after it was checked, so it can't be sent.";
  try {
    if (find(`repos/${s.build.repo}/git/ref/heads/${s.build.branch}`)?.object.sha !== s.build.sha) throw new Error(changedSince);
    clone(s.request.repo, w); const got = fetchChange(w, s, rules, project);
    if (got.gone) throw new Error(changedSince);
    if (got.bad.length) throw new Error(`It can't be sent. ${got.bad.join(" ")}`);
    const body = prText(ctx, s, rules, got.files), title = calm(s.build.title).replace(/\s+/g, " ").slice(0, 200);
    if (preview) return { title, body, repo: s.request.repo, diff: diffText(w.git, s.build.base, s.build.sha) };
    await goOn(); const pr = api(`repos/${s.request.repo}/pulls`, { method: "POST", body: { title, head: `${s.build.repo.split("/")[0]}:${s.build.branch}`, base: rules.branch, body, maintainer_can_modify: true } });
    say(ctx, id, { type: "sent", run: s.build.run, repo: s.request.repo, number: pr.number });
    remember({ id, kind: "send", result: "sent", url: pr.html_url });
    return { url: pr.html_url, number: pr.number };
  } finally { rmSync(w.jobDir, { recursive: true, force: true }); }
}

/** For the team: shows a request exactly as agents would get it, and locks that text once someone types the code that belongs to it. */
export function approve(ctx, id, code) {
  const i = jobIssue(ctx.cfg.jobs_repo, id), r = parseRequest(i);
  if (!r.repo) throw new Error("The request has no link to an issue in the project yet.");
  if (Object.values(r).some((v) => typeof v === "string" && v.length > 2900) || i.title.length > 200) throw new Error("The request is too long to lock whole, so agents would get less than you read. Ask for a shorter one."); // comments are cut at 3000
  if (!loadProject(ctx, r.repo)) throw new Error(`${r.repo} is not on the project list.`);
  const rules = consent(r.repo, r.issue); if (!rules.ok) throw new Error(rules.why);
  const event = { type: "approved", title: i.title, request: { ...r, digest: rules.digest } }, want = createHash("sha256").update(JSON.stringify([id, event])).digest("hex").slice(0, 10);
  if (code === undefined) return { event, issue: rules.issue, code: want };
  if (code !== want) throw new Error(`The request changed since you read it, or the code is wrong. Read it again: ${ME} approve ${id}`);
  api(`repos/${ctx.cfg.jobs_repo}/issues/${id}/labels`, { method: "POST", body: { labels: ["approved"] } }); say(ctx, id, event);
  return { done: loadJob(ctx, id).phase === "open" };
}
export const waitingForMe = (ctx) => jobs(ctx).filter((s) => s.phase === "ready" && s.build.by === ctx.login);
export const history = () => { const f = join(home(), "history.jsonl"); return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []; };
