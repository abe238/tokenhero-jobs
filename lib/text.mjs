// Words that came from outside. They are shown, stored and passed on as data, and never trusted to be harmless.
// Characters that can hide something: control codes, right-to-left switches, and characters without width.
const HIDDEN = "\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u00ad\\u061c\\u180e\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff\\u{e0000}-\\u{e01ef}";
export const hasHidden = (t) => new RegExp(`[${HIDDEN}]`, "u").test(t);

/** For the terminal, where a hidden character could change what a person sees. The breaks calm() puts in are left out: they are ours. */
export const visible = (t) => String(t).replace(/\r\n/g, "\n").replace(/([@<!])\u200b/g, "$1").replace(new RegExp(`[${HIDDEN}]`, "gu"), (c) => `\\u{${c.codePointAt(0).toString(16)}}`);

/** Common shapes of keys and passwords. It can't know every one, and SAFETY.md says so. */
const SECRET = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{40,}|sk-(?:ant-|proj-)?[\w-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{35}|xox[abeoprs]-[\w-]{10,}|glpat-[\w-]{20,}|npm_[A-Za-z0-9]{36}|pypi-[\w-]{40,}|[rs]k_live_\w{20,}|eyJ[\w-]{15,}\.eyJ[\w-]{15,}\.[\w-]{15,})/;
export const hasSecret = (t) => SECRET.test(t);

/** Words that go into public comments and pull requests. No calls to strangers, no pictures or page code, no lookalike records, no keys. */
export function calm(v) {
  if (typeof v === "string") return v.replace(new RegExp(SECRET, "g"), "[removed: it looked like a key]").replace(/@(?=[A-Za-z0-9])/g, "@\u200b").replace(/<(?=!--|\/?[a-z][a-z0-9-]*[\s>/])/gi, "<\u200b").replace(/!(?=\[)/g, "!\u200b").slice(0, 3000);
  if (Array.isArray(v)) return v.map(calm);
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, calm(x)])) : v;
}
