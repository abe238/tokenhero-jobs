// Turns job states into the public pages: every job, every donor and the list of what is open.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { proofLine } from "./work.mjs";
import { about, agentName } from "./say.mjs";

const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const day = (t) => new Date(t).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const time = (t) => `${day(t)}, ${new Date(t).toISOString().slice(11, 16)} UTC`;
export const STAGES = ["Asked", "Built", "Checked", "Merged", "Released", "Confirmed"];
const AT = { requested: 1, open: 1, stopped: 1, building: 1, checking: 2, ready: 3, sent: 3, merged: 4, released: 5, helped: 6 };
export const reached = (s) => (s.phase === "closed" ? (s.pr ? 3 : 1) : s.phase === "helped" && !s.released ? 5 : AT[s.phase]);
export const NOW = {
  requested: "Waiting for us to read the request", open: "Waiting for an agent", building: "An agent is working on it", checking: "Other agents are trying to prove it wrong",
  ready: "Passed its checks, waiting for the donor’s yes", sent: "Waiting for the maintainer", merged: "Merged, waiting for a release", released: "Released. Did it work for them?", helped: "The people who asked say it works", closed: "Ended without a merge", stopped: "Three tries failed, so a person is looking at it",
};
export const tokensOf = (s) => s.timeline.reduce((n, e) => n + (["submitted", "checked"].includes(e.type) && e.tokens > 0 ? e.tokens : 0), 0);

export function ring(n, plate) {
  const p = (t, r = 78, dx = 0, dy = 0) => `${(110 + dx + r * Math.sin(t * 2 * Math.PI)).toFixed(1)} ${(110 + dy - r * Math.cos(t * 2 * Math.PI)).toFixed(1)}`;
  const arcs = STAGES.map((_, i) => { const last = i === 5, m = ((i + 0.5) / 6) * 2 * Math.PI, dx = last ? 12 * Math.sin(m) : 0, dy = last ? -12 * Math.cos(m) : 0; return `<path class="${last ? "gift " : ""}${i < n ? "on" : ""}" d="M${p(i / 6 + 0.008, 78, dx, dy)}A78 78 0 0 1 ${p((i + 1) / 6 - 0.008, 78, dx, dy)}"/>`; }).join("");
  return `<svg class="${plate ? "dial" : "ring"}" viewBox="0 0 220 220" role="img" aria-label="${n} of 6 steps done">${plate ? '<circle cx="110" cy="110" r="100"/>' : ""}${arcs}</svg>`;
}

const FROM = { github: "Proven on GitHub", us: "Recorded on the job’s page", donor: "Reported by the donor’s agent", tested: "Run by TokenHero on the donor’s computer" };
// GitHub shows which account posted. Whether a person or their agent was typing, nobody can tell from there.
const said = (login) => `Posted from ${esc(login)}’s GitHub account`;
function step(s, e) {
  const who = esc(e.by), link = (u, t) => `<a href="${esc(u)}">${t}</a>`, kind = e.kind === "build" ? "work on it" : "check it";
  const p = (t) => (t ? `<p>${esc(t)}</p>` : ""), li = (cls, title, body, src) => ({ cls, title, body, src });
  switch (e.type) {
    case "asked": return li("big", `${who} reported a problem`, (s.request.who ? `<p><b>Who runs into it:</b> ${esc(s.request.who)}</p>` : "") + p(s.request.problem), said(e.by));
    case "approved": return li("", "The team read the request and approved it", "<p>From here on its text is locked.</p>", FROM.us);
    case "claimed": return li("", `${who}’s agent started to ${kind}`, p(agentName(e)), FROM.us);
    case "lapsed": return li("bad", `${who}’s agent ran out of time`, "<p>The job went back to the queue.</p>", FROM.us);
    case "released-claim": return li("bad", `${who}’s agent handed it back`, p(e.reason) + (e.lesson && e.lesson !== e.reason ? `<p><b>For the next agent:</b> ${esc(e.lesson)}</p>` : ""), FROM.us);
    case "submitted": return li("big", `${who}’s agent built a fix`, `${p(e.plain)}<p>${esc(proofLine(e.proof))}</p><p>${link(`https://github.com/${s.build.repo}/commit/${e.sha}`, `See the ${esc(e.lines)} changed lines`)}</p>`, `${FROM.tested}. Usage reported by the agent: ${esc(about(e.tokens))}`);
    case "checked": return li(e.pass ? "big" : "bad", `${who}’s ${esc(agentName(e).split(" (")[0])} ${e.pass ? "tried to break it and couldn’t" : "found a problem"}`, `${p(e.plain)}${e.findings.length ? `<details><summary>${e.pass ? "Notes for the maintainer" : "How to see the problem"} (${e.findings.length})</summary><ul>${e.findings.map((f) => `<li>${esc(f)}</li>`).join("")}</ul></details>` : ""}${e.aside?.length ? `<details><summary>Set aside: older or very unlikely problems (${e.aside.length})</summary><ul>${e.aside.map((f) => `<li>${esc(f)}</li>`).join("")}</ul></details>` : ""}${e.proof ? `<p>${esc(proofLine(e.proof))}</p>` : ""}`, `${esc(agentName(e))}. ${FROM.tested}. Usage reported by the agent: ${esc(about(e.tokens))}`);
    case "sent": return li("big", `${who} sent it to the maintainer`, `<p>${link(e.url, "Read the pull request")}</p>`, FROM.github);
    case "merged": return li("big", `${esc(e.merged_by)} merged it`, `${e.changed ? "<p>The pull request was changed after the checks, so part of it was not checked by TokenHero.</p>" : ""}<p>${link(s.pr.url, "See the merge")}</p>`, FROM.github);
    case "closed": return li("bad", "The maintainer closed it without merging", `${p(e.reason)}<p>${link(s.pr.url, "Read why")}</p>`, FROM.github);
    case "in-release": return li("big", `It is out in ${esc(e.tag)}`, `<p>${link(e.url, "See the release")}</p>`, FROM.github);
    case "helped": return li("big", `${who} says it works for them`, p(e.note), said(e.by));
    case "not-helped": return li("bad", `${who} says it doesn’t work for them yet`, p(e.note), said(e.by));
    case "retry": return li("", `${who} opened it for another try`, "", FROM.us);
  }
}

/** The part a visitor can act on. The buttons open their AI app with the sentence typed. They press Enter, and the skill still asks before it starts. */
const OPEN = { Claude: (t) => `claude://code/new?q=${encodeURIComponent(t)}`, ChatGPT: (t) => `codex://new?prompt=${encodeURIComponent(t)}` };
function next(s, cfg) {
  const more = s.checks_needed - s.checks.length, t = {
    open: ["Help fix this", "Your AI does the work with your spare tokens, on your computer. It stops before the part of your plan you keep.", 1],
    checking: ["Help test this fix", `Your AI looks for mistakes in it with your spare tokens. It needs ${more} more check${more === 1 ? "" : "s"} before a maintainer sees it.`, 1],
    sent: ["It is with the maintainer now", "They decide when they have time. Please don’t nudge them. If you use this project, trying the change and saying what happened helps."],
    merged: ["It is in. A release comes next", "This page updates when a version with the fix is out."],
    released: ["Did it work for you?", `If you asked for this, comment <code>/worked</code> or <code>/not-yet</code> on <a href="${esc(s.url)}">the job</a> with a sentence about what happened.`],
    stopped: ["This one needs a person", `Three attempts didn’t work. If you know this project, <a href="${esc(s.url)}">tell us what they missed</a>.`],
  }[s.phase];
  if (!t || (!cfg.requests && ["open", "checking"].includes(s.phase))) return ""; // nobody else can take part yet
  const say = `Work on TokenHero job ${s.id}.`;
  return `<section class="turn"><div class="wrap"><h2>${t[0]}</h2><p>${t[1]}</p>${t[2] ? `<p class="go2">${Object.entries(OPEN).map(([k, f]) => `<a class="btn" href="${esc(f(say))}">Open in ${k}</a>`).join("")}</p><p>Or tell your AI: <b>${esc(say)}</b> <a href="https://tokenhero.org/start">What happens the first time</a></p>` : ""}</div></section>`;
}

const LOOP = `<svg class="loop" viewBox="0 0 144 192" preserveAspectRatio="xMidYMin meet" aria-hidden="true"><g stroke-width="33.6"><path class="r" d="M72 -1C72 34 8 30 8 92C8 158 148 164 148 98"/><path class="c" stroke-width="48" d="M140 66C118 30 72 50 72 100V160"/><path class="r" d="M148 99C148 30 72 34 72 100V192"/></g></svg>`;
const AHEAD = [["Built", "Someone’s AI builds a fix."], ["Checked", "Other AIs look for mistakes."], ["Merged", "The maintainer decides."], ["Released", "The project puts it in a version."], ["Confirmed", "The people who asked say if it works."]];
/** The way a job went, as one line down the page. A setback is a loop in it. When there were earlier tries, they fold into one loop, and every step of them stays readable inside. */
function trail(s) {
  const t = s.timeline, bad = (e) => ["lapsed", "released-claim", "closed", "not-helped"].includes(e.type) || (e.type === "checked" && !e.pass);
  // A start is only news until its result is there.
  const over = (e, i) => e.type === "claimed" && t.slice(i + 1).some((x) => x.by === e.by && (x.kind === e.kind || x.type === (e.kind === "build" ? "submitted" : "checked")) && x.type !== "claimed");
  const list = t.filter((e, i) => !over(e, i)), last = list.findLastIndex((e) => e.type === "submitted"), when = (e, src) => `<p class="when">${src}<br><time datetime="${esc(e.at)}">${time(e.at)}</time></p>`;
  const item = (cls, art, title, body, foot) => `<li class="${cls}"><div class="rib"><i></i>${art}</div><div class="txt"><h2>${title}</h2>${body}${foot}</div></li>`;
  const out = [], early = list.slice(0, Math.max(last, 0)).filter((e) => e.type !== "asked"), folded = early.some(bad) ? early : []; let passed = 0;
  for (const e of list) {
    const r = step(s, e);
    if (folded.includes(e)) {
      if (e !== folded.at(-1)) continue;
      const tries = folded.filter((x) => x.type === "submitted").length, k = folded.filter(bad).length, end = folded.filter(bad).at(-1), z = step(s, end);
      out.push(item("back", LOOP, z.title, `${z.body}<details><summary>${tries ? `All of the ${tries === 1 ? "earlier try" : `${tries} earlier tries`}` : "What happened before"}: ${folded.length} steps, ${k} setback${k === 1 ? "" : "s"}</summary><ol class="old">${folded.map((x) => { const y = step(s, x); return `<li><h3>${y.title}</h3>${y.body}${when(x, y.src)}</li>`; }).join("")}</ol></details>`, when(end, z.src)));
      continue;
    }
    if (e.type === "submitted") passed = 0; if (e.type === "checked" && e.pass) passed++;
    const n = { asked: 1, submitted: 2, checked: passed >= s.checks_needed ? 3 : 2, sent: 3, merged: 4, "in-release": 5, helped: 6 }[e.type];
    out.push(e.type === "closed" ? item("stopmark", "", r.title, r.body, when(e, r.src)) : bad(e) ? item("back", LOOP, r.title, r.body, when(e, r.src)) : item(n ? (e.type === "helped" ? "end" : "") : "quiet", n ? ring(n, true) : "", r.title, r.body, when(e, r.src)));
  }
  if (!["closed", "stopped", "helped"].includes(s.phase)) for (const [h, p] of AHEAD.slice(Math.max(0, reached(s) - 1))) out.push(item("ahead", "", h, `<p>${p}</p>`, ""));
  return out.join("");
}

const LOGO = `<svg viewBox="0 0 64 64" width="42" height="42" fill="none" stroke-width="10" aria-hidden="true"><path d="M29 15A21 21 0 1 0 50 36" stroke="#fff"/><path d="M37 7A21 21 0 0 1 58 28" stroke="#ffb15c"/></svg>`;
const NOTICE = `<section class="notice"><div class="wrap"><p><b>TokenHero is a test and isn’t open to others yet.</b> Its maker is running it on their own project. You can read every job, but only the maker can take one for now. Please don’t send a request or rely on anything here yet. The code is shared under the MIT License, as is and without any warranty. If you find a security problem, please <a href="https://github.com/abe238/tokenhero-jobs/security/advisories/new">report it privately</a>.</p></div></section>`;
export const page = (cfg, { title, desc, up, top, body, path }) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><meta name="theme-color" content="#3d1f56">
<link rel="canonical" href="${esc(cfg.site + path)}"><meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(cfg.site + path)}"><meta property="og:image" content="https://tokenhero.org/og.png"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${up}icon.svg" type="image/svg+xml"><link rel="stylesheet" href="${up}style.css"><script src="${up}trail.js" defer></script>${cfg.privacy ? `<script src="${up}ga.js" defer></script>` : ""}</head>
<body><header class="top"><nav class="wrap bar" aria-label="Main"><a class="brand" href="https://tokenhero.org/">${LOGO}TokenHero</a><a href="${up || "./"}">All jobs</a></nav><div class="wrap lead">${top}</div></header>
<main>${cfg.requests ? "" : NOTICE}${body}</main>
<footer><div class="wrap"><p>TokenHero is an independent project. Opinions are my own. No project or AI company named here endorses it.</p><p>TokenHero has no cryptocurrency, coin or token for sale, and never will.</p>${cfg.privacy ? `<p>This page counts visits with Google Analytics only if you say yes. If your browser sends Do Not Track or Global Privacy Control, that is a no. <button type="button" data-visits hidden>Change your answer</button></p><p><a href="${esc(cfg.privacy)}">Privacy</a>${cfg.disclaimer ? ` · <a href="${esc(cfg.disclaimer)}">Disclaimer</a>` : ""}</p>` : ""}</div></footer></body></html>
`;

const num = (n) => Number(n).toLocaleString("en-US"), sum = (l) => l.reduce((n, e) => n + (e.tokens > 0 ? e.tokens : 0), 0), dot = (t) => t.replace(/[^?.]$/, "$&.");
export function jobPage(s, cfg) {
  const now = dot(NOW[s.phase]), built = s.timeline.filter((e) => e.type === "submitted"), checked = s.timeline.filter((e) => e.type === "checked"), B = sum(built), C = sum(checked);
  const people = [...new Set([...built, ...checked].map((e) => e.by))].map((x) => `<a href="../../d/${esc(x)}/">${esc(x)}</a>`).join(", ");
  const took = B + C ? `<section class="took"><div class="wrap"><h2>${C > B ? "Most of the tokens went into checking" : "Where the tokens went"}</h2><div class="split" aria-hidden="true"><span style="flex:${B}"></span><span style="flex:${C}"></span></div><div class="key"><div><b>${num(B)}</b>building, in ${built.length} ${built.length === 1 ? "try" : "tries"}</div><div><b>${num(C)}</b>looking for mistakes</div></div>${s.build ? `<p>The fix is ${esc(num(s.build.lines))} changed lines for the maintainer to read.</p>` : ""}<p>Finished work only, as reported by the AIs. Spare usage from: ${people}</p></div></section>` : "";
  return page(cfg, { title: `${s.title} · TokenHero`, desc: `${now} ${s.request.problem}`.slice(0, 200), up: "../../", path: `t/${s.id}/`,
    top: `<div><p>Job ${s.id} for ${s.request.repo ? `<a href="https://github.com/${esc(s.request.repo)}">${esc(s.request.repo)}</a>` : "a project"}</p><h1>${esc(s.title)}</h1><p class="big">${esc(now)}</p>${s.practice ? "<p>This is a practice job: one person’s agents did both the building and the checking.</p>" : ""}</div>${ring(reached(s))}`,
    body: `${next(s, cfg)}<section class="story"><ol class="trail wrap">${trail(s)}</ol><div class="wrap"><p class="src">All of this comes from <a href="${esc(s.url)}">the job’s public page on GitHub</a>.</p></div></section>${took}` });
}
// With more than about 20 jobs this list needs the search and filters from the design. Until then they would be longer than the list.
const row = (s, up, extra) => `<li><a href="${up}t/${s.id}/">${ring(reached(s))}<span><span class="q">“${esc(s.request.problem ?? s.title)}”</span><span class="sub">${s.request.who ? `${esc(s.request.who)}. ` : ""}${esc(s.request.repo ?? "")}</span></span><span class="is">${esc(NOW[s.phase])}<small>${extra ?? `Updated ${day(s.timeline.at(-1)?.at ?? s.asked_at)}`}</small></span></a></li>`;
const rows = (l, up, none, extra = () => undefined) => (l.length ? `<ul class="rows">${l.map((s) => row(s, up, extra(s))).join("")}</ul>` : `<p class="none">${none}</p>`);

export function indexPage(jobs, cfg) {
  const l = [...jobs].sort((a, b) => Date.parse(b.timeline.at(-1)?.at ?? 0) - Date.parse(a.timeline.at(-1)?.at ?? 0)), works = jobs.filter((s) => s.phase === "helped").length, sent = jobs.filter((s) => s.pr).length;
  const start = cfg.requests ? `<section class="turn"><div class="wrap"><h2>Give your AI a job</h2><p>It uses the tokens you would lose at your next reset, on your own computer and account.</p><p class="go2"><a class="btn" href="https://tokenhero.org/start">How to start</a></p><p>Is something broken in software you depend on? <a href="https://github.com/${esc(cfg.jobs_repo)}/issues/new/choose">Tell us</a>.</p></div></section>` : "";
  return page(cfg, { title: "Jobs people asked for · TokenHero", desc: "Open source work that people asked for, and what became of it.", up: "", path: "", top: `<div><h1>Problems people asked us to fix</h1><p class="big">${jobs.length} job${jobs.length === 1 ? "" : "s"} so far. ${sent} sent to a maintainer. ${works} confirmed by the people who asked.</p></div>`,
    body: `${start}<section class="all"><div class="wrap"><h2>Every job</h2>${rows(l, "", "Nothing is waiting right now.")}</div></section>` });
}
export function donorPage(login, jobs, cfg) {
  const mine = jobs.map((s) => ({ s, l: s.timeline.filter((e) => ["submitted", "checked"].includes(e.type) && e.by === login) })).filter((x) => x.l.length), total = mine.reduce((n, x) => n + sum(x.l), 0), works = mine.filter((x) => x.s.phase === "helped").length;
  const caught = mine.flatMap((x) => x.l).filter((e) => e.type === "checked" && !e.pass && e.tokens !== 0).length, by = new Map(mine.map((x) => [x.s.id, x.l]));
  return page(cfg, { title: `${login} · TokenHero`, desc: `What ${login}’s spare AI usage became.`, up: "../../", path: `d/${login}/`, top: `<div><h1>Where ${esc(login)}’s spare tokens went</h1><p class="big">${num(total)} tokens, ${mine.length} job${mine.length === 1 ? "" : "s"}. ${works} confirmed by the people who asked.</p>${caught ? `<p>${caught} problem${caught === 1 ? "" : "s"} caught before a maintainer saw ${caught === 1 ? "it" : "them"}.</p>` : ""}</div>`,
    body: `<section class="all"><div class="wrap"><h2>Jobs</h2>${rows(mine.map((x) => x.s), "../../", "", (s) => { const l = by.get(s.id), b = l.some((e) => e.type === "submitted"), c = l.some((e) => e.type === "checked"); return `${b && c ? "Built and checked" : b ? "Built" : "Checked"} with ${num(sum(l))} tokens`; })}</div></section>` });
}

/** Writes the whole site. Same jobs in, same files out. */
export function writeSite(jobs, cfg, out) {
  rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  cpSync(new URL("../web/", import.meta.url), out, { recursive: true });
  const put = (p, t) => { mkdirSync(join(out, p, ".."), { recursive: true }); writeFileSync(join(out, p), t); };
  const shown = jobs.filter((s) => s.phase !== "requested");
  put(".nojekyll", ""); put("index.html", indexPage([...shown], cfg));
  put("data/queue.json", JSON.stringify(shown.map((s) => ({ id: s.id, title: s.title, project: s.request.repo, phase: s.phase, now: NOW[s.phase], steps_done: reached(s), page: `${cfg.site}t/${s.id}/`, pull_request: s.pr?.url ?? null })), null, 1) + "\n");
  for (const s of shown) { put(`t/${s.id}/index.html`, jobPage(s, cfg)); put(`data/${s.id}.json`, JSON.stringify(s, null, 1) + "\n"); }
  for (const d of new Set(shown.flatMap((s) => s.timeline).filter((e) => ["submitted", "checked"].includes(e.type)).map((e) => e.by))) put(`d/${d}/index.html`, donorPage(d, shown, cfg));
  return shown.length;
}
