// Ends the agent when TokenHero is gone, however that happened: a crash, a forced quit, a closed window. The agent has a group of its own, so without this
// it would go on using the plan with nobody watching the limits. TokenHero holds the other end of this program's input. The system closes it when TokenHero ends.
const group = -Number(process.argv[2]);
const end = (signal) => { try { process.kill(group, signal); } catch {} };
for (const s of ["SIGINT", "SIGHUP", "SIGTERM"]) process.on(s, () => {}); // a closed window must not end this first
process.stdin.on("error", () => {}).on("close", () => { end("SIGTERM"); setTimeout(() => end("SIGKILL"), 2000); }).resume();
