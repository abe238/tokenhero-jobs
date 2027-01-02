// A job is a GitHub issue. Its state is worked out from the issue and its comments, oldest first, and nothing else.
// Everyone who reads the same comments gets the same answer, so claims need no server: the first valid claim wins.
const HOUR = 3_600_000, MIN_CHECKS = 2;
export const MAX_ATTEMPTS = 3; // then a person looks at it
const TEAM = ["OWNER", "MEMBER", "COLLABORATOR"];

export const encode = (event) => `<!-- tokenhero ${JSON.stringify(event).replace(/[<>]/g, (c) => (c === "<" ? "\\u003c" : "\\u003e"))} -->`;
/** Anyone can write a comment, so a record is only the last thing in it, and every field has the kind of value it should have. */
export function decode(body) {
  const text = String(body ?? "").trimEnd(), at = text.lastIndexOf("<!-- tokenhero ");
  if (at < 0 || !text.endsWith(" -->")) return null;
  let raw; try { raw = JSON.parse(text.slice(at + 15, -4)); } catch { return null; }
  return raw && typeof raw === "object" && typeof raw.type === "string" ? typed(raw) : null;
}
/** Claude Code takes a short name such as "sonnet" and reports the full one. Without a name, TokenHero asks it for Sonnet. */
export const sameModel = (a, b) => {
  const [x, y] = [a, b].map((m) => String(m.model ?? (m.agent === "claude" ? "sonnet" : "")).replace(/\[[^\]]*\]$/, "")); // without "[1m]", the size of its memory
  return a.agent === b.agent && (x === y || (a.agent === "claude" && (x.includes(y) || y.includes(x))));
};
const WORDS = { type: 20, kind: 10, run: 40, agent: 20, model: 60, v: 20, sha: 40, base: 40, repo: 140, branch: 200, title: 200, summary: 3000, plain: 1000, notes: 3000, reason: 1000, terms: 20, lesson: 1000, libraries: 1000, tag: 100, url: 300, at: 40, by: 60, command: 300, before: 20, new_tests_alone: 20, after: 20 };
const NUMBERS = ["hours", "lines", "tokens", "minutes", "number"], YES_NO = ["pass", "failed", "proven", "changed"], LISTS = { findings: 8, aside: 8, files: 300 };
/** What the team read and approved. Agents only ever see this copy, so editing the request later changes nothing. */
function asked(r) {
  const t = (k) => (typeof r[k] === "string" ? r[k].slice(0, 4000) : "");
  return { who: t("who"), problem: t("problem"), done_when: t("done_when"), affects: t("affects"), repo: /^[\w.-]+\/[\w.-]+$/.test(r.repo ?? "") && !/(^|\/)\.\.?(\/|$)/.test(r.repo) ? r.repo : null, issue: Number.isInteger(r.issue) && r.issue > 0 ? r.issue : null, digest: t("digest") };
}
function typed(raw, inside = false) {
  const e = {};
  for (const [k, v] of Object.entries(raw)) {
    if (Object.hasOwn(WORDS, k)) { if (typeof v === "string") e[k] = v.slice(0, WORDS[k]); }
    else if (NUMBERS.includes(k)) { if (typeof v === "number" && v >= 0) e[k] = v; }
    else if (YES_NO.includes(k)) e[k] = v === true;
    else if (Object.hasOwn(LISTS, k)) e[k] = Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, LISTS[k]).map((x) => x.slice(0, 1000)) : [];
    else if (k === "proof" && !inside && v && typeof v === "object") e.proof = typed(v, true); // one level and no deeper: a stranger could nest it a thousand times
    else if (k === "request" && !inside && v && typeof v === "object") e.request = asked(v);
  }
  if (e.url && !e.url.startsWith("https://github.com/")) delete e.url;
  return e;
}

/** The team's own files: tokenhero.json and donors.json. Without a readable list of donors nobody counts, so a missing one is an error. */
export function teamRules(settings, donors) {
  const t = JSON.parse(settings ?? "null"), d = JSON.parse(donors ?? "null");
  if (!t || !Array.isArray(d?.donors) || d.donors.some((x) => !Number.isInteger(x.id) || (x.until !== undefined && Number.isNaN(Date.parse(x.until))))) throw new Error("The jobs repository has no readable tokenhero.json and donors.json.");
  return { checksNeeded: Math.max(MIN_CHECKS, Number(t.checks_needed) || 0), donors: new Map(d.donors.map((x) => [x.id, { trusted: x.trusted === true, until: x.until ? Date.parse(x.until) : Infinity }])), minVersion: String(t.min_version ?? "0"), auto: t.auto === true, hourly: t.hourly === true, terms: typeof t.terms === "string" && t.terms ? t.terms : null };
}

/** Reads the answers of a GitHub issue form ("### Question" followed by the answer). */
export function parseForm(body) {
  const out = {};
  for (const part of String(body ?? "").replace(/\r/g, "").split(/^### /m).slice(1)) {
    const cut = part.indexOf("\n");
    const value = part.slice(cut + 1).trim();
    out[part.slice(0, cut).trim().toLowerCase()] = value === "_No response_" ? "" : value;
  }
  return out;
}

export function parseRequest(issue) {
  const f = parseForm(issue.body);
  const link = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)/.exec(f["issue in the project"] ?? "");
  return {
    who: f["who runs into it?"] ?? f["who needs this?"] ?? "", problem: f["what is wrong?"] ?? "", done_when: f["how will you know it is fixed?"] ?? "",
    affects: f["how many people does it affect?"] ?? "", repo: link?.[1] ?? null, issue: link ? Number(link[2]) : null,
  };
}

const blank = (issue, labels, needed) => ({
  id: issue.number, title: issue.title, url: issue.html_url, asked_by: issue.user.login, asked_at: issue.created_at,
  request: parseRequest(issue), practice: labels.includes("practice"), checks_needed: needed,
  phase: "requested",
  lease: null, checking: [], build: null, checks: [], pr: null, merged: null, released: null, helped: null,
  lessons: [], attempts: 0, timeline: [{ at: issue.created_at, by: issue.user.login, type: "asked" }], ignored: [],
});

/**
 * @param issue  GitHub issue (REST shape)
 * @param comments  its comments, any order
 * phases: requested, open, building, checking, ready, sent, merged, released, helped, closed, stopped
 */
export function fold(issue, comments, now = Date.now(), { checksNeeded = 2, donors = null } = {}) {
  const labels = (issue.labels ?? []).map((l) => l.name ?? l);
  const s = blank(issue, labels, checksNeeded);
  const log = (c, type, more = {}) => s.timeline.push({ at: c.created_at, by: c.user.login, type, ...more });
  // GitHub's number for an account never changes hands. A name can be given up and taken by someone else.
  const donor = (c) => (donors ? donors.get(c.user.id) : { trusted: true, until: Infinity }), trusted = (x) => x.trusted;
  const expire = (t) => {
    if (s.lease && s.lease.until <= t) { s.timeline.push({ at: new Date(s.lease.until).toISOString(), by: s.lease.by, type: "lapsed", kind: "build" }); s.lease = null; s.phase = "open"; }
    for (const l of s.checking.filter((x) => x.until <= t)) s.timeline.push({ at: new Date(l.until).toISOString(), by: l.by, type: "lapsed", kind: "check" });
    s.checking = s.checking.filter((x) => x.until > t);
  };
  let late = []; // checks still running when another check already sent the change back: what they find is still worth keeping
  const back = () => { late.push(...s.checking.map((x) => ({ ...x, sha: s.build?.sha }))); s.phase = s.attempts >= MAX_ATTEMPTS ? "stopped" : "open"; s.lease = null; s.checking = []; };

  for (const c of [...comments].sort((a, b) => a.id - b.id)) {
    const t = Date.parse(c.created_at), by = c.user.login, team = TEAM.includes(c.author_association) || by === "github-actions[bot]";
    expire(t);
    const say = /^\/(worked|not-yet|helped|not-helped|retry)\b[ \t]*(.*)/s.exec(c.body?.trim() ?? "");
    if (say) {
      if (say[1] === "retry" && team && ["stopped", "ready", "building", "checking"].includes(s.phase)) { s.attempts = 0; back(); log(c, "retry"); } // also the way out when a job is stuck with someone
      else if (say[1] !== "retry" && (by === s.asked_by || team) && ["merged", "released"].includes(s.phase)) {
        s.helped = { yes: ["worked", "helped"].includes(say[1]), note: say[2].trim().slice(0, 500), by, at: c.created_at };
        log(c, s.helped?.yes ? "helped" : "not-helped", { note: s.helped.note });
        if (s.helped.yes) s.phase = "helped";
      }
      continue;
    }
    const e = decode(c.body);
    if (!e) continue;
    const skip = (why) => s.ignored.push({ id: c.id, by, type: e.type, why });
    // Changing a comment afterwards would rewrite history, so an edited one no longer counts.
    if (c.updated_at && c.updated_at !== c.created_at) { skip("edited after posting"); continue; }
    const until = t + Math.min(Math.max(e.hours || 3, 0.25), 3) * HOUR;

    if (e.type === "approved") {
      if (!team) skip("only the TokenHero team approves a request");
      else if (!labels.includes("approved") || !e.request?.repo || !e.request.issue) skip("not a complete approval");
      else if (!["requested", "open", "stopped"].includes(s.phase)) skip(`job is ${s.phase}`);
      else { s.title = e.title || s.title; s.request = e.request; if (s.phase === "requested") s.phase = "open"; log(c, "approved"); }
      continue;
    }
    const giver = donor(c), listed = giver && giver.until > t;
    if (!listed && (["claim", "submitted", "checked", "sent"].includes(e.type) || (e.type === "release" && !team))) { skip("not on the list of donors"); continue; }

    if (e.type === "claim" && e.kind === "build") {
      if (s.phase !== "open") { skip(`job is ${s.phase}`); continue; }
      s.lease = { by, run: e.run, from: t, until, agent: e.agent, model: e.model }; s.phase = "building"; log(c, "claimed", { kind: "build", agent: e.agent, model: e.model });
    } else if (e.type === "claim" && e.kind === "check") {
      const taken = [...s.checks, ...s.checking];
      if (s.phase !== "checking") skip(`job is ${s.phase}`);
      else if (taken.length >= s.checks_needed) skip("enough checkers");
      else if (by === s.build.by && !s.practice) skip("builders can't check their own work");
      else if (taken.some((x) => (s.practice ? sameModel(x, e) : x.by === by))) skip("already checked by the same person or agent");
      else if (taken.length === s.checks_needed - 1 && !giver.trusted && !taken.some(trusted)) skip("the last check is kept for someone the team trusts");
      else { s.checking.push({ by, run: e.run, from: t, until, agent: e.agent, model: e.model, trusted: giver.trusted }); log(c, "claimed", { kind: "check", agent: e.agent, model: e.model }); }
    } else if (e.type === "release") {
      const own = (x) => x?.run === e.run && (x.by === by || team), mine = own(s.lease), check = s.checking.find(own); // the team can end a claim too
      if (!mine && !check) { skip("no such claim"); continue; }
      if (e.lesson) s.lessons.push({ by, at: c.created_at, text: String(e.lesson).slice(0, 1000) });
      log(c, "released-claim", { kind: mine ? "build" : "check", reason: e.reason, lesson: e.lesson });
      if (mine) { if (e.failed) s.attempts++; back(); } else s.checking = s.checking.filter((x) => x !== check);
    } else if (e.type === "submitted") {
      if (s.lease?.run !== e.run || s.lease.by !== by) { skip("no such claim"); continue; }
      if (![e.sha, e.base].every((x) => /^[0-9a-f]{40}$/.test(x ?? "")) || !/^[\w.-]+\/[\w.-]+$/.test(e.repo ?? "") || !/^tokenhero\/[\w-]+$/.test(e.branch ?? "")) { skip("no commit"); continue; }
      s.build = { by, run: e.run, agent: e.agent, model: e.model, at: c.created_at, repo: e.repo, branch: e.branch, sha: e.sha, base: e.base, title: e.title, summary: e.summary, plain: e.plain, notes: e.notes, libraries: e.libraries, proof: e.proof, files: e.files, lines: e.lines, tokens: e.tokens, minutes: e.minutes };
      s.attempts++; s.lease = null; s.checks = []; s.phase = s.checks_needed ? "checking" : "ready";
      log(c, "submitted", { sha: e.sha, summary: e.summary, plain: e.plain, proof: e.proof, lines: e.lines, tokens: e.tokens, agent: e.agent, model: e.model });
    } else if (e.type === "checked") {
      const mine = s.checking.find((x) => x.run === e.run && x.by === by), after = late.find((x) => x.run === e.run && x.by === by && x.sha === e.sha && x.until > t);
      if (after) {
        late = late.filter((x) => x !== after); log(c, "checked", { run: e.run, agent: e.agent, model: e.model, pass: e.pass === true, plain: e.plain, findings: e.findings ?? [], aside: e.aside ?? [], proof: e.proof, tokens: e.tokens, minutes: e.minutes, late: true });
        if (e.pass !== true && s.phase !== "closed") s.lessons.push({ by, at: c.created_at, text: [e.plain, ...(e.findings ?? [])].join(" ").slice(0, 1000) });
        continue;
      }
      if (!mine) { skip("no such claim"); continue; }
      if (e.sha !== s.build.sha) { skip("checked a different commit"); continue; }
      s.checking = s.checking.filter((x) => x !== mine);
      if (s.practice && e.pass === true && s.checks.some((x) => sameModel(x, e))) { skip("already checked by the same model"); continue; } // a short name can turn out to be that one. A problem it found still counts
      const check = { by, trusted: mine.trusted, agent: e.agent, model: e.model, at: c.created_at, pass: e.pass === true, plain: e.plain, findings: e.findings ?? [], aside: e.aside ?? [], proof: e.proof, tokens: e.tokens, minutes: e.minutes };
      s.checks.push(check); log(c, "checked", { ...check, run: e.run });
      if (!check.pass) { s.lessons.push({ by, at: c.created_at, text: [e.plain, ...(e.findings ?? [])].join(" ").slice(0, 1000) }); back(); }
      else if (s.checks.length >= s.checks_needed) s.phase = "ready";
    } else if (e.type === "sent") {
      if (s.phase !== "ready" || by !== s.build.by) { skip(s.phase === "ready" ? "only the builder sends it" : `job is ${s.phase}`); continue; }
      s.pr = { repo: s.request.repo, number: Number(e.number), url: `https://github.com/${s.request.repo}/pull/${Number(e.number)}`, at: c.created_at }; s.phase = "sent"; log(c, "sent", { url: s.pr.url });
    } else if (["merged", "closed", "in-release"].includes(e.type)) {
      if (!team) { skip("only the TokenHero project records this"); continue; }
      if (e.type === "merged" && s.phase === "sent") { s.phase = "merged"; s.merged = { at: e.at, sha: e.sha, by: e.by, changed: e.changed === true }; log(c, "merged", { at_source: e.at, merged_by: e.by, changed: e.changed === true }); }
      else if (e.type === "closed" && s.phase === "sent") { s.phase = "closed"; log(c, "closed", { reason: e.reason }); }
      else if (e.type === "in-release" && s.merged && !s.released) { if (s.phase === "merged") s.phase = "released"; s.released = { tag: e.tag, url: e.url, at: e.at }; log(c, "in-release", { tag: e.tag, url: e.url }); }
      else skip(`job is ${s.phase}`);
    } else skip("unknown step");
  }
  expire(now);
  if (issue.state === "closed" && ["requested", "open", "building", "checking", "ready", "stopped"].includes(s.phase)) s.phase = "closed";
  return s;
}
