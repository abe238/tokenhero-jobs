// What a person sees first: how much is left, what can start, and what to choose. The program works all of it out, so an AI only has to show it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ME, MIN_KEEP, home, writeJson } from "./config.mjs";
import { amountOf, decideAmount, most } from "./decide.mjs";
import { jobIssues } from "./github.mjs";
import { sandboxProblem } from "./protect.mjs";
import { NOT_LISTED, available, loadProject, waitingForMe } from "./runner.mjs";
import { parseRequest } from "./state.mjs";
import { running } from "./stop.mjs";
import { accepted, NOT_ACCEPTED } from "./terms.mjs";
import { visible } from "./text.mjs";

export const LIST = "https://tokenhero.org/find.json";
const PAGE = 3, MOST = 2 << 20;
const day = (t) => new Date(t).toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(/,? at /, " at ");
/** Strangers' words: one line, nothing hidden, not endless. */
const line = (t, n = 140) => { const s = visible(String(t ?? "")).replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 3).trimEnd()}...` : s; };
const KEY = /^\w[\w.-]*\/\w[\w.-]*#[1-9]\d{0,9}$/;

/** Reads no more than it will use. */
async function small(r) {
  let n = 0; const parts = []; for await (const c of r.body) { n += c.length; if (n > MOST) return null; parts.push(c); } // leaving the loop ends the download
  return Buffer.concat(parts).toString("utf8");
}
/** The public list on tokenhero.org. Nothing about the person is sent. Anything odd in it is left out, and links are made here. */
export async function publicList() {
  let t; const local = process.env.TOKENHERO_LIST;
  try {
    if (local) t = readFileSync(local, "utf8");
    else { const r = await fetch(LIST, { signal: AbortSignal.timeout(10_000), redirect: "error" }); if (!r.ok) return null; t = await small(r); }
    if (!t || t.length > MOST) return null;
    const d = JSON.parse(t), about = new Map(d.projects.map((p) => [p.repo, { name: line(p.name, 40) || line(String(p.repo).split("/")[1], 40), does: line(p.does) }])), rounds = new Map();
    const items = d.jobs.flatMap((j) => {
      const key = String(j.id), p = about.get(j.repo); if (!KEY.test(key) || !p || key.split("#")[0] !== j.repo) return [];
      const turn = rounds.get(j.repo) ?? 0; rounds.set(j.repo, turn + 1);
      return [{ turn, key, project: p.name, title: line(j.title), about: p.does, status: "The project has not been asked yet.", url: `https://github.com/${j.repo}/issues/${key.split("#")[1]}` }];
    });
    return items.sort((a, b) => a.turn - b.turn).map(({ turn, ...i }) => i); // a different project each time, until all had a turn
  } catch { return null; }
}

/** TokenHero's own requests that the team has not opened yet. */
function soon(ctx) {
  return jobIssues(ctx.cfg.jobs_repo, "open").filter((i) => !(i.labels ?? []).some((l) => (l.name ?? l) === "approved")).slice(0, 10).flatMap((i) => {
    let r, key; try { r = parseRequest(i); key = `${r.repo}#${r.issue}`; if (!r.repo || !KEY.test(key) || !loadProject(ctx, r.repo)) return []; } catch { return []; }
    return [{ key, project: r.repo.split("/")[1], title: line(i.title), about: line(r.who), status: "TokenHero has not opened it yet.", url: `https://github.com/${r.repo}/issues/${r.issue}` }];
  });
}

/** What the person asked to have ready. Only names of issues are kept, on this computer. It starts nothing and sends nothing. */
const FILE = () => join(home(), "ready.json");
export const keptKeys = () => { try { const k = JSON.parse(readFileSync(FILE(), "utf8")); return Array.isArray(k) ? k.filter((x) => KEY.test(x)).slice(0, 20) : []; } catch { return []; } };
export function keep(key, off = false) {
  if (!KEY.test(key ?? "")) throw new Error("Say which request, for example: openboxes/openboxes#6499");
  const rest = keptKeys().filter((k) => k !== key); writeJson(FILE(), off ? rest : [key, ...rest].slice(0, 20));
}

/** The suggested amount, and two smaller ones. Below the part the donor keeps, nothing is suggested. */
export function amounts(left, reserve) {
  const max = most(100 - left), best = Math.floor(left - Math.max(10, reserve)), suggested = best >= 1 ? best : null;
  const smaller = [50, 25, 10, 5, 3, 2, 1].filter((n) => (suggested ? n <= suggested * 0.6 : n <= max)).slice(0, 2);
  return { max, suggested, choices: [...(suggested ? [suggested] : []), ...smaller] };
}

const PART = { build: "Write the fix", check: "Check a fix someone wrote" };
const OVER = "A step can go a little past its amount.";
const ask = (question, header, options) => ({ question, header, multiSelect: false, options });
const choice = (label, description) => ({ label, description });

/** Everything for the first screen. `from` is the number of the first request to show when nothing can start; `later` shows those although something can. */
export async function look(ctx, { reading, problem, from = 1, job, later = false } = {}) {
  const s = { later, left: null, resets: null, can_start: false, why: null, running: running(), waiting: [], jobs: [], amounts: null, requests: [], more_from: null, kept: [] };
  const w = reading?.windows.find((x) => x.name === ctx.cfg.window), kept = keptKeys();
  if (w) { s.left = Math.max(0, Math.floor(100 - w.used)); s.resets = day(w.resetsAt); }
  let jobs = []; const no = sandboxProblem(ctx.cfg.agent);
  if (!ctx.listed) s.why = NOT_LISTED; else if (!accepted(ctx)) s.why = NOT_ACCEPTED; else {
    s.waiting = waitingForMe(ctx).map((x) => ({ job: x.id, title: line(x.title) }));
    jobs = available(ctx, { only: job }).map(({ role, s: x }) => ({ job: x.id, key: `${x.request.repo}#${x.request.issue}`, project: x.request.repo.split("/")[1], title: line(x.title), role, part: PART[role], url: x.url }));
    jobs.sort((a, b) => kept.includes(b.key) - kept.includes(a.key)); // what they asked to have ready comes first
  }
  const d = reading ? decideAmount(reading, ctx.cfg, Date.now(), 1) : null;
  s.why ??= no || problem || (d?.go ? null : d?.why ?? "Your plan use could not be read.") || (jobs.length ? null : ctx.note ?? (job ? `Job ${job} can't start now.` : "No job is open for you right now."));
  s.can_start = !s.why && !s.running;
  if (s.can_start) { s.jobs = jobs; s.amounts = amounts(100 - w.used, ctx.cfg.reserve_pct); }
  if (!job && !s.running && (!s.can_start || later)) {
    const list = await publicList(), own = ctx.listed ? soon(ctx) : [], open = new Set(jobs.map((j) => j.key)), seen = new Set(), all = [...own, ...(list ?? [])].filter((i) => !open.has(i.key) && !seen.has(i.key) && seen.add(i.key));
    s.list_missing = !list; s.total = all.length; s.requests = all.slice(from - 1, from - 1 + PAGE).map((i, n) => ({ n: from + n, ...i }));
    if (from - 1 + PAGE < all.length) s.more_from = from + PAGE;
    s.kept = kept.filter((k) => !open.has(k)).map((k) => { const i = all.find((x) => x.key === k); return i ? { key: k, title: i.title, project: i.project, status: i.status } : { key: k, title: null, project: k, status: "It is no longer on the list." }; });
  }
  s.text = words(s); s.questions = questions(s);
  return s;
}

function head(s) {
  const l = []; if (s.left !== null) l.push(`You have ${s.left}% of your plan left. It resets ${s.resets}.`);
  if (s.running) l.push(`A step is running now. Say "stop" to end it.`);
  for (const x of s.waiting) l.push(`Job ${x.job} passed its checks and waits for your yes: ${x.title}`);
  return l;
}
/** The same in plain words, for an AI without choice buttons. */
export function words(s) {
  const l = head(s); if (s.running) return l.join("\n");
  if (s.can_start && !s.later) {
    const a = s.amounts; l.push(s.jobs.length === 1 ? "One job can start now:" : `${s.jobs.length} jobs can start now:`, ...s.jobs.map((j) => `Job ${j.job}, ${j.project}: ${j.title} (${j.part})`));
    const which = s.jobs.length > 1 ? "Say the number of the job and an amount" : a.suggested ? "Or say any amount" : "Say an amount";
    if (a.suggested && s.jobs.length === 1) l.push(`Say "go" and this step can use up to ${a.suggested}%. That keeps about ${s.left - a.suggested}% for you.`);
    l.push(`${which} from 1 to ${a.max}%. The last ${MIN_KEEP}% stays yours. ${OVER}`); return l.join("\n");
  }
  if (!s.can_start) l.push(`Nothing can start now. ${s.why}`);
  for (const k of s.kept) l.push(`You asked me to keep this ready: ${k.project}${k.title ? `, ${k.title}` : ""}. ${k.status}`);
  if (s.list_missing) l.push("The list on tokenhero.org could not be read just now.");
  if (s.requests.length) l.push("Pick one and I'll keep it ready for you. Nothing starts by itself.", ...s.requests.map((r) => `${r.n}. ${r.project}: ${r.title}\n   ${r.about} ${r.status}`), `Reply with a number${s.more_from ? `, or say "more" for three more` : ""}.`);
  else if (s.can_start && !s.list_missing) l.push("There are no more requests right now.");
  return l.join("\n");
}
/** With its number, a project that calls itself "None of these" can't pass for that answer. */
const name = (r) => `${r.project} #${r.key.split("#")[1]}`;
/** Ready for an AI that can show choices: at most four, and short headers. */
export function questions(s) {
  if (s.running) return [];
  if (s.can_start && !s.later) {
    const a = s.amounts, opts = a.choices.map((n) => choice(`Up to ${n}%${n === a.suggested ? " (Recommended)" : ""}`, `Keeps about ${s.left - n}% for you.`)); if (opts.length < 2) opts.push(choice("Nothing now", "Nothing starts."));
    return [ask(`How much can this step use? You can also type 1 to ${a.max}%. ${OVER}`, "Amount", opts), ask("Which job?", "Job", [...s.jobs.slice(0, 3).map((j) => choice(`Job ${j.job}: ${j.project}`, `${j.title} (${j.part})`)), choice("Something else", s.jobs.length > 3 ? `Type the number of another job: ${s.jobs.slice(3).map((j) => `${j.job} (${j.project}: ${j.title}. ${j.part})`).join(", ")}. Or see requests that can't start yet.` : "See requests that can't start yet.")])];
  }
  if (!s.requests.length) return [];
  const opts = s.requests.map((r) => choice(s.requests.some((x) => x !== r && name(x) === name(r)) ? r.key : name(r), `${r.title}. ${r.about} ${r.status}`)); opts.push(s.more_from ? choice("Show me 3 more", "The ones above stay in the list.") : choice("None of these", "Nothing is kept."));
  return [ask("Which one should I keep ready? Nothing starts by itself.", "Project", opts)];
}

/** The last question before the start: the program checks the amount and the job again, whatever was typed. */
export function goQuestion(ctx, { reading, job, typed, part }) {
  const no = sandboxProblem(ctx.cfg.agent) ?? (running() ? "A step is running now. Nothing else can start until it ends." : null); if (no) throw new Error(no);
  const n = amountOf(typed); if (!n) throw new Error("The amount must be a whole number of percent, for example 25.");
  const x = available(ctx, { only: job })[0]; if (!x) throw new Error(ctx.note ?? `Job ${job} can't start now.`);
  if (part && part !== x.role) throw new Error(`Job ${job} has changed since you picked it. Now it needs this: ${PART[x.role]}. Ask again before anything starts.`);
  const d = decideAmount(reading, ctx.cfg, Date.now(), n); if (!d.go) throw new Error(d.why);
  const text = `Job ${job}, ${x.s.request.repo.split("/")[1]}: ${line(x.s.title)}\n${PART[x.role]}. ${d.why} It starts right away.`;
  return { text, start: `${ME} run --job ${job} --up-to ${n} --part ${x.role}`, questions: [ask(text.replace("\n", ". "), "Go", [choice("Go", x.role === "build" ? "Starts now. You read the whole fix before anything goes to the project." : "Starts now. What it finds is posted on the job's page."), choice("Cancel", "Nothing starts.")])] };
}
