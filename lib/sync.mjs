// The project's side, run about once an hour: looks at what maintainers did, records it on the job, rebuilds the pages.
import { api, comment, find, jobComments, jobIssues } from "./github.mjs";
import { fold } from "./state.mjs";
import { compose } from "./say.mjs";
import { writeSite } from "./trail.mjs";

/** What the project's repository says about a sent job, as the next event, or null. */
export function outcome(s) {
  if (s.phase === "sent") {
    const pr = api(`repos/${s.pr.repo}/pulls/${s.pr.number}`);
    if (pr.head?.label !== `${s.build.repo.split("/")[0]}:${s.build.branch}`) return { type: "closed", reason: "The pull request that was named is not the one from this job." };
    if (pr.merged_at) return { type: "merged", at: pr.merged_at, sha: pr.merge_commit_sha, by: pr.merged_by?.login ?? "a maintainer" };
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

export function sync(cfg, rules, { out, print = console.log } = {}) {
  const jobs = []; let failed = 0;
  for (const i of jobIssues(cfg.jobs_repo).sort((a, b) => a.number - b.number)) {
    const read = () => fold(i, jobComments(cfg.jobs_repo, i.number), Date.now(), { checksNeeded: rules.checks_needed });
    let s; // one job that can't be read must not keep the others off the pages
    try {
      s = read();
      for (let e; (e = outcome(s)); ) { comment(cfg.jobs_repo, i.number, compose(e)); print(`Job ${s.id}: ${e.type}`); const before = s.timeline.length; s = read(); if (s.timeline.length === before) throw new Error(`recorded "${e.type}" but the job is still ${s.phase}`); }
    } catch (e) { failed++; print(`Job ${i.number}: ${e.message}`); }
    if (s) jobs.push(s);
  }
  const shown = writeSite(jobs, { ...cfg, ...rules }, out);
  print(`${jobs.length} requests, ${shown} pages written${failed ? `, ${failed} FAILED` : ""}.`);
  return { jobs, failed };
}
