// The screen for a terminal: arrow keys, and a slider for the amount. What a key does is worked out apart from the drawing, so it can be tested.
import { emitKeypressEvents } from "node:readline";

/** state: {view: "go" | "later", i (chosen line), amount, end}. Returns the next state; `end` says what the person decided. */
export function press(st, key, s) {
  const k = key?.name ?? key?.sequence, list = st.view === "go" ? s.jobs : s.requests, n = Math.max(1, list.length);
  if (k === "q" || k === "escape" || (key?.ctrl && k === "c")) return { ...st, end: { do: "leave" } };
  if (k === "up") return { ...st, i: (st.i + n - 1) % n };
  if (k === "down") return { ...st, i: (st.i + 1) % n };
  if (st.view === "go") {
    const to = (v) => ({ ...st, amount: Math.min(s.amounts.max, Math.max(0, v)) });
    if (k === "left") return to(st.amount - 1); if (k === "right") return to(st.amount + 1);
    if (k === "l") return { ...st, end: { do: "later" } };
    if (k === "return") return { ...st, end: st.amount ? { do: "run", job: s.jobs[st.i].job, part: s.jobs[st.i].role, amount: st.amount } : { do: "nothing" } };
  } else {
    if (k === "m" && s.more_from) return { ...st, end: { do: "more", from: s.more_from } };
    if (k === "return" && s.requests[st.i]) return { ...st, end: { do: "keep", key: s.requests[st.i].key } };
  }
  return st;
}
const WIDE = 40;
export function draw(st, s) {
  const mark = (i) => (i === st.i ? "> " : "  ");
  if (st.view === "later") return [...s.requests.map((r, i) => `${mark(i)}${r.n}. ${r.project}: ${r.title}\n     ${r.about} ${r.status}`), "", `Up and down to move. Enter keeps one ready.${s.more_from ? " M shows more." : ""} Q leaves.`].join("\n");
  const fill = Math.round((st.amount / s.amounts.max) * WIDE);
  return [...s.jobs.map((j, i) => `${mark(i)}Job ${j.job}, ${j.project}: ${j.title} (${j.part})`), "", "How much can this step use?", `  [${"=".repeat(fill)}${"-".repeat(WIDE - fill)}]  ${st.amount ? `up to ${st.amount}%, you keep about ${s.left - st.amount}%` : "nothing this time"}`, "  A step can go a little past its amount.", "", `Left and right change the amount.${s.jobs.length > 1 ? " Up and down pick the job." : ""} Enter says go. L shows later requests. Q leaves.`].join("\n");
}
/** Shows it until the person decides. The terminal is put back whatever happens. */
export function choose(s, show, { input = process.stdin, output = process.stdout } = {}) {
  let st = { view: s.can_start && !s.later ? "go" : "later", i: 0, amount: s.amounts?.suggested ?? 0, end: null }, rows = 0;
  const wide = () => output.columns || 80, height = (t) => t.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil([...l].length / wide())), 0);
  const paint = () => { const t = show(draw(st, s)); if (rows) output.write(`\x1b[${rows}A\r\x1b[J`); output.write(t + "\n"); rows = height(t); };
  return new Promise((resolve, reject) => {
    const back = () => { input.off("keypress", on); input.setRawMode(false); input.pause(); process.off("exit", raw); };
    const raw = () => { try { input.setRawMode(false); } catch {} };
    const on = (_, key) => { try { st = press(st, key, s); paint(); if (st.end) { back(); resolve(st.end); } } catch (e) { back(); reject(e); } };
    process.on("exit", raw); emitKeypressEvents(input); input.setRawMode(true); input.resume(); input.on("keypress", on); paint();
  });
}
