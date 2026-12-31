// What a donated change may never touch unless the project's maintainer named that exact file, and what the maintainer has to be told about.
// An install script or an automatic check can run on many computers after a merge, so a person has to ask for it.
import { hasHidden, hasSecret } from "./text.mjs";

// Where projects list the libraries they use. A change here is allowed, tested with the library installed, and pointed out to the maintainer in plain words.
const LOCKS = "package-lock.json npm-shrinkwrap.json packages.lock.json deno.lock *.lock *.lockb pnpm-lock.yaml go.sum Package.resolved";
const LIBRARIES = `${LOCKS} package.json pnpm-workspace.yaml deno.json* requirements*.txt requirements*.in requirements/ constraints*.txt pyproject.toml setup.py setup.cfg Pipfile environment*.y*ml Cargo.toml go.mod Gemfile *.gemspec composer.json pom.xml build.gradle build.gradle.kts *.versions.toml *.sbt Package.swift Podfile *.podspec *.csproj *.fsproj *.vbproj Directory.Packages.props packages.config mix.exs pubspec.yaml`;
// These don't list libraries: they change where libraries come from, or start by themselves.
const SOURCES = ".npmrc .yarnrc* .pnp.* .yarn/ .pnpmfile.* *.pth sitecustomize.py usercustomize.py rust-toolchain* go.work* *.gradle *.gradle.kts gradle.properties gradlew* gradle-wrapper* mvnw* maven-wrapper* *.props *.targets nuget.config *.nix pip.conf";
const BUILD = "build.rs binding.gyp hatch_build.py Makefile Makefile.* GNUmakefile *.mk CMakeLists.txt *.cmake meson.build configure configure.ac configure.in Dockerfile* *compose*.y*ml Rakefile Justfile Taskfile* BUILD BUILD.bazel WORKSPACE* MODULE.bazel tox.ini noxfile.py conftest.py .cargo/ .mvn/ .bundle/ .devcontainer/ vendor/ node_modules/";
const TOOLS = ".github/ .gitlab-ci* .circleci/ .travis.yml Jenkinsfile azure-pipelines* .pre-commit-config* .husky/ .githooks/ .gitattributes .gitmodules .lfsconfig .envrc .vscode/ .idea/ .claude/ .codex/ .pi/ .opencode/ opencode.json* .agents/ .cursor/ .cursorrules .mcp.json AGENTS.md CLAUDE.md GEMINI.md";

/** Patterns work as in .gitignore: a name without a slash counts in every folder. Case never matters, because on a Mac it doesn't. */
export function matcher(pattern) {
  const p = String(pattern).replace(/^\.\//, "");
  if (!p.replace(/[/*]/g, "") && p !== "*" && p !== "**" || /[[\]{}!\\]|\*\*\*/.test(p)) throw new Error(`TokenHero can't read the pattern "${pattern}"`);
  const bare = p.replace(/^\//, "").replace(/\/$/, ""), fixed = p.startsWith("/") || bare.includes("/");
  const body = bare.split(/(\*\*\/|\*\*|\*|\?)/).map((x) => ({ "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]" })[x] ?? x.replace(/[.+^$()|]/g, "\\$&")).join("");
  const re = new RegExp(`${fixed ? "^" : "(?:^|/)"}${body}(?:/|$)`, "i"); return (path) => re.test(path);
}
const KINDS = [["where its libraries come from", SOURCES], ["how it is built or installed", BUILD], ["its automatic checks or tools", TOOLS]].map(([why, l]) => [why, l.split(" ").map(matcher)]);
const NPM_STARTS = /"(?:pre|post)?(?:install|pack|publish)"\s*:|"(?:pre|post)?prepare"\s*:/; // npm runs these by itself
const [isList, isLock] = [LIBRARIES, LOCKS].map((l) => { const m = l.split(" ").map(matcher); return (p) => m.some((x) => x(p)); });
const inside = matcher("node_modules/"), vendored = matcher("vendor/");
/** Does this file list the libraries a project uses? */
export const listsLibraries = (path) => isList(path) && !inside(path) && !vendored(path);
/** Why a file needs the maintainer's own yes, or undefined. */
export const sensitive = (path) => (listsLibraries(path) ? undefined : KINDS.find(([, l]) => l.some((m) => m(path)))?.[0]);

/** What a maintainer who doesn't write code has to know about libraries before merging, or "". */
export function libraryNote(files, reason) {
  const lists = files.filter((f) => listsLibraries(f.path)); if (!lists.length) return "";
  const show = (t) => t.trim().replace(/`/g, "'").slice(0, 160), lines = lists.filter((f) => !isLock(f.path)).flatMap((f) => (f.lines ?? []).filter((l) => l.trim()).map((l) => `> - \`${f.path.replace(/`/g, "'")}\`: \`${show(l)}\``));
  const odd = lists.some((f) => (f.lines ?? []).some((l) => /\b(?:git\+|git:|ssh:|file:|https?:\/\/)/i.test(l) && !USUAL.test(l)));
  return ["> **Before you merge: this change touches the list of libraries your project uses.** A library is code written by other people that your project will rely on, now and in later updates. It can be changed or attacked by people neither of us knows, and we have not checked that it is harmless. Merging means you are OK with that. If you're not sure, ask someone you trust, or ask for a version without it. If you agree, please reply: **I'm okay with this dependency**",
    `>\n> **Why the builder says it is needed:** ${String(reason).replace(/\s+/g, " ")}`,
    odd ? ">\n> **Take extra care:** at least one line points to a web address instead of naming a library on its usual site." : "",
    lines.length ? `>\n> **What was added:**\n${lines.slice(0, 15).join("\n")}${lines.length > 15 ? `\n> - and ${lines.length - 15} more lines` : ""}` : `>\n> **Files:** ${lists.map((f) => `\`${f.path}\``).join(", ")}`].filter(Boolean).join("\n") + "\n\n";
}
const USUAL = /https:\/\/(?:registry\.npmjs\.org|registry\.yarnpkg\.com|files\.pythonhosted\.org|pypi\.org|github\.com\/rust-lang\/crates\.io-index|index\.crates\.io|rubygems\.org|repo\.packagist\.org|proxy\.golang\.org|pub\.dev|maven\.apache\.org)[/"'\s]/i;

/** Problems with a change, in plain words. The builder, both checkers and the sender all measure it for themselves. */
export function outOfBounds(files, rules, isTest) {
  const p = [], lines = files.reduce((n, f) => n + (isLock(f.path) && listsLibraries(f.path) ? 0 : f.added + f.removed), 0), off = rules.forbidden.map((x) => [x, matcher(x)]);
  if (!files.length) p.push("Nothing was changed.");
  if (lines > rules.maxLines) p.push(`The change is ${lines} lines. The project allows ${rules.maxLines}.`);
  if (files.length > 300) p.push("The change touches more than 300 files.");
  for (const f of files) {
    const hit = off.find(([, m]) => m(f.path)), named = (rules.allowed ?? []).includes(f.path), why = sensitive(f.path);
    if (hit) p.push(`It changes ${f.path}, and the project keeps ${hit[0]} off limits.`);
    else if (["120000", "160000"].includes(f.mode)) p.push(`${f.path} is a link or a repository inside the repository, which is never allowed.`);
    else if (hasHidden(f.path)) p.push("A file name has hidden characters.");
    else if (f.secret) p.push(`${f.path} seems to contain a key or a password.`);
    else if (named) continue;
    else if (why) p.push(`${f.path} changes ${why}. The project's maintainer has to allow that exact file first.`);
    else if (/(^|\/)package\.json$/i.test(f.path) && (f.lines ?? []).some((l) => NPM_STARTS.test(l))) p.push(`${f.path} adds a script that starts by itself during an install. The project's maintainer has to allow that exact file first.`);
    else if (f.binary) p.push(`${f.path} is not a text file. The project's maintainer has to allow that exact file first.`);
    else if (f.hidden) p.push(`${f.path} has hidden characters that can make code look different from what it does.`);
    else if (f.program) p.push(`${f.path} becomes a program that can be started. The project's maintainer has to allow that exact file first.`);
  }
  if (rules.needsTests && files.length && !files.some((f) => isTest(f.path))) p.push("The project requires a test, and none was added or changed.");
  return p;
}

const NOTICE = [["adds an import", /^\s*(?:import|from|use|using|#\s*include)\b|\brequire\s*\(|\bimport\s*\(/], ["uses the network", /\b(?:fetch|urlopen|urllib|requests|httpx|aiohttp|socket|XMLHttpRequest|WebSocket|curl|wget|URLSession|https?\.(?:get|request))\b/], ["starts programs or runs text as code", /\b(?:subprocess|child_process|popen|spawn\w*|system|exec\w*|eval|ProcessBuilder)\s*[.(]|\bRuntime\.getRuntime\b/]];
/** What a person should look at. A hint, never proof that the rest is harmless. */
export const notices = (files) => files.flatMap((f) => { const l = NOTICE.filter(([, re]) => (f.lines ?? []).some((x) => re.test(x))).map(([t]) => t); return l.length ? [`${f.path} ${l.join(", ")}`] : []; });
export const look = (lines) => ({ binary: lines.some((l) => /[\0\ufffd]/.test(l)), hidden: lines.some((l) => hasHidden(l.replace(/\r$/, ""))), secret: lines.some(hasSecret) });
