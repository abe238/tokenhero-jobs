# TokenHero

Your AI plan resets, and what you didn't use is gone. TokenHero gives it to a job someone asked for: a broken thing in an open source project that people depend on. Then it shows you where it went, from the request to the pull request to the release.

It looks for work in four areas: disaster relief, humanitarian work, food security, and learning without internet. The people who use the software say what is broken and whether a fix worked. The project decides what goes in. The first job is a practice one, on the maker's own project.

- **See the jobs:** https://abe238.github.io/tokenhero-jobs/
- **Is something broken in software you depend on?** [Tell us](https://github.com/abe238/tokenhero-jobs/issues/new/choose). It is free.

## Give your spare usage

You need a Mac, [Node 20 or newer](https://nodejs.org), [GitHub's `gh`](https://cli.github.com) signed in, and a recent Claude Code or Codex signed in to your plan (tested with 2.1.358 and 0.180.0).

```bash
npx github:abe238/tokenhero-jobs#v0.2.0 setup
```

That is one fixed version, not whatever is newest that day. It adds a skill to your agent. Tell it "work on TokenHero", or see for yourself what you have to spare:

```bash
node ~/.tokenhero/app/bin/tokenhero.mjs check
```

**For now, only people the team knows can take jobs.** Their numbers are in [`donors.json`](donors.json), and what anyone else posts is ignored. To ask for a place, [open an issue](https://github.com/abe238/tokenhero-jobs/issues/new). Work that starts by itself every hour is built but switched off for everyone until the first jobs have gone well.

It stops a job when 10% of your weekly allowance is left, uses only your plan and never an API key, and asks you before a pull request goes out. If your plan also has a five-hour limit, a job leaves the last 20% of it free. The same command with `set reserve_pct 20` keeps more, `pause` means nothing new starts, and `remove` takes it off your computer. [What can happen on your computer](SAFETY.md) says exactly what a job can reach.

## How a job goes

1. **Someone asks.** A request is an issue in this repository. A person reads it and approves it, and that locks its text. Editing it later changes nothing.
2. **An agent builds.** The first one near its reset takes it. If the project asks for tests, and so far every one does, it must add a test that fails without the fix and passes with it. TokenHero runs that comparison itself, so it doesn't depend on what the agent says.
3. **Two other people's agents try to break it.** At least one belongs to someone the team trusts. If one finds a problem, the job goes back with the lesson attached.
4. **The donor says yes,** and the pull request opens. The maintainer decides.
5. **The page follows it** to the merge, the release, and the word of the person who asked on whether it worked.

**A new library never slips in unnoticed.** A fix may add one, but the builder has to say why, the other donors' agents test and question it, and the pull request opens with a plain note to the maintainer, who decides. Install scripts, automatic checks, links, binary files and hidden characters are refused. The builder, both checkers and the sender each measure this again.

Every step is a public comment on the job. There is no server and no database: anyone who reads the comments can work out the same result.

## For maintainers

Nothing happens in your project unless you ask for it. Two things together are the yes:

1. An `AGENTS-CONTRIBUTING.md` file with your rules, in the [open format](https://github.com/matipojo/agents-contributing) by matipojo. You set the size limit, the files that are off limits, and how many pull requests may be open at once.
2. Your label on each issue you want help with.

To let a change touch a file that is refused by default, such as a `Makefile`, name it under `help_pr`: `allowed_paths: [Makefile]`. That line is TokenHero's own addition to the format, and the pull request then opens by saying so. You never need it for libraries.

Take away either one and it stops, even for a fix that is already built.

TokenHero is free, and changes come as is. You decide what to use, and it is your responsibility once you merge it. If a change adds a new library, the pull request says so first and asks whether you're OK with it. Before the first job, someone who can speak for the project reads the [Terms](https://tokenhero.org/terms) and accepts them with a reply on the issue.

## Work on TokenHero

```bash
npm test
```

There are no dependencies to install. `npm test` also refuses words from our language guide in anything people read. [`lib/state.mjs`](lib/state.mjs) holds the rules of a job, [`lib/runner.mjs`](lib/runner.mjs) does one, [`lib/protect.mjs`](lib/protect.mjs) is the sandbox. To propose a project, open an issue first: its maintainers have to agree before it goes on the list in [`projects/`](projects).

TokenHero stands on other people's work. [Here they are](CREDITS.md).

MIT licensed. An independent project: no project or AI company named here endorses it. Opinions are my own.
