// The one place where limits on what a job may reach on the donor's computer belong.
// Today it only picks the agents' own built-in modes. See SAFETY.md.
export function guardAgent({ agent, kind, args, env }) {
  return agent === "claude"
    ? { env, args: [...args, "--permission-mode", "auto", ...(kind === "check" ? ["--disallowed-tools", "WebFetch", "WebSearch"] : [])] }
    : { env, args: [...args, "--sandbox", "workspace-write"] };
}
/** Wraps a project's own setup or test command. */
export const guardCommand = (command) => ["/bin/sh", ["-c", command]];
