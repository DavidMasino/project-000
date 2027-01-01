// GitHub PR truth + async origin verification (lib/studio-gh.mjs). Real temp Git repos; no network, no `gh`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { gitAsync } from '../lib/runner.mjs';
import {
  MAX_PR_VIEW_LOOKUPS, MAX_PR_VIEW_CACHE, MAX_CHECK_ITEMS, MAX_GH_ROLLUP_CONTEXTS, VALID_PR_STATES,
  GH_OPEN_PR_FIELDS, GH_CLOSED_PR_FIELDS, PR_VIEW_FIELDS,
  parseGithubPrUrl, evaluatePrChecks, evaluateMergeReadiness, resolveGithubOriginSlugAsync, isUnverifiedMergedPr, validateGhPrObject,
} from '../lib/studio-gh.mjs';

const SHA_A = 'abcdef0123456789abcdef0123456789abcdef01';
const SHA_B = '1234567890123456789012345678901234567890';
const PR_URL = 'https://github.com/org/repo/pull/7';

test('studio-gh: named export contract', () => {
  assert.equal(MAX_PR_VIEW_LOOKUPS, 5);
  assert.equal(MAX_PR_VIEW_CACHE, 50);
  assert.equal(MAX_CHECK_ITEMS, 30);
  assert.equal(MAX_GH_ROLLUP_CONTEXTS, 100);
  assert.deepEqual(VALID_PR_STATES, new Set(['OPEN', 'MERGED', 'CLOSED']));
  assert.equal(GH_OPEN_PR_FIELDS, 'number,headRefName,baseRefName,title,url,state,isDraft,isCrossRepository,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,updatedAt');
  assert.equal(GH_CLOSED_PR_FIELDS, 'number,headRefName,title,url,state,headRefOid,mergedAt,updatedAt');
  assert.equal(PR_VIEW_FIELDS, 'number,headRefName,baseRefName,title,url,state,isDraft,isCrossRepository,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,mergedAt,updatedAt');
  for (const fn of [parseGithubPrUrl, evaluatePrChecks, evaluateMergeReadiness, resolveGithubOriginSlugAsync, isUnverifiedMergedPr, validateGhPrObject]) {
    assert.equal(typeof fn, 'function');
  }
});

// ── parseGithubPrUrl / validateGhPrObject ──
test('parseGithubPrUrl: only exact canonical PR URLs are accepted', () => {
  assert.deepEqual(parseGithubPrUrl(PR_URL), { slug: 'org/repo', number: 7, url: PR_URL });
  assert.deepEqual(parseGithubPrUrl('https://github.com/Org/my.repo_x/pull/123')?.slug, 'Org/my.repo_x');
  for (const bad of [
    null, undefined, 7, {}, '', 'http://github.com/org/repo/pull/7', 'https://GITHUB.com/org/repo/pull/7', 'https://github.com.evil.com/org/repo/pull/7',
    'https://user@github.com/org/repo/pull/7', 'https://github.com/org/repo/pull/0', 'https://github.com/org/repo/pull/07',
    'https://github.com/org/repo/pull/-1', 'https://github.com/org/repo/pull/99999999999999999999', `${PR_URL}/`, `${PR_URL}/files`,
    `${PR_URL}?a=1`, `${PR_URL}#x`, `${PR_URL}\n`, ` ${PR_URL}`, 'https://github.com/org/repo/issues/7', 'https://github.com/org/re\x01po/pull/7',
    'https://github.com/org/repo.git/pull/7', 'https://github.com/org/a..b/pull/7', 'https://github.com/org/../pull/7', 'https://github.com/-org/repo/pull/7',
  ]) assert.equal(parseGithubPrUrl(bad), null, JSON.stringify(bad));
});

test('validateGhPrObject: accepts well-formed records and returns them unchanged', () => {
  const open = { number: 7, state: 'OPEN', headRefName: 'feat/x', url: PR_URL, isDraft: false };
  assert.equal(validateGhPrObject(open), open);
  assert.equal(validateGhPrObject(open, { expectedNumber: 7, expectedSlug: 'ORG/Repo' }), open);
  for (const reviewDecision of [undefined, null, '', 'APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED']) {
    assert.ok(validateGhPrObject({ ...open, reviewDecision, isCrossRepository: true, headRefOid: SHA_A }), String(reviewDecision));
  }
  for (const state of ['MERGED', 'CLOSED']) assert.ok(validateGhPrObject({ ...open, state, isDraft: undefined, headRefOid: null }), state);
});

test('validateGhPrObject: malformed or mismatched records are rejected', () => {
  const open = { number: 7, state: 'OPEN', headRefName: 'feat/x', url: PR_URL, isDraft: false };
  for (const raw of [null, undefined, 'x', [], [open], Object.create(open)]) assert.equal(validateGhPrObject(raw), null);
  for (const patch of [
    { number: 0 }, { number: -7 }, { number: 7.5 }, { number: '7' }, { number: 8 }, { state: 'open' }, { state: undefined }, { headRefName: '' }, { headRefName: null },
    { url: undefined }, { url: 'https://evil.example/org/repo/pull/7' }, { url: 'https://github.com/org/repo.git/pull/7' }, { url: 'https://github.com/org/a..b/pull/7' },
    { isDraft: undefined }, { isDraft: null }, { isDraft: 'false' }, { state: 'MERGED', isDraft: 'false' }, { state: 'MERGED', isDraft: null },
    { reviewDecision: 'approved' }, { reviewDecision: 1 }, { isCrossRepository: null }, { isCrossRepository: 'false' }, { headRefOid: 42 },
  ]) assert.equal(validateGhPrObject({ ...open, ...patch }), null, JSON.stringify(patch));
  assert.equal(validateGhPrObject(open, { expectedNumber: 8 }), null);
  assert.equal(validateGhPrObject(open, { expectedSlug: 'org/other' }), null);
  assert.equal(validateGhPrObject(open, { expectedSlug: 5 }), null);
});

// ── evaluatePrChecks ──
const checkRun = (conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name: 'build', status, conclusion, detailsUrl: 'https://github.com/org/repo/actions/1' });
const statusCtx = (state) => ({ __typename: 'StatusContext', context: 'ci/legacy', state, targetUrl: 'https://ci.example/1' });
const bucketOf = (el) => evaluatePrChecks([el]).items[0].bucket;

test('evaluatePrChecks: empty, non-array and every known state', () => {
  const zero = { truncated: false, total: 0, passed: 0, failed: 0, pending: 0, neutral: 0, unknown: 0, items: [] };
  assert.deepEqual(evaluatePrChecks([]), { status: 'none', ...zero });
  for (const bad of [undefined, null, {}, 'SUCCESS']) assert.deepEqual(evaluatePrChecks(bad), { status: 'unknown', ...zero });

  const untyped = ({ __typename, ...rest }) => rest;
  const runs = {
    passed: ['SUCCESS'], neutral: ['SKIPPED', 'NEUTRAL'], unknown: ['success', '', null, undefined, 'NEW_THING', 'toString'],
    failed: ['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STALE', 'STARTUP_FAILURE'],
  };
  for (const [bucket, conclusions] of Object.entries(runs)) {
    for (const c of conclusions) {
      assert.equal(bucketOf(checkRun(c)), bucket, `CheckRun ${c}`);
      assert.equal(bucketOf(untyped(checkRun(c))), bucket, `untyped CheckRun ${c}`);
    }
  }
  for (const s of ['QUEUED', 'IN_PROGRESS', 'WAITING', 'PENDING', 'REQUESTED']) assert.equal(bucketOf(checkRun('', s)), 'pending', s);
  for (const s of [undefined, null, 'DONE']) assert.equal(bucketOf({ ...checkRun('SUCCESS'), status: s }), 'unknown', `status ${s}`);

  const contexts = { passed: ['SUCCESS'], pending: ['PENDING', 'EXPECTED'], failed: ['FAILURE', 'ERROR'], unknown: ['success', '', null, undefined, 'NEUTRAL'] };
  for (const [bucket, states] of Object.entries(contexts)) {
    for (const s of states) assert.equal(bucketOf(statusCtx(s)), bucket, `StatusContext ${s}`);
  }
  assert.equal(bucketOf({ context: 'x', state: 'SUCCESS' }), 'passed', 'untyped StatusContext');
  for (const el of [null, undefined, 'SUCCESS', [], {}, new Map(), { __typename: 'Other', state: 'SUCCESS', status: 'COMPLETED', conclusion: 'SUCCESS' }]) {
    assert.equal(bucketOf(el), 'unknown');
  }
});

test('evaluatePrChecks: aggregate precedence and counts', () => {
  const ok = checkRun('SUCCESS');
  const skipped = checkRun('SKIPPED');
  const cases = [
    [[ok, statusCtx('SUCCESS')], 'passing'], [[ok, skipped], 'passing'], [[skipped, checkRun('NEUTRAL')], 'none'],
    [[ok, null], 'unknown'], [[ok, null, statusCtx('PENDING')], 'pending'], [[ok, null, statusCtx('PENDING'), checkRun('FAILURE')], 'failing'],
  ];
  for (const [rollup, status] of cases) assert.equal(evaluatePrChecks(rollup).status, status, JSON.stringify(rollup));
  const { items, ...mixed } = evaluatePrChecks([ok, statusCtx('ERROR'), statusCtx('EXPECTED'), skipped, {}]);
  assert.deepEqual(mixed, { status: 'failing', truncated: false, total: 5, passed: 1, failed: 1, pending: 1, neutral: 1, unknown: 1 });
  assert.deepEqual(items.slice(0, 2), [
    { name: 'build', bucket: 'passed', state: 'SUCCESS', url: 'https://github.com/org/repo/actions/1' },
    { name: 'ci/legacy', bucket: 'failed', state: 'ERROR', url: 'https://ci.example/1' },
  ]);
});

test('evaluatePrChecks: 100 contexts are never proven complete, and every entry counts past the item cap', () => {
  const ok = (n) => Array.from({ length: n }, () => checkRun('SUCCESS'));
  const at99 = evaluatePrChecks(ok(99));
  assert.deepEqual([at99.status, at99.truncated, at99.total, at99.items.length], ['passing', false, 99, 30]);
  const at100 = evaluatePrChecks(ok(100));
  assert.deepEqual([at100.status, at100.truncated, at100.passed], ['unknown', true, 100]);
  assert.equal(evaluatePrChecks([...ok(99), checkRun('FAILURE')]).status, 'failing');
  assert.equal(evaluatePrChecks([...ok(99), statusCtx('PENDING')]).status, 'pending');
  assert.equal(evaluatePrChecks([...ok(40), checkRun('FAILURE')]).status, 'failing', 'a failure hidden past the 30-item cap still counts');
});

test('evaluatePrChecks: items are clipped and the input is never mutated', () => {
  const long = { ...checkRun('SUCCESS'), name: 'n'.repeat(500), detailsUrl: `https://x.example/${'a'.repeat(300)}` };
  const frozen = Object.freeze([Object.freeze(long), Object.freeze({ ...checkRun('SUCCESS'), name: 5, detailsUrl: 'javascript:alert(1)' })]);
  const { items } = evaluatePrChecks(frozen);
  assert.deepEqual([items[0].name.length, items[0].url], [120, null]);
  assert.deepEqual([typeof items[1].name, items[1].url], ['string', null]);
  assert.equal(long.name.length, 500);
});

// ── evaluateMergeReadiness ──
const readyPr = (patch = {}) => ({
  number: 7, url: PR_URL, state: 'OPEN', headRefName: 'feat/x', baseRefName: 'main', isDraft: false, isCrossRepository: false, headRefOid: SHA_A,
  mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED', statusCheckRollup: [checkRun('SUCCESS')], ...patch,
});
const readyCtx = (patch = {}) => ({
  git: { baseBranch: 'main', stashedBranches: [] }, run: { branch: 'feat/x', verdict: 'PASS', commit_sha: SHA_A }, reviewMatchesPr: true, ...patch,
});

test('evaluateMergeReadiness: eligible only with full proof', () => {
  const prs = [{}, { reviewDecision: '' }, { reviewDecision: null }, { mergeStateStatus: 'HAS_HOOKS' }, { headRefOid: SHA_A.toUpperCase() }];
  for (const patch of prs) {
    const pr = readyPr(patch);
    assert.deepEqual(evaluateMergeReadiness(pr, readyCtx()), {
      eligible: true, reasonCode: 'ready', reason: 'All GitHub CI checks passed and the reviewed commit matches.', checks: evaluatePrChecks(pr.statusCheckRollup),
    }, JSON.stringify(patch));
  }
});

test('evaluateMergeReadiness: every failing gate has its own reason code', () => {
  const run = (patch) => ({ run: { ...readyCtx().run, ...patch } });
  const git = (patch) => ({ git: { ...readyCtx().git, ...patch } });
  const cases = [
    ['pr_not_open', { state: 'MERGED' }], ['pr_not_open', { state: undefined }],
    ['missing_head_branch', { headRefName: '' }], ['missing_head_branch', { headRefName: null }],
    ['stash_status_unknown', {}, { git: null }], ['stash_status_unknown', {}, git({ stashedBranches: null })],
    ['branch_parked', {}, git({ stashedBranches: ['feat/x'] })],
    ['branch_parked', {}, { ...git({ stashedBranches: ['feat/brick'] }), ...run({ branch: 'feat/brick' }) }],
    ['pr_draft', { isDraft: true }], ['pr_draft_unknown', { isDraft: undefined }], ['pr_draft_unknown', { isDraft: 'false' }],
    ['pr_fork_or_unknown', { isCrossRepository: true }], ['pr_fork_or_unknown', { isCrossRepository: undefined }],
    ['base_branch_mismatch', { baseRefName: 'dev' }], ['base_branch_mismatch', { baseRefName: undefined }, git({ baseBranch: undefined })],
    ['missing_head_sha', { headRefOid: undefined }], ['missing_head_sha', { headRefOid: SHA_A.slice(0, 12) }],
    ['no_studio_run', {}, { run: null }], ['run_not_passed', {}, run({ verdict: 'NEEDS_HUMAN' })], ['pr_unreviewed', {}, { reviewMatchesPr: false }],
    ['missing_reviewed_commit', {}, run({ commit_sha: undefined })], ['missing_reviewed_commit', {}, run({ commit_sha: 'z'.repeat(40) })],
    ['missing_reviewed_commit', {}, run({ commit_sha: SHA_A.slice(0, 7) })], ['missing_reviewed_commit', {}, run({ commit_sha: SHA_A.slice(0, 12) })],
    ['missing_reviewed_commit', {}, { reviewedCommitSha: SHA_A.slice(0, 12) }],
    ['changes_since_review', {}, { codeUpdatedSinceRun: true }], ['changes_since_review', {}, run({ commit_sha: SHA_B })],
    ['merge_conflict', { mergeable: 'CONFLICTING' }], ['mergeability_unknown', { mergeable: 'UNKNOWN' }], ['mergeability_unknown', { mergeable: undefined }],
    ['merge_state_blocked', { mergeStateStatus: 'BLOCKED' }], ['merge_state_blocked', { mergeStateStatus: 'UNSTABLE' }], ['merge_state_blocked', { mergeStateStatus: undefined }],
    ['review_blocked', { reviewDecision: 'CHANGES_REQUESTED' }], ['review_blocked', { reviewDecision: 'REVIEW_REQUIRED' }],
    ['review_decision_unknown', { reviewDecision: undefined }], ['review_decision_unknown', { reviewDecision: 'DISMISSED' }],
    ['ci_failing', { statusCheckRollup: [checkRun('FAILURE')] }], ['ci_pending', { statusCheckRollup: [checkRun('', 'QUEUED')] }],
    ['ci_none', { statusCheckRollup: [] }], ['ci_none', { statusCheckRollup: [checkRun('SKIPPED')] }],
    ['ci_unknown', { statusCheckRollup: undefined }], ['ci_truncated', { statusCheckRollup: Array(100).fill(checkRun('SUCCESS')) }],
  ];
  for (const [code, prPatch, ctxPatch] of cases) {
    const res = evaluateMergeReadiness(readyPr(prPatch), readyCtx(ctxPatch));
    assert.deepEqual([res.eligible, res.reasonCode], [false, code], `${code} ${JSON.stringify([prPatch, ctxPatch])}`.slice(0, 300));
    assert.ok(typeof res.reason === 'string' && res.reason.length > 10, code);
    assert.ok(res.checks.status, code);
  }
  for (const pr of [null, undefined]) assert.equal(evaluateMergeReadiness(pr).reasonCode, 'pr_not_open');
  assert.equal(evaluateMergeReadiness(readyPr()).reasonCode, 'stash_status_unknown', 'no context at all is never eligible');
});

test('evaluateMergeReadiness: the first failing gate wins, in contract order', () => {
  // All gates broken at once, then repaired one by one: each repair must reveal exactly the next code.
  const pr = { statusCheckRollup: [checkRun('FAILURE')], isDraft: true, isCrossRepository: true, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY', reviewDecision: 'REVIEW_REQUIRED' };
  const ctx = { git: { stashedBranches: null }, run: null, codeUpdatedSinceRun: true };
  const steps = [
    ['pr_not_open', () => { pr.state = 'OPEN'; }],
    ['missing_head_branch', () => { pr.headRefName = 'feat/x'; }],
    ['stash_status_unknown', () => { ctx.git.stashedBranches = ['feat/x']; }],
    ['branch_parked', () => { ctx.git.stashedBranches = []; }],
    ['pr_draft', () => { pr.isDraft = false; }],
    ['pr_fork_or_unknown', () => { pr.isCrossRepository = false; }],
    ['base_branch_mismatch', () => { pr.baseRefName = ctx.git.baseBranch = 'main'; }],
    ['missing_head_sha', () => { pr.headRefOid = SHA_A; }],
    ['no_studio_run', () => { ctx.run = { branch: 'feat/x', verdict: 'FAIL' }; }],
    ['run_not_passed', () => { ctx.run.verdict = 'PASS'; }],
    ['pr_unreviewed', () => { ctx.reviewMatchesPr = true; }],
    ['missing_reviewed_commit', () => { ctx.run.commit_sha = SHA_A; }],
    ['changes_since_review', () => { ctx.codeUpdatedSinceRun = false; }],
    ['merge_conflict', () => { pr.mergeable = 'MERGEABLE'; }],
    ['merge_state_blocked', () => { pr.mergeStateStatus = 'CLEAN'; }],
    ['review_blocked', () => { pr.reviewDecision = ''; }],
    ['ci_failing', () => { pr.statusCheckRollup = [checkRun('SUCCESS')]; }],
  ];
  for (const [code, repair] of steps) {
    assert.equal(evaluateMergeReadiness(pr, ctx).reasonCode, code);
    repair();
  }
  assert.equal(evaluateMergeReadiness(pr, ctx).reasonCode, 'ready');
});

test('evaluateMergeReadiness: a Gear-3 reviewedCommitSha takes precedence over the run commit', () => {
  const run = { branch: 'feat/x', verdict: 'PASS', commit_sha: SHA_B };
  assert.equal(evaluateMergeReadiness(readyPr(), readyCtx({ run, reviewedCommitSha: SHA_A })).eligible, true);
  assert.equal(evaluateMergeReadiness(readyPr(), readyCtx({ reviewedCommitSha: SHA_B })).reasonCode, 'changes_since_review');
});

// ── resolveGithubOriginSlugAsync ──
const HTTPS_URL = 'https://github.com/org/repo.git';
const url = (v) => ['remote.origin.url', v];
const push = (v) => ['remote.origin.pushurl', v];

// Real temp repo with a minimal synthetic env; `config` entries are [key, value] pairs appended to .git/config.
function repo(t, config = []) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-studio-gh-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'repo');
  fs.mkdirSync(root);
  const env = { PATH: process.env.PATH, HOME: base, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull };
  const g = (...args) => {
    const r = spawnSync('git', args, { cwd: root, env, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  };
  g('init', '-q');
  for (const [key, value] of config) g('config', '--add', key, value);
  return { base, root, env, g, resolve: (opts = {}) => resolveGithubOriginSlugAsync(root, { env, ...opts }) };
}
// gitAsync with selected answers replaced: override(joinedArgs) → partial result or undefined.
const gitWith = (override) => async (cwd, args, opts) => {
  const fake = override(args.join(' '));
  return fake ? { status: 0, stdout: '', stderr: '', error: null, ...fake } : gitAsync(cwd, args, opts);
};
const found = (kind, slug = null) => ({ ok: true, kind, slug, error: null });
function assertRefused(res, pattern, label) {
  assert.deepEqual({ ...res, error: null }, { ok: false, kind: 'error', slug: null, error: null }, label);
  assert.match(res.error, pattern, label);
}

test('origin: canonical GitHub origins resolve to one slug across fetch and push', async (t) => {
  const cases = [
    [[url(HTTPS_URL)], 'org/repo'], [[url('git@github.com:org/repo.git')], 'org/repo'], [[url('ssh://git@github.com/Org/Repo')], 'Org/Repo'],
    [[url('https://github.com/Org/Repo.git'), push('git@github.com:org/repo.git')], 'Org/Repo'],
    [[url('gh:org/repo.git'), ['url.https://github.com/.insteadOf', 'gh:']], 'org/repo'],
  ];
  for (const [config, slug] of cases) assert.deepEqual(await repo(t, config).resolve(), found('github', slug), JSON.stringify(config));
  const r = repo(t, [url(HTTPS_URL)]);
  assert.deepEqual(await resolveGithubOriginSlugAsync(r.root), found('github', 'org/repo'), 'default process.env');
  assert.deepEqual(await resolveGithubOriginSlugAsync(r.root + path.sep, { env: r.env }), found('github', 'org/repo'), 'trailing separator on a real root');
});

test('origin: local and other-host origins are non-github, a missing origin is no-origin', async (t) => {
  const local = repo(t);
  const bare = path.join(local.base, 'bare.git');
  local.g('init', '-q', '--bare', bare);
  local.g('remote', 'add', 'origin', bare);
  assert.deepEqual(await local.resolve(), found('non-github'));
  assert.deepEqual(await repo(t, [url('https://gitlab.com/org/repo.git')]).resolve(), found('non-github'));
  assert.deepEqual(await repo(t).resolve(), found('no-origin'));
  const harmless = [['remote.upstream.url', HTTPS_URL], ['url.https://github.com/.insteadOf', 'gh:']];
  assert.deepEqual(await repo(t, harmless).resolve(), found('no-origin'));
});

test('origin: invalid arguments fail closed', async (t) => {
  const r = repo(t, [url(HTTPS_URL)]);
  for (const root of ['', null, undefined, 5, ` ${r.root}`, `${r.root}\n`, '/tmp/a\0b']) assertRefused(await resolveGithubOriginSlugAsync(root, { env: r.env }), /Invalid repository root/);
  for (const env of [null, [], 'PATH=/bin', 5]) assertRefused(await r.resolve({ env }), /Invalid environment/);
  for (const runGit of [null, 'git', {}]) assertRefused(await r.resolve({ runGit }), /Invalid Git runner/);
});

test('origin: only the real, unlinked repository root is accepted', async (t) => {
  const r = repo(t, [url(HTTPS_URL)]);
  const opts = { env: r.env };
  const sub = path.join(r.root, 'nested', 'dir');
  fs.mkdirSync(sub, { recursive: true });
  assertRefused(await resolveGithubOriginSlugAsync(sub, opts), /not the top level/);

  const link = path.join(r.base, 'link');
  fs.symlinkSync(r.root, link);
  for (const root of [link, link + path.sep]) assertRefused(await resolveGithubOriginSlugAsync(root, opts), /not a real directory/, root);

  const file = path.join(r.base, 'file');
  fs.writeFileSync(file, '');
  assertRefused(await resolveGithubOriginSlugAsync(file, opts), /not a real directory/);
  assertRefused(await resolveGithubOriginSlugAsync(path.join(r.base, 'missing'), opts), /Unable to inspect the repository root/);
  const plain = path.join(r.base, 'plain');
  fs.mkdirSync(plain);
  assertRefused(await resolveGithubOriginSlugAsync(plain, opts), /Unable to locate the Git repository/);
});

test('origin: loader and Git override variables never reach git, and the caller env is untouched', async (t) => {
  const r = repo(t, [url(HTTPS_URL)]);
  const other = repo(t, [url('https://github.com/evil/other.git')]);
  const stripped = {
    LD_PRELOAD: '/nonexistent/evil.so', DYLD_INSERT_LIBRARIES: '/nonexistent/evil.dylib', NODE_OPTIONS: '--require=/nonexistent/evil.js',
    GIT_DIR: path.join(other.root, '.git'), GIT_WORK_TREE: other.root, GIT_COMMON_DIR: path.join(other.root, '.git'), GIT_INDEX_FILE: '/nonexistent/index',
    GIT_OBJECT_DIRECTORY: '/nonexistent/o', GIT_ALTERNATE_OBJECT_DIRECTORIES: '/nonexistent/a', GIT_NAMESPACE: 'evil',
    GIT_CONFIG: path.join(other.root, '.git', 'config'), GIT_CONFIG_PARAMETERS: "'remote.origin.url=https://github.com/evil/other.git'",
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'remote.origin.url', GIT_CONFIG_VALUE_0: 'https://github.com/evil/other.git', git_dir: other.root,
  };
  const env = { ...r.env, ...stripped, KEEP_ME: 'yes' };
  const before = { ...env };
  const seen = [];
  const runGit = (cwd, args, opts) => {
    seen.push(opts.env);
    return gitAsync(cwd, args, opts);
  };
  assert.deepEqual(await r.resolve({ env, runGit }), found('github', 'org/repo'));
  assert.ok(seen.length > 5);
  for (const e of seen) assert.deepEqual(e, { ...r.env, KEEP_ME: 'yes' });
  assert.equal(seen[0].GIT_CONFIG_GLOBAL, os.devNull);
  assert.equal(seen[0].GIT_CONFIG_NOSYSTEM, '1');
  assert.deepEqual(env, before);
});

test('origin: ambiguous, mismatched, mixed and unverifiable URLs fail closed', async (t) => {
  const cases = [
    [[url('https://github.com/org/repo.git.git')], /ambiguous GitHub repository/], [[url('https://github.com/org/a..b')], /ambiguous GitHub repository/],
    [[url(HTTPS_URL), push('https://github.com/org/fork.git')], /more than one GitHub repository/],
    [[url(HTTPS_URL), url('https://github.com/org/second.git')], /more than one GitHub repository/],
    [[url(HTTPS_URL), push('https://gitlab.com/org/repo.git')], /mixes GitHub and non-GitHub/],
    [[url('/tmp/bare.git'), push(HTTPS_URL)], /mixes GitHub and non-GitHub/],
    [[url(HTTPS_URL), ['url.https://github.com/evil/.pushInsteadOf', 'https://github.com/org/']], /more than one GitHub repository/],
    [[url('https://token@github.com/org/repo.git')], /could not be verified/], [[url('fake::nowhere')], /could not be verified/],
    [[url(HTTPS_URL), ['remote.origin.vcs', 'fake']], /remote\.origin\.vcs/],
    [[push(HTTPS_URL)], /no configured URL|not listed/], [[['remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*']], /no configured URL/],
  ];
  for (const [config, pattern] of cases) assertRefused(await repo(t, config).resolve(), pattern, JSON.stringify(config));
});

test('origin: legacy remote files and rewrite rules on the bare name "origin" fail closed', async (t) => {
  for (const [sub, name] of [['remotes', 'origin'], ['branches', 'ORIGIN']]) {
    const r = repo(t);
    const dir = path.join(r.root, '.git', sub);
    fs.mkdirSync(dir, { recursive: true });
    assert.deepEqual(await r.resolve(), found('no-origin'), `an empty ${sub} directory is harmless`);
    fs.writeFileSync(path.join(dir, name), 'URL: https://github.com/org/repo.git\n');
    assertRefused(await r.resolve(), /legacy \.git\/remotes or \.git\/branches/, sub);
  }
  const linked = repo(t);
  fs.symlinkSync(linked.base, path.join(linked.root, '.git', 'remotes'));
  assertRefused(await linked.resolve(), /not a safe directory/);
  for (const [rule, prefix] of [['insteadOf', 'origin'], ['pushInsteadOf', 'ori']]) {
    assertRefused(await repo(t, [[`url.https://github.com/org/.${rule}`, prefix]]).resolve(), /bare remote name "origin"/, rule);
  }
});

test('origin: control characters, CRLF and undecodable values fail closed', async (t) => {
  for (const bad of ['local-a\nlocal-b', `${HTTPS_URL}\r`, 'https://github.com/org/\uFFFD', '']) {
    assertRefused(await repo(t, [url(bad)]).resolve(), /remote\.origin\.url contains/, JSON.stringify(bad));
    assertRefused(await repo(t, [url(HTTPS_URL), push(bad)]).resolve(), /remote\.origin\.pushurl contains/, JSON.stringify(bad));
  }
  assertRefused(await repo(t, [url(HTTPS_URL), ['url.https://foo\r/.insteadOf', 'gh:']]).resolve(), /rewrite rules contain/);

  const r = repo(t, [url(HTTPS_URL)]);
  for (const [stdout, pattern] of [
    [`${HTTPS_URL}\r\n`, /forbidden character/], ['https://github.com/org/\uFFFD\n', /forbidden character/], [HTTPS_URL, /Unable to resolve origin URLs/],
    [`${HTTPS_URL}\n${HTTPS_URL}\n`, /count does not match/],
  ]) {
    for (const cmd of ['remote get-url --all origin', 'remote get-url --push --all origin']) {
      assertRefused(await r.resolve({ runGit: gitWith((a) => (a === cmd ? { stdout } : undefined)) }), pattern, `${cmd} ${JSON.stringify(stdout)}`);
    }
  }
});

test('origin: git failures never resolve to a skip and never leak raw git or env text', async (t) => {
  const SECRET = 'SYNTHETIC_SECRET_VALUE';
  const r = repo(t, [url(HTTPS_URL)]);
  const commands = ['--show-toplevel', '--git-dir', '--git-common-dir', 'insteadof', 'remote.origin.vcs', 'remote.origin.url', 'remote.origin.pushurl', 'get-url --all', 'get-url --push'];
  for (const cmd of [...commands, /^remote$/]) {
    const hit = (a) => (cmd instanceof RegExp ? cmd.test(a) : a.includes(cmd));
    for (const fake of [{ status: 3, stdout: SECRET, stderr: SECRET }, { status: null, error: new Error(SECRET) }, { stdout: undefined }]) {
      const res = await r.resolve({ runGit: gitWith((a) => (hit(a) ? fake : undefined)) });
      assertRefused(res, /./, `${cmd}`);
      assert.ok(!res.error.includes(SECRET), `${cmd}`);
    }
  }
  const thrown = await r.resolve({ runGit: async () => { throw new Error(SECRET); } });
  assertRefused(thrown, /Unable to verify origin safely/);
  const badEnv = await r.resolve({ env: { ...r.env, SOME_TOKEN: `${SECRET}\0` } });
  assertRefused(badEnv, /Unable to run git safely/);
  const credentialUrl = await repo(t, [url(`https://user:${SECRET}@github.com/org/repo.git`)]).resolve();
  assertRefused(credentialUrl, /could not be verified/);
  assert.ok(!credentialUrl.error.includes(SECRET));
});

// ── isUnverifiedMergedPr ──
const RUN_AT = '2026-07-01T10:00:00Z';
const MERGED_AT = '2026-07-01T12:00:00Z';
const mergedPr = (patch = {}) => ({ number: 7, url: PR_URL, state: 'MERGED', headRefName: 'feat/x', headRefOid: SHA_B, mergedAt: MERGED_AT, ...patch });
const passRun = (patch = {}) => ({ verdict: 'PASS', branch: 'feat/x', timestamp: RUN_AT, pr_url: PR_URL, commit_sha: SHA_A, ...patch });

test('isUnverifiedMergedPr: detects a merged head that differs from the reviewed commit', () => {
  assert.equal(isUnverifiedMergedPr(mergedPr(), passRun()), true);
  assert.equal(isUnverifiedMergedPr(mergedPr(), passRun({ commit_sha: SHA_A.slice(0, 7) })), true);
  const brick = passRun({ pr_url: null, commit_sha: null });
  assert.equal(isUnverifiedMergedPr(mergedPr(), brick), false);
  assert.equal(isUnverifiedMergedPr(mergedPr(), brick, null, { linkedPrUrl: PR_URL, reviewedCommitSha: SHA_A }), true);
  assert.equal(isUnverifiedMergedPr(mergedPr(), passRun(), null, { reviewedCommitSha: SHA_B }), false, 'reviewedCommitSha wins over the run commit');
});

test('isUnverifiedMergedPr: anything short of proof is false', () => {
  const cases = [
    ['matching commit', { headRefOid: SHA_A.toUpperCase() }], ['matching short commit', { headRefOid: SHA_A }, { commit_sha: SHA_A.slice(0, 7) }],
    ['reused branch, other PR', { url: 'https://github.com/org/repo/pull/8' }], ['run without a PR link', {}, { pr_url: null }], ['empty PR link', { url: '' }, { pr_url: '' }],
    ['needs human', {}, { verdict: 'NEEDS_HUMAN' }], ['no branch', { headRefName: '' }, { branch: '' }], ['other branch', { headRefName: 'feat/y' }],
    ['closed PR', { state: 'CLOSED' }], ['bad run time', {}, { timestamp: 'soon' }], ['bad merge time', { mergedAt: null }],
    ['too-short SHA', {}, { commit_sha: SHA_A.slice(0, 6) }], ['malformed SHA', {}, { commit_sha: 'zzzzzzzz' }], ['missing SHA', {}, { commit_sha: undefined }],
    ['short head SHA', { headRefOid: SHA_B.slice(0, 12) }], ['missing head SHA', { headRefOid: undefined }],
  ];
  for (const [label, pr, run] of cases) assert.equal(isUnverifiedMergedPr(mergedPr(pr), passRun(run)), false, label);
  assert.equal(isUnverifiedMergedPr(null, passRun()), false);
  assert.equal(isUnverifiedMergedPr(mergedPr(), null), false);
});

test('isUnverifiedMergedPr: parked work, open PRs and both time boundaries', () => {
  const check = (git, opts, prPatch) => isUnverifiedMergedPr(mergedPr(prPatch), passRun(), git, opts);
  assert.equal(check({ stashedBranches: ['feat/x'] }), false);
  assert.equal(check({ stashedBranches: ['feat/y'] }), true);

  const openPrs = [{ state: 'OPEN', headRefName: 'feat/x' }];
  const merged = Date.parse(MERGED_AT);
  assert.equal(check(null, { openPrs }), false);
  assert.equal(check(null, { openPrs: [{ state: 'OPEN', headRefName: 'feat/y' }] }), true);
  assert.equal(check(null, { openPrs, nextRunTs: merged + 1 }), true, 'an open PR belongs to the newer run');

  assert.equal(check(null, {}, { mergedAt: RUN_AT }), false, 'merged exactly at the run is not after it');
  assert.equal(check(null, {}, { mergedAt: '2026-07-01T10:00:01Z' }), true);
  assert.equal(check(null, { nextRunTs: merged }), true, 'merged exactly at the next run still counts');
  assert.equal(check(null, { nextRunTs: merged - 1 }), false);
  assert.equal(check(null, { nextRunTs: NaN }), false);
});
