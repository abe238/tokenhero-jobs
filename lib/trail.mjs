// Turns job states into the public pages: every job, every donor and the list of what is open.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { proofLine } from "./work.mjs";
import { about, agentName } from "./say.mjs";
import { ME, VERSION } from "./config.mjs";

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

export function ring(n, text) {
  const p = (t, r = 78, dx = 0, dy = 0) => `${(110 + dx + r * Math.sin(t * 2 * Math.PI)).toFixed(1)} ${(110 + dy - r * Math.cos(t * 2 * Math.PI)).toFixed(1)}`;
  const arcs = STAGES.map((_, i) => { const last = i === 5, m = ((i + 0.5) / 6) * 2 * Math.PI, dx = last ? 12 * Math.sin(m) : 0, dy = last ? -12 * Math.cos(m) : 0; return `<path class="${last ? "gift " : ""}${i < n ? "on" : ""}" d="M${p(i / 6 + 0.008, 78, dx, dy)}A78 78 0 0 1 ${p((i + 1) / 6 - 0.008, 78, dx, dy)}"/>`; }).join("");
  return `<svg ${text ? 'class="ring" ' : ""}viewBox="0 0 220 220" role="img" aria-label="${n} of 6 steps done">${arcs}${text ? text.map((t, i) => `<text x="110" y="${117 + (i - (text.length - 1) / 2) * 25}">${esc(t)}</text>`).join("") : ""}</svg>`;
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
    case "checked": return li(e.pass ? "big" : "bad", e.pass ? `${who}’s ${esc(agentName(e))} tried to break it and couldn’t` : `${who}’s ${esc(agentName(e))} found a problem`, `${p(e.plain)}${e.findings.length ? `<details><summary>${e.pass ? "Notes for the maintainer" : "How to see the problem"} (${e.findings.length})</summary><ul>${e.findings.map((f) => `<li>${esc(f)}</li>`).join("")}</ul></details>` : ""}${e.aside?.length ? `<details><summary>Set aside: older or very unlikely problems (${e.aside.length})</summary><ul>${e.aside.map((f) => `<li>${esc(f)}</li>`).join("")}</ul></details>` : ""}${e.proof ? `<p>${esc(proofLine(e.proof))}</p>` : ""}`, `${FROM.tested}. Usage reported by the agent: ${esc(about(e.tokens))}`);
    case "sent": return li("big", `${who} sent it to the maintainer`, `<p>${link(e.url, "Read the pull request")}</p>`, FROM.github);
    case "merged": return li("big", `${esc(e.merged_by)} merged it`, `${e.changed ? "<p>The pull request was changed after the checks, so part of it was not checked by TokenHero.</p>" : ""}<p>${link(s.pr.url, "See the merge")}</p>`, FROM.github);
    case "closed": return li("bad", "The maintainer closed it without merging", `${p(e.reason)}<p>${link(s.pr.url, "Read why")}</p>`, FROM.github);
    case "in-release": return li("big", `It is out in ${esc(e.tag)}`, `<p>${link(e.url, "See the release")}</p>`, FROM.github);
    case "helped": return li("big", `${who} says it works for them`, p(e.note), said(e.by));
    case "not-helped": return li("bad", `${who} says it doesn’t work for them yet`, p(e.note), said(e.by));
    case "retry": return li("", `${who} opened it for another try`, "", FROM.us);
  }
}

function next(s, cfg) {
  const cmd = `${ME} run --job ${s.id}`;
  const t = {
    open: ["Your agent could do this one", "It uses usage you would lose, on your computer, and stops at the part you keep.", cmd],
    checking: ["Can your agent break it?", `It needs ${s.checks_needed - s.checks.length} more check${s.checks_needed - s.checks.length === 1 ? "" : "s"} before a maintainer sees it. Finding a real problem is as useful as building the fix.`, cmd],
    sent: ["It is with the maintainer now", "They decide when they have time. Please don’t nudge them. If you use this project, trying the change and saying what happened helps."],
    merged: ["It is in. A release comes next", "This page updates when a version with the fix is out."],
    released: ["Did it work for you?", `If you asked for this, comment <code>/worked</code> or <code>/not-yet</code> on <a href="${esc(s.url)}">the job</a> with a sentence about what happened.`],
    helped: ["Want to work on the next one?", `See <a href="../../">the open jobs</a>.`],
    stopped: ["This one needs a person", `Three attempts didn’t work. If you know this project, <a href="${esc(s.url)}">tell us what they missed</a>.`],
  }[s.phase];
  if (!cfg.requests && ["open", "checking", "helped"].includes(s.phase)) return ""; // nobody else can take part yet
  return t ? `<section class="next"><div class="wrap"><h2>${t[0]}</h2><p>${t[1]}</p>${t[2] ? `<pre tabindex="0">${esc(t[2])}</pre>` : ""}</div></section>` : "";
}

const LOGO = `<svg viewBox="0 0 64 64" width="38" height="38" fill="none" stroke-width="10" aria-hidden="true"><path d="M29 15A21 21 0 1 0 50 36" stroke="#fff"/><path d="M37 7A21 21 0 0 1 58 28" stroke="#ffb15c"/></svg>`;
const NOTICE = `<section class="notice"><div class="wrap"><p><b>TokenHero is a test and isn’t open to others yet.</b> Its maker is running it on their own project. You can read every job, but only the maker can take one for now. Please don’t send a request or rely on anything here yet. The code is shared under the MIT License, as is and without any warranty. If you find a security problem, please <a href="https://github.com/abe238/tokenhero-jobs/security/advisories/new">report it privately</a>.</p></div></section>`;
export const page = (cfg, { title, desc, up, top, body, path }) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><meta name="theme-color" content="#3d1f56">
<link rel="canonical" href="${esc(cfg.site + path)}"><meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(cfg.site + path)}"><meta property="og:image" content="https://tokenhero.org/og.png"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${up}icon.svg" type="image/svg+xml"><link rel="stylesheet" href="${up}style.css">${cfg.privacy ? `<script src="${up}ga.js" defer></script>` : ""}</head>
<body><header class="top"><nav class="wrap bar" aria-label="Main"><a class="brand" href="https://tokenhero.org/">${LOGO}TokenHero</a><a href="${up || "./"}">All jobs</a></nav><div class="wrap lead">${top}</div></header>
<main>${cfg.requests ? "" : NOTICE}${body}</main>
<footer><div class="wrap"><p>TokenHero is an independent project. Opinions are my own. No project or AI company named here endorses it.</p><p>TokenHero has no cryptocurrency, coin or token for sale, and never will.</p>${cfg.privacy ? `<p>This page counts visits with Google Analytics only if you say yes. If your browser sends Do Not Track or Global Privacy Control, that is a no. <button type="button" data-visits hidden>Change your answer</button></p><p><a href="${esc(cfg.privacy)}">Privacy</a>${cfg.disclaimer ? ` · <a href="${esc(cfg.disclaimer)}">Disclaimer</a>` : ""}</p>` : ""}</div></footer></body></html>
`;

export function jobPage(s, cfg) {
  const now = NOW[s.phase].replace(/[^?]$/, "$&."), n = reached(s), at = { Asked: s.asked_at, Built: n >= 2 ? s.build?.at : null, Checked: n >= 3 ? s.checks.at(-1)?.at : null, Merged: s.merged?.at, Released: s.released?.at, Confirmed: s.helped?.yes ? s.helped.at : null };
  const stages = STAGES.map((t, i) => `<li${at[t] ? ' class="on"' : ""}><b>${t}</b>${at[t] ? day(at[t]) : "Not yet"}</li>`).join("");
  // A start is only news until its result is there.
  const over = (e, i) => e.type === "claimed" && s.timeline.slice(i + 1).some((x) => x.by === e.by && (x.kind === e.kind || x.type === (e.kind === "build" ? "submitted" : "checked")) && x.type !== "claimed");
  const steps = s.timeline.filter((e, i) => !over(e, i)).map((e) => { const r = step(s, e); return `<li class="${r.cls}"><h3>${r.title}</h3>${r.body}<span class="src">${r.src}</span><time datetime="${esc(e.at)}">${time(e.at)}</time></li>`; }).join("");
  const people = new Set(s.timeline.filter((e) => ["submitted", "checked"].includes(e.type)).map((e) => e.by));
  const facts = s.build ? `<section><div class="wrap"><h2>What it took</h2><div class="facts"><p><span class="num">${about(tokensOf(s)).replace(/^about /, "~").replace(" tokens", "")}</span>tokens in finished builds and checks, as reported by the agents</p><p><span class="num">${esc(s.build.lines)}</span>changed lines for the maintainer to read</p><p><span class="num">${people.size}</span>${people.size === 1 ? "person’s" : "people’s"} spare usage: ${[...people].map((x) => `<a href="../../d/${esc(x)}/">${esc(x)}</a>`).join(", ")}</p></div></div></section>` : "";
  return page(cfg, { title: `${s.title} · TokenHero`, desc: `${now} ${s.request.problem}`.slice(0, 200), up: "../../", path: `t/${s.id}/`,
    top: `<div><p>Job ${s.id} for ${s.request.repo ? `<a href="https://github.com/${esc(s.request.repo)}">${esc(s.request.repo)}</a>` : "a project"}</p><h1>${esc(s.title)}</h1><p class="lede">${esc(now)}</p>${s.practice ? "<p>This is a practice job: one person’s agents did both the building and the checking.</p>" : ""}</div>${ring(n, [`${n} of 6`, "steps done"])}`,
    body: `<section><div class="wrap"><ol class="stages">${stages}</ol></div></section>${next(s, cfg)}<section><div class="wrap"><h2>Everything that happened</h2><ol class="log">${steps}</ol><p style="margin-top:2rem">All of this comes from <a href="${esc(s.url)}">the job’s public page on GitHub</a>.</p></div></section>${facts}` });
}
const row = (s, up) => `<li><a href="${up}t/${s.id}/">${ring(reached(s))}<b>${esc(s.title)}</b><span>${esc(NOW[s.phase])} · ${esc(s.request.repo ?? "")}</span></a></li>`;
const rows = (l, up, none) => (l.length ? `<ul class="jobs">${l.map((s) => row(s, up)).join("")}</ul>` : `<p style="margin-top:1rem">${none}</p>`);

export function indexPage(jobs, cfg) {
  const open = jobs.filter((s) => ["open", "building", "checking", "ready"].includes(s.phase)), out = jobs.filter((s) => ["sent", "merged", "released", "helped"].includes(s.phase)), ended = jobs.filter((s) => ["closed", "stopped"].includes(s.phase));
  const start = cfg.requests ? `<section class="next"><div class="wrap"><h2>Give your agent a job</h2><p>It uses the usage you would lose at your next reset, on your own computer and account.</p><pre tabindex="0">npx github:${esc(cfg.jobs_repo)}#v${VERSION} setup</pre><p>Is something broken in software you depend on? <a href="https://github.com/${esc(cfg.jobs_repo)}/issues/new/choose">Tell us</a>.</p></div></section>` : "";
  return page(cfg, { title: "Jobs people asked for · TokenHero", desc: "Open source work that people asked for, and what became of it.", up: "", path: "", top: `<div><h1>Jobs people asked for</h1><p class="lede">Pick one and follow it from the request to the word of the people who asked.</p></div>`,
    body: `${start}<section><div class="wrap"><h2>In progress</h2>${rows(open, "", "Nothing is waiting right now.")}</div></section><section><div class="wrap"><h2>Sent to maintainers</h2>${rows(out.reverse(), "", "Nothing has been sent yet.")}</div></section>${ended.length ? `<section><div class="wrap"><h2>Didn’t work out</h2>${rows(ended, "", "")}</div></section>` : ""}` });
}
export function donorPage(login, jobs, cfg) {
  const built = jobs.filter((s) => s.timeline.some((e) => e.type === "submitted" && e.by === login)), checked = jobs.filter((s) => s.timeline.some((e) => e.type === "checked" && e.by === login));
  const caught = jobs.flatMap((s) => s.timeline).filter((e) => e.type === "checked" && e.by === login && !e.pass && e.tokens !== 0).length, merged = built.filter((s) => s.merged && s.build.by === login).length;
  const n = (x, one, many) => `<p><span class="num">${x}</span>${x === 1 ? one : many}</p>`;
  return page(cfg, { title: `${login} · TokenHero`, desc: `What ${login}’s spare AI usage became.`, up: "../../", path: `d/${login}/`, top: `<div><h1>${esc(login)}</h1><p class="lede">What this person’s spare usage became.</p></div>`,
    body: `<section><div class="wrap"><div class="facts" style="margin:0">${n(merged, "fix merged", "fixes merged")}${n(built.length, "fix built", "fixes built")}${n(checked.length, "job checked", "jobs checked")}${n(caught, "problem caught before a maintainer saw it", "problems caught before a maintainer saw them")}</div></div></section><section><div class="wrap"><h2>Jobs</h2>${rows([...new Set([...built, ...checked])], "../../", "")}</div></section>` });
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
