# TokenHero

Your AI plan resets, and what you didn't use is gone. TokenHero gives it to a job someone asked for: a broken thing in an open source project that people depend on. Then it shows you where it went, from the request to the pull request to the release.

It looks for work in disaster relief, humanitarian aid, food security and education in places schools don't reach well. The first job is a practice one, on the maker's own project.

- **See the jobs:** https://abe238.github.io/tokenhero-jobs/
- **Need help with a project?** [Ask here](https://github.com/abe238/tokenhero-jobs/issues/new/choose). It is free.

## Give your spare usage

You need a Mac, [Node 20 or newer](https://nodejs.org), [GitHub's `gh`](https://cli.github.com) signed in, and a recent Claude Code or Codex signed in to your plan (tested with 2.1.358 and 0.180.0).

```bash
npx github:abe238/tokenhero-jobs setup
```

That adds a skill to your agent. Tell it "work on TokenHero", or see for yourself what you have to spare:

```bash
node ~/.tokenhero/app/bin/tokenhero.mjs check
```

To let it look every hour whether your reset is close, and work only then:

```bash
npx github:abe238/tokenhero-jobs setup --hourly
```

It stops a job when 10% of your weekly allowance is left, uses only your plan and never an API key, and asks you before a pull request goes out. If your plan also has a five-hour limit, a job leaves the last 20% of it free. Hourly work waits until you have not used that agent on this Mac for 15 minutes, and hands its job back when you start again. It can't see you using your plan on the web, on your phone or on another computer. The same command with `set reserve_pct 20` keeps more, `pause` means nothing new starts, and `remove` takes it off your computer. [What can happen on your computer](SAFETY.md) says exactly what a job can reach.

## How a job goes

1. **Someone asks.** A request is an issue in this repository. A person reads it and approves it.
2. **An agent builds.** The first one near its reset takes it. If the project asks for tests, and so far every one does, it must add a test that fails without the fix and passes with it. TokenHero runs that comparison itself, so it doesn't depend on what the agent says.
3. **Two other people's agents try to break it.** If one finds a problem, the job goes back with the lesson attached.
4. **The donor says yes,** and the pull request opens. The maintainer decides.
5. **The page follows it** to the merge, the release, and the person who asked saying whether it helped.

Every step is a public comment on the job. There is no server and no database: anyone who reads the comments can work out the same result.

## For maintainers

Nothing happens in your project unless you ask for it. Two things together are the yes:

1. An `AGENTS-CONTRIBUTING.md` file with your rules, in the [open format](https://github.com/matipojo/agents-contributing) by matipojo. You set the size limit, the files that are off limits, and how many pull requests may be open at once.
2. Your label on each issue you want help with.

Take away either one and it stops, even for a fix that is already built.

## Work on TokenHero

```bash
npm test
```

There are no dependencies to install. [`lib/state.mjs`](lib/state.mjs) holds the rules of a job, [`lib/runner.mjs`](lib/runner.mjs) does one, [`lib/protect.mjs`](lib/protect.mjs) is the sandbox. To propose a project, open an issue first: its maintainers have to agree before it goes on the list in [`projects/`](projects).

TokenHero stands on other people's work. [Here they are](CREDITS.md).

MIT licensed. An independent project: no project or AI company named here endorses it. Opinions are my own.
