// Who accepted the terms, and which version. The team switches this on with "terms" in tokenhero.json, for example "2026-12-30".
import { createInterface } from "node:readline/promises";
import { loadConfig, saveConfig, ME } from "./config.mjs";
import { find } from "./github.mjs";

export const TERMS = "https://tokenhero.org/terms", PRIVACY = "https://tokenhero.org/privacy";
export const REPLY = (version) => `I accept the TokenHero terms (${version})`;
const NOTICE = `TokenHero is free and comes as is. It runs an AI agent and other people's code on this computer, in a sandbox that is not perfect. Your GitHub name, model, token count, and the name and email in your git settings become public. Checking that your AI plan allows this use is up to you.

You must be 18 or older. Read the Terms (${TERMS}) and the Privacy Policy (${PRIVACY}).`;

/** Has this donor accepted the version that counts now? With another GitHub account it is another person. */
export const accepted = (ctx) => !ctx.rules.terms || (ctx.cfg.terms?.version === ctx.rules.terms && ctx.cfg.terms.id === ctx.id);
export const NOT_ACCEPTED = `TokenHero's terms are new or have changed. Please read and accept them yourself, in a terminal window: ${ME} agree`;
/** Asks the person at the keyboard. There is no flag for it, and it does not take an answer from a program. */
export async function agree(ctx, print) {
  if (!ctx.rules.terms) return print("There are no terms to accept yet.");
  if (accepted(ctx)) return print(`You accepted the terms of ${ctx.rules.terms} on ${ctx.cfg.terms.at.slice(0, 10)}.`);
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error(`Only a person can accept the terms. Open a terminal window and type: ${ME} agree`);
  print(`${NOTICE}\n`); const rl = createInterface({ input: process.stdin, output: process.stdout }), said = await rl.question("To accept the Terms, type: I agree\n> "); rl.close();
  if (said.trim().toLowerCase() !== "i agree") throw new Error("Not accepted, so TokenHero won't start any work.");
  saveConfig({ terms: { version: ctx.rules.terms, at: new Date().toISOString(), id: ctx.id } }); ctx.cfg = loadConfig(); print("Accepted. Thank you.");
}

/**
 * A project accepts with a plain reply on one of its issues. The team puts the number of that comment in the project's file, and it is read again every time:
 * it has to be there, unedited, from someone who belongs to the project. Returns why not, or null.
 */
export function projectAccepted(version, project) {
  if (!version) return null;
  const c = Number.isInteger(project.accepted) && find(`repos/${project.repo}/issues/comments/${project.accepted}`), flat = (t) => String(t ?? "").replace(/[*_`>]/g, "").replace(/\s+/g, " ").toLowerCase();
  if (c && c.created_at === c.updated_at && ["OWNER", "MEMBER", "COLLABORATOR"].includes(c.author_association) && flat(c.body).includes(flat(REPLY(version)))) return null;
  return `Someone who can speak for ${project.repo} has to accept the terms first, by replying on their issue: ${REPLY(version)}`;
}
