// The comments TokenHero writes on a job. A sentence for people, then the same facts for programs.
import { encode } from "./state.mjs";
import { proofLine } from "./work.mjs";
const AGENT = { claude: "Claude Code", codex: "Codex" };
export const agentName = (e) => `${AGENT[e.agent] ?? e.agent}${e.model ? ` (${e.model})` : ""}`;
export const about = (n) => (n == null ? "an unknown number of tokens" : `about ${n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, "") + " million" : n >= 1000 ? Math.round(n / 1000) + ",000" : n} tokens`);
const list = (a) => (a?.length ? "\n\n" + a.map((x) => `- ${x}`).join("\n") : "");

const TEXT = {
  claim: (e) => (e.kind === "build" ? `**Started.** ${agentName(e)} is working on this. The job goes back to the queue if it isn't finished within ${e.hours} hours.` : `**Checking.** ${agentName(e)} is trying to prove the change wrong.`),
  release: (e) => `**Handed back.** ${e.reason}${e.lesson ? `\n\nFor whoever goes next: ${e.lesson}` : ""}`,
  submitted: (e) => `**Built.** ${e.plain}\n\n${e.summary}\n\n${proofLine(e.proof)} It changes ${e.lines} lines in ${e.files.length} file${e.files.length === 1 ? "" : "s"}: https://github.com/${e.repo}/compare/${e.base.slice(0, 12)}...${e.sha.slice(0, 12)}\n\n${agentName(e)} reports ${about(e.tokens)}.`,
  checked: (e) => `**${e.pass ? "Check passed" : "Check failed"}.** ${e.plain}${list(e.findings)}${e.proof ? `\n\n${proofLine(e.proof)}` : ""}\n\n${agentName(e)} reports ${about(e.tokens)}.`,
  sent: (e) => `**Sent to the maintainer.** https://github.com/${e.repo}/pull/${e.number}`,
  merged: (e) => `**Merged** by ${e.by}.`,
  closed: (e) => `**Not merged.** ${e.reason}`,
  "in-release": (e) => `**Released** in ${e.tag}. If you asked for this, please try it and comment \`/helped\` or \`/not-helped\` with a sentence about what happened.`,
};
// Some of these words come from other people's files and programs. Only our own record may look like one.
export const compose = (e) => `${TEXT[e.type](e).replace(/<!--/g, "<!\u200b--")}\n\n${encode(e)}`;
