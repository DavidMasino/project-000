// Pre-Build Plan Review — `project000 plan-review`. Zero dependencies (Node.js >= 22 built-ins only).
// Codex (codex exec -s read-only) runs a defensive reliability & boundary review of the Architect's brief BEFORE the
// Builder writes code (isolated: allowlisted env, no user config/MCP/hooks/plugins/apps): zero tracked edits,
// zero branches, zero PRs. Fail-closed tamper guard; 15-Second Plan Check Card saved to gitignored .handoff/ only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { runWithGroupWatchdog, scrubbedReviewerEnv, buildCodexReviewerArgs, assertSafeProjectCodexConfig } from './sandbox.mjs';
import {
  bins, git, firstLine, lstatOrNull, validateHandoffPaths, gitStatusAndDiffHash, parseBriefFrontmatter, readBriefSafely,
  parseReportedModel, resolveReviewModel, showReviewModel, resolveStepTimeout, resolveIdleTimeout, cleanupCauseLabel, detectReviewerPolicyRefusal, heavyBriefNudge, resolveBuildModel, handoffWriteBlocker,
  writeLiveState, startSleepGuard, branchNameError,
} from './runner.mjs';
import { formatPlanReviewSeams } from './map.mjs';

const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const MAX_BUFFER = 64 * 1024 * 1024;
const OUT_MD = '.handoff/plan-review.md';
const OUT_LOG = '.handoff/plan-reviews.jsonl';
export const SPLIT_HINT_MIN_BLOCKERS = 6;
const PLAN_LOG_MAX_BYTES = 2 * 1024 * 1024;
// Hard loop breaker: consecutive REVISE verdicts on one branch before `plan-review` refuses to call Codex again.
export const DEFAULT_MAX_REVISE = 3;
// Zero-token preflight: a brief body longer than this many lines gets a calm human-mode NOTE before any Codex spend.
export const BRIEF_SIZE_NOTE_LINES = 150;

// One trailing newline is stripped before counting, so a newline-terminated 150-line body counts as 150 (no NOTE).
export function briefSizeNote(body) {
  const raw = String(body ?? '');
  if (!raw) return null;
  const n = raw.replace(/\r?\n$/, '').split(/\r?\n/).length;
  if (n <= BRIEF_SIZE_NOTE_LINES) return null;
  return `NOTE    Brief body is ${n} lines (> ${BRIEF_SIZE_NOTE_LINES}) — consider splitting into narrower 1-seam bricks (Big Map, Small Bricks) before spending review tokens.`;
}
const OPTIONS = {
  brief: { type: 'string' },
  branch: { type: 'string' },
  'model-review': { type: 'string' },
  'step-timeout': { type: 'string' },
  'idle-timeout': { type: 'string' },
  json: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  'max-revise': { type: 'string' },
  force: { type: 'boolean' },
};

function fail(msg) {
  console.error(`ERROR  ${msg}`);
  return 1;
}

// Strict: first non-empty line must be exactly `VERDICT: APPROVE|REVISE` (optionally **bold**), and no later line may
// state the opposite verdict. Anything else → null (fail closed).
export function parsePlanVerdict(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const idx = lines.findIndex((l) => l.trim());
  if (idx === -1) return null;
  const head = lines[idx].trim().match(/^(?:\*{0,2})VERDICT:\s*(APPROVE|REVISE)(?:\*{0,2})$/i);
  if (!head) return null;
  const verdict = head[1].toUpperCase();
  for (const line of lines.slice(idx + 1)) {
    const m = line.match(/^\s*(?:(?:[-*+]|\d+\.)\s+|>\s+)*(?:\*{0,2})VERDICT:\s*(APPROVE|REVISE)\b/i);
    if (m && m[1].toUpperCase() !== verdict) return null;
  }
  return verdict;
}

// Last non-empty PLAN_CORE_IDEA / PLAN_BLIND_SPOTS / PLAN_SCOPE_GAPS line per key (bullets/bold tolerated, ≤ 240 chars).
// Returns { core_idea, blind_spots, scope_gaps } (null for missing fields) or null when nothing matched.
export function parsePlanCard(text) {
  const card = { core_idea: null, blind_spots: null, scope_gaps: null };
  let found = false;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:[-*]\s*)?\*{0,2}PLAN_(CORE_IDEA|BLIND_SPOTS|SCOPE_GAPS)\*{0,2}:\s*(.+?)\s*$/i);
    if (!m) continue;
    let val = m[2].replace(/^\*{2}/, '').replace(/\*{2}$/, '').replace(/\s+/g, ' ').trim();
    if (!val) continue;
    if (val.length > 240) val = `${val.slice(0, 239)}…`;
    card[m[1].toLowerCase()] = val;
    found = true;
  }
  return found ? card : null;
}

export function formatPlanCard(card) {
  return `- **Core idea:** ${card?.core_idea ?? '—'}
- **Blind spots:** ${card?.blind_spots ?? '—'}
- **Scope gaps:** ${card?.scope_gaps ?? '—'}`;
}

const CRITERIA_HEADER = /^\s*(?:#{1,3}\s*)?\*{0,2}(?:ACCEPTANCE_CRITERIA|Acceptance Rubric \(Fail-Closed\))\*{0,2}:?\*{0,2}\s*$/i;
const NUMBERED_LINE = /^\s*\*{0,2}(\d+)[.)]\*{0,2}\s+(.+?)\s*$/;
const BULLET_LINE = /^\s*[-*]\s+(.+?)\s*$/;
const BLOCKERS_HEADER = /^\s*(?:#{1,3}\s*)?\*{0,2}BLOCKERS\*{0,2}:?\*{0,2}\s*$/i;
// Heading, or a (bulleted / bold) BLOCKERS: / VERDICT: / PLAN_* marker line.
const SECTION_END = /^\s*#|^\s*(?:[-*]\s+)?\*{0,2}(?:BLOCKERS\*{0,2}:|VERDICT:|PLAN_[A-Z_]+\*{0,2}:)/i;
const MAX_CRITERIA = 8;
const MAX_BLOCKER_CHARS = 400; // --json, plan-reviews.jsonl, plan-review.md (stored / machine-read contract)
const MAX_HUMAN_BLOCKER_CHARS = 2000; // human terminal stdout only

// Up to 8 bullet criteria (`- ` / `* `) directly under an ACCEPTANCE_CRITERIA: header, each ≤ 240 chars. Stops at the first
// numbered line, heading, BLOCKERS:/VERDICT:/PLAN_ marker, or any other non-bullet line, so blockers are never consumed.
export function parseAcceptanceCriteria(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const start = lines.findIndex((l) => CRITERIA_HEADER.test(l));
  if (start === -1) return [];
  const out = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) continue;
    if (NUMBERED_LINE.test(line) || SECTION_END.test(line)) break;
    const m = line.match(BULLET_LINE);
    if (!m) break;
    let val = m[1].replace(/\s+/g, ' ').trim();
    if (!val) continue;
    if (val.length > 240) val = `${val.slice(0, 239)}…`;
    out.push(val);
    if (out.length === MAX_CRITERIA) break;
  }
  return out;
}

// Numbered blockers (`1. ...` / `2) ...`) from the review text, each ≤ maxChars (default 400; uncapped count — every genuine
// [S0]/[S1] blocker is preserved). The ACCEPTANCE_CRITERIA section (header + its bullet/numbered lines up to a
// BLOCKERS: header, heading, or marker) is skipped so criteria never displace blockers.
function parseBlockers(text, { maxChars = MAX_BLOCKER_CHARS } = {}) {
  const out = [];
  const push = (m) => {
    const val = m[2].replace(/\s+/g, ' ');
    out.push(val.length > maxChars ? `${val.slice(0, maxChars - 1)}…` : val);
  };
  const lines = String(text ?? '').split(/\r?\n/);
  // An explicit BLOCKERS: header wins: only numbered lines after it count (criteria numbering can't displace blockers).
  const explicit = lines.findIndex((l) => BLOCKERS_HEADER.test(l));
  if (explicit !== -1) {
    for (const line of lines.slice(explicit + 1)) {
      if (CRITERIA_HEADER.test(line)) break;
      const m = line.match(NUMBERED_LINE);
      if (!m) continue;
      push(m);
    }
    return out;
  }
  let inCriteria = false;
  let sawBullet = false;
  let lastNum = 0;
  for (const line of lines) {
    if (CRITERIA_HEADER.test(line)) {
      inCriteria = true;
      sawBullet = false;
      lastNum = 0;
      continue;
    }
    if (inCriteria) {
      const num = line.match(NUMBERED_LINE);
      if (SECTION_END.test(line)) {
        inCriteria = false;
      } else if (!line.trim()) {
        continue;
      } else if (BULLET_LINE.test(line)) {
        sawBullet = true;
        continue;
      } else if (num && !sawBullet && Number(num[1]) > lastNum) {
        lastNum = Number(num[1]); // a model that numbers its criteria: skipped until the numbering restarts or a marker
        continue;
      } else {
        inCriteria = false; // numbered line after bullet criteria (or a restart at 1.) = the real blockers
      }
    }
    const m = line.match(NUMBERED_LINE);
    if (!m) continue;
    push(m);
  }
  return out;
}

// Strict view of the consecutive trailing REVISE verdicts for `branch` in plan-reviews.jsonl (an APPROVE on that branch
// resets the streak; transient error verdicts and malformed lines neither count nor reset). Returns { ok: true, count }
// when the log is absent or a readable regular file ≤ PLAN_LOG_MAX_BYTES, or { ok: false, reason } when it EXISTS but
// cannot be read safely (symlink / not a file / oversized / unreadable) — "unknown", never "no history".
export function readPriorReviseStreak(logFile, branch) {
  const targetBranch = typeof branch === 'string' ? branch.trim() : '';
  if (!targetBranch) return { ok: true, count: 0 };
  let text;
  try {
    // lstat inside the try: lstatOrNull rethrows non-ENOENT errors (ENAMETOOLONG, EACCES, ELOOP…).
    const lst = lstatOrNull(logFile);
    if (!lst) return { ok: true, count: 0 };
    if (lst.isSymbolicLink()) return { ok: false, reason: 'plan-reviews.jsonl is a symlink' };
    if (!lst.isFile()) return { ok: false, reason: 'plan-reviews.jsonl is not a regular file' };
    if (lst.size > PLAN_LOG_MAX_BYTES) return { ok: false, reason: `plan-reviews.jsonl exceeds ${PLAN_LOG_MAX_BYTES} bytes` };
    const fd = fs.openSync(logFile, fs.constants.O_RDONLY | O_NOFOLLOW);
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile()) return { ok: false, reason: 'plan-reviews.jsonl is not a regular file' };
      if (st.size > PLAN_LOG_MAX_BYTES) return { ok: false, reason: `plan-reviews.jsonl exceeds ${PLAN_LOG_MAX_BYTES} bytes` };
      text = fs.readFileSync(fd, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    return { ok: false, reason: `unreadable plan-reviews.jsonl (${err?.code ?? err?.message ?? err})` };
  }
  let count = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || entry.branch !== targetBranch) continue;
    if (entry.verdict === 'REVISE') count += 1;
    else if (entry.verdict === 'APPROVE') count = 0;
  }
  return { ok: true, count };
}

// Fail-soft wrapper (advisory hint only): missing / symlinked / non-regular / oversized / unreadable → 0.
export function countPriorReviseOnBranch(logFile, branch) {
  const res = readPriorReviseStreak(logFile, branch);
  return res.ok ? res.count : 0;
}

// Calm human-mode HINT when a REVISE is large (≥ 6 blockers) or repeats on the same branch; null otherwise.
export function monolithSplitHint({ verdict, blockersCount, priorReviseCount }) {
  if (verdict !== 'REVISE') return null;
  const reasons = [];
  if (Number(blockersCount) >= SPLIT_HINT_MIN_BLOCKERS) reasons.push(`${blockersCount} blockers`);
  if (Number(priorReviseCount) >= 1) reasons.push(`repeat REVISE #${Number(priorReviseCount) + 1} on this branch`);
  if (!reasons.length) return null;
  return `HINT    Large/repeating REVISE (${reasons.join(', ')}) — stop patching a monolith; split into narrower 1-seam bricks (or use Gear 2/3 \`project000 queue\`).`;
}

function writeNoFollow(file, text, append) {
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | O_NOFOLLOW | (append ? fs.constants.O_APPEND : fs.constants.O_TRUNC);
  const fd = fs.openSync(file, flags, 0o644);
  try {
    fs.writeSync(fd, text);
  } finally {
    fs.closeSync(fd);
  }
}

// Append one JSONL record (O_NOFOLLOW, regular file only). If the existing log does not end in a newline, one is
// prepended so two records never concatenate onto a single malformed line (which would silently reset the REVISE streak).
function appendJsonlRecord(file, line) {
  const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND | O_NOFOLLOW, 0o644);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error(`${path.basename(file)} is not a regular file`);
    let sep = '';
    if (st.size > 0) {
      const last = Buffer.alloc(1);
      const n = fs.readSync(fd, last, 0, 1, st.size - 1);
      if (n !== 1 || last[0] !== 0x0a) sep = '\n';
    }
    fs.writeSync(fd, `${sep}${line}`);
  } finally {
    fs.closeSync(fd);
  }
}

// Fail-soft auto-seams: any scan error → null (the review simply runs without the block).
function safePlanReviewSeams(root, body) {
  try {
    return formatPlanReviewSeams(root, body);
  } catch {
    return null;
  }
}

function buildPrompt({ body, briefPath, branch, seamsBlock = null }) {
  return `You are the independent Plan Reviewer conducting an authorized first-party defensive reliability and boundary review of a Project 000 Architect brief, BEFORE any code is written (defensive defect prevention only — never generate exploits or attack payloads).
READ-ONLY review: never edit, create, or delete files; never commit or push; never read any .env file.

## Target
- Brief file: ${briefPath}
- Planned branch: ${branch ?? '(not set in brief frontmatter)'}

Inspect the actual repository files and tests referenced by the brief (do not judge the brief prose in isolation):
confirm the files, functions, flags, and tests it names really exist and behave the way the brief assumes.

## 1-Hop Neighbor Seam & Invariant Check
Do not stop at the files the brief names: trace 1 hop into the neighboring callers, consumers, schemas, and temporal/data
boundaries the brief does NOT name, and confirm the plan keeps every contract and invariant there intact.
${seamsBlock ? `\n${seamsBlock}\n` : ''}
## Guardrails (Severity-Gated Anti-Hypnosis)
- Flag ALL genuine [S0] blockers (security / secret leak, silent data loss, temporal ML leakage, unreviewed push) and ALL
  genuine [S1] blockers (flawed core idea, crash, broken caller/seam contract, guaranteed broken test or file omission).
  Never cap real S0/S1 blockers.
- No Tautological Tests [S1]: flag test plans that merely mirror implementation logic or assert stubbed mock values
  instead of verifying real contracts, invariants, or failure modes.
- Hard 0 cap on S2 (polish, scope expansion, extra flags or docs) and S3 (sci-fi paranoia, style nitpicks): never list them.
- If 0 S0/S1 blockers exist, APPROVE.
- Inspector, Never Planner: audit the brief's stated scope and real repo seams — never invent new features, redesign UX, or reject a sound plan over minor edge-case polish or extra test ideas.
- Keep every [S0]/[S1] blocker category above (including flawed core ideas, guaranteed broken tests, file omissions, and tautological test plans) intact, and keep ACCEPTANCE_CRITERIA strictly to concrete verifiable criteria grounded in the brief's stated contracts (never optional nice-to-have reminders, since the locked rubric is fail-closed on Review).

## Output format (exact)
Line 1 MUST be exactly \`VERDICT: APPROVE\` or \`VERDICT: REVISE\`.
Then exactly these 3 lines:
PLAN_CORE_IDEA: <1 plain-English sentence on whether the core idea solves the right problem cleanly>
PLAN_BLIND_SPOTS: <1 plain-English sentence on hidden scaling, UX, dirty-repo, or security traps — or "None">
PLAN_SCOPE_GAPS: <1 plain-English sentence on missing test files, contradictions, or scope omissions — or "None">
Then an acceptance rubric of 3–6 concrete, verifiable criteria the finished diff must meet (at least 1 failure-mode or
seam-boundary check), as \`- \` bullet lines:
ACCEPTANCE_CRITERIA:
- <concrete checkable criterion 1>
- <concrete checkable criterion 2>
- <failure-mode or seam-boundary criterion 3>
If REVISE: then \`BLOCKERS:\` followed by every genuine S0/S1 blocker as a numbered line prefixed with its severity (\`1. [S0] ...\` / \`2. [S1] ...\`).

## Brief (frontmatter stripped)
${body}`;
}

export function runPlanReview(argv) {
  const started = Date.now();
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: OPTIONS });
  } catch (err) {
    return fail(err.message);
  }
  const { values: v, positionals } = parsed;
  if (positionals.length > 1) return fail('plan-review takes at most one [target-dir]. See --help.');
  const asJson = Boolean(v.json);
  let maxRevise = DEFAULT_MAX_REVISE;
  if (v['max-revise'] !== undefined) {
    const raw = v['max-revise'];
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 10) return fail(`--max-revise must be an integer 1..10 (got ${raw}).`);
    maxRevise = Number(raw);
  }
  const say = (msg) => {
    if (!asJson) console.log(msg);
  };

  // Target: real directory, Git work tree root, valid HEAD (dirty trees allowed)
  const target = path.resolve(positionals[0] ?? '.');
  const tStat = lstatOrNull(target);
  if (tStat?.isSymbolicLink()) return fail(`target is a symlink (refusing to follow): ${target}`);
  if (!tStat?.isDirectory()) return fail(`target is not a directory: ${target}`);
  try {
    validateHandoffPaths(target);
  } catch (err) {
    return fail(err.message);
  }
  const top = git(target, ['rev-parse', '--show-toplevel']);
  const root = top.status === 0 ? top.stdout.trim() : '';
  if (!root) return fail(`target is not inside a Git work tree: ${target}`);
  if (fs.realpathSync(root) !== fs.realpathSync(target)) {
    return fail(`plan-review requires the repository root, not a subdirectory: ${target} (repo root: ${root})`);
  }
  if (git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).status !== 0) {
    return fail(`repository has no commits (no valid HEAD): ${root}. Make an initial commit so the tamper guard can run.`);
  }
  // Calm, non-blocking dirty-tree preflight (human mode only): `run --pr` refuses a dirty tree, so say it before review spend.
  const dirtyCheck = asJson ? null : git(root, ['status', '--porcelain']);
  const dirtyNote = !asJson && !dirtyCheck.error && dirtyCheck.status === 0 && dirtyCheck.stdout.trim()
    ? 'NOTE    Working tree has uncommitted edits — commit or stash them before running `project000 run . --pr` (dirty trees are refused by run --pr).'
    : null;

  // Brief: secret/symlink guarded, O_NOFOLLOW read, frontmatter stripped
  const briefPath = path.resolve(v.brief ?? path.join(target, '.handoff', 'builder.md'));
  let meta;
  let body;
  let briefHash; // SHA-256 of the exact brief bytes reviewed; `run` loads the saved rubric only for these same bytes
  try {
    const { text: rawBrief, hash } = readBriefSafely(briefPath);
    briefHash = hash;
    ({ meta, body } = parseBriefFrontmatter(rawBrief, path.basename(briefPath)));
  } catch (err) {
    return fail(v.brief === undefined ? `${err.message} (default --brief is <target-dir>/.handoff/builder.md)` : err.message);
  }
  // Reviewer: flag > brief > env > DEFAULT_MODEL_REVIEW; an explicit `auto` → null (no `-m`, Codex uses its CLI built-in
  // default while --ignore-user-config keeps ~/.codex/config.toml isolated).
  const { model: modelReview, source: modelReviewSource } = resolveReviewModel(v['model-review'], meta.modelReview, process.env.PROJECT000_MODEL_REVIEW);
  if (modelReview?.startsWith('-')) return fail(`invalid --model-review (must not start with '-'): ${modelReview}`);
  // Step watchdog: --step-timeout > frontmatter step_timeout > env > 20 min (same resolver as `run`).
  const stepTimeout = resolveStepTimeout(v['step-timeout'], meta.stepTimeout);
  if (stepTimeout.error) return fail(stepTimeout.error);
  const { ms: stepTimeoutMs, label: timeoutLabel } = stepTimeout;
  const idleTimeout = resolveIdleTimeout(v['idle-timeout'], meta.idleTimeout);
  if (idleTimeout.error) return fail(idleTimeout.error);
  const { ms: idleTimeoutMs, label: idleLabel } = idleTimeout;
  // Calm, non-blocking Tier 2 hint (human mode only): the plan names ≥ 4 core code files and runs on the default Builder.
  const mb = resolveBuildModel(undefined, meta.modelBuild, process.env.PROJECT000_MODEL_BUILD);
  const tier2Nudge = asJson ? null : heavyBriefNudge(body, mb.model, mb.source);
  const sizeNote = asJson ? null : briefSizeNote(body);
  // --branch overrides the brief's frontmatter branch (validated before --dry-run, so bad refs fail closed with zero writes).
  let cliBranch;
  if (v.branch !== undefined) {
    cliBranch = v.branch.trim();
    if (!cliBranch) return fail('--branch requires a non-empty feature branch name');
    if (cliBranch === '—') return fail("invalid --branch name: '—' is reserved for branchless plan reviews");
    const bErr = branchNameError(root, cliBranch, '--branch');
    if (bErr) return fail(bErr);
  }
  if (cliBranch === undefined && meta.branch === '—') {
    return fail("invalid frontmatter branch: '—' is reserved for branchless plan reviews");
  }
  const effectiveBranch = cliBranch ?? meta.branch;
  // Auto-mapped 1-hop seams for tracked code files the brief names (read-only static scan; never affects briefHash).
  const seams = safePlanReviewSeams(root, body);
  const seamsLine = !asJson && seams?.mappedFiles > 0
    ? `SEAMS   mapped ${seams.mappedFiles} file(s) (${seams.callerCount} 1-hop caller(s)) in ${seams.durationMs}ms`
    : null;

  // Destination files must never be symlinks (checked up front; writes also use O_NOFOLLOW)
  const mdFile = path.join(target, OUT_MD);
  const logFile = path.join(target, OUT_LOG);
  for (const f of [mdFile, logFile]) {
    const st = lstatOrNull(f);
    if (st?.isSymbolicLink()) return fail(`refusing to write through symlinked ${path.basename(f)}: ${f}`);
    if (st && !st.isFile()) return fail(`${path.basename(f)} is not a regular file: ${f}`);
  }

  if (v['dry-run']) {
    if (asJson) {
      console.log(JSON.stringify({ dry_run: true, target, brief: briefPath, model_review: modelReview }));
    } else {
      console.log(`DRY-RUN  project000 plan-review plan (zero file writes, zero codex calls)
  target      ${target}
  brief       ${briefPath}
  branch      ${effectiveBranch ?? '—'}
  model rev   ${showReviewModel(modelReview, modelReviewSource)}
  step timeout ${timeoutLabel}
  idle timeout ${idleLabel}
  max revise  ${maxRevise}${v.force ? ' (--force)' : ''}
  outputs     ${mdFile}
              ${logFile}`);
      if (seamsLine) console.log(seamsLine);
      if (tier2Nudge) console.log(tier2Nudge);
      if (sizeNote) console.log(sizeNote);
      if (dirtyNote) console.log(dirtyNote);
    }
    return 0;
  }

  // Hard REVISE loop breaker (fail closed, before any write or Codex launch): an unverifiable history or a streak of
  // ≥ maxRevise consecutive REVISE verdicts on this branch stops here unless --force.
  const priorStreak = readPriorReviseStreak(logFile, effectiveBranch);
  if (!v.force && effectiveBranch && (!priorStreak.ok || priorStreak.count >= maxRevise)) {
    const issue = !priorStreak.ok
      ? `cannot verify prior REVISE streak for branch ${effectiveBranch} (${priorStreak.reason}) — refusing to run unchecked (clean/rotate .handoff/plan-reviews.jsonl or pass --force)`
      : `consecutive REVISE limit reached (${priorStreak.count}/${maxRevise} on branch ${effectiveBranch}) — stop looping on a monolith; split into narrower 1-seam bricks (or pass --force to override)`;
    if (asJson) {
      console.log(JSON.stringify({
        verdict: 'PLAN_REVIEW_LOOP_BLOCKED',
        target,
        brief: briefPath,
        brief_sha256: briefHash,
        branch: effectiveBranch,
        prior_revise_count: priorStreak.ok ? priorStreak.count : null,
        max_revise: maxRevise,
        issue,
        saved: null,
      }));
      return 1;
    }
    return fail(issue);
  }

  // Fail closed before any write or Codex launch: project .codex/config.toml with MCP servers / hooks (or a symlink).
  try {
    assertSafeProjectCodexConfig(target, root);
  } catch (err) {
    return fail(err.message);
  }

  const writeBlocker = handoffWriteBlocker(root, [OUT_MD, OUT_LOG]);
  if (writeBlocker) console.error(`WARN   ${writeBlocker}; plan review will NOT be saved to .handoff/ (fix .gitignore / untrack it).`);

  // Live Engine pulse (best effort): written BEFORE the tamper snapshot so it can never trip REVIEWER_TAMPER.
  // round / max_rounds = this pass out of --max-revise. Unknown stays null: no branch, an unreadable history, or a --force
  // pass beyond the limit (which has no truthful maximum).
  const passNum = effectiveBranch && priorStreak.ok ? Math.min(99, priorStreak.count + 1) : null;
  const maxPasses = effectiveBranch && (passNum === null || passNum <= maxRevise) ? maxRevise : null;
  const liveBase = {
    branch: effectiveBranch ?? null, brief: (body.match(/^#\s+(.+)$/m)?.[1] ?? '').trim() || path.basename(briefPath), brief_lines: body.split('\n').length,
    round: passNum, max_rounds: maxPasses, gear: null, lane: meta.lane, model_review: modelReview, started_at: new Date(started).toISOString(),
  };
  writeLiveState(root, { ...liveBase, active: true, phase: 'plan_audit', stream: [`PLAN    codex exec -s read-only (plan review) · ${effectiveBranch ?? 'no branch'}`] });
  const liveAbort = (why) => writeLiveState(root, { ...liveBase, active: false, phase: 'needs_human', stage: 'plan_audit', verdict: 'PLAN_REVIEW_ERROR', stream: [`FAIL    ${why}`] });

  let beforeHash;
  try {
    beforeHash = gitStatusAndDiffHash(root);
  } catch (err) {
    liveAbort(`incomplete tamper snapshot — ${err.message}`);
    return fail(`incomplete tamper snapshot — ${err.message}`);
  }

  const prompt = buildPrompt({ body, briefPath, branch: effectiveBranch, seamsBlock: seams?.text ?? null });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-plan-'));
  const verdictFile = path.join(tmp, 'verdict.md');
  let review;
  let reviewText = '';
  try {
    let args;
    try {
      args = buildCodexReviewerArgs({ target, repoRoot: root, verdictFile, modelReview });
    } catch (err) {
      // Safe here: no Codex ran, so the tamper snapshot pair is never compared on this path.
      liveAbort(err.message);
      return fail(err.message);
    }
    if (seamsLine) say(seamsLine);
    if (tier2Nudge) say(tier2Nudge);
    if (sizeNote) say(sizeNote);
    if (dirtyNote) say(dirtyNote);
    say(`REVIEW  ${bins().codex} exec -s read-only (plan review)`);
    // Process-group watchdog: a hung reviewer (and any worker it spawned) is SIGKILLed at the step deadline. Strict
    // allowlist env: the Reviewer never inherits host secrets. macOS sleep guard only while Codex actually runs.
    const stopSleepGuard = startSleepGuard();
    try {
      review = runWithGroupWatchdog(bins().codex, args, {
        cwd: target, env: scrubbedReviewerEnv(), input: prompt, timeoutMs: stepTimeoutMs, idleTimeoutMs, maxBuffer: MAX_BUFFER,
      });
    } finally {
      stopSleepGuard();
    }
    try {
      reviewText = fs.readFileSync(verdictFile, 'utf8');
    } catch {
      reviewText = '';
    }
    if (!reviewText.trim()) reviewText = review.stdout ?? '';
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  let verdict;
  let issue = null;
  let afterHash;
  try {
    afterHash = gitStatusAndDiffHash(root);
  } catch (err) {
    afterHash = null;
    issue = `incomplete tamper snapshot after review — ${err.message}`;
  }
  if (afterHash !== beforeHash) {
    verdict = 'REVIEWER_TAMPER';
    issue ??= 'working tree changed during the read-only plan review';
    // The surviving-process warning rides along with BOTH causes (tamper and a failed post-review snapshot).
    if (review.error?.code === 'ECLEANUP') {
      issue += ' AND watchdog could not confirm reviewer process group termination — stray process may still be active';
    }
  } else if (review.error?.code === 'ECLEANUP') {
    verdict = 'WATCHDOG_CLEANUP_FAILED';
    issue = `plan review watchdog cleanup failed ${cleanupCauseLabel(review.error, { idleLabel, timeoutLabel })} — process group still alive; check for stray reviewer processes before retrying`;
  } else if (review.error?.code === 'ETIMEDOUT') {
    verdict = 'PLAN_REVIEW_ERROR';
    issue = review.error.timeoutKind === 'idle'
      ? `codex plan review timed out (idle — no output for ${idleLabel}) — killed by watchdog (raise --idle-timeout or tighten the brief)`
      : `codex plan review timed out after ${timeoutLabel} — killed by watchdog (raise --step-timeout or tighten the brief)`;
  } else {
    const pv = review.error || review.status !== 0 ? null : parsePlanVerdict(reviewText);
    if (pv) verdict = pv;
    else if (!review.error && review.status === 0 && detectReviewerPolicyRefusal(reviewText)) {
      verdict = 'PLAN_REVIEW_ERROR';
      issue = 'codex plan review refused by model policy (no VERDICT) — re-run with --model-review gpt-6.2-astra or review manually';
    } else {
      verdict = 'PLAN_REVIEW_ERROR';
      const why = review.error ? review.error.message : review.status !== 0 ? `exit ${review.status}` : 'no parseable VERDICT';
      issue = `codex plan review failed (${why})${review.stderr?.trim() ? `: ${firstLine(review.stderr)}` : ''}`;
    }
  }
  const tamperFields = verdict === 'REVIEWER_TAMPER' ? { tamper_before_hash: beforeHash, tamper_after_hash: afterHash } : {};
  const card = verdict === 'APPROVE' || verdict === 'REVISE' ? parsePlanCard(reviewText) : null;
  const afterVerdict = verdict === 'REVISE' ? reviewText.replace(/^[\s\S]*?VERDICT:\s*REVISE\**\s*/i, '') : '';
  const blockers = verdict === 'REVISE' ? parseBlockers(afterVerdict) : []; // 400-char cap: --json, jsonl, plan-review.md
  const humanBlockers = verdict === 'REVISE' ? parseBlockers(afterVerdict, { maxChars: MAX_HUMAN_BLOCKER_CHARS }) : [];
  const acceptanceCriteria = verdict === 'APPROVE' || verdict === 'REVISE' ? parseAcceptanceCriteria(reviewText) : [];
  // Fail-closed: an APPROVE without a single acceptance criterion gives the Builder/Reviewer nothing to verify.
  if (verdict === 'APPROVE' && !acceptanceCriteria.length) {
    verdict = 'PLAN_REVIEW_ERROR';
    issue = 'plan review returned VERDICT: APPROVE with 0 ACCEPTANCE_CRITERIA (fail-closed)';
  }
  // The slug Codex itself reported wins over the requested alias/default, so the card records what actually ran.
  const effectiveModelReview = parseReportedModel(review.stderr) || parseReportedModel(review.stdout) || modelReview || null;
  const durationMs = Date.now() - started;
  const timestamp = new Date().toISOString();
  const relBrief = path.relative(target, briefPath);
  const briefLabel = relBrief && !relBrief.startsWith('..') && !path.isAbsolute(relBrief) ? relBrief : briefPath;

  // Streak from prior runs only: read BEFORE this run is appended to the log.
  const priorReviseCount = !asJson && verdict === 'REVISE' && priorStreak.ok ? priorStreak.count : 0;
  const splitHint = asJson ? null : monolithSplitHint({ verdict, blockersCount: blockers.length, priorReviseCount });

  let saved = false;
  let code = verdict === 'APPROVE' ? 0 : 1;
  // Re-check right before writing: Codex (or anything else) may have changed .gitignore / the index mid-review
  const finalBlocker = writeBlocker ? null : handoffWriteBlocker(root, [OUT_MD, OUT_LOG]);
  if (finalBlocker) console.error(`WARN   ${finalBlocker} (changed during review); plan review will NOT be saved to .handoff/.`);
  // Terminal live pulse: only after the afterHash comparison above, and never when .handoff/ stopped being safe mid-review.
  if (!finalBlocker) {
    writeLiveState(root, {
      ...liveBase, active: false, phase: verdict === 'APPROVE' ? 'plan_audit' : 'needs_human', stage: 'plan_audit', verdict,
      stream: [`PLAN    codex exec -s read-only (plan review) · ${effectiveBranch ?? 'no branch'}`, `DONE    plan review ${verdict}${issue ? ` · ${issue}` : ''}`],
    });
  }
  if (!writeBlocker && !finalBlocker) {
    try {
      validateHandoffPaths(target);
      const dir = path.join(target, '.handoff');
      if (!lstatOrNull(dir)) fs.mkdirSync(dir);
      const md = `# 15-Second Plan Check Card

- **Verdict:** ${verdict}
- **Brief:** ${briefLabel}
- **Brief SHA-256:** ${briefHash}
- **Branch:** ${effectiveBranch ?? '—'}
- **Model:** ${effectiveModelReview ?? '(default)'}
- **Timestamp:** ${timestamp}
${issue ? `- **Issue:** ${issue}\n` : ''}
${formatPlanCard(card)}
${acceptanceCriteria.length ? `\n## Acceptance Rubric (Fail-Closed)\n${acceptanceCriteria.map((c) => `- ${c}`).join('\n')}\n` : ''}${blockers.length ? `\n## Blockers\n${blockers.map((b, i) => `${i + 1}. ${b}`).join('\n')}\n` : ''}
## Full Codex Review

${reviewText.trim() || '(empty)'}
`;
      writeNoFollow(mdFile, md, false);
      appendJsonlRecord(logFile, `${JSON.stringify({
        timestamp, brief: briefLabel, brief_sha256: briefHash, branch: effectiveBranch, model_review: effectiveModelReview, verdict, duration_ms: durationMs, card, blockers,
        acceptance_criteria: acceptanceCriteria, ...tamperFields,
      })}\n`);
      saved = true;
    } catch (err) {
      console.error(`ERROR  plan review save failed: ${err.code === 'ELOOP' ? 'refusing to write through a symlink' : err.message}`);
      code = 1;
    }
  }

  if (asJson) {
    console.log(JSON.stringify({
      verdict, target, brief: briefPath, brief_sha256: briefHash, branch: effectiveBranch, model_review: effectiveModelReview, duration_ms: durationMs, card, blockers,
      acceptance_criteria: acceptanceCriteria, issue,
      ...tamperFields, saved: saved ? OUT_MD : null,
    }));
  } else {
    console.log(`\n15-Second Plan Check Card
  Verdict      ${verdict}
  Core idea    ${card?.core_idea ?? '—'}
  Blind spots  ${card?.blind_spots ?? '—'}
  Scope gaps   ${card?.scope_gaps ?? '—'}`);
    if (acceptanceCriteria.length) console.log(`\nAcceptance Rubric (Fail-Closed)\n${acceptanceCriteria.map((c) => `  - ${c}`).join('\n')}`);
    if (humanBlockers.length) console.log(`\nBlockers\n${humanBlockers.map((b, i) => `  ${i + 1}. ${b}`).join('\n')}`);
    if (splitHint) console.log(`\n${splitHint}`);
    if (issue) console.log(`\nISSUE  ${issue}`);
    if (saved) console.log(`\nSaved: ${OUT_MD}`);
  }
  return code;
}
