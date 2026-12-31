// The agents TokenHero can work with. Everything that differs between them starts here, and an agent that is not on this list never runs.
// To add one: a line here, how it runs in agents.mjs, what it may reach in protect.mjs, and how it says what is left of a plan in usage.mjs.
import { homedir } from "node:os";
import { join } from "node:path";

const inHome = (env, ...path) => process.env[env] || join(homedir(), ...path);
export const AGENTS = {
  // name: what people call it. company: whose models do the work. sessions: where the donor's own work with it leaves a trace.
  // linux: whether its sandbox was tried there. marks: what it sets for the programs it starts.
  claude: { name: "Claude Code", company: "anthropic", sessions: () => join(inHome("CLAUDE_CONFIG_DIR", ".claude"), "projects"), linux: false, marks: (e) => e.CLAUDECODE === "1" },
  codex: { name: "Codex", company: "openai", sessions: () => join(inHome("CODEX_HOME", ".codex"), "sessions"), linux: true, marks: (e) => Boolean(e.CODEX_THREAD_ID) },
  pi: { name: "Pi", company: "openai", sessions: () => join(inHome("PI_CODING_AGENT_DIR", ".pi", "agent"), "sessions"), linux: false, marks: (e) => e.PI_CODING_AGENT === "true" },
};
export const isKnown = (id) => typeof id === "string" && Object.hasOwn(AGENTS, id);
export function known(id) { if (!isKnown(id)) throw new Error(`TokenHero doesn't know an agent called ${id}. It works with: ${Object.keys(AGENTS).join(", ")}.`); return AGENTS[id]; }
/** What to start. Our tests put a stand-in here. */
export const program = (id) => { known(id); return process.env[`TOKENHERO_${id.toUpperCase()}`] || id; };
