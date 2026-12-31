// Runs inside the Linux sandbox during a project's setup. There is no network in there, so this passes calls to the one door TokenHero opened.
import { createServer, connect } from "node:net";
const [, , door, port] = process.argv;
createServer((c) => { const d = connect(door); c.on("error", () => d.destroy()); d.on("error", () => c.destroy()); c.pipe(d).pipe(c); }).listen(Number(port), "127.0.0.1", () => console.log("open"));
