// The project's side, run about once an hour: looks at what maintainers did, records it on the job, rebuilds the pages.
import { api, comment, find, jobComments, jobIssues } from "./github.mjs";
import { fold, teamRules } from "./state.mjs";
import { compose } from "./say.mjs";
import { writeSite } from "./trail.mjs";

/** What the project's repository says about a sent job, as the next event, or null. */
export function outcome(s) {
  if (s.phase === "sent") {
    const pr = api(`repos/${s.pr.repo}/pulls/${s.pr.number}`);
    if (pr.head?.label !== `${s.build.repo.split("/")[0]}:${s.build.branch}`) return { type: "closed", reason: "The pull request that was named is not the one from this job." };
    if (pr.merged_at) return { type: "merged", at: pr.merged_at, sha: pr.merge_commit_sha, by: pr.merged_by?.login ?? "a maintainer", changed: pr.head?.sha !== s.build.sha };
    if (pr.state === "closed") return { type: "closed", reason: "The maintainer closed the pull request." };
  }
  if (s.merged && !s.released) {
    const later = api(`repos/${s.pr.repo}/releases?per_page=30`).filter((r) => !r.draft && Date.parse(r.published_at) >= Date.parse(s.merged.at)).reverse();
    for (const r of later) { // the first release that really contains the merge
      const c = find(`repos/${s.pr.repo}/compare/${s.merged.sha}...${encodeURIComponent(r.tag_name)}`);
      if (["ahead", "identical"].includes(c?.status)) return { type: "in-release", tag: r.tag_name, url: r.html_url, at: r.published_at };
    }
  }
  return null;
}

/** Each donor holds one job at a time. The first claim stays, and the others go back to the queue. */
export function extraClaims(jobs) {
  const held = jobs.filter((s) => !s.practice).flatMap((s) => [s.lease && { ...s.lease, kind: "build" }, ...s.checking.map((x) => ({ ...x, kind: "check" }))].filter(Boolean).map((x) => ({ id: s.id, ...x }))).sort((a, b) => a.from - b.from), first = new Map();
  return held.filter((x) => { if (!first.has(x.by)) first.set(x.by, x.id); return first.get(x.by) !== x.id; });
}

export function sync(cfg, rules, donors, { out, print = console.log } = {}) {
  const jobs = []; let failed = 0;
  const team = teamRules(JSON.stringify(rules), JSON.stringify(donors));
  for (const i of jobIssues(cfg.jobs_repo).filter((i) => i.labels.some((l) => l.name === "approved")).sort((a, b) => a.number - b.number)) {
    const read = () => fold(i, jobComments(cfg.jobs_repo, i.number), Date.now(), team);
    let s; // one job that can't be read must not keep the others off the pages
    try {
      s = read();
      for (let e; (e = outcome(s)); ) { comment(cfg.jobs_repo, i.number, compose(e)); print(`Job ${s.id}: ${e.type}`); const before = s.timeline.length; s = read(); if (s.timeline.length === before) throw new Error(`recorded "${e.type}" but the job is still ${s.phase}`); }
    } catch (e) { failed++; print(`Job ${i.number}: ${e.message}`); }
    if (s) jobs.push(s);
  }
  for (const x of extraClaims(jobs)) { comment(cfg.jobs_repo, x.id, compose({ type: "release", kind: x.kind, run: x.run, reason: "This donor already holds another job, and each donor holds one at a time." })); print(`Job ${x.id}: freed a second claim`); }
  const shown = writeSite(jobs, { ...cfg, ...rules }, out);
  print(`${jobs.length} requests, ${shown} pages written${failed ? `, ${failed} FAILED` : ""}.`);
  return { jobs, failed };
}
