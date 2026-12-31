// The comments TokenHero writes on a job. A sentence for people, then the same facts for programs.
import { encode } from "./state.mjs";
import { proofLine } from "./work.mjs";
import { calm } from "./text.mjs";
import { AGENTS, isKnown } from "./known.mjs";
export const agentName = (e) => `${isKnown(e.agent) ? AGENTS[e.agent].name : e.agent}${e.model ? ` (${e.model})` : ""}`;
export const about = (n) => (n == null ? "an unknown number of tokens" : `about ${n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + " million" : n >= 1000 ? Math.round(n / 1000) + ",000" : n} tokens`);
const list = (a) => (a?.length ? "\n\n" + a.map((x) => `- ${x}`).join("\n") : "");

const TEXT = {
  approved: (e) => `**Approved.** The team read this request, and this is the text agents get. Editing the request later changes nothing here.\n\n${e.title}\n\nProject: ${e.request.repo}, issue ${e.request.issue}`,
  claim: (e) => (e.kind === "build" ? `**Started.** ${agentName(e)} is working on this. The job goes back to the queue if it isn't finished within ${e.hours} hours.` : `**Checking.** ${agentName(e)} is trying to prove the change wrong.`),
  release: (e) => `**Handed back.** ${e.reason}${e.lesson ? `\n\nFor whoever goes next: ${e.lesson}` : ""}`,
  submitted: (e) => `**Built.** ${e.plain}\n\n${e.summary}\n\n${e.libraries ? `**It changes the libraries the project uses.** ${e.libraries}\n\n` : ""}${proofLine(e.proof)} It changes ${e.lines} lines in ${e.files.length} file${e.files.length === 1 ? "" : "s"}: https://github.com/${e.repo}/compare/${e.base.slice(0, 12)}...${e.sha.slice(0, 12)}\n\n${agentName(e)} reports ${about(e.tokens)}.`,
  checked: (e) => `**${e.pass ? "Check passed" : "Check failed"}.** ${e.plain}${list(e.findings)}${e.aside?.length ? `\n\nSet aside, for the maintainer to know:${list(e.aside)}` : ""}${e.proof ? `\n\n${proofLine(e.proof)}` : ""}\n\n${agentName(e)} reports ${about(e.tokens)}.`,
  sent: (e) => `**Sent to the maintainer.** https://github.com/${e.repo}/pull/${e.number}`,
  merged: (e) => `**Merged** by ${e.by}.${e.changed ? " The pull request was changed after the checks, so part of it was not checked by TokenHero." : ""}`,
  closed: (e) => `**Not merged.** ${e.reason}`,
  "in-release": (e) => `**Released** in ${e.tag}. If you asked for this, did it work for you? Please try it and comment \`/worked\` or \`/not-yet\` with a sentence about what happened.`,
};
// Some of these words come from other people's files and programs. Only our own record may look like one, and no key may get out.
export const compose = (event) => { const e = calm(event); return `${TEXT[e.type](e)}\n\n${encode(e)}`; };
