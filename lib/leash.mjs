// Starts the agent, and ends it when TokenHero is gone, however that happened: a crash, a forced quit, a closed window. Without this the agent would go on using
// the plan with nobody watching the limits. TokenHero starts only this program, so there is no moment when the agent runs without it.
// TokenHero holds the other end of file 3. The system closes it when TokenHero ends. This program leads the group, and the agent and what it starts are in it.
import { spawn } from "node:child_process";
import { Socket } from "node:net";
let gone = false;
const end = (signal) => { try { process.kill(-process.pid, signal); } catch {} };
for (const s of ["SIGINT", "SIGHUP", "SIGTERM"]) process.on(s, () => {}); // the agent gets these too, and may need a moment. This one stays to see it through
const [bin, ...args] = process.argv.slice(2), agent = spawn(bin, args, { stdio: "inherit" });
agent.on("error", (e) => { console.error(e.message); process.exit(127); });
agent.on("exit", (code) => { if (gone) end("SIGKILL"); process.exit(code ?? 1); });
new Socket({ fd: 3 }).on("error", () => {}).on("close", () => { gone = true; end("SIGTERM"); setTimeout(() => end("SIGKILL"), 2000); }).resume();
