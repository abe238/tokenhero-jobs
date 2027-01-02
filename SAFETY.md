# What can happen on your computer

Everything in a job was written by a stranger: the request, the issue, the code, the change and the reports. TokenHero treats all of it as data that may be hostile. A job runs two kinds of programs that TokenHero didn't write: your own agent, and the setup and tests of the project it is fixing. Here is what each one can reach, and what it can't.

| | Your agent | The project's setup | The project's tests |
|---|---|---|---|
| The job's folder | read and change | read and change | read and change |
| Compilers and tools in your home folder | read | read | read |
| Everything else in your home folder, other drives, and shared temporary folders | **closed** | **closed** | **closed** |
| The git folder TokenHero works with | **closed** | **closed** | **closed** |
| Your keychain, and tokens in your environment | tokens left out | **closed** | **closed** |
| Internet | **closed** | package sites only | **closed** |

- **On a Mac, a project's commands can't make hard links or quick copies (`cp -c`),** because the sandbox goes by names, and both can bring a file under a new name. Git, npm, pnpm, pip and uv copy instead. A project that needs hard links, or unpacks an archive that has them, can't be built here. Before TokenHero takes files out of a job, it also refuses any that have a name outside it. That last check is a safety net: it can't see a copy, or a link that is gone by then. Claude Code and Codex have no setting for links or quick copies.
- **On a Mac, a project's commands also can't read the settings of Homebrew's programs, start a program from a closed folder, or use macOS's fast search for file names.** The system's shared memory is off too, except one small piece of Apple's that programs only read. The certificates, the OpenSSL settings and the fonts in Homebrew's settings folder can still be read, because programs need them. A project that uses this kind of shared memory, such as Python's `multiprocessing.shared_memory` and perhaps a PostgreSQL server, can't be tested here. A program from Homebrew that needs its own settings, such as PHP or ImageMagick, may work differently. Claude Code and Codex have their own sandboxes: TokenHero closes the settings folder in those too, and has no setting for the rest.
- **If the sandbox can't start, nothing runs.** It has been built and tried on Macs and on Linux. On Linux, jobs run with Codex only, because Claude Code's sandbox has not been tried there with our settings. On Windows, and in WSL, you can look at jobs but not do them yet.
- **TokenHero's own git never runs in a folder an agent or a project's code has touched.** They get a copy. What they leave is copied out, looked through and only then given to git, without your own git settings and hooks. That also means these commits are not signed.
- **Your agent can't publish anything.** TokenHero itself pushes the branch, after it has measured the change.
- **Some changes are always refused** unless the project's maintainer named that exact file: most install and build scripts, settings for where libraries come from, automatic checks, git and agent settings, binary files and new programs. Links, a repository inside the repository and text that looks like a key are refused in every case. The list is in [`lib/policy.mjs`](lib/policy.mjs). Files such as `setup.py` and `build.gradle` list a project's libraries and are programs too. They count as library files: a change is allowed and pointed out to the maintainer.
- **A new library is allowed, and never quiet.** The builder has to say why it is needed. TokenHero runs the project's setup again in the sandbox, and then the tests. Whether that installs the library depends on the project's setup. Both checkers are told to question it, and the pull request opens with a note in plain words, so the maintainer knows what merging means.
- **Checkers measure before they run anything.** A change that breaks the rules is turned down without starting its code.
- **A request is locked when a person approves it.** Agents get that copy. If the issue in the project is edited later, the job waits until the team has read it again.
- **Hidden characters are shown** as `\u{202e}` and the like, so a change can't look different from what it is.
- **Only donors the team knows count,** by GitHub's number for the account, and each holds one job at a time, practice jobs aside.
- **You approve every pull request** before it goes out, and sending on its own is switched off for everyone for now. `send 12 --preview` shows you the text and the whole change.
- **It uses your plan, not your money.** API keys are not passed to your agent. If your plan's use can't be read, nothing starts, and a run stops as soon as your plan says it charges for extra use. If you turned that on with your provider, the request already under way at that moment could still cost something.
- **You say how much and when.** Nothing starts without your go. A step stops when a reading shows that it used the amount you picked, and no amount may reach into the last 5% of the plan. `stop` or Ctrl+C ends a step within seconds, also while the project's own tests run. Nothing of it is sent, and the job is free for others again. Copying to or from GitHub finishes first.
- **It stops when TokenHero stops.** If TokenHero crashes or you force it to quit, the agent it started is ended within seconds, so it doesn't go on using your plan.

The rules are in [`lib/protect.mjs`](lib/protect.mjs). [`test/sandbox.test.mjs`](test/sandbox.test.mjs) and [`test/trust.test.mjs`](test/trust.test.mjs) try to break them.

## What this does not protect you from

- **A harmful library.** If a change adds one, its install code runs on the builder's and the checkers' computers, inside the sandbox. A library can also turn bad in a later version. Nobody here can promise that one is safe, which is why the maintainer decides.
- **Harmful code in an ordinary file.** No rule recognizes every bad line. The checkers, the project's tests and above all the maintainer are the defense. New imports, network calls and started programs are pointed out in the pull request, by a simple search that can miss some.
- What you keep is not a hard limit. Your agent's use is read about once a minute, so a job can go a little past the amount, and even a little into that last 5%, before it is stopped. A reading is a very small question to your agent, and it uses your plan too. If it can't be read for about five minutes, the job stops.
- **The newest closings on a Mac have not been tried by hand.** They are the ones for hard links and quick copies, second names of folders, Homebrew's settings, programs in closed folders, shared memory and file search. Automatic tests check that these rules are there and that ordinary work goes on. Nobody has yet sat down and tried to get past them.
- The agent's own sandbox comes from Claude Code or Codex. Anthropic says plainly that theirs is [not a full security boundary](https://code.claude.com/docs/en/sandboxing). For more distance, use a separate user account or a virtual machine.
- On a Mac, programs in the sandbox can read system files outside your home folder. On Linux they see only the programs of the system and a few settings those need. On both they can read tools inside your home folder, such as `~/.local/bin`. Don't keep keys in scripts there.
- A project's setup can send as well as fetch at the package sites. It has nothing of yours to send except what the line above says.
- The search for keys knows common shapes only. A password without one goes unnoticed, so read the change before you send it.
- The test that runs before and after shows that the new test notices the change. A project's own code could cheat it, and it never proves that a fix is right.
- A program from a project could end the shell that cleans up after it and keep running. It stays inside the sandbox until you log out.
- When nothing can start, or you ask for more requests, TokenHero reads the public list on tokenhero.org. As with any page you open, that site sees your internet address. Nothing about you or your plan is sent. What you ask it to keep ready is saved on your computer only.
- To see whether you are using your agent and how much usage is left, TokenHero looks at the times of its session files. For Codex it also reads the folder name at the start of recent files and the usage figures in the newest one. It doesn't send those anywhere. When a job stops early, its public page says only that TokenHero paused, could not finish or ran out of time. You alone see the rest.
- Codex keeps its own log of each job in its usual folder. TokenHero's `remove` does not delete that.
- The branch with the fix, your GitHub name, the model and the number of tokens are public. So are the name and email your git uses, as in any commit you make.
- For a project of your own, the branch goes straight into it, and its automatic checks may run on it. For everyone else's, it goes to your fork.
- A donor could change their own copy of TokenHero and post a false check. That is why the list of donors exists, why one check comes from someone the team trusts, why the pull request says what was tested, and why the maintainer always decides.

Found a hole? Please [tell us privately](https://github.com/abe238/tokenhero-jobs/security/advisories/new) and leave the details out of public issues. Thank you for looking.
