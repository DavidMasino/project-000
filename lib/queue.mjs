// Gear 1 Overnight Queue — `project000 queue`. Zero dependencies (Node.js >= 22 built-ins only).
// Runs 1–10 independent `.handoff/queue/*.md` briefs sequentially, each on its own feature branch cut fresh from
// main/master via the same Switchboard core as `project000 run`, then writes a Morning Coffee Digest.
// Gear 2 Linked Mission (`--mission-branch`): the briefs run as dependent steps on ONE branch, each PASS committed
// before the next step starts; any failure stops the chain; with --pr, one push + one combined PR at the end.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { resolveSandbox } from './sandbox.mjs';
import {
  executeRun, validateHandoffPaths, isSecretPath, isSecretOrHandoff, porcelainEntries, detectBase, hasOrigin, hasRef,
  git, firstLine, lstatOrNull, branchNameError, parseBriefFrontmatter, bins, isGitAuthError, GIT_AUTH_HINT, formatLearningCard, formatTwoLayerPrBody,
  resolveReviewModel, showReviewModel, resolveBuildModel, showBuildModel, resolveStepTimeout, resolveIdleTimeout, handoffWriteBlocker,
  hardenedGhEnv, startSleepGuard, writeLiveState, lastWrittenLiveState, inspectHiddenTrackedFiles, hiddenFlagSetSignature,
  checkBranchPrPushGuard,
} from './runner.mjs';

const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
// Never stashed or retried by `--on-fail stash`: the branch + tree are left exactly as found for a human.
export const HARD_STOP_VERDICTS = new Set([
  'BUILDER_ERROR', 'WATCHDOG_CLEANUP_FAILED', 'REVIEWER_ERROR', 'REVIEWER_TAMPER', 'SECRET_GUARD_BLOCKED', 'SNAPSHOT_ERROR', 'APPROVED_STATE_CHANGED', 'PR_ERROR',
  'BRANCH_INTEGRITY_FAILED', 'QUEUE_BRIEF_CHANGED', 'BUILDER_GIT_TAMPER',
]);
// NEEDS_DAVID is the legacy (pre-rename) spelling of NEEDS_HUMAN; both are stashable non-hard-stop verdicts.
export const NEEDS_HUMAN_VERDICTS = new Set(['NEEDS_HUMAN', 'NEEDS_DAVID']);
const QUEUE_OPTIONS = {
  dir: { type: 'string' },
  pr: { type: 'boolean' },
  'test-cmd': { type: 'string' },
  'max-rounds': { type: 'string' },
  'max-items': { type: 'string' },
  'on-fail': { type: 'string' },
  sandbox: { type: 'string' },
  'model-build': { type: 'string' },
  'model-review': { type: 'string' },
  'no-sync': { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  'mission-branch': { type: 'string' },
};

function fail(msg) {
  console.error(`ERROR  ${msg}`);
  return 1;
}

const HIDDEN_GUARD_HINT = 'Clear --assume-unchanged/--skip-worktree (git update-index --no-assume-unchanged / --no-skip-worktree) or restore/commit them before running.';

// Hidden tracked-file scan (edits `git status` / `git stash` cannot see), compared to the queue's preflight flag baseline
// when one is given. Never throws: a scan that cannot complete is itself an issue, so every caller fails closed.
function checkHiddenTracked(root, expectedFlagSig = null) {
  let scan;
  try {
    scan = inspectHiddenTrackedFiles(root);
  } catch (err) {
    return { flagged: [], flagSig: null, issues: [`Hidden tracked-file scan incomplete: ${firstLine(err.message)}`] };
  }
  const issues = [...scan.hiddenModified, ...scan.unverifiable];
  const flagSig = hiddenFlagSetSignature(scan.flagged);
  if (expectedFlagSig !== null && flagSig !== expectedFlagSig) {
    issues.push('Hidden tracked-file flags changed during queue execution (--assume-unchanged/--skip-worktree added or removed)');
  }
  return { flagged: scan.flagged, flagSig, issues };
}

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isRounds = (raw) => /^\d+$/.test(raw) && +raw >= 1 && +raw <= 3;

// Optional `---` frontmatter (branch, title, test_cmd, max_rounds, model_build, model_review) + stripped body.
// Returns raw brief-level values (null when absent); CLI/env precedence is resolved by runQueue. Throws on bad input.
export function parseQueueBrief(text, filename) {
  const { meta, body } = parseBriefFrontmatter(text, filename);
  const slug = (path.basename(filename, path.extname(filename)).toLowerCase().match(/[a-z0-9]+/g) ?? []).join('-');
  const branch = meta.branch || (slug ? `feat/queue-${slug}` : '');
  if (!branch) throw new Error(`${filename}: cannot derive a branch from the filename; add "branch: feat/..." frontmatter`);
  const heading = (body.match(/^#\s+(.+)$/m)?.[1] ?? '').trim();
  return {
    branch,
    title: meta.title || heading || `chore: ${branch}`,
    testCmd: meta.testCmd,
    maxRounds: meta.maxRounds,
    modelBuild: meta.modelBuild,
    modelReview: meta.modelReview,
    body,
  };
}

// Preflight check of a brief's `step_timeout` (and the PROJECT000_STEP_TIMEOUT_* env) with the same resolver `run` uses,
// so an invalid value fails before Step 1 instead of mid-queue. Returns an error message or null.
function stepTimeoutError(file, briefVal) {
  const st = resolveStepTimeout(undefined, briefVal ?? undefined);
  if (!st.error) return null;
  return briefVal != null && st.error.startsWith('--step-timeout') ? `${file}: ${st.error.replace('--step-timeout', 'step_timeout')}` : st.error;
}

// Same preflight for `idle_timeout` / PROJECT000_IDLE_TIMEOUT_*.
function idleTimeoutError(file, briefVal) {
  const it = resolveIdleTimeout(undefined, briefVal ?? undefined);
  if (!it.error) return null;
  return briefVal != null && it.error.startsWith('--idle-timeout') ? `${file}: ${it.error.replace('--idle-timeout', 'idle_timeout')}` : it.error;
}

// Queue dir must be a real directory; when inside the target, no ancestor symlinks and its realpath stays inside.
function queueDirError(target, realTarget, queueDir) {
  if (isSecretPath(queueDir)) return `refusing to use a protected secret path as the queue dir: ${queueDir}`;
  const rel = path.relative(target, queueDir);
  if (rel === '') return `queue dir must not be the target root itself: ${queueDir}`;
  const inside = rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  const segs = inside ? rel.split(path.sep) : [];
  let cur = target;
  for (const seg of segs.slice(0, -1)) {
    cur = path.join(cur, seg);
    const st = lstatOrNull(cur);
    if (st?.isSymbolicLink()) return `refusing to follow symlinked queue dir ancestor: ${cur}`;
    if (!st?.isDirectory()) return `queue directory not found: ${queueDir}`;
  }
  const st = lstatOrNull(queueDir);
  if (st?.isSymbolicLink()) return `refusing to follow symlinked queue dir: ${queueDir}`;
  if (!st?.isDirectory()) return `queue directory not found: ${queueDir}`;
  if (inside) {
    const real = fs.realpathSync(queueDir);
    if (real !== realTarget && !real.startsWith(realTarget + path.sep)) return `queue dir resolves outside the target: ${queueDir}`;
  }
  return null;
}

// Raw bytes of a queue brief (O_NOFOLLOW) → { text, hash } where hash is the SHA-256 hex of exactly those bytes.
function readNoFollow(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
  try {
    const buf = fs.readFileSync(fd);
    return { text: buf.toString('utf8'), hash: crypto.createHash('sha256').update(buf).digest('hex') };
  } finally {
    fs.closeSync(fd);
  }
}

// Symlink-safe, collision-safe move of <queueDir>/<file> into <queueDir>/<sub>/ (timestamp suffix on collision).
function moveBrief(queueDir, file, sub) {
  const src = path.join(queueDir, file);
  const sStat = lstatOrNull(src);
  if (!sStat?.isFile() || sStat.isSymbolicLink()) throw new Error(`queue brief is no longer a regular file: ${src}`);
  const dir = path.join(queueDir, sub);
  const dStat = lstatOrNull(dir);
  if (dStat?.isSymbolicLink()) throw new Error(`refusing to move a brief into symlinked ${sub}/: ${dir}`);
  if (dStat && !dStat.isDirectory()) throw new Error(`${sub} exists and is not a directory: ${dir}`);
  if (!dStat) fs.mkdirSync(dir);
  const ext = path.extname(file);
  const stem = path.basename(file, ext);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (let attempt = 0; attempt < 100; attempt++) {
    const name = attempt === 0 ? file : `${stem}-${stamp}${attempt > 1 ? `-${attempt}` : ''}${ext}`;
    const dest = path.join(dir, name);
    try {
      fs.writeFileSync(dest, '', { flag: 'wx' }); // exclusive placeholder: never clobbers, never follows a symlink
    } catch (err) {
      if (err.code === 'EEXIST') continue;
      throw err;
    }
    fs.renameSync(src, dest); // replaces our own placeholder atomically
    return dest;
  }
  throw new Error(`could not find a free name for ${file} in ${dir}`);
}

function writeDigest(target, text) {
  // Never write (or create) a digest Git would track or publish: it must be gitignored AND untracked.
  const blocker = handoffWriteBlocker(target, ['.handoff/queue-last.md']);
  if (blocker) throw new Error(`${blocker} — refusing to write the digest (add .handoff/ to .gitignore and untrack it)`);
  const dir = path.join(target, '.handoff');
  const dStat = lstatOrNull(dir);
  if (dStat?.isSymbolicLink()) throw new Error(`refusing to write digest through symlinked .handoff/: ${dir}`);
  if (dStat && !dStat.isDirectory()) throw new Error(`.handoff exists and is not a directory: ${dir}`);
  if (!dStat) fs.mkdirSync(dir);
  const file = path.join(dir, 'queue-last.md');
  const fStat = lstatOrNull(file);
  if (fStat?.isSymbolicLink()) throw new Error(`refusing to write through symlinked queue-last.md: ${file}`);
  if (fStat && !fStat.isFile()) throw new Error(`queue-last.md is not a regular file: ${file}`);
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | O_NOFOLLOW, 0o644);
  try {
    fs.writeSync(fd, text);
  } finally {
    fs.closeSync(fd);
  }
  return file;
}

const cell = (s, max = 160) => {
  const t = String(s ?? '-').replace(/\s*\r?\n\s*/g, ' ').replace(/\|/g, '\\|').trim() || '-';
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

function renderDigest({ queueId, results, totalFound, wantPr, mission = null }) {
  // A reviewed PASS whose brief could not be archived to done/ (r.note) is a FAILED queue step, never counted as PASS.
  const passed = results.filter((r) => r.status === 'PASS' && !r.note).length;
  const unarchived = results.find((r) => r.status === 'PASS' && r.note);
  const skipped = results.filter((r) => r.status === 'SKIPPED').length;
  const failed = results.length - passed - skipped;
  const unqueued = totalFound - results.length;
  const rows = results.map((r) => {
    let verdict = r.verdict ?? r.status;
    let detail;
    if (r.status === 'PASS' && r.commitSha) detail = `commit ${r.commitSha}${r.prUrl ? ` · ${r.prUrl}` : ''}`;
    else if (r.status === 'PASS') detail = r.prUrl ?? (mission ? 'PASS with no changes (no commit created)' : 'local PASS (uncommitted on branch)');
    else if (r.status === 'PARKED') {
      verdict = `${r.verdict} (parked)`;
      detail = `${r.issue ?? '-'} · ${r.stashRef ? `stash:${r.stashRef}` : 'no WIP to stash'}`;
    } else detail = r.issue ?? '-';
    if (r.status === 'PASS' && r.note) detail += ` · ${r.note}`;
    const rounds = r.rounds != null ? `${r.rounds}/${r.maxRounds}` : '-';
    return `| ${cell(r.file)} | ${cell(r.branch)} | ${cell(verdict)} | ${rounds} | ${cell(detail)} |`;
  });
  const bad = results.find((r) => r.status !== 'PASS' && r.status !== 'SKIPPED');
  const parked = results.some((r) => r.stashRef);
  let next;
  if (!mission && unarchived && !bad) {
    next = `${unarchived.file} PASSED review but could not be archived to done/ (${unarchived.note}); fix that and move it out of the queue by hand, or the next queue run will run it again.`;
  } else if (mission && !bad && !skipped) {
    // Commit counts come from real commit receipts only — a no-op PASS (no commit created) is never reported as committed.
    const commits = results.filter((r) => r.status === 'PASS' && r.commitSha).length;
    const steps = commits === passed
      ? `${passed} step(s) committed`
      : `${passed} step(s) passed (${commits} committed, ${passed - commits} no-op with no commit)`;
    if (mission.error && mission.closedBranch) {
      next = commits > 0
        ? `${steps} on ${mission.branch} stay saved locally, but GitHub already has a merged/closed PR for this branch. Run \`project000 sync\` and move your commit(s) onto a fresh branch.`
        : `No new commit was created on ${mission.branch}, and GitHub already has a merged/closed PR for this branch. Run \`project000 sync\` and cut a fresh branch if you still need changes.`;
    } else if (mission.error) next = `${steps} on ${mission.branch}, but the combined PR failed (${mission.error}); fix it and push/open the PR manually.`;
    else if (mission.remaining) next = `${steps} on ${mission.branch}, but ${mission.remaining} queued brief(s) remain beyond --max-items — the mission is not complete, so nothing was pushed and no PR was opened.`;
    else if (mission.prUrl) next = `Review combined PR ${mission.prUrl} (${steps} on ${mission.branch}), give merge GO, then run \`project000 sync\`.`;
    else next = `Review the ${commits} local commit(s) on ${mission.branch} (${steps}), then push and open a PR (or re-run with --pr).`;
  } else if (mission && bad) {
    next = `Mission stopped at ${bad.file} (${bad.verdict ?? bad.status}) on ${mission.branch}: earlier PASS commits stay on the branch, its WIP is left uncommitted; run \`project000 logs --failures\` for full blockers.`;
  } else if (!bad && !skipped) {
    next = wantPr
      ? `Review ${passed} PR(s), give merge GO, then run \`project000 sync\`.`
      : `Review the uncommitted diff on ${results.at(-1).branch}, then GO to commit.`;
  } else if (bad) {
    next = `Start with ${bad.file} (${bad.verdict ?? bad.status}) on ${bad.branch}: run \`project000 logs --failures\` for full blockers.`;
  } else {
    const local = results.find((r) => r.status === 'PASS' && !r.prUrl);
    next = `Commit or discard the local PASS on ${local?.branch ?? 'the last branch'}, then re-run the queue with --pr.`;
  }
  if (parked) next += ' Parked WIP: `git stash list`.';
  return `# Morning Coffee Digest — project000 queue

- **Queue ID:** \`${queueId}\`
${mission ? `- **Mode:** linked mission (\`${mission.branch}\`)
- **Combined PR:** ${mission.prUrl ?? (mission.error ? `FAILED — ${mission.error}` : mission.remaining ? `not opened (${mission.remaining} queued brief(s) remain beyond --max-items)` : wantPr ? 'not opened (mission did not finish)' : 'not requested (no --pr)')}
` : ''}- **Finished:** ${new Date().toISOString()}
- **Counts:** PASS ${passed} · FAIL/NEEDS_HUMAN ${failed} · SKIPPED ${skipped}${unqueued > 0 ? ` · remaining unqueued ${unqueued}` : ''}

| BRIEF | BRANCH | VERDICT | ROUNDS | PR / DETAIL |
| --- | --- | --- | --- | --- |
${rows.join('\n')}

**NEXT:** ${next}
`;
}

// Push missionBranch once and open ONE combined PR with every step's Learning Card. Returns an error string or null.
function openMissionPr({ root, base, mission, items, results, queueId, sandbox, queueFlagSig }) {
  const st = git(root, ['status', '--porcelain']);
  if (st.error || st.status !== 0) return `git status failed: ${firstLine(st.stderr || st.error?.message)}`;
  if (st.stdout.trim()) return `working tree is dirty after the last mission step; refusing to push ${mission.branch}`;
  const { issues } = checkHiddenTracked(root, queueFlagSig);
  if (issues.length) return `hidden tracked-file guard blocked before pushing ${mission.branch} (${issues.length}): ${issues.join('; ')}`;
  const cur = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim();
  if (cur !== mission.branch) return `expected to be on ${mission.branch} before push, found "${cur}"`;
  const ahead = git(root, ['rev-list', '--count', `refs/heads/${base}..HEAD`]);
  if (ahead.error || ahead.status !== 0) return `git rev-list failed: ${firstLine(ahead.stderr || ahead.error?.message)}`;
  if (Number(ahead.stdout.trim()) === 0) return `${mission.branch} has 0 commits ahead of ${base}; refusing to open an empty PR`;
  // Every outgoing commit vs origin/<base> must match an exact full 40-char commit SHA from this mission's reviewed steps.
  if (!hasRef(root, `refs/remotes/origin/${base}`)) return `origin/${base} not found; refusing to push unverified history`;
  const headShaRes = git(root, ['rev-parse', 'HEAD']);
  if (headShaRes.error || headShaRes.status !== 0 || !headShaRes.stdout.trim()) {
    return `could not resolve HEAD before push: ${firstLine(headShaRes.stderr || headShaRes.error?.message)}`;
  }
  const headSha = headShaRes.stdout.trim();
  const outgoing = git(root, ['rev-list', `refs/remotes/origin/${base}..${headSha}`]);
  if (outgoing.error || outgoing.status !== 0) return `git rev-list failed: ${firstLine(outgoing.stderr || outgoing.error?.message)}`;
  const reviewedFull = new Set(results.map((r) => r.commitShaFull).filter((s) => typeof s === 'string' && s.length === 40));
  const outgoingList = outgoing.stdout.split('\n').filter(Boolean);
  const stray = outgoingList.filter((sha) => !reviewedFull.has(sha));
  if (stray.length) return `${stray.length} outgoing commit(s) on ${mission.branch} were not created by a reviewed mission step; refusing to push`;
  // Re-check right before pushing: the PR may have been merged/closed (or origin repointed) while the steps were running.
  const pushGuard = checkBranchPrPushGuard(root, mission.branch);
  if (!pushGuard.ok) {
    mission.closedBranch = Boolean(pushGuard.closedBranch); // only a confirmed merged/closed PR recommends a fresh branch
    return pushGuard.error;
  }
  // Push the exact verified full commit SHA (never the mutable branch ref).
  const push = git(root, ['push', 'origin', `${headSha}:refs/heads/${mission.branch}`]);
  if (push.error || push.status !== 0) {
    const msg = `git push failed: ${firstLine(push.stderr || push.error?.message)}`;
    return isGitAuthError(push.stderr || push.stdout || '') ? `${msg} ${GIT_AUTH_HINT}` : msg;
  }
  // An open PR is reported as updated only now that the push carrying the new commits has succeeded.
  const primaryRepo = !pushGuard.skipped && pushGuard.checkedRepos.length > 0 ? pushGuard.checkedRepos[0] : null;
  const existingOpenPr = primaryRepo ? pushGuard.openPrs.find((p) => p.repo === primaryRepo) : null;
  if (existingOpenPr) {
    mission.prUrl = existingOpenPr.prUrl;
    console.log(`INFO    updated existing open PR ${mission.prUrl}`);
    console.log(`PR      ${mission.prUrl}`); // Studio confirms the mission PR from this exact standalone line
    return null;
  }
  const title = items.length === 1 ? items[0].title : `feat: mission ${mission.branch} (${items.length} steps)`;
  const rows = results.map((r, i) => `| ${i + 1} | ${cell(r.file)} | ${cell(r.commitSha)} | ${r.rounds ?? '-'}/${r.maxRounds} | ${cell(r.verdict)} |`);
  const committed = results.filter((r) => r.commitSha).length;
  const noop = results.length - committed;
  const cards = results.map((r, i) => `### Step ${i + 1} · ${items[i]?.title || r.file}
${r.learning ? formatLearningCard(r.learning) : '_No Learning Card markers emitted._'}`);
  const alerts = results.flatMap((r, i) => (r.securityAlerts ?? []).map((a) => `- Step ${i + 1}: ${a}`));
  const body = formatTwoLayerPrBody({
    learningSection: `## 30-Second Learning Cards\n\n${cards.join('\n\n')}`,
    securityWatch: alerts.length ? `### Security Watch\n${alerts.join('\n')}` : '',
    receipts: [
      `- [x] ${results.length} mission step(s) completed (${committed} commit(s) created)`,
      '- [x] Independent Single-Pass Review passed on every step',
    ],
    technicalSpec: `**Mission Branch:** \`${mission.branch}\`
**Queue ID:** \`${queueId}\`
**Steps:** ${results.length} (each Codex VERDICT: PASS) · **Commits:** ${committed} in step order${noop ? ` (${noop} no-op step(s) created no commit)` : ''} · sandbox \`${sandbox}\`

| STEP | BRIEF | COMMIT | ROUNDS | VERDICT |
| --- | --- | --- | --- | --- |
${rows.join('\n')}`,
    footer: 'Opened by `project000 queue --mission-branch` — Owner gives the final merge GO.',
  });
  const ghCreateEnv = hardenedGhEnv();
  if (primaryRepo) {
    // An ambient GH_REPO / GH_HOST must never redirect the PR away from the verified repository.
    for (const k of Object.keys(ghCreateEnv)) {
      if (/^GH_(?:REPO|HOST)$/i.test(k)) delete ghCreateEnv[k];
    }
  }
  const prArgs = ['pr', 'create', ...(primaryRepo ? ['--repo', `github.com/${primaryRepo}`] : []), '--title', title, '--body', body, '--head', mission.branch];
  const pr = spawnSync(bins().gh, prArgs, {
    cwd: root, encoding: 'utf8', env: ghCreateEnv, stdio: ['ignore', 'pipe', 'pipe'], shell: false,
  });
  if (pr.error || pr.status !== 0) return `gh pr create failed: ${firstLine(pr.stderr || pr.error?.message)}`;
  mission.prUrl = pr.stdout.trim().split('\n').filter(Boolean).pop() ?? null;
  console.log(`PR      ${mission.prUrl}`);
  return null;
}

export function runQueue(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: QUEUE_OPTIONS });
  } catch (err) {
    return fail(err.message);
  }
  const { values: v, positionals } = parsed;
  if (positionals.length !== 1) return fail('queue requires exactly one <target-dir>. See --help.');

  // Options
  if (v['max-rounds'] !== undefined && !isRounds(v['max-rounds'])) return fail(`--max-rounds must be an integer 1..3 (got ${v['max-rounds']}).`);
  const itemsRaw = v['max-items'] ?? '5';
  if (!/^\d+$/.test(itemsRaw) || +itemsRaw < 1 || +itemsRaw > 10) return fail(`--max-items must be an integer 1..10 (got ${itemsRaw}).`);
  const maxItems = Number(itemsRaw);
  const onFail = v['on-fail'] ?? 'stop';
  if (!['stop', 'stash'].includes(onFail)) return fail(`--on-fail must be stop or stash (got ${onFail}).`);
  const missionBranch = v['mission-branch'] !== undefined ? v['mission-branch'].trim() : null;
  if (missionBranch === '') return fail('--mission-branch requires a non-empty feature branch name');
  if (missionBranch && onFail === 'stash') return fail('--mission-branch cannot be combined with --on-fail stash (linked steps must stop cleanly on failure).');
  const sandboxMode = v.sandbox ?? 'auto';
  let adapter;
  try {
    adapter = resolveSandbox(sandboxMode);
  } catch (err) {
    return fail(err.message);
  }
  for (const flag of ['model-build', 'model-review']) {
    if (v[flag]?.trim().startsWith('-')) return fail(`invalid --${flag} (must not start with '-'): ${v[flag].trim()}`);
  }
  const wantPr = Boolean(v.pr);
  const sync = !v['no-sync'];

  // Target: real repo root on a clean tree with a local base branch
  const target = path.resolve(positionals[0]);
  let realTarget;
  try {
    ({ realTarget } = validateHandoffPaths(target));
  } catch (err) {
    return fail(err.message);
  }
  const wt = git(target, ['rev-parse', '--is-inside-work-tree']);
  if (wt.error || wt.status !== 0 || wt.stdout.trim() !== 'true') return fail(`target is not inside a Git work tree: ${target}`);
  const root = git(target, ['rev-parse', '--show-toplevel']).stdout.trim();
  if (!root || fs.realpathSync(root) !== realTarget) return fail(`queue requires the repository root, not a subdirectory: ${target} (repo root: ${root})`);
  const base = detectBase(root);
  if (!base) return fail(`no local main or master branch found in ${root}.`);
  const dirty = git(root, ['status', '--porcelain']);
  if (dirty.error || dirty.status !== 0) return fail(`git status failed: ${firstLine(dirty.stderr)}`);
  if (dirty.stdout.trim()) return fail(`uncommitted changes exist in ${root}. Commit/stash them before running the queue.`);
  // Hidden tracked-file guard (--dry-run included). The flag set seen HERE is the immutable baseline for the whole queue.
  const preflightHidden = checkHiddenTracked(root);
  if (preflightHidden.issues.length) {
    return fail(`hidden tracked-file guard blocked (${preflightHidden.issues.length}): ${preflightHidden.issues.join('; ')}. ${HIDDEN_GUARD_HINT}`);
  }
  const queueFlagSig = preflightHidden.flagSig;

  // Shared guard: an existing local branch must be 0 ahead of <base> (and, with --pr, 0 ahead of its origin copy).
  const existingBranchError = (branch, label) => {
    if (!hasRef(root, `refs/heads/${branch}`)) return null;
    const ahead = git(root, ['rev-list', '--count', `refs/heads/${base}..refs/heads/${branch}`]);
    if (ahead.error || ahead.status !== 0) return `git rev-list failed: ${firstLine(ahead.stderr || ahead.error?.message)}`;
    if (Number(ahead.stdout.trim()) > 0) {
      return `refused: ${label} already has ${ahead.stdout.trim()} pre-existing unmerged commit(s) vs ${base}; merge, rename, or delete it first.`;
    }
    if (wantPr && hasRef(root, `refs/remotes/origin/${branch}`)) {
      const out = git(root, ['rev-list', '--count', `refs/remotes/origin/${branch}..refs/heads/${branch}`]);
      if (out.error || out.status !== 0) return `git rev-list failed: ${firstLine(out.stderr || out.error?.message)}`;
      if (Number(out.stdout.trim()) > 0) {
        return `--pr refused: ${label} already has ${out.stdout.trim()} pre-existing unreviewed outgoing commit(s) vs origin/${branch}.`;
      }
    }
    return null;
  };
  if (missionBranch) {
    const mErr = branchNameError(root, missionBranch, '--mission-branch') ?? existingBranchError(missionBranch, `--mission-branch ${missionBranch}`);
    if (mErr) return fail(mErr);
  }

  // Queue dir + brief discovery (every *.md entry is vetted, even ones beyond --max-items)
  const queueDir = v.dir ? path.resolve(v.dir) : path.join(target, '.handoff', 'queue');
  const qErr = queueDirError(target, realTarget, queueDir);
  if (qErr) return fail(qErr);
  const found = [];
  for (const name of fs.readdirSync(queueDir).filter((n) => n.toLowerCase().endsWith('.md')).sort(byCodeUnit)) {
    const p = path.join(queueDir, name);
    if (isSecretPath(p)) return fail(`refusing to read a protected secret file as a queue brief: ${p}`);
    if (name.startsWith('.')) continue;
    const st = lstatOrNull(p);
    if (!st) continue;
    if (st.isSymbolicLink()) return fail(`refusing to follow symlinked queue brief: ${p}`);
    if (!st.isFile()) return fail(`queue brief is not a regular file: ${p}`); // incl. a malformed `x.md/` directory
    if (isSecretPath(fs.realpathSync(p))) return fail(`refusing to read a protected secret file as a queue brief: ${p}`);
    found.push({ file: name, path: p });
  }
  if (!found.length) return fail(`no *.md briefs found in ${queueDir}`);
  const totalFound = found.length;
  const selected = found.slice(0, maxItems);

  // Parse + validate every selected brief upfront (fail fast before brief #1 runs)
  const items = [];
  const seen = new Map();
  for (const b of selected) {
    let meta;
    let briefHash;
    let briefStepTimeout;
    let briefIdleTimeout;
    let briefBranch = null;
    try {
      const raw = readNoFollow(b.path);
      briefHash = raw.hash; // SHA-256 of the exact preflight bytes; executeRun re-verifies it against the bytes it parses
      meta = parseQueueBrief(raw.text, b.file);
      const fmMeta = parseBriefFrontmatter(raw.text, b.file).meta;
      briefStepTimeout = fmMeta.stepTimeout;
      briefIdleTimeout = fmMeta.idleTimeout;
      briefBranch = fmMeta.branch ?? null; // the brief's own frontmatter branch, captured before any mission override
    } catch (err) {
      return fail(err.code === 'ELOOP' ? `refusing to follow symlinked queue brief: ${b.path}` : err.message);
    }
    const stErr = stepTimeoutError(b.file, briefStepTimeout);
    if (stErr) return fail(stErr);
    const itErr = idleTimeoutError(b.file, briefIdleTimeout);
    if (itErr) return fail(itErr);
    // Linked mission: every step targets missionBranch, so per-brief `branch:` frontmatter is ignored.
    if (missionBranch) meta.branch = missionBranch;
    else {
      const bErr = branchNameError(root, meta.branch, `${b.file}: branch`);
      if (bErr) return fail(bErr);
      if (seen.has(meta.branch)) return fail(`duplicate target branch ${meta.branch} in queue batch: ${seen.get(meta.branch)} and ${b.file}`);
      seen.set(meta.branch, b.file);
    }
    const roundsRaw = meta.maxRounds ?? v['max-rounds'] ?? '2';
    if (!isRounds(roundsRaw)) return fail(`${b.file}: max_rounds must be an integer 1..3 (got ${roundsRaw}).`);
    // Builder: flag > brief > env > DEFAULT_MODEL_BUILD; an explicit `auto` → model null, source 'auto' (no `--model`).
    const mb = resolveBuildModel(v['model-build'], meta.modelBuild, process.env.PROJECT000_MODEL_BUILD);
    // Reviewer: flag > brief > env > DEFAULT_MODEL_REVIEW; an explicit `auto` → model null, source 'auto' (no `-m`).
    const mr = resolveReviewModel(v['model-review'], meta.modelReview, process.env.PROJECT000_MODEL_REVIEW);
    if (mb.model?.startsWith('-')) return fail(`${b.file}: invalid model_build (must not start with '-'): ${mb.model}`);
    if (mr.model?.startsWith('-')) return fail(`${b.file}: invalid model_review (must not start with '-'): ${mr.model}`);
    // An existing local branch must be 0 ahead of <base> (it is then deleted + recreated fresh off <base>).
    const exErr = missionBranch ? null : existingBranchError(meta.branch, `${b.file} → ${meta.branch}`);
    if (exErr) return fail(exErr);
    items.push({
      ...b,
      briefHash,
      briefBranch,
      branch: meta.branch,
      title: meta.title,
      testCmd: meta.testCmd || v['test-cmd']?.trim() || null,
      maxRounds: Number(roundsRaw),
      modelBuild: mb.model,
      modelBuildSource: mb.source,
      modelReview: mr.model,
      modelReviewSource: mr.source,
    });
  }

  // Fail closed (dry-run included, before any branch or Builder): `--sandbox auto` that fell back to `none` never runs a
  // test_cmd / --test-cmd unsandboxed on the host — the owner must opt in with an explicit --sandbox none.
  if (sandboxMode === 'auto' && adapter.name === 'none') {
    const affected = items.filter((it) => it.testCmd).map((it) => it.file);
    if (affected.length) {
      return fail(`--sandbox auto fell back to none (${adapter.fallbackReason || 'srt unavailable'}) and refuses to run test_cmd / --test-cmd unsandboxed on the host for: ${affected.join(', ')} — install srt, or pass --sandbox none to opt in explicitly.`);
    }
  }

  if (v['dry-run']) {
    console.log(`DRY-RUN  project000 queue plan (zero Git/file writes, zero claude/codex/gh calls)
  target      ${target}
  base        ${base}
  mode        ${missionBranch ? `linked mission (${missionBranch})` : 'independent briefs'}
  queue dir   ${queueDir}
  briefs      running ${items.length} of ${totalFound} queued brief(s) (--max-items ${maxItems})
  sandbox     ${adapter.name}${adapter.fallbackReason ? ` (fallback: ${adapter.fallbackReason})` : ''}
  on-fail     ${onFail}
  PR mode     ${wantPr ? (missionBranch ? 'enabled (one combined PR after every step PASSes)' : 'enabled') : 'disabled'}
  sync        ${sync ? `enabled (fetch + ff-only origin/${base} before ${missionBranch ? 'step 1' : 'each brief'})` : 'disabled (--no-sync)'}
`);
    items.forEach((it, i) => {
      console.log(`  ${i + 1}. ${it.file} → ${it.branch}
     models     build ${showBuildModel(it.modelBuild, it.modelBuildSource)} · review ${showReviewModel(it.modelReview, it.modelReviewSource)}
     test cmd   ${it.testCmd ?? '(none)'} · max rounds ${it.maxRounds}`);
    });
    return 0;
  }

  // Refuse the whole batch when any target branch's PR is already merged/closed (or cannot be verified), before any
  // checkout, branch deletion, sleep guard or Builder spend.
  if (wantPr) {
    const guardBranches = missionBranch ? [missionBranch] : [...new Set(items.map((it) => it.branch))];
    for (const b of guardBranches) {
      const prePushGuard = checkBranchPrPushGuard(root, b);
      if (!prePushGuard.ok) return fail(prePushGuard.error);
      if (prePushGuard.skipped) break; // no GitHub origin: true for the whole repo, not just this branch
    }
  }

  // Sequential execution: every brief starts from a clean, freshly synced <base>.
  const queueId = `queue-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  console.log(`QUEUE   ${queueId} · running ${items.length} of ${totalFound} queued brief(s) · on-fail ${onFail}${missionBranch ? ` · linked mission ${missionBranch}` : ''}`);
  const results = items.map((it) => ({
    file: it.file, branch: it.branch, verdict: null, rounds: null, maxRounds: it.maxRounds, prUrl: null, issue: null, stashRef: null, status: 'PENDING',
    commitSha: null, learning: null,
  }));
  const skipRest = (from, reason) => {
    for (const r of results.slice(from)) {
      r.status = 'SKIPPED';
      r.issue = reason;
    }
  };
  // Error string when hidden edits, unverifiable entries, or flag drift exist at a queue checkpoint, else null.
  const hiddenError = (where, outcome) => {
    const { issues } = checkHiddenTracked(root, queueFlagSig);
    return issues.length ? `hidden tracked-file guard blocked ${where} (${issues.length}): ${issues.join('; ')}; ${outcome}` : null;
  };
  const prepareBase = (it) => {
    const st = git(root, ['status', '--porcelain']);
    if (st.error || st.status !== 0) return `git status failed: ${firstLine(st.stderr || st.error?.message)}`;
    if (st.stdout.trim()) return `working tree is dirty before ${it.file}; aborting remaining items`;
    const preErr = hiddenError(`before ${it.file}`, 'aborting remaining items');
    if (preErr) return preErr;
    const co = git(root, ['checkout', base]);
    if (co.error || co.status !== 0) return `git checkout ${base} failed: ${firstLine(co.stderr || co.error?.message)}`;
    // Checkout-induced hidden drift must never cross fetch / pull.
    const coErr = hiddenError(`after checkout ${base} for ${it.file}`, 'aborting remaining items');
    if (coErr) return coErr;
    if (sync && hasOrigin(root)) {
      const fetch = git(root, ['fetch', '--prune', 'origin']);
      if (fetch.error || fetch.status !== 0) return `git fetch --prune origin failed: ${firstLine(fetch.stderr || fetch.error?.message)} (pass --no-sync offline)`;
      if (hasRef(root, `refs/remotes/origin/${base}`)) {
        const pull = git(root, ['pull', '--ff-only', 'origin', base]);
        if (pull.error || pull.status !== 0) return `git pull --ff-only origin ${base} failed: ${firstLine(pull.stderr || pull.error?.message)}`;
      }
    }
    // Stale 0-ahead local branch: delete it (safe -d only) so executeRun recreates it off the freshly synced <base>.
    if (hasRef(root, `refs/heads/${it.branch}`)) {
      const ahead = git(root, ['rev-list', '--count', `refs/heads/${base}..refs/heads/${it.branch}`]);
      if (ahead.error || ahead.status !== 0) return `git rev-list failed for ${it.branch}: ${firstLine(ahead.stderr || ahead.error?.message)}`;
      if (Number(ahead.stdout.trim()) > 0) return `${it.branch} has ${ahead.stdout.trim()} unmerged commit(s) vs ${base}; refusing to reuse or delete it`;
      const del = git(root, ['branch', '-d', it.branch]);
      if (del.error || del.status !== 0) return `git branch -d ${it.branch} failed: ${firstLine(del.stderr || del.error?.message)}; refusing to reuse a stale branch`;
    }
    return hiddenError(`after preparing ${base} for ${it.file}`, 'aborting remaining items');
  };
  const missionStepError = (it) => {
    const st = git(root, ['status', '--porcelain']);
    if (st.error || st.status !== 0) return `git status failed: ${firstLine(st.stderr || st.error?.message)}`;
    if (st.stdout.trim()) return `working tree is dirty before mission step ${it.file}; halting remaining steps`;
    const cur = git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).stdout.trim();
    if (cur !== missionBranch) return `expected to be on ${missionBranch} before mission step ${it.file}, found "${cur}"; halting remaining steps`;
    return hiddenError(`before mission step ${it.file}`, 'halting remaining steps');
  };
  // Linked mission + --pr: the mission must start from a verified origin/<base> with 0 local-only commits, so the final
  // push can only carry this mission's reviewed step commits (checked once, before step 1's Builder call).
  const missionRemoteBaseError = () => {
    if (!hasRef(root, `refs/remotes/origin/${base}`)) {
      return `--pr refused: linked mission requires a verified origin/${base} ref so unreviewed local commits cannot be pushed (push ${base} or fetch origin first).`;
    }
    const ahead = git(root, ['rev-list', '--count', `refs/remotes/origin/${base}..HEAD`]);
    if (ahead.error || ahead.status !== 0) return `git rev-list failed: ${firstLine(ahead.stderr || ahead.error?.message)}`;
    if (Number(ahead.stdout.trim()) > 0) {
      return `--pr refused: local ${base} has ${ahead.stdout.trim()} commit(s) not on origin/${base} that predate this mission; refusing to push unreviewed history.`;
    }
    return null;
  };
  const mission = missionBranch ? { branch: missionBranch, prUrl: null, error: null, closedBranch: false, remaining: 0 } : null;
  // Commit the mission branch was cut from (captured right after Step 1 creates it): Steps 2..N hand it to the Reviewer
  // as the cumulative base so each later step is also checked against everything the mission already committed.
  let missionStartSha = null;

  // ONE outer macOS sleep guard for the whole queue, started lazily by executeRun only AFTER the first brief's own
  // preflight passes (so --dry-run / prepareBase / preflight rejections spawn none) and always released below.
  let stopSleepGuard = null;
  const ensureSleepGuard = () => {
    stopSleepGuard ??= startSleepGuard();
  };
  // Live Engine top rail (telemetry only): every brick of this batch with its status so far (`running` = step i).
  const railStatus = (r) => {
    const st = String(r?.status ?? '');
    if (st === 'PASS') return 'done';
    if (/^SKIPPED/.test(st)) return 'skipped';
    if (st === 'ERROR') return 'error';
    if (st === 'FAILED' || st === 'PARKED') return 'failed';
    return 'pending';
  };
  const liveRail = (running) => ({
    index: running === null ? items.length : running + 1,
    total: items.length,
    items: items.map((x, j) => ({
      name: x.title || x.file,
      status: j === running ? 'running' : running !== null && j > running ? 'pending' : railStatus(results[j]),
    })),
  });
  let ranSteps = false;
  // Final pulse once the batch (and a mission's combined PR) is settled: no brick stays `running`, a mission shows its
  // combined PR link only when that PR really opened, and a failed finale never leaves the last brick's `passed` up.
  // Built on the last pulse this process wrote, but phase / verdict / PR link are always recomputed from the results,
  // so a step that stopped before its own first pulse can never inherit the previous brick's outcome.
  const publishOutcome = () => {
    if (!ranSteps) return;
    const prev = lastWrittenLiveState(root) ?? {};
    const failIdx = results.findIndex((r) => r.status && r.status !== 'PASS' && !/^SKIPPED/.test(String(r.status)));
    let phase = 'needs_human';
    let verdict;
    let prUrl = null;
    let stage = null;
    let line;
    if (failIdx >= 0) {
      const fr = results[failIdx];
      verdict = fr.verdict ?? fr.status;
      // Keep the precise stopping stage only when the last pulse really is that brick's own terminal pulse.
      if (prev.branch === items[failIdx].branch && prev.phase === 'needs_human' && prev.verdict === verdict) stage = prev.stage ?? null;
      line = `QUEUE   stopped at brick ${failIdx + 1}/${items.length} (${items[failIdx].file}) · ${verdict}`;
    } else if (!results.every((r) => r.status === 'PASS')) {
      verdict = 'QUEUE_INCOMPLETE';
      line = 'QUEUE   finished without a passing result for every brick';
    } else if (mission && (mission.error || mission.remaining)) {
      verdict = mission.error ? 'PR_ERROR' : 'MISSION_INCOMPLETE';
      line = mission.error
        ? `MISSION combined PR not opened · ${mission.error}`
        : `MISSION ${mission.remaining} brief(s) remain — this batch is committed locally, no combined PR yet`;
    } else {
      phase = 'passed';
      verdict = 'PASS';
      prUrl = mission ? mission.prUrl ?? null : results[results.length - 1]?.prUrl ?? null;
      line = mission
        ? `MISSION all ${items.length} brick(s) passed${prUrl ? ` · combined PR ${prUrl}` : ' · committed locally'}`
        : `QUEUE   all ${items.length} brief(s) passed`;
    }
    writeLiveState(root, {
      ...prev, active: false, phase, verdict, stage, pr_url: prUrl, branch: mission ? mission.branch : prev.branch ?? null,
      // A batch can mix lanes: the summary never inherits the last brick's lane from `prev`.
      gear: mission ? 'gear3' : 'gear2', lane: null,
      standby_triggered: [], queue: liveRail(null), stream: [...(Array.isArray(prev.stream) ? prev.stream : []), line],
    });
  };
  try {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const r = results[i];
      const halt = (status, issue) => {
        r.status = status;
        if (issue) r.issue = issue;
        if (i + 1 < results.length) skipRest(i + 1, `SKIPPED: queue halted at ${it.file} (${r.verdict ?? status})`);
      };
      console.log(`\n══ ${mission ? 'Mission step' : 'Queue'} ${i + 1}/${items.length} · ${it.file} → ${it.branch} ══`);
      // Independent: every brief starts from a fresh <base>. Mission: step 1 cuts missionBranch fresh off <base>;
      // later steps build on top of it and must find a clean tree on missionBranch.
      let prepErr = !mission || i === 0 ? prepareBase(it) : missionStepError(it);
      if (!prepErr && mission && i === 0 && wantPr) prepErr = missionRemoteBaseError();
      if (!prepErr && mission && i === 0) {
        const co = git(root, ['checkout', '-b', missionBranch]);
        if (co.error || co.status !== 0) prepErr = `git checkout -b ${missionBranch} failed: ${firstLine(co.stderr || co.error?.message)}`;
        else {
          const startRes = git(root, ['rev-parse', 'HEAD']);
          missionStartSha = startRes.status === 0 ? startRes.stdout.trim() || null : null;
          prepErr = hiddenError(`after cutting ${missionBranch}`, 'halting remaining steps');
        }
      }
      if (prepErr) {
        console.error(`ERROR  ${prepErr}`);
        halt('ERROR', prepErr);
        break;
      }

      const runArgs = [target, `--brief=${it.path}`, `--branch=${it.branch}`, `--title=${it.title}`,
        `--max-rounds=${it.maxRounds}`, `--sandbox=${sandboxMode}`, '--no-sync'];
      if (wantPr && !mission) runArgs.push('--pr');
      if (it.testCmd) runArgs.push(`--test-cmd=${it.testCmd}`);
      // The resolved Builder and Reviewer are always forwarded (`auto` included) so the run uses exactly what preflight printed.
      runArgs.push(`--model-build=${it.modelBuild ?? 'auto'}`);
      runArgs.push(`--model-review=${it.modelReview ?? 'auto'}`);
      // Live Engine top rail (telemetry only): every brick of this batch with its status so far.
      const liveQueue = liveRail(i);
      ranSteps = true;
      // Gear 3: a rubric plan-reviewed under the brief's own frontmatter branch (or none) still binds via its Brief SHA-256.
      const rubricExtra = mission && it.briefBranch !== missionBranch ? { rubricExtraBranches: [it.briefBranch] } : {};
      const res = executeRun(runArgs, {
        queueId, modelBuildSource: it.modelBuildSource, modelReviewSource: it.modelReviewSource, commitOnlyOnPass: Boolean(mission),
        expectedBriefHash: it.briefHash, missionBase: i > 0 ? missionStartSha : null, ensureSleepGuard, liveQueue,
        liveGear: mission ? 'gear3' : 'gear2', ...rubricExtra,
      });
      // Tampered .git config/hooks: hard stop with ZERO further host git calls — no stash, no checkout, no digest
      // (writeDigest's check-ignore guard is git too). The branch + tree are left exactly as found for a human.
      if (res.verdict === 'BUILDER_GIT_TAMPER') {
        console.error(`ERROR  queue stopped at ${it.file}: ${res.issue ?? 'BUILDER_GIT_TAMPER'} — no stash, digest, or further git commands were run against the compromised repo.`);
        return 1;
      }
      r.verdict = res.verdict;
      r.rounds = res.entry?.rounds ?? null;
      r.prUrl = res.prUrl;
      r.issue = res.issue;

      if (res.verdict === 'PASS' && res.exitCode === 0) {
        r.status = 'PASS';
        // Commit receipt only when THIS step created a commit (a no-op PASS never borrows the pre-existing HEAD).
        r.commitShaFull = res.entry?.commit_sha ?? null;
        r.commitSha = res.commitSha && r.commitShaFull ? res.commitSha : null;
        r.learning = res.entry?.learning ?? null;
        r.securityAlerts = res.entry?.security_alerts ?? [];
        if (!wantPr && !mission) {
          // Archive first so the next local queue run advances to brief #2 instead of re-running this PASS.
          try {
            moveBrief(queueDir, it.file, 'done');
          } catch (err) {
            r.note = `brief not moved: ${err.message}`;
            console.error(`ERROR  ${r.note}`);
          }
          if (i + 1 < results.length) skipRest(i + 1, 'SKIPPED: previous PASS left uncommitted local changes; pass --pr for multi-item runs');
          break;
        }
        try {
          moveBrief(queueDir, it.file, 'done');
        } catch (err) {
          r.note = `brief not moved: ${err.message}`;
          console.error(`ERROR  ${r.note}`);
          if (i + 1 < results.length) skipRest(i + 1, `SKIPPED: could not archive ${it.file} to done/`);
          break;
        }
        continue;
      }
      // Hard stops (HARD_STOP_VERDICTS incl. PR_ERROR, or no verdict) always halt, leaving the
      // branch + tree untouched; NEEDS_HUMAN halts too unless --on-fail stash.
      const hardStop = !res.verdict || HARD_STOP_VERDICTS.has(res.verdict) || !NEEDS_HUMAN_VERDICTS.has(res.verdict);
      if (hardStop || onFail === 'stop') {
        halt('FAILED');
        break;
      }

      // NEEDS_HUMAN + --on-fail stash: park the WIP, archive the brief to failed/, return to <base>, continue.
      let entries;
      try {
        entries = porcelainEntries(root);
      } catch (err) {
        halt('FAILED', `${r.issue ?? 'NEEDS_HUMAN'} · stash skipped: ${err.message}`);
        break;
      }
      const blocked = entries.flatMap((e) => e.paths).filter(isSecretOrHandoff);
      if (blocked.length) {
        halt('FAILED', `SECRET_GUARD_BLOCKED: WIP contains .env/.handoff paths (${blocked.join(', ')}) — refusing to stash`);
        break;
      }
      // Runs even with zero visible entries: `git stash` never captures hidden edits, so they would leak onto <base>.
      const preStash = checkHiddenTracked(root, queueFlagSig).issues;
      if (preStash.length) {
        halt('FAILED', `${r.issue ?? 'NEEDS_HUMAN'} · hidden tracked-file guard blocked (${preStash.length}): ${preStash.join('; ')} — refusing to stash`);
        break;
      }
      if (entries.length) {
        const runId = res.entry?.run_id ?? queueId;
        const stash = git(root, ['stash', 'push', '-u', '-m', `project000-queue:${it.branch}:${runId}`]);
        const after = git(root, ['status', '--porcelain']);
        if (stash.error || stash.status !== 0 || after.status !== 0 || after.stdout.trim()) {
          halt('FAILED', `${r.issue ?? 'NEEDS_HUMAN'} · git stash failed or left a dirty tree: ${firstLine(stash.stderr || after.stdout || stash.error?.message)}`);
          break;
        }
        r.stashRef = git(root, ['rev-parse', '--short', 'stash@{0}']).stdout.trim() || 'stash@{0}';
        console.log(`STASH   parked WIP of ${it.branch} as ${r.stashRef}`);
        const postStash = checkHiddenTracked(root, queueFlagSig).issues;
        if (postStash.length) {
          halt('FAILED', `${r.issue ?? 'NEEDS_HUMAN'} · hidden tracked-file guard blocked after stash (${postStash.length}): ${postStash.join('; ')} — halting before checkout`);
          break;
        }
      }
      const co = git(root, ['checkout', base]);
      if (co.error || co.status !== 0) {
        halt('FAILED', `${r.issue ?? 'NEEDS_HUMAN'} · git checkout ${base} failed: ${firstLine(co.stderr || co.error?.message)}`);
        break;
      }
      const postCheckout = checkHiddenTracked(root, queueFlagSig).issues;
      if (postCheckout.length) {
        halt('FAILED', `${r.issue ?? 'NEEDS_HUMAN'} · hidden tracked-file guard blocked after checkout ${base} (${postCheckout.length}): ${postCheckout.join('; ')}`);
        break;
      }
      // Archived only once <base> is checked out and verified, so a halted brief always stays in the queue dir.
      try {
        moveBrief(queueDir, it.file, 'failed');
      } catch (err) {
        halt('FAILED', `${r.issue ?? 'NEEDS_HUMAN'} · brief not moved: ${err.message}`);
        break;
      }
      r.status = 'PARKED';
    }

    // Linked mission finale: only when EVERY step passed — push once, open ONE combined PR.
    if (mission && results.every((r) => r.status === 'PASS')) {
      const noted = results.find((r) => r.note);
      if (noted) mission.error = `${noted.file}: ${noted.note}`;
      else if (items.length < totalFound) {
        // --max-items cut the mission short: this batch is committed, but the mission is NOT complete — no push, no PR.
        mission.remaining = totalFound - items.length;
        console.log(`INFO    linked mission ${mission.branch}: ${mission.remaining} queued brief(s) remain beyond --max-items ${maxItems} — this batch's ${results.filter((r) => r.commitSha).length} commit(s) stay local, the mission is not complete, so no combined PR was opened.`);
      } else if (wantPr) mission.error = openMissionPr({ root, base, mission, items, results, queueId, sandbox: adapter.name, queueFlagSig });
      if (mission.prUrl) for (const r of results) r.prUrl = mission.prUrl;
      if (mission.error) console.error(`ERROR  ${mission.error}`);
    }

    publishOutcome();
    const digest = renderDigest({ queueId, results, totalFound, wantPr, mission });
    console.log(`\n${digest}`);
    // A PASS whose brief could not be archived to done/ (r.note) keeps its review verdict but fails the queue operation,
    // so the still-pending brief is never silently re-run as if the queue had succeeded.
    let code = results.every((r) => r.status === 'PASS' && !r.note) && !mission?.error ? 0 : 1;
    try {
      console.log(`DIGEST  ${writeDigest(target, digest)}`);
    } catch (err) {
      console.error(`ERROR  digest write failed: ${err.message}`);
      code = 1;
    }
    return code;
  } finally {
    stopSleepGuard?.();
  }
}
