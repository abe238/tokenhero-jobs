// What a donated change may never touch unless the project's maintainer named that exact file.
// A dependency, an install script or an automatic check can run on many computers after a merge, so a person has to ask for it.
import { hasHidden, hasSecret } from "./text.mjs";

const PACKAGES = "package.json *lock*.json *.lock *.lockb pnpm-*.yaml .npmrc .yarnrc* .pnp.* .yarn/ deno.json* requirements*.txt requirements*.in requirements/ constraints*.txt pyproject.toml setup.py setup.cfg Pipfile* environment*.y*ml *.pth sitecustomize.py usercustomize.py Cargo.toml rust-toolchain* go.mod go.sum go.work* Gemfile* *.gemspec composer.* pom.xml *.gradle* gradle.properties gradlew* gradle-wrapper* mvnw* maven-wrapper* *.sbt Package.swift Package.resolved Podfile* *.podspec *.csproj *.fsproj *.vbproj *.props *.targets packages.config nuget.config mix.exs pubspec.yaml *.nix";
const BUILD = "build.rs binding.gyp hatch_build.py Makefile Makefile.* GNUmakefile *.mk CMakeLists.txt *.cmake meson.build configure configure.ac configure.in Dockerfile* *compose*.y*ml Rakefile Justfile Taskfile* BUILD BUILD.bazel WORKSPACE* MODULE.bazel tox.ini noxfile.py conftest.py .cargo/ .mvn/ .bundle/ .devcontainer/ vendor/ node_modules/";
const TOOLS = ".github/ .gitlab-ci* .circleci/ .travis.yml Jenkinsfile azure-pipelines* .pre-commit-config* .husky/ .githooks/ .gitattributes .gitmodules .lfsconfig .envrc .vscode/ .idea/ .claude/ .codex/ .cursor/ .cursorrules .mcp.json AGENTS.md CLAUDE.md GEMINI.md";

/** Patterns work as in .gitignore: a name without a slash counts in every folder. Case never matters, because on a Mac it doesn't. */
export function matcher(pattern) {
  const p = String(pattern).replace(/^\.\//, "");
  if (!p.replace(/[/*]/g, "") && p !== "*" && p !== "**" || /[[\]{}!\\]|\*\*\*/.test(p)) throw new Error(`TokenHero can't read the pattern "${pattern}"`);
  const bare = p.replace(/^\//, "").replace(/\/$/, ""), fixed = p.startsWith("/") || bare.includes("/");
  const body = bare.split(/(\*\*\/|\*\*|\*|\?)/).map((x) => ({ "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]" })[x] ?? x.replace(/[.+^$()|]/g, "\\$&")).join("");
  const re = new RegExp(`${fixed ? "^" : "(?:^|/)"}${body}(?:/|$)`, "i"); return (path) => re.test(path);
}
const KINDS = [["packages it depends on", PACKAGES], ["how it is built or installed", BUILD], ["its automatic checks or tools", TOOLS]].map(([why, l]) => [why, l.split(" ").map(matcher)]);
/** Why a file needs the maintainer's own yes, or undefined. */
export const sensitive = (path) => KINDS.find(([, l]) => l.some((m) => m(path)))?.[0];

/** Problems with a change, in plain words. The builder, both checkers and the sender all measure it for themselves. */
export function outOfBounds(files, rules, isTest) {
  const p = [], lines = files.reduce((n, f) => n + f.added + f.removed, 0), off = rules.forbidden.map((x) => [x, matcher(x)]);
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
