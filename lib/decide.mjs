import { ME, MIN_KEEP } from "./config.mjs";
// Decides whether to spend leftover usage now. Pure: same reading, settings and time give the same answer.
const HOUR = 3_600_000;
const MIN_LEFT_MIN = 20; // too little time to finish anything before the reset
/** How much of another allowance may be used. A fifth of the short ones stays free, so the donor can start working at any moment. */
export const capOf = (w) => (["five_hour", "one_day"].includes(w.name) ? 80 : 95);
const one = (n) => Math.round(n * 10) / 10;

/** @returns {{go:boolean, why:string, code:string, spare?:number, startAt?:number, resetsAt?:number}} */
export function decide(reading, cfg, now) {
  const no = (code, why, more = {}) => ({ go: false, code, why, ...more });
  if (cfg.paused) return no("paused", "You paused TokenHero. To start again: " + ME + " resume");
  if (reading.paid) return no("paid", "Your plan is used up and new requests cost money, so TokenHero stops.");
  if (reading.refused) return no("limit", "Your plan's limit is reached, so there is nothing left to give.");
  const w = reading.windows.find((x) => x.name === cfg.window);
  if (!w) return no("no-window", `${reading.source} reports no "${cfg.window}" allowance. It reports: ${reading.windows.map((x) => x.name).join(", ") || "nothing"}. Set "window" to one of those.`);
  const hours = (w.resetsAt - now) / HOUR;
  if (hours <= 0) return no("stale", "The reading is from before your last reset. Try again after you use your agent once.");
  const at = { resetsAt: w.resetsAt };
  if (hours * 60 < MIN_LEFT_MIN) return no("too-late", `Only ${Math.floor(hours * 60)} minutes until the reset, too short to finish a job.`, at);

  const spare = one(Math.max(0, 100 - cfg.reserve_pct - w.used));
  if (spare < 1) return no("reserve", `You have used ${w.used}%. The rest is the ${cfg.reserve_pct}% you keep.`, { ...at, spare });

  // The donor needs the shorter allowance for their own work.
  const full = reading.windows.find((x) => x !== w && x.resetsAt > now && x.used >= capOf(x));
  if (full) return no("short-window", `Your ${full.name} allowance is ${full.used}% used, and the last ${100 - capOf(full)}% stays yours. Trying again after it resets.`, { ...at, spare });

  // Start early enough to use the spare part. With a five-hour limit, only so much fits in each block.
  const share = 8; // percent of a week that fits in the part of a five-hour block TokenHero may use. A guess: it differs by plan.
  let lead = cfg.start_hours;
  if (lead === null) {
    lead = reading.windows.some((x) => x.name === "five_hour") ? Math.ceil(spare / share) * 5 + 2 : (spare / cfg.burn_pct_per_hour) * 1.3 + 1;
    lead = Math.min(Math.max(lead, 3), w.name === "seven_day" ? 48 : 8);
  }
  const startAt = w.resetsAt - lead * HOUR;
  if (now < startAt) return no("early", `Your allowance resets in ${one(hours)} hours. Starting ${one(lead)} hours before that, in case you still need it.`, { ...at, spare, startAt });
  return { go: true, code: "go", why: `${spare}% would expire in ${one(hours)} hours, after keeping your ${cfg.reserve_pct}%.`, ...at, spare, startAt };
}

/** An amount the donor typed: a whole percent, or null. */
export const amountOf = (t) => { const m = /^([1-9][0-9]?)%?$/.exec(String(t ?? "").trim()); return m ? Number(m[1]) : null; };
/** The most a person can pick: whole percents that leave their last part alone. The screen and the start both ask this. */
export const most = (used) => Math.max(0, Math.floor(100 - MIN_KEEP - used + 1e-9));
/** The same rules for an amount the donor picked for one step. Picking it skips the waiting, and nothing else. */
export function decideAmount(reading, cfg, now, amount) {
  const d = decide(reading, { ...cfg, reserve_pct: MIN_KEEP, start_hours: Infinity }, now); if (!d.go) return d;
  const used = reading.windows.find((x) => x.name === cfg.window).used, max = most(used);
  if (!max) return { ...d, go: false, code: "reserve", max, why: `You have used ${used}%. The rest is the ${MIN_KEEP}% you keep.` };
  if (amount > max) return { ...d, go: false, code: "amount", max, why: `The most you can give now is ${max}%. TokenHero always leaves you ${MIN_KEEP}%.` };
  return { ...d, max, stopAt: Math.min(100 - MIN_KEEP, used + amount), why: `This step can use up to ${amount}% of your plan, and can go a little past that. You keep about ${Math.floor(100 - used - amount)}%.` };
}

/** Learns how fast this donor's jobs use the plan, so the next start time fits better. */
export function learnBurn(cfg, before, after, minutes) {
  const a = before.windows.find((w) => w.name === cfg.window), b = after?.windows.find((w) => w.name === cfg.window);
  if (!a || !b || a.resetsAt !== b.resetsAt || minutes < 5 || b.used <= a.used) return cfg.burn_pct_per_hour;
  return one(Math.min(100, Math.max(0.1, cfg.burn_pct_per_hour * 0.7 + ((b.used - a.used) / minutes) * 60 * 0.3)));
}
