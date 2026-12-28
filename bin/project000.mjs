#!/usr/bin/env node
// Project 000 CLI — zero dependencies (Node.js >= 22 built-ins only).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

// Same as lib/runner.mjs SAFE_GIT_FLAGS: a repo-configured core.fsmonitor command never runs from `check` / `init`
// (legitimate repo hooks stay intact — SECURITY.md). Prepended unconditionally to every git spawn + carried in env.
const SAFE_GIT_FLAGS = ['-c', 'core.fsmonitor=false'];
const safeGitArgs = (args) => [...SAFE_GIT_FLAGS, ...args];
const safeGitEnv = (env) => ({ ...env, GIT_CONFIG_PARAMETERS: `${env.GIT_CONFIG_PARAMETERS ? `${env.GIT_CONFIG_PARAMETERS} ` : ''}'core.fsmonitor=false'` });
const TEMPLATE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'project-template');
// Canonical allowlist: only these files are ever copied, so stray files in project-template/ never leak.
const TEMPLATE_MANIFEST = [
  '.github/pull_request_template.md',
  '.gitignore',
  'AGENTS.md',
  'CLAUDE.md',
  'DECISIONS.md',
  'GEMINI.md',
  'PROFILE.md',
  'README.md',
  'SECURITY.md',
  'STATUS.md',
  'TASKS.md',
  'WORKBOOK.md',
];
function readCliVersion() {
  try {
    return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '2.5.0';
  } catch (err) {
    if (err.code === 'ENOENT') return '2.5.0';
    throw err;
  }
}
const CLI_VERSION = readCliVersion();
const OS_VERSION = '2.2';
const LAYER1 = ['AGENTS.md', 'PROFILE.md', 'STATUS.md', 'TASKS.md', 'GEMINI.md', 'CLAUDE.md'];
const LAYER2 = ['SECURITY.md', 'DECISIONS.md'];
const LAYER1_MAX_LINES = 200;
const GITIGNORE_REQUIRED = ['.env', '.env.*', '.handoff/'];
const GIT_IGNORE_PROBES = ['.env', '.env.local', 'nested/.env', 'nested/.env.local', '.handoff/probe.md']; // synthetic paths, never created
const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

const HELP = `project000 — Project 000 v${CLI_VERSION} CLI (OS v${OS_VERSION})

Usage:
  project000 init <target-dir> --name "<Project Name>" [--owner "<Owner Name>"] [--dry-run] [--force] [--github] [--repo <slug>]
  project000 check [target-dir] [--strict]
  project000 run [target-dir] [--brief <file>] [--branch <feat/...>] [options]
  project000 plan-review [target-dir] [--brief <file>] [--branch <feat/...>] [--model-review <m>] [--json] [--dry-run] [--max-revise <1-10>] [--force]
  project000 queue <target-dir> [options]
  project000 map [target-dir] [--seams <path>...] [--query <text>] [--top <1-50>] [--json]
  project000 mcp [--root <dir>]
  project000 ghost <list|capture|haunt> [target-dir] [options]
  project000 logs [target-dir] [--limit <n>] [--verbose] [--failures]
  project000 sync [target-dir] [--no-prune]
  project000 workbook [target-dir] [--out <path>] [--dark | --both] [--dry-run]
  project000 doctor [target-dir] [--json]
  project000 kaizen [target-dir] [--days N | --all] [--json]
  project000 studio [project-dir...] [--port <n>] [--no-open]
  project000 ui-check [target-dir] [--ui-url <url>] [--ui-cmd <cmd>] [--out-dir <path>] [--no-screenshots] [--json] [--timeout <sec>]
  project000 whats-new [target-dir] [--json] [--all]
  project000 upgrade [target-dir] [--dry-run] [--force] [--all] [--json] [--name "<Project Name>"]
  project000 register [dir...] [--scan <parent-dir>] [--list] [--remove] [--dry-run] [--json]
  project000 --version | -V
  project000 --help

Commands:
  init    Copy the canonical project-template/ files into <target-dir>, substituting <Project Name>, <Owner Name>, and YYYY-MM-DD.
          Existing files are never overwritten unless --force is passed; symlinks are never followed.
          --owner <name>          Owner name stamped into PROFILE.md (default "Human Owner").
          --dry-run makes zero filesystem writes.
          --github                Initialize Git (main) + create a PRIVATE GitHub repo via gh and push (never public).
          --repo <slug>           Optional GitHub repo slug (name or owner/name) used with --github.
  check   Verify Project 000 v${OS_VERSION} hygiene (Layer 1/2 files, Layer 1 <= ${LAYER1_MAX_LINES} lines,
          .gitignore rules, no tracked .env or .handoff/ files). Exits 0 on PASS, 1 on FAIL.
          --strict                Escalate WARN checks (OS version drift, missing WORKBOOK.md, dead Layer 1
                                  file paths in backticks) to FAIL.
  run     Switchboard v1: Builder (claude -p) → sandboxed check + --test-cmd → Reviewer (codex exec -s read-only),
          repeated up to --max-rounds. Never runs on main/master; never commits unless --pr and VERDICT: PASS.
          SawStop Builder: with the srt sandbox the Builder runs tests in OS-sandboxed Bash (zero network unless the
          brief sets allow_domains:; .env + credentials blocked); secret-shaped env vars are scrubbed from the Builder
          and the check/test fence (brief pass_env: opts one in). --test-cmd is skipped when project000 check fails.
          [target-dir]            Repository root (default ".").
          --brief <file>          Approved Builder brief (default <target-dir>/.handoff/builder.md). Optional
                                  frontmatter (branch, title, test_cmd, max_rounds, model_build, model_review,
                                  lock_tests, step_timeout, idle_timeout, allow_domains, pass_env) fills any flag not passed, so Gear 1 is always:
                                  project000 run . --pr
          --branch <name>         Feature branch (or brief branch:; main/master/HEAD forbidden).
          --test-cmd <cmd>        Verification command run inside the sandbox (e.g. "npm test").
          --max-rounds <1-3>      Hard breaker on Builder→Reviewer cycles (default 2, hard cap 3).
          --step-timeout <sec>    Hard-cap watchdog SIGKILL timeout per step (default 60m = 3600s).
          --idle-timeout <sec>    Observable-activity idle watchdog per step (default 10m = 600s; output or workspace
                                  writes reset it — raise for silent compute-bound tests; brief key idle_timeout).
          --lock-tests            Fail closed if Builder or --test-cmd modifies any test file or moves HEAD.
          --expected-brief-sha256 <hex>
                                  Refuse to run (QUEUE_BRIEF_CHANGED) unless the brief's raw bytes still hash to <hex>.
          --sandbox <mode>       auto | srt | none (default auto; sandboxes Step 2 check + --test-cmd). auto refuses
                                  --test-cmd / test_cmd when srt is unavailable (pass --sandbox none to opt in).
          --model-build <model>   Passed as --model <model> to claude -p (or env PROJECT000_MODEL_BUILD; default opus,
                                  auto falls back to the Claude CLI config default).
          --model-review <model>  Passed as -m <model> to codex exec (or env PROJECT000_MODEL_REVIEW). auto omits -m so
                                  Codex uses its CLI default (~/.codex/config.toml stays ignored: --ignore-user-config).
          --title <text>          Commit/PR title (default "chore: <branch>").
          --pr                    On PASS only: commit, push, and open a GitHub PR via gh (.env/.handoff refused).
          --allow-dirty           Allow starting with uncommitted changes (local-only: refused together with --pr).
          --dry-run               Print the plan only: zero Git/file writes, zero claude/codex/gh calls.
          --no-sync               Skip auto-sync (by default a fresh branch on a clean tree first fetches origin
                                  and fast-forwards main/master so it starts from the latest origin/main).
          Every real run appends one JSON line to <target-dir>/.handoff/runs.jsonl.
  plan-review  Pre-build plan review: Codex (codex exec -s read-only) audits the brief against the real repo BEFORE
          any code is written. Zero tracked edits, branches, or PRs; dirty trees allowed; tamper-guarded.
          Prints a 15-Second Plan Check Card (VERDICT: APPROVE exit 0 / REVISE exit 1; every genuine [S0]/[S1]
          blocker, zero S2/S3 nitpicks) and saves it with the Brief SHA-256 to gitignored .handoff/plan-review.md +
          .handoff/plan-reviews.jsonl (never runs.jsonl). run loads its rubric only for APPROVE + same branch + same hash.
          --brief <file>          Brief to review (default <target-dir>/.handoff/builder.md).
          --branch <feat/...>     Record the review under this feature branch (overrides brief branch:; main/master,
                                  HEAD, and invalid refs fail closed before --dry-run).
          --model-review <model>  Overrides brief model_review / env PROJECT000_MODEL_REVIEW (auto omits -m: Codex
                                  CLI default, ~/.codex/config.toml stays ignored).
          --json                  Print a single JSON object.
          --dry-run               Print the plan only: zero file writes, zero codex calls.
          --max-revise <1-10>     Refuse to call Codex after this many consecutive REVISE verdicts on the branch (default 3).
          --force                 Override the consecutive-REVISE breaker (and an unreadable review history).
          Briefs naming tracked JS/TS/Python files get an auto-mapped 1-hop seam block (<= 50 lines, fail-soft).
  map     Zero-dep, strictly read-only CS Context Engine over Git-tracked files (zero disk writes; .env, credential,
          key, symlinked, hard-linked, and non-regular files are never opened). Bare run prints an overview + top hubs.
          --seams <path>          1-hop import graph (imports, imported_by, exports) for a tracked JS/TS/Python file
                                  (repeatable; absolute, traversal, protected, and symlinked paths are refused).
          --query <text>          Function-level Okapi BM25 lexical search over tracked source chunks.
          --top <1-50>            Max --query hits (default 10).
          --json                  Print a single JSON object.
  mcp     Local MCP Bridge for the Antigravity Architect seat ONLY: a zero-dep stdio Model Context Protocol (2025-03-26)
          JSON-RPC 2.0 server exposing 5 strictly read-only, offline, zero-LLM tools (map overview/seams/search, doctor,
          status). Zero disk writes, zero Git mutations, zero network; doctor never executes gh/codex/claude. In server
          mode stdout carries JSON-RPC frames only (diagnostics on stderr). See antigravity-plugin/README.md.
          --root <dir>            Pin every tool call to this repository root (other targets are refused).
  ghost   Ghost specs: captured past bugs stored in <target-dir>/.handoff/ghosts/*.json.
          list [target-dir]       Validate and list every ghost spec (any unsafe or invalid spec fails the command).
          haunt [target-dir]      Put each past bug back in a throwaway copy and check that your tests still catch it:
                                  PROTECTED (caught), UNPROTECTED (missed), DRIFTED (code or test changed since capture).
                                  Exits 0 when every ghost is PROTECTED or DRIFTED; anything else exits 1.
          --id <id>               haunt: only this ghost (repeatable; an unknown id fails).
          --changed <path>        haunt: only ghosts touching this repo-relative path or its direct importers/imports
                                  (repeatable; selects every ghost when the import graph is incomplete).
          --all                   haunt: every ghost (the default). --all, --id, and --changed cannot be combined.
          --sandbox <mode>        haunt: auto | srt | none (default auto; auto refuses to run when srt is unavailable —
                                  pass --sandbox none to opt in to unsandboxed replay).
          --timeout <sec>         haunt: whole seconds allowed per ghost, 1 to 300 (default 30).
          --json                  Print a single JSON object (list: { target, ghosts }; haunt: summary + results).
          capture [target-dir]    Save a fixed bug as a ghost spec. Runs no tests; .handoff/ must be Git-ignored. Every flag
                                  below is required except --force and --json. Use --flag=<value> if a value starts with "-".
          --id <id>               capture: spec name (lowercase letters, digits, ".", "_", "-"; max 64 characters).
          --title <text>          capture: one-line description of the bug.
          --file <path>           capture: repo-relative source file that holds the fix.
          --symbol <name>         capture: function or symbol name (display only).
          --fixed <snippet>       capture: exact fixed code; must occur exactly once in --file.
          --bug <snippet>         capture: buggy code that haunt swaps in for --fixed.
          --test-file <path>      capture: repo-relative node:test file that guards the fix.
          --test-pattern <regex>  capture: name pattern of the guarding test(s) in --test-file.
          --force                 capture: overwrite an existing ghost with the same id.
          --json                  capture: print { target, path, spec, bytes, overwritten }.
  queue   Gear 1 Overnight Queue: run 1–10 independent <target-dir>/.handoff/queue/*.md briefs in order, each on
          its own feature branch cut fresh from main/master (optional frontmatter: branch, title, test_cmd,
          max_rounds, model_build, model_review). Refuses dirty trees; validates every brief before brief #1.
          Writes a Morning Coffee Digest to <target-dir>/.handoff/queue-last.md.
          --dir <queue-dir>       Queue directory (default <target-dir>/.handoff/queue).
          --pr                    PASS → commit, push, open a PR, move brief to done/ (required for multi-item runs).
          --test-cmd <cmd>        Default verification command (brief test_cmd wins).
          --max-rounds <1-3>      Default breaker per brief (brief max_rounds wins; default 2).
          --max-items <1-10>      Max briefs per queue run (default 5).
          --on-fail stop|stash    NEEDS_HUMAN: stop the queue (default), or stash WIP, move brief to failed/, continue.
                                  Hard-stop verdicts (BUILDER_ERROR, REVIEWER_TAMPER, ...) always stop.
          --sandbox <mode>        auto | srt | none (default auto; auto refuses test_cmd / --test-cmd when srt is
                                  unavailable — pass --sandbox none to opt in).
          --model-build <model>   Overrides brief model_build / env PROJECT000_MODEL_BUILD (default opus; auto falls
                                  back to the Claude CLI config default).
          --model-review <model>  Overrides brief model_review / env PROJECT000_MODEL_REVIEW (auto omits -m: Codex
                                  CLI default, ~/.codex/config.toml stays ignored).
          --no-sync               Skip fetch + fast-forward of main/master before each brief.
          --mission-branch <feat/...>
                                  Linked Mission: run the briefs as dependent steps (A → B → C) on ONE branch cut
                                  fresh from main/master; each PASS is committed before the next step starts, any
                                  failure stops the chain (WIP left in place). With --pr: one push + ONE combined PR
                                  with every step's Learning Card. Ignores brief branch:; refuses --on-fail stash.
                                  Pre-approved per-brief Brief SHA-256 rubrics load automatically whether reviewed
                                  with plan-review --branch <mission> or under the brief's own frontmatter branch.
          --dry-run               Print the batch plan only: zero Git/file writes, zero claude/codex/gh calls.
  logs    Print the last runs from <target-dir>/.handoff/runs.jsonl as a table (--limit, default 20).
          --verbose, -v           Also print ISSUE + BLOCKERS detail for runs that recorded them.
          --failures              Only non-PASS runs (filtered before --limit), with ISSUE + BLOCKERS detail.
  sync    Post-merge cleanup at the repo root: fetch origin, switch to main/master, fast-forward it (never
          force/merge), and safely delete (git branch -d) merged local branches. Refuses dirty trees.
          --no-prune              Skip deleting merged local branches.
  workbook  Compile <target-dir>/WORKBOOK.md into a native Word (.docx) Project Whitepaper in Word Premium Style
          v3.1 (zero dependencies, cross-platform). Default: <target-dir>/exports/<Slug>_Workbook.docx.
          --out <path>            Exact output path (with --both, the dark edition gets a _dark sibling).
          --dark                  Dark edition only.   --both   Light + dark editions.
          --dry-run               Print planned outputs only: zero file writes.
  doctor  Machine & setup readiness check (zero network): node >= 22 and git are REQUIRED (FAIL → exit 1);
          gh (+ auth), claude, codex, and srt are recommended (WARN only). Prints a 1-line fix per issue.
          [target-dir]            Also run "check <target-dir> --strict" (symlinked targets refused).
          --json                  Print { ok, checks, env } as a single JSON object.
  kaizen  Weekly Kaizen reflection (read-only, zero LLM spend) from <target-dir>/.handoff/runs.jsonl: Model Health
          & Drift Scorecard (whole-run outcomes per configured model), Repeated Mistake Radar (>= 2x patterns to
          promote into CLAUDE.md or a CLI fence), and a 30-Day Rule Prune Check (Layer 1 budget, stale custom rules).
          --days <1-3650>         Analysis window in days (default 7).
          --all                   Analyze every logged run (cannot be combined with --days).
          --json                  Print a single JSON object.
  studio  Mission Studio: local visual founder cockpit served ONLY on http://127.0.0.1 (zero deps).
          Mission Board (Learning Cards), Queue, Project Whitepaper (.docx download), Kaizen, Setup Check, 1-click sync.
          [project-dir...]        Register projects (saved to ~/.project000/studio-projects.json, or
                                  env PROJECT000_STUDIO_CONFIG). Default: "." when nothing is registered yet.
          --port <n>              Port 0..65535 (default 4310).
          --no-open               Do not open the browser automatically.
  ui-check  Standalone, human-invoked headless-Chrome UI verifier (v2.4 Pillar 3; zero deps, host-side like studio, never run
          by run/queue). Chrome is confined to loopback; every console error, exception, bad HTTP status, off-loopback
          request/redirect, collapsed layout, overflow, or clipped button fails the gate. Default: an isolated Studio fixture
          (the target's own lib/studio.mjs when it is a Project 000 checkout). Needs Chrome/Chromium (PROJECT000_CHROME_BIN).
          --ui-url <url>          Verify your own loopback page (http://127.0.0.1|localhost|[::1] only).
          --ui-cmd <cmd>          Start your dev server first (requires --ui-url; refused if the URL is already listening).
          --out-dir <path>        Screenshot dir (default <target-dir>/.handoff/ui-check; must be gitignored and untracked).
          --no-screenshots        Skip PNG capture.   --json  Print one JSON object.   --timeout <5-600>  Seconds (default 60).
  whats-new  Show Project 000 releases (read-only, never modifies files). With [target-dir], compare the repo's
          AGENTS.md OS Revision to this CLI and split upgrades into live-in-engine vs optional template updates.
          --json                  Print a single JSON object.
          --all                   Show every release with all highlights (default: newest only + older count).
  upgrade  Opt-in sync of Zone 1 OS Rule files (AGENTS.md, GEMINI.md, CLAUDE.md, PROFILE.md,
          .github/pull_request_template.md) from project-template/, preserving Project Name, Owner Name, and
          Final Approver. Zone 2 Project Brain + Zone 3 App Code are never touched; nothing is committed unless --commit is passed.
          Refuses dirty Zone 1 files, symlinks, uninitialized dirs, and Project 000's own source repo; never
          downgrades a repo stamped by a newer CLI (unless --force); files are replaced atomically, AGENTS.md last.
          [target-dir]            Repository root (default ".").
          --dry-run               Preview UPDATE / CREATE / UP-TO-DATE per file: zero filesystem writes.
          --force                 Overwrite Zone 1 files even if they have uncommitted changes (also overrides the downgrade guard).
          --commit                Stage and commit ONLY the written Zone 1 files (single-target only; refuses --all, detached
                                  HEAD, active merge/rebase, or pre-existing staged files).
          --all                   Upgrade every project registered in Mission Studio (skips Project 000 itself).
          --json                  Print { dry_run, cli_version, results } as a single JSON object.
          --name <text>           Override the Project Name substituted into AGENTS.md.
  register  Add initialized Project 000 repos to the shared registry used by upgrade --all and studio (registry
          JSON only; repo files never touched; symlinks, secret paths, and uninitialized dirs refused).
          [dir...]                Repos to register (default ".").
          --scan <parent-dir>     Register every initialized repo exactly 1 level inside <parent-dir>.
          --list                  Read-only: show each registered repo with its OS status.
          --remove                Unregister [dir...] (works even if the dir was moved or deleted).
          --dry-run               Preview only: zero registry writes.
          --json                  Print a single JSON object.`;

function fail(msg) {
  console.error(`ERROR  ${msg}`);
  return 1;
}

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err;
  }
}

// Regular file and NOT a symlink (a symlinked rule file / .gitignore must fail closed in `check`).
function isRegularFile(p) {
  try {
    const st = fs.lstatSync(p);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

// O_NOFOLLOW read: a symlink swapped in after the lstat check fails with ELOOP instead of reading outside the repo.
function readNoFollow(p) {
  const fd = fs.openSync(p, fs.constants.O_RDONLY | O_NOFOLLOW);
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error(`not a regular file: ${p}`);
    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function isInside(child, parent) {
  return child === parent || child.startsWith(parent + path.sep);
}

// Walks every parent segment of a nested manifest path; returns an error message or null. Never creates anything.
function checkAncestorDirs(target, rel, realTarget) {
  const dir = path.dirname(rel);
  if (dir === '.') return null;
  let cur = target;
  let partial = '';
  for (const seg of dir.split('/')) {
    cur = path.join(cur, seg);
    partial = partial ? `${partial}/${seg}` : seg;
    const st = lstatOrNull(cur);
    if (st?.isSymbolicLink()) return `refusing to write through symlink: ${partial}`;
    if (st && !st.isDirectory()) return `parent path is not a directory: ${partial}`;
    if (st && realTarget && !isInside(fs.realpathSync(cur), realTarget)) return `destination escapes target dir: ${rel}`;
  }
  return null;
}

function init(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        name: { type: 'string' },
        owner: { type: 'string' },
        'dry-run': { type: 'boolean' },
        force: { type: 'boolean' },
        github: { type: 'boolean' },
        repo: { type: 'string' },
      },
    });
  } catch (err) {
    return fail(err.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) return fail('init requires exactly one <target-dir>. See --help.');
  const name = (values.name ?? '').trim();
  if (!name) return fail('--name "<Project Name>" is required and must not be empty.');
  const owner = values.owner === undefined ? 'Human Owner' : values.owner.trim();
  if (!owner) return fail('--owner "<Owner Name>" must not be empty.');
  if (values.repo !== undefined && !values.github) return fail('--repo requires --github.');
  let slug = null;
  if (values.github) {
    slug = deriveRepoSlug(name, values.repo);
    if (slug === null) return fail('invalid --repo slug: must be <name> or <owner>/<name>');
    if (!slug) return fail('cannot derive a valid GitHub repo slug from --name; pass --repo <slug>');
  }

  for (const rel of TEMPLATE_MANIFEST) {
    const segs = path.dirname(rel) === '.' ? [] : path.dirname(rel).split('/');
    for (let i = 1; i <= segs.length; i++) {
      if (lstatOrNull(path.join(TEMPLATE_DIR, ...segs.slice(0, i)))?.isSymbolicLink()) {
        return fail(`template path is a symlink: project-template/${segs.slice(0, i).join('/')}`);
      }
    }
    if (!lstatOrNull(path.join(TEMPLATE_DIR, rel))?.isFile()) {
      return fail(`template file missing or not a regular file: project-template/${rel}`);
    }
  }

  const target = path.resolve(positionals[0]);
  const targetStat = lstatOrNull(target);
  if (targetStat?.isSymbolicLink()) return fail(`target is a symlink (refusing to follow): ${target}`);
  if (targetStat && !targetStat.isDirectory()) return fail(`target exists and is not a directory: ${target}`);

  const dryRun = Boolean(values['dry-run']);
  const force = Boolean(values.force);
  const today = new Date().toISOString().slice(0, 10);

  if (!dryRun) fs.mkdirSync(target, { recursive: true });
  const realTarget = targetStat || !dryRun ? fs.realpathSync(target) : null;

  // Pre-scan every destination before writing anything: no symlinks, no escapes from <target-dir>.
  const plan = [];
  for (const rel of TEMPLATE_MANIFEST) {
    const ancestorErr = checkAncestorDirs(target, rel, realTarget);
    if (ancestorErr) return fail(ancestorErr);
    const dest = path.join(target, rel);
    const st = lstatOrNull(dest);
    if (st?.isSymbolicLink()) return fail(`refusing to write through symlink: ${rel}`);
    if (st?.isDirectory()) return fail(`destination exists and is a directory: ${rel}`);
    if (realTarget && lstatOrNull(path.dirname(dest)) && !isInside(fs.realpathSync(path.dirname(dest)), realTarget)) {
      return fail(`destination escapes target dir: ${rel}`);
    }
    plan.push({ rel, dest, exists: Boolean(st) });
  }

  let created = 0;
  let skipped = 0;
  let gitignoreKept = false;
  for (const { rel, dest, exists } of plan) {
    if (dryRun) {
      const verb = exists ? (force ? 'OVERWRITE' : 'SKIP') : 'CREATE';
      if (verb === 'SKIP') skipped++;
      else created++;
      if (verb === 'SKIP' && rel === '.gitignore') gitignoreKept = true;
      console.log(`DRY-RUN ${verb}  ${rel}${verb === 'SKIP' ? ' (already exists)' : ''}`);
      continue;
    }
    const content = fs
      .readFileSync(path.join(TEMPLATE_DIR, rel), 'utf8')
      .replaceAll('<Project Name>', () => name)
      .replaceAll('<Owner Name>', () => owner)
      .replaceAll('YYYY-MM-DD', () => today);
    // Re-check parents right before writing (blocks a symlink swapped in after the pre-scan), then create them.
    const ancestorErr = checkAncestorDirs(target, rel, realTarget);
    if (ancestorErr) return fail(ancestorErr);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (!isInside(fs.realpathSync(path.dirname(dest)), realTarget)) return fail(`destination escapes target dir: ${rel}`);
    try {
      if (force) {
        // O_NOFOLLOW: a symlink swapped in after the pre-scan fails with ELOOP instead of being followed.
        const fd = fs.openSync(dest, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | O_NOFOLLOW, 0o644);
        try {
          fs.writeFileSync(fd, content);
        } finally {
          fs.closeSync(fd);
        }
      } else {
        fs.writeFileSync(dest, content, { flag: 'wx' }); // exclusive create: never overwrites (no TOCTOU)
      }
    } catch (err) {
      if (!force && err.code === 'EEXIST') {
        skipped++;
        if (rel === '.gitignore') gitignoreKept = true;
        console.log(`SKIP  ${rel} (already exists)`);
        continue;
      }
      if (err.code === 'ELOOP') return fail(`refusing to write through symlink: ${rel}`);
      return fail(`init failed on ${rel}: ${err.message}`);
    }
    created++;
    console.log(`${exists ? 'OVERWRITE' : 'CREATE'}  ${rel}`);
  }

  console.log(`\n${dryRun ? 'DRY-RUN ' : ''}Created: ${created} · Skipped: ${skipped}  →  ${target}`);
  if (gitignoreKept) {
    console.log(
      'INFO  Existing .gitignore was kept — make sure it ignores .env, .env.*, and .handoff/ (tip: also add exports/ if you export Word .docx workbooks; check with: project000 check <target> --strict)',
    );
  }
  if (!slug) return 0;
  if (dryRun) {
    console.log('DRY-RUN GIT     init -b main + initial commit');
    console.log(`DRY-RUN GITHUB  gh repo create ${slug} --private --source=. --remote=origin --push`);
    return 0;
  }
  return initGitHubRepo(target, name, slug);
}

// Returns the slug, null for an invalid explicit --repo, or '' when nothing usable derives from --name.
function deriveRepoSlug(projectName, explicitRepo) {
  if (explicitRepo !== undefined) {
    const repo = explicitRepo.trim();
    const valid = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)?$/.test(repo) && !repo.includes('..');
    // A leading '-' would be parsed by gh as a flag (e.g. --public), so it is never a valid slug.
    if (!valid || repo.split('/').some((seg) => seg.startsWith('-'))) return null;
    return repo;
  }
  return (projectName.toLowerCase().match(/[a-z0-9]+/g) ?? []).join('-');
}

function isProtectedPath(f) {
  const b = path.posix.basename(f);
  return ((b === '.env' || b.startsWith('.env.')) && b !== '.env.example') || f.split('/').includes('.handoff');
}

// Initializes Git on main (if needed), makes the initial commit, then creates a PRIVATE GitHub repo via gh.
function initGitHubRepo(target, projectName, slug) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  const git = (args, opts = {}) => spawnSync('git', safeGitArgs(args), { cwd: target, encoding: 'utf8', env: safeGitEnv(env), ...opts });
  const gitErr = (r) => firstLine(r.stderr || r.stdout || r.error?.message);

  const rp = git(['rev-parse', '--is-inside-work-tree']);
  if (rp.error) return fail(`git unavailable: ${rp.error.message}`);
  if (rp.status !== 0) {
    const gi = git(['init', '-b', 'main']);
    if (gi.error || gi.status !== 0) return fail(`git init failed: ${gitErr(gi)}`);
  } else {
    // Never adopt a parent repository: <target-dir> must be its own Git top level.
    const top = git(['rev-parse', '--show-toplevel']);
    if (top.status !== 0 || fs.realpathSync(top.stdout.trim()) !== fs.realpathSync(target)) {
      return fail('target is inside another Git repository; refusing to create a GitHub repo from it');
    }
  }

  if (git(['remote', 'get-url', 'origin']).status === 0) {
    return fail("remote 'origin' already exists; refusing to overwrite");
  }

  if (git(['rev-parse', '--verify', 'HEAD']).status !== 0) {
    // Vet candidates BEFORE staging (never `git add -A`): staging writes blobs into .git/objects, so a protected file
    // must be rejected by name first, and only the exact vetted paths are ever added.
    const st = git(['status', '--porcelain', '-uall', '-z']);
    if (st.error || st.status !== 0) return fail(`git status failed: ${gitErr(st)}`);
    const parts = st.stdout.split('\0');
    const candidates = [];
    for (let i = 0; i < parts.length; i++) {
      const rec = parts[i];
      if (!rec) continue;
      const xy = rec.slice(0, 2);
      candidates.push(rec.slice(3));
      if (xy.includes('R') || xy.includes('C')) candidates.push(parts[++i]);
    }
    const vetted = [...new Set(candidates.filter(Boolean))];
    const preBlocked = vetted.filter(isProtectedPath);
    if (preBlocked.length) return fail(`refusing to commit protected files (.env / .handoff/): ${preBlocked.join(', ')}`);
    if (vetted.length) {
      // Stage each vetted file individually without directory recursion (hash-object + update-index):
      // if a vetted path became a directory before staging, reject immediately without writing any child blobs.
      const realTarget = fs.realpathSync(target);
      for (const rel of vetted) {
        const abs = path.join(target, ...rel.split('/'));
        let st;
        try {
          st = fs.lstatSync(abs);
        } catch (err) {
          git(['reset', '-q']);
          return fail(`vetted file disappeared before staging (${rel}): ${err.message}`);
        }
        let mode;
        let buf;
        if (st.isSymbolicLink()) {
          mode = '120000';
          buf = Buffer.from(fs.readlinkSync(abs), 'utf8');
        } else if (st.isFile()) {
          // Verify parent path stays inside target and open with O_NOFOLLOW to prevent symlink swap.
          let fd;
          try {
            fd = fs.openSync(abs, fs.constants.O_RDONLY | O_NOFOLLOW);
            const fst = fs.fstatSync(fd);
            if (!fst.isFile()) {
              git(['reset', '-q']);
              return fail(`refusing to stage non-regular path (${rel})`);
            }
            if (!isInside(fs.realpathSync(abs), realTarget)) {
              git(['reset', '-q']);
              return fail(`refusing to stage path outside target (${rel})`);
            }
            buf = fs.readFileSync(fd);
            mode = process.platform !== 'win32' && (fst.mode & 0o111) ? '100755' : '100644';
          } catch (err) {
            git(['reset', '-q']);
            return fail(`refusing to stage path (${rel}): ${err.message}`);
          } finally {
            if (fd !== undefined) fs.closeSync(fd);
          }
        } else {
          git(['reset', '-q']);
          return fail(`refusing to stage directory or non-file path (${rel})`);
        }
        const ho = git(['hash-object', '-w', '--stdin'], { input: buf });
        if (ho.error || ho.status !== 0 || !ho.stdout.trim()) {
          git(['reset', '-q']);
          return fail(`git hash-object failed (${rel}): ${gitErr(ho)}`);
        }
        const ui = git(['update-index', '--add', '--cacheinfo', `${mode},${ho.stdout.trim()},${rel}`]);
        if (ui.error || ui.status !== 0) {
          git(['reset', '-q']);
          return fail(`git update-index failed (${rel}): ${gitErr(ui)}`);
        }
      }
    }
    // Defense in depth: anything protected or outside the vetted set in the index → unstage and stop.
    const staged = git(['diff', '--cached', '--name-only', '-z']);
    if (staged.error || staged.status !== 0) return fail(`git diff --cached failed: ${gitErr(staged)}`);
    const vettedSet = new Set(vetted);
    const blocked = staged.stdout.split('\0').filter(Boolean).filter((p) => isProtectedPath(p) || !vettedSet.has(p));
    if (blocked.length) {
      git(['reset', '-q']); // unstage everything; nothing was committed
      return fail(`refusing to commit protected or unvetted files (.env / .handoff/): ${blocked.join(', ')}`);
    }
    const commit = git(['commit', '-m', `chore: initialize ${projectName} under Project 000 v${OS_VERSION}`]);
    if (commit.error || commit.status !== 0) return fail(`git commit failed: ${gitErr(commit)}`);
    console.log('GIT     initialized main + initial commit');
  }

  // Runs on fresh AND pre-existing repos: never push protected files sitting in HEAD or any past commit.
  const tracked = git(['ls-files', '-z']);
  if (tracked.error || tracked.status !== 0) return fail(`git ls-files failed: ${gitErr(tracked)}`);
  const history = git(['log', '--all', '--pretty=format:', '--name-only', '-z']);
  if (history.error || history.status !== 0) return fail(`git log failed: ${gitErr(history)}`);
  const pushBlocked = Array.from(new Set(
    `${tracked.stdout}\0${history.stdout}`.split(/[\0\n]/).filter(Boolean).filter(isProtectedPath),
  ));
  if (pushBlocked.length) {
    return fail(`refusing to push protected files (.env / .handoff/) in Git history/HEAD: ${pushBlocked.join(', ')}`);
  }

  const ghBin = process.env.PROJECT000_GH_BIN || 'gh';
  const gh = spawnSync(
    ghBin,
    ['repo', 'create', slug, '--private', '--source=.', '--remote=origin', '--push'],
    {
      cwd: target,
      encoding: 'utf8',
      // Non-interactive gh: an unattended init must fail fast instead of hanging on an auth/confirm/credential prompt.
      env: { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    },
  );
  if (gh.error?.code === 'ENOENT') return fail("gh CLI not found (install GitHub CLI and run 'gh auth login')");
  if (gh.error || gh.status !== 0) return fail(`gh repo create failed: ${firstLine(gh.stderr || gh.error?.message)}`);
  console.log(`GITHUB  created private repo ${slug}${gh.stdout.trim() ? `  →  ${firstLine(gh.stdout)}` : ''}`);
  return 0;
}

function countLines(file) {
  const text = readNoFollow(file);
  return (text.match(/\n/g) ?? []).length; // same as `wc -l`
}

// Returns { missing, negated } for GITIGNORE_REQUIRED, honoring later `!` negation rules. A leading `/` is NOT stripped:
// a root-anchored `/.env` only ignores the top-level file, so it never satisfies the recursive `.env` / `.env.*` rules.
function gitignoreGaps(text) {
  const norm = (p) => p.replace(/^\*\*\//, '').replace(/\/$/, '');
  const ignored = new Map(GITIGNORE_REQUIRED.map((r) => [r, false]));
  const negated = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const neg = line.startsWith('!');
    const pattern = norm(neg ? line.slice(1) : line);
    for (const rule of GITIGNORE_REQUIRED) {
      if (norm(rule) !== pattern) continue;
      ignored.set(rule, !neg);
      if (neg) negated.add(rule);
      else negated.delete(rule);
    }
  }
  const missing = GITIGNORE_REQUIRED.filter((r) => !ignored.get(r));
  return { missing, negated: missing.filter((r) => negated.has(r)) };
}

function firstLine(s) {
  return (s ?? '').trim().split('\n')[0] || 'unknown error';
}

// Context-rot detector: explicit repo-relative paths in Layer 1 inline backticks (outside fenced code) that no longer exist.
const PATH_SKIP_PREFIXES = ['/', '~/', 'http://', 'https://', 'file://', 'feat/', 'fix/', 'chore/', 'docs/', 'release/'];
const PATH_RUNTIME_PREFIXES = ['.handoff/', 'exports/', 'archive/', 'node_modules/', '.git/'];
function layer1PathCandidate(span) {
  if (!span.includes('/') || /[\s*?<>{}|$'"]/.test(span) || span.includes('..')) return null;
  if (PATH_SKIP_PREFIXES.some((p) => span.startsWith(p))) return null;
  const rel = span.replace(/^\.\//, '').replace(/(?::\d+|#L\d+(?:-L\d+)?)$/, '');
  if (!rel.endsWith('/') && !/\.[A-Za-z0-9]{1,8}$/.test(rel)) return null;
  if (PATH_RUNTIME_PREFIXES.some((p) => rel.startsWith(p))) return null;
  return rel;
}

function findDeadLayer1Paths(target) {
  const realTarget = fs.realpathSync(target);
  const dead = new Set();
  for (const file of LAYER1.filter((f) => isRegularFile(path.join(target, f)))) {
    let fence = null;
    const seen = new Set();
    for (const line of readNoFollow(path.join(target, file)).split(/\r?\n/)) {
      // CommonMark fences: a closer must use the opener's char, be at least as long, and carry no info string.
      const f = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
      if (f) {
        if (!fence) {
          fence = f[1];
          continue;
        }
        if (f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) {
          fence = null;
          continue;
        }
      }
      if (fence) continue;
      for (const m of line.matchAll(/`([^`]+)`/g)) {
        const rel = layer1PathCandidate(m[1]);
        if (rel) seen.add(rel);
      }
    }
    for (const rel of seen) {
      // Every ancestor (and the target itself) must exist and resolve inside the repo — an outside hop that links back in is dead.
      const segs = rel.split('/').filter(Boolean);
      let ok = true;
      for (let i = 1; ok && i <= segs.length; i++) {
        const p = path.join(target, ...segs.slice(0, i));
        try {
          ok = Boolean(lstatOrNull(p)) && isInside(fs.realpathSync(p), realTarget);
        } catch {
          ok = false;
        }
      }
      if (!ok) dead.add(`${file}: ${rel}`);
    }
  }
  return [...dead].sort();
}

async function check(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { strict: { type: 'boolean' } } });
  } catch (err) {
    return fail(err.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) return fail('check takes at most one [target-dir]. See --help.');
  const strict = Boolean(values.strict);
  const target = path.resolve(positionals[0] ?? '.');
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    return fail(`target is not a directory: ${target}`);
  }

  const results = [];
  const record = (ok, label) => results.push({ status: ok ? 'PASS' : 'FAIL', label });
  const warn = (label) => results.push({ status: strict ? 'FAIL' : 'WARN', label }); // --strict escalates to FAIL
  const has = (f) => isRegularFile(path.join(target, f));
  let updateNote = null;

  const missing1 = LAYER1.filter((f) => !has(f));
  record(missing1.length === 0, `Layer 1 files present${missing1.length ? ` — missing: ${missing1.join(', ')}` : ''}`);

  const missing2 = LAYER2.filter((f) => !has(f));
  record(missing2.length === 0, `Layer 2 files present${missing2.length ? ` — missing: ${missing2.join(', ')}` : ''}`);

  if (has('WORKBOOK.md')) record(true, 'WORKBOOK.md present');
  else warn('WORKBOOK.md missing (recommended in v2.2; required with --strict)');

  if (has('AGENTS.md')) {
    const agentsText = readNoFollow(path.join(target, 'AGENTS.md'));
    const found = agentsText.match(/^\*\*OS Version:\*\*\s*v?(\d+\.\d+(?:\.\d+)?)\b/m)?.[1];
    if (found && (found === OS_VERSION || found.startsWith(`${OS_VERSION}.`))) {
      const repoRev = agentsText.match(/^\*\*OS Revision:\*\*\s*v?(\d+\.\d+(?:\.\d+)?)\b/m)?.[1] ?? null;
      let cliVer = null;
      let revCmp = null;
      let ahead = false;
      try {
        // Lazy + guarded: check stays standalone; a pending update or template drift is INFO only, never WARN/FAIL (even --strict).
        const { checkOsUpdate, compareSemver, CLI_VERSION } = await import('../lib/updates.mjs');
        const { checkZone1TemplateDrift } = await import('../lib/zone1.mjs');
        const update = checkOsUpdate(target);
        cliVer = CLI_VERSION;
        revCmp = repoRev ? compareSemver(repoRev, cliVer) : null;
        ahead = Boolean(update.ahead);
        if (update.updateAvailable) {
          updateNote = `INFO  Project 000 update available: ${update.summary}`;
        } else if (!ahead) {
          const drift = checkZone1TemplateDrift(target, { ahead: false });
          if (drift.drifted) updateNote = `INFO  Project 000 update available: ${drift.summary}`;
        }
      } catch {
        // lib/ unavailable: skip the optional notice
      }
      let relation = 'current';
      if (cliVer && revCmp !== 0) relation = ahead || revCmp > 0 ? `ahead of CLI v${cliVer}` : `CLI is v${cliVer}`;
      record(true, `OS Revision: v${repoRev ?? found} (${relation})`);
    } else if (found) warn(`OS Version: v${found} (latest is v${OS_VERSION}; upgrade template files)`);
    else warn(`OS Version: unstamped (legacy v2.0; latest is v${OS_VERSION})`);
  }

  const total = LAYER1.filter(has).reduce((sum, f) => sum + countLines(path.join(target, f)), 0);
  record(total <= LAYER1_MAX_LINES, `Layer 1 total lines: ${total} (limit ${LAYER1_MAX_LINES})`);

  const deadPaths = findDeadLayer1Paths(target);
  if (!deadPaths.length) record(true, 'Layer 1 path references valid (0 dead paths)');
  else {
    const shown = deadPaths.slice(0, 5).join(', ') + (deadPaths.length > 5 ? ` (+${deadPaths.length - 5} more)` : '');
    warn(`Context rot: dead Layer 1 path(s) — ${shown}`);
  }

  const appendFix = "FIX   printf '\\n.env\\n.env.*\\n.handoff/\\n' >> .gitignore";
  let gitignoreFix = null;
  if (has('.gitignore')) {
    const { missing, negated } = gitignoreGaps(readNoFollow(path.join(target, '.gitignore')));
    let detail = '';
    if (missing.length) detail = ` — missing: ${missing.join(', ')}${negated.length ? ` (negated by later rule: ${negated.join(', ')})` : ''}`;
    record(missing.length === 0, `.gitignore has ${GITIGNORE_REQUIRED.join(', ')}${detail}`);
    if (negated.length) gitignoreFix = 'FIX   Remove the negation rule in .gitignore so .env, .env.*, and .handoff/ stay ignored';
    else if (missing.length) gitignoreFix = appendFix;
  } else {
    record(false, '.gitignore exists — missing or not a regular file');
    gitignoreFix = appendFix;
  }

  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  const git = (args, opts = {}) => spawnSync('git', safeGitArgs(args), { cwd: target, encoding: 'utf8', env: safeGitEnv(env), ...opts });
  let gitNote = null;
  const rp = git(['rev-parse', '--is-inside-work-tree']);
  if (rp.error) {
    record(false, 'Git binary unavailable — cannot verify tracked files');
  } else if (rp.status !== 0) {
    if (/not a git repository/i.test(rp.stderr) && !lstatOrNull(path.join(target, '.git'))) {
      gitNote = 'INFO  Not a Git repo — tracked-file checks skipped';
    } else {
      record(false, `Git error — cannot verify tracked files: ${firstLine(rp.stderr)}`);
    }
  } else if (rp.stdout.trim() !== 'true') {
    record(false, 'Git: target is not inside a work tree — cannot verify tracked files');
  } else {
    const ls = git(['ls-files', '-z']);
    if (ls.error || ls.status !== 0) {
      record(false, `git ls-files failed: ${firstLine(ls.stderr || ls.error?.message)}`);
    } else {
      const files = ls.stdout.split('\0').filter(Boolean);
      const envs = files.filter((f) => {
        const b = path.posix.basename(f);
        return (b === '.env' || b.startsWith('.env.')) && b !== '.env.example';
      });
      const handoffs = files.filter((f) => f.split('/').includes('.handoff'));
      record(envs.length === 0, `Zero tracked .env files${envs.length ? ` — found: ${envs.join(', ')}` : ''}`);
      record(handoffs.length === 0, `Zero tracked .handoff/ files${handoffs.length ? ` — found: ${handoffs.join(', ')}` : ''}`);
    }
    const notIgnored = [];
    const errors = [];
    for (const probe of GIT_IGNORE_PROBES) {
      const ci = git(['check-ignore', '--no-index', '-q', probe]);
      if (ci.status === 1) notIgnored.push(probe);
      else if (ci.error || ci.status !== 0) errors.push(`${probe}: ${firstLine(ci.stderr || ci.error?.message)}`);
    }
    let detail = '';
    if (notIgnored.length) detail += ` — NOT ignored: ${notIgnored.join(', ')}`;
    if (errors.length) detail += ` — git check-ignore error: ${errors.join('; ')}`;
    record(!notIgnored.length && !errors.length, `Git confirms ignored: ${GIT_IGNORE_PROBES.join(', ')}${detail}`);
  }

  console.log(`Project 000 check  →  ${target}\n`);
  for (const r of results) console.log(`${r.status}  ${r.label}`);
  if (gitNote) console.log(gitNote);
  if (updateNote) console.log(updateNote);
  if (gitignoreFix) console.log(gitignoreFix);
  const failed = results.filter((r) => r.status === 'FAIL').length;
  const warnings = results.filter((r) => r.status === 'WARN').length;
  const hardCount = results.length - warnings;
  const warnNote = warnings ? `, ${warnings} warning${warnings === 1 ? '' : 's'}` : '';
  console.log(`\nRESULT: ${failed ? `FAIL (${failed} of ${hardCount} checks failed${warnNote})` : `PASS (${hardCount} checks${warnNote})`}`);
  return failed ? 1 : 0;
}

// Flags that consume the next argv entry as their value: `--ui-cmd "srv --help"` must never be mistaken for a help request.
const VALUE_FLAGS = new Set([
  '--ui-cmd', '--ui-url', '--out-dir', '--timeout', '--test-cmd', '--title', '--brief', '--branch', '--name', '--owner', '--repo', '--out',
  '--model-build', '--model-review', '--step-timeout', '--idle-timeout', '--max-rounds', '--max-items', '--on-fail', '--sandbox', '--port',
  '--days', '--limit', '--dir', '--mission-branch', '--scan', '--max-revise', '--seams', '--query', '--top',
  '--root',
  '--id', '--file', '--symbol', '--fixed', '--bug', '--test-file', '--test-pattern', '--changed',
]);
function hasHelpFlag(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return false;
    if (a === '--help' || a === '-h') return true;
    if (VALUE_FLAGS.has(a)) i++;
  }
  return false;
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || ['--help', '-h', 'help'].includes(cmd) || hasHelpFlag(rest)) {
    console.log(HELP);
    return 0;
  }
  if (cmd === '--version' || cmd === '-V') {
    console.log(`project000 v${CLI_VERSION}`);
    return 0;
  }
  try {
    if (cmd === 'init') return init(rest);
    if (cmd === 'check') return await check(rest);
    if (cmd === 'run' || cmd === 'logs' || cmd === 'sync') {
      // Lazy import keeps init/check fully standalone (no lib/ needed for them).
      const { runSwitchboard, showLogs, syncRepo } = await import('../lib/runner.mjs');
      if (cmd === 'sync') return syncRepo(rest);
      return cmd === 'run' ? runSwitchboard(rest) : showLogs(rest);
    }
    if (cmd === 'queue') {
      const { runQueue } = await import('../lib/queue.mjs');
      return runQueue(rest);
    }
    if (cmd === 'plan-review') {
      const { runPlanReview } = await import('../lib/plan-review.mjs');
      return runPlanReview(rest);
    }
    if (cmd === 'map') {
      const { runMap } = await import('../lib/map.mjs');
      return runMap(rest);
    }
    if (cmd === 'mcp') {
      const { runMcp } = await import('../lib/mcp.mjs');
      return await runMcp(rest);
    }
    if (cmd === 'ghost') {
      const { runGhost } = await import('../lib/ghost.mjs');
      return runGhost(rest);
    }
    if (cmd === 'workbook') {
      const { exportWorkbook } = await import('../lib/workbook.mjs');
      return exportWorkbook(rest);
    }
    if (cmd === 'doctor') {
      const { runDoctor } = await import('../lib/doctor.mjs');
      return runDoctor(rest);
    }
    if (cmd === 'kaizen') {
      const { runKaizen } = await import('../lib/kaizen.mjs');
      return runKaizen(rest);
    }
    if (cmd === 'studio') {
      const { runStudio } = await import('../lib/studio.mjs');
      return runStudio(rest);
    }
    if (cmd === 'ui-check') {
      const { runUiCheck } = await import('../lib/ui-check.mjs');
      return runUiCheck(rest);
    }
    if (cmd === 'whats-new') {
      const { runWhatsNew } = await import('../lib/updates.mjs');
      return runWhatsNew(rest);
    }
    if (cmd === 'register') {
      const { runRegister } = await import('../lib/registry.mjs');
      return runRegister(rest);
    }
    if (cmd === 'upgrade') {
      const { runUpgrade } = await import('../lib/upgrade.mjs');
      return runUpgrade(rest);
    }
  } catch (err) {
    return fail(err.message);
  }
  return fail(`unknown command: ${cmd}. See --help.`);
}

process.exitCode = await main(process.argv.slice(2));
