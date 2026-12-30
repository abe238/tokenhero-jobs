// Decides whether to spend leftover usage now. Pure: same reading, settings and time give the same answer.
const HOUR = 3_600_000;
const MIN_LEFT_MIN = 20; // too little time to finish anything before the reset
const one = (n) => Math.round(n * 10) / 10;

/** @returns {{go:boolean, why:string, code:string, spare?:number|null, startAt?:number, resetsAt?:number}} */
export function decide(reading, cfg, now) {
  const no = (code, why, more = {}) => ({ go: false, code, why, ...more });
  if (cfg.paused) return no("paused", "You paused TokenHero. Run `tokenhero resume` to start again.");
  if (reading.paid) return no("paid", "Your plan is used up and new requests cost money. TokenHero never spends money.");
  if (reading.refused) return no("limit", "Your plan's limit is reached, so there is nothing left to give.");
  const w = reading.windows.find((x) => x.name === cfg.window);
  if (!w) return no("no-window", `${reading.source} reports no "${cfg.window}" allowance. It reports: ${reading.windows.map((x) => x.name).join(", ") || "nothing"}. Set "window" to one of those.`);
  const hours = (w.resetsAt - now) / HOUR;
  if (hours <= 0) return no("stale", "The reading is from before your last reset. Try again after you use your agent once.");
  const at = { resetsAt: w.resetsAt };
  if (hours * 60 < MIN_LEFT_MIN) return no("too-late", `Only ${Math.floor(hours * 60)} minutes until the reset, too short to finish a job.`, at);

  const spare = w.used === null ? null : one(Math.max(0, 100 - cfg.reserve_pct - w.used));
  if (spare !== null && spare < 1) return no("reserve", `You have used ${w.used}%. The rest is the ${cfg.reserve_pct}% you keep.`, { ...at, spare });

  // A shorter allowance that is full blocks work until it resets.
  const full = reading.windows.find((x) => x !== w && x.resetsAt > now && x.resetsAt < w.resetsAt && x.used !== null && x.used >= 95);
  if (full) return no("short-window", `Your ${full.name} allowance is ${full.used}% used. Trying again after it resets.`, { ...at, spare });

  // Start early enough to use the spare part. With a five-hour limit, only so much fits in each block.
  const share = 10; // percent of a week that fits in one five-hour block. A guess: it differs by plan.
  let lead = cfg.start_hours;
  if (lead === null) {
    const want = spare ?? 50;
    lead = reading.windows.some((x) => x.name === "five_hour") ? Math.ceil(want / share) * 5 + 2 : (want / cfg.burn_pct_per_hour) * 1.3 + 1;
    lead = Math.min(Math.max(lead, 3), w.name === "seven_day" ? 48 : 8);
  }
  const startAt = w.resetsAt - lead * HOUR;
  if (now < startAt) return no("early", `Your allowance resets in ${one(hours)} hours. Starting ${one(lead)} hours before that, in case you still need it.`, { ...at, spare, startAt });
  return { go: true, code: "go", why: spare === null ? `Your allowance resets in ${one(hours)} hours. How much is left is unknown, so work stops at the first limit.` : `${spare}% would expire in ${one(hours)} hours, after keeping your ${cfg.reserve_pct}%.`, ...at, spare, startAt };
}

/** Learns how fast this donor's jobs use the plan, so the next start time fits better. */
export function learnBurn(cfg, before, after, minutes) {
  const a = before.windows.find((w) => w.name === cfg.window), b = after?.windows.find((w) => w.name === cfg.window);
  if (!a || !b || a.used === null || b.used === null || a.resetsAt !== b.resetsAt || minutes < 5 || b.used <= a.used) return cfg.burn_pct_per_hour;
  return one(Math.max(0.1, cfg.burn_pct_per_hour * 0.7 + ((b.used - a.used) / minutes) * 60 * 0.3));
}
