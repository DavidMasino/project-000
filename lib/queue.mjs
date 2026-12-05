// Gear 1 Overnight Queue — `project000 queue`. Zero dependencies (Node.js >= 22 built-ins only).
// Runs 1–10 independent `.handoff/queue/*.md` briefs sequentially, each on its own feature branch cut fresh from
// main/master via the same Switchboard core as `project000 run`, then writes a Morning Coffee Digest.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { resolveSandbox } from './sandbox.mjs';
import {
  executeRun, validateHandoffPaths, isSecretPath, isSecretOrHandoff, porcelainEntries, detectBase, hasOrigin, hasRef,
  git, firstLine, lstatOrNull, branchNameError, splitBriefFrontmatter,
} from './runner.mjs';

const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
export const HARD_STOP_VERDICTS = new Set(['BUILDER_ERROR', 'REVIEWER_TAMPER', 'SECRET_GUARD_BLOCKED', 'SNAPSHOT_ERROR', 'APPROVED_STATE_CHANGED', 'PR_ERROR']);
const FM_KEYS = new Set(['branch', 'title', 'test_cmd', 'max_rounds', 'model_build', 'model_review']);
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
};

function fail(msg) {
  console.error(`ERROR  ${msg}`);
  return 1;
}

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isRounds = (raw) => /^\d+$/.test(raw) && +raw >= 1 && +raw <= 3;

function unquote(v) {
  const m = v.match(/^(['"])([\s\S]*)\1$/);
  return m ? m[2] : v;
}

// Optional `---` frontmatter (branch, title, test_cmd, max_rounds, model_build, model_review) + stripped body.
// Returns raw brief-level values (null when absent); CLI/env precedence is resolved by runQueue. Throws on bad input.
export function parseQueueBrief(text, filename) {
  const { frontmatter, body } = splitBriefFrontmatter(text);
  const meta = {};
  for (const raw of (frontmatter ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx <= 0) throw new Error(`${filename}: malformed frontmatter line (expected "key: value"): ${line}`);
    const key = line.slice(0, idx).trim().toLowerCase().replace(/-/g, '_');
    if (FM_KEYS.has(key)) meta[key] = unquote(line.slice(idx + 1).trim()).trim();
  }
  const slug = (path.basename(filename, path.extname(filename)).toLowerCase().match(/[a-z0-9]+/g) ?? []).join('-');
  const branch = meta.branch || (slug ? `feat/queue-${slug}` : '');
  if (!branch) throw new Error(`${filename}: cannot derive a branch from the filename; add "branch: feat/..." frontmatter`);
  const heading = (body.match(/^#\s+(.+)$/m)?.[1] ?? '').trim();
  return {
    branch,
    title: meta.title || heading || `chore: ${branch}`,
    testCmd: meta.test_cmd || null,
    maxRounds: meta.max_rounds || null,
    modelBuild: meta.model_build || null,
    modelReview: meta.model_review || null,
    body,
  };
}

// CLI flag > brief frontmatter > env > default.
function pickModel(cliVal, briefVal, envVal) {
  const cli = cliVal?.trim();
  if (cli) return { model: cli, source: 'flag' };
  if (briefVal) return { model: briefVal, source: 'brief' };
  const env = envVal?.trim();
  if (env) return { model: env, source: 'env' };
  return { model: null, source: 'default' };
}

const showModel = (m, src) => (m ? `${m} (${src})` : '(default)');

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

function readNoFollow(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
  try {
    return fs.readFileSync(fd, 'utf8');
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

function renderDigest({ queueId, results, totalFound, wantPr }) {
  const passed = results.filter((r) => r.status === 'PASS').length;
  const skipped = results.filter((r) => r.status === 'SKIPPED').length;
  const failed = results.length - passed - skipped;
  const unqueued = totalFound - results.length;
  const rows = results.map((r) => {
    let verdict = r.verdict ?? r.status;
    let detail;
    if (r.status === 'PASS') detail = r.prUrl ?? 'local PASS (uncommitted on branch)';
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
  if (!bad && !skipped) {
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
- **Finished:** ${new Date().toISOString()}
- **Counts:** PASS ${passed} · FAIL/NEEDS_DAVID ${failed} · SKIPPED ${skipped}${unqueued > 0 ? ` · remaining unqueued ${unqueued}` : ''}

| BRIEF | BRANCH | VERDICT | ROUNDS | PR / DETAIL |
| --- | --- | --- | --- | --- |
${rows.join('\n')}

**NEXT:** ${next}
`;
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
    try {
      meta = parseQueueBrief(readNoFollow(b.path), b.file);
    } catch (err) {
      return fail(err.code === 'ELOOP' ? `refusing to follow symlinked queue brief: ${b.path}` : err.message);
    }
    const bErr = branchNameError(root, meta.branch, `${b.file}: branch`);
    if (bErr) return fail(bErr);
    if (seen.has(meta.branch)) return fail(`duplicate target branch ${meta.branch} in queue batch: ${seen.get(meta.branch)} and ${b.file}`);
    seen.set(meta.branch, b.file);
    const roundsRaw = meta.maxRounds ?? v['max-rounds'] ?? '2';
    if (!isRounds(roundsRaw)) return fail(`${b.file}: max_rounds must be an integer 1..3 (got ${roundsRaw}).`);
    const mb = pickModel(v['model-build'], meta.modelBuild, process.env.PROJECT000_MODEL_BUILD);
    const mr = pickModel(v['model-review'], meta.modelReview, process.env.PROJECT000_MODEL_REVIEW);
    if (mb.model?.startsWith('-')) return fail(`${b.file}: invalid model_build (must not start with '-'): ${mb.model}`);
    if (mr.model?.startsWith('-')) return fail(`${b.file}: invalid model_review (must not start with '-'): ${mr.model}`);
    // An existing local branch must be 0 ahead of <base> (it is then deleted + recreated fresh off <base>).
    if (hasRef(root, `refs/heads/${meta.branch}`)) {
      const ahead = git(root, ['rev-list', '--count', `refs/heads/${base}..refs/heads/${meta.branch}`]);
      if (ahead.error || ahead.status !== 0) return fail(`git rev-list failed: ${firstLine(ahead.stderr || ahead.error?.message)}`);
      if (Number(ahead.stdout.trim()) > 0) {
        return fail(`refused: ${b.file} → ${meta.branch} already has ${ahead.stdout.trim()} pre-existing unmerged commit(s) vs ${base}; merge, rename, or delete it first.`);
      }
      if (wantPr && hasRef(root, `refs/remotes/origin/${meta.branch}`)) {
        const out = git(root, ['rev-list', '--count', `refs/remotes/origin/${meta.branch}..refs/heads/${meta.branch}`]);
        if (out.error || out.status !== 0) return fail(`git rev-list failed: ${firstLine(out.stderr || out.error?.message)}`);
        if (Number(out.stdout.trim()) > 0) {
          return fail(`--pr refused: ${b.file} → ${meta.branch} already has ${out.stdout.trim()} pre-existing unreviewed outgoing commit(s) vs origin/${meta.branch}.`);
        }
      }
    }
    items.push({
      ...b,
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

  if (v['dry-run']) {
    console.log(`DRY-RUN  project000 queue plan (zero Git/file writes, zero claude/codex/gh calls)
  target      ${target}
  base        ${base}
  queue dir   ${queueDir}
  briefs      running ${items.length} of ${totalFound} queued brief(s) (--max-items ${maxItems})
  sandbox     ${adapter.name}${adapter.fallbackReason ? ` (fallback: ${adapter.fallbackReason})` : ''}
  on-fail     ${onFail}
  PR mode     ${wantPr ? 'enabled' : 'disabled'}
  sync        ${sync ? `enabled (fetch + ff-only origin/${base} before each brief)` : 'disabled (--no-sync)'}
`);
    items.forEach((it, i) => {
      console.log(`  ${i + 1}. ${it.file} → ${it.branch}
     models     build ${showModel(it.modelBuild, it.modelBuildSource)} · review ${showModel(it.modelReview, it.modelReviewSource)}
     test cmd   ${it.testCmd ?? '(none)'} · max rounds ${it.maxRounds}`);
    });
    return 0;
  }

  // Sequential execution: every brief starts from a clean, freshly synced <base>.
  const queueId = `queue-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  console.log(`QUEUE   ${queueId} · running ${items.length} of ${totalFound} queued brief(s) · on-fail ${onFail}`);
  const results = items.map((it) => ({
    file: it.file, branch: it.branch, verdict: null, rounds: null, maxRounds: it.maxRounds, prUrl: null, issue: null, stashRef: null, status: 'PENDING',
  }));
  const skipRest = (from, reason) => {
    for (const r of results.slice(from)) {
      r.status = 'SKIPPED';
      r.issue = reason;
    }
  };
  const prepareBase = (it) => {
    const st = git(root, ['status', '--porcelain']);
    if (st.error || st.status !== 0) return `git status failed: ${firstLine(st.stderr || st.error?.message)}`;
    if (st.stdout.trim()) return `working tree is dirty before ${it.file}; aborting remaining items`;
    const co = git(root, ['checkout', base]);
    if (co.error || co.status !== 0) return `git checkout ${base} failed: ${firstLine(co.stderr || co.error?.message)}`;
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
    return null;
  };

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const r = results[i];
    const halt = (status, issue) => {
      r.status = status;
      if (issue) r.issue = issue;
      if (i + 1 < results.length) skipRest(i + 1, `SKIPPED: queue halted at ${it.file} (${r.verdict ?? status})`);
    };
    console.log(`\n══ Queue ${i + 1}/${items.length} · ${it.file} → ${it.branch} ══`);
    const prepErr = prepareBase(it);
    if (prepErr) {
      console.error(`ERROR  ${prepErr}`);
      halt('ERROR', prepErr);
      break;
    }

    const runArgs = [target, `--brief=${it.path}`, `--branch=${it.branch}`, `--title=${it.title}`,
      `--max-rounds=${it.maxRounds}`, `--sandbox=${sandboxMode}`, '--no-sync'];
    if (wantPr) runArgs.push('--pr');
    if (it.testCmd) runArgs.push(`--test-cmd=${it.testCmd}`);
    if (it.modelBuild) runArgs.push(`--model-build=${it.modelBuild}`);
    if (it.modelReview) runArgs.push(`--model-review=${it.modelReview}`);
    const res = executeRun(runArgs, { queueId, modelBuildSource: it.modelBuildSource, modelReviewSource: it.modelReviewSource });
    r.verdict = res.verdict;
    r.rounds = res.entry?.rounds ?? null;
    r.prUrl = res.prUrl;
    r.issue = res.issue;

    if (res.verdict === 'PASS' && res.exitCode === 0) {
      r.status = 'PASS';
      if (!wantPr) {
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
    // branch + tree untouched; NEEDS_DAVID halts too unless --on-fail stash.
    const hardStop = !res.verdict || HARD_STOP_VERDICTS.has(res.verdict) || res.verdict !== 'NEEDS_DAVID';
    if (hardStop || onFail === 'stop') {
      halt('FAILED');
      break;
    }

    // NEEDS_DAVID + --on-fail stash: park the WIP, archive the brief to failed/, return to <base>, continue.
    let entries;
    try {
      entries = porcelainEntries(root);
    } catch (err) {
      halt('FAILED', `${r.issue ?? 'NEEDS_DAVID'} · stash skipped: ${err.message}`);
      break;
    }
    const blocked = entries.flatMap((e) => e.paths).filter(isSecretOrHandoff);
    if (blocked.length) {
      halt('FAILED', `SECRET_GUARD_BLOCKED: WIP contains .env/.handoff paths (${blocked.join(', ')}) — refusing to stash`);
      break;
    }
    if (entries.length) {
      const runId = res.entry?.run_id ?? queueId;
      const stash = git(root, ['stash', 'push', '-u', '-m', `project000-queue:${it.branch}:${runId}`]);
      const after = git(root, ['status', '--porcelain']);
      if (stash.error || stash.status !== 0 || after.status !== 0 || after.stdout.trim()) {
        halt('FAILED', `${r.issue ?? 'NEEDS_DAVID'} · git stash failed or left a dirty tree: ${firstLine(stash.stderr || after.stdout || stash.error?.message)}`);
        break;
      }
      r.stashRef = git(root, ['rev-parse', '--short', 'stash@{0}']).stdout.trim() || 'stash@{0}';
      console.log(`STASH   parked WIP of ${it.branch} as ${r.stashRef}`);
    }
    try {
      moveBrief(queueDir, it.file, 'failed');
    } catch (err) {
      halt('FAILED', `${r.issue ?? 'NEEDS_DAVID'} · brief not moved: ${err.message}`);
      break;
    }
    const co = git(root, ['checkout', base]);
    if (co.error || co.status !== 0) {
      halt('FAILED', `${r.issue ?? 'NEEDS_DAVID'} · git checkout ${base} failed: ${firstLine(co.stderr || co.error?.message)}`);
      break;
    }
    r.status = 'PARKED';
  }

  const digest = renderDigest({ queueId, results, totalFound, wantPr });
  console.log(`\n${digest}`);
  let code = results.every((r) => r.status === 'PASS') ? 0 : 1;
  try {
    console.log(`DIGEST  ${writeDigest(target, digest)}`);
  } catch (err) {
    console.error(`ERROR  digest write failed: ${err.message}`);
    code = 1;
  }
  return code;
}
