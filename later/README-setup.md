<!-- Goes back into README.md when TokenHero opens to others. -->
## Give your spare usage

You need a Mac, [Node 20 or newer](https://nodejs.org), [GitHub's `gh`](https://cli.github.com) signed in, and a recent Claude Code, Codex or Pi signed in to your plan (tested with 2.1.358, 0.180.0 and 1.12.0; Pi with a ChatGPT plan).

```bash
npx github:abe238/tokenhero-jobs#v0.2.1 setup
```

That is one fixed version, not whatever is newest that day. It adds a skill to your agent. Tell it "work on TokenHero", or see for yourself what you have to spare:

```bash
node ~/.tokenhero/app/bin/tokenhero.mjs check
```

**For now, only people the team knows can take jobs.** Their numbers are in [`donors.json`](donors.json), and what anyone else posts is ignored. There are no places for others yet. Work that starts by itself every hour is built but switched off for everyone until the first jobs have gone well.

It stops a job when 10% of your weekly allowance is left, uses only your plan and never an API key, and asks you before a pull request goes out. If your plan also has a five-hour limit, a job leaves the last 20% of it free. The same command with `set reserve_pct 20` keeps more, `pause` means nothing new starts, and `remove` takes it off your computer. [What can happen on your computer](SAFETY.md) says exactly what a job can reach.

