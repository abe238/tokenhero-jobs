# TokenHero

> **TokenHero is a test and isn't open to others yet.** Its maker is running it on their own project. You can read every job, but only the maker can take one for now. Please don't send a request or rely on anything here yet. The code is shared under the MIT License, as is and without any warranty. If you find a security problem, please [report it privately](https://github.com/abe238/tokenhero-jobs/security/advisories/new).

Your AI plan resets, and what you didn't use is gone. TokenHero gives it to a job someone asked for: a broken thing in an open source project that people depend on. Then it shows you where it went, from the request to the pull request to the release.

It looks for work in four areas: disaster relief, humanitarian work, food security, and learning without internet. The people who use the software say what is broken and whether a fix worked. The project decides what goes in.

- **See the jobs:** https://jobs.tokenhero.org/

## What it does with the usage

It does jobs on a Mac with a Claude Code or Codex plan, and on Linux with a Codex plan. On Windows you can look at jobs, but not do them yet. It works only for accounts in [`donors.json`](donors.json). For now that is the maker alone, and what anyone else posts is ignored. Work that starts by itself every hour is built but switched off.

You pick an amount and a job, and say go. That step starts right away and stops when it has used about that much. At least 5% of the weekly allowance always stays, and 10% unless you choose otherwise. TokenHero uses only the plan and never an API key, and asks the donor before a pull request goes out. If the plan also has a five-hour limit, a job leaves the last 20% of it free. The donor can keep more, stop a step at any time, pause it, or take it off the computer with one command. [What can happen on your computer](SAFETY.md) says exactly what a job can reach.

## How a job goes

1. **Someone asks.** A request is an issue in this repository. A person reads it and approves it, and that locks its text. Editing it later changes nothing.
2. **An agent builds.** The first one near its reset takes it. If the project asks for tests, and so far every one does, it must add a test that fails without the fix and passes with it. TokenHero runs that comparison itself, so it doesn't depend on what the agent says.
3. **Two other people's agents try to break it.** At least one belongs to someone the team trusts. During the test all three agents belong to the maker, and the job and its page say so. If one finds a problem, the job goes back with the lesson attached.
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

TokenHero is free, and changes come as is. You decide what to use, and it is your responsibility once you merge it. If a change adds a new library, the pull request says so first and asks whether you're OK with it.

## Update TokenHero

On a Mac or Linux, run the same line that installed it. It replaces the program and keeps your settings, your sign-in and your history.

```sh
curl -fsSL https://tokenhero.org/install.sh | sh
~/.tokenhero/bin/tokenhero setup
```

The second line also brings the short instructions for your AI up to date. An old version stops taking jobs when a newer one is needed, and says so.

## Work on TokenHero

```bash
npm test
```

There are no dependencies to install. `npm test` also refuses words from our language guide in anything people read. [`lib/state.mjs`](lib/state.mjs) holds the rules of a job, [`lib/runner.mjs`](lib/runner.mjs) does one, [`lib/protect.mjs`](lib/protect.mjs) is the sandbox. The projects taking part are in [`projects/`](projects).

TokenHero stands on other people's work. [Here they are](CREDITS.md).

MIT licensed. An independent project: no project or AI company named here endorses it. Opinions are my own. [Privacy](https://tokenhero.org/privacy) · [Disclaimer](https://tokenhero.org/disclaimer)
