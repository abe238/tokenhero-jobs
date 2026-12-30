# What can happen on your computer

A job runs two kinds of programs that TokenHero didn't write: your own agent, and the setup and tests of the project it is fixing. Here is what each one can reach, and what it can't.

| | Your agent | The project's setup | The project's tests |
|---|---|---|---|
| The job's folder | read and change | read and change | read and change |
| Compilers and tools in your home folder | read | read | read |
| Everything else in your home folder, and other drives | **closed** | **closed** | **closed** |
| Your keychain, and tokens in your environment | tokens left out | **closed** | **closed** |
| Internet | **closed** | package sites only | **closed** |

- **If the sandbox can't start, nothing runs.** It has been built and tested on a Mac, so for now TokenHero only runs there.
- **Your agent can't publish anything.** TokenHero itself pushes the branch, after it has checked the size, the files the project keeps off limits, and the tests.
- **You approve every pull request** before it goes out, unless you change that setting.
- **It never spends money.** API keys are not passed to your agent, and a run stops when your plan starts to charge.

The rules are in [`lib/protect.mjs`](lib/protect.mjs). [`test/sandbox.test.mjs`](test/sandbox.test.mjs) tries to break them.

## What this does not protect you from

- The agent's own sandbox comes from Claude Code or Codex. Anthropic says plainly that theirs is [not a full security boundary](https://code.claude.com/docs/en/sandboxing). For more distance, use a separate user account or a virtual machine.
- Programs in the sandbox can read system files outside your home folder.
- TokenHero does not scan a change for leaked passwords. The agent can't reach yours, and you see the change before it goes out.
- The branch with the fix, your GitHub name, the model and the number of tokens are public.
- A person could change their own copy of TokenHero and post a false check. That is why the pull request says what was tested, and why the maintainer always decides.

Found a hole? [Open an issue](https://github.com/abe238/tokenhero-jobs/issues/new) that says only that you found one, without the details, and we will find a private way to talk.
