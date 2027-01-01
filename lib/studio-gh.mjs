// GitHub PR truth for Mission Studio — zero dependencies (Node.js >= 22 built-ins only).
// Pure, fail-closed evaluators for `gh` PR records plus a non-blocking origin resolver. Anything unproven is never
// reported as passing, reviewed or mergeable. This module never calls `gh` or the network itself.
import fs from 'node:fs/promises';
import path from 'node:path';
import { classifyOriginPushUrl, gitAsync, parseGithubRepoSlug } from './runner.mjs';
import { sanitizedChildEnv } from './sandbox.mjs';

export const MAX_PR_VIEW_LOOKUPS = 5;
export const MAX_PR_VIEW_CACHE = 50;
export const MAX_CHECK_ITEMS = 30;
// `gh` reads at most 100 statusCheckRollup contexts: a list this long may be missing some, so it never counts as complete.
export const MAX_GH_ROLLUP_CONTEXTS = 100;
export const VALID_PR_STATES = new Set(['OPEN', 'MERGED', 'CLOSED']);
export const GH_OPEN_PR_FIELDS = 'number,headRefName,baseRefName,title,url,state,isDraft,isCrossRepository,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,updatedAt';
export const GH_CLOSED_PR_FIELDS = 'number,headRefName,title,url,state,headRefOid,mergedAt,updatedAt';
export const PR_VIEW_FIELDS = 'number,headRefName,baseRefName,title,url,state,isDraft,isCrossRepository,headRefOid,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,mergedAt,updatedAt';

const FULL_SHA_RE = /^[0-9a-f]{40}$/i;
const SHA_PREFIX_RE = /^[0-9a-f]{7,40}$/i;

const isPlainObject = (v) => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const isNonEmptyString = (v) => typeof v === 'string' && v !== '';
const parseTs = (v) => (typeof v === 'string' ? Date.parse(v) : NaN);

// Same guard as queryGithubBranchPrState in lib/runner.mjs: the slug must survive a round trip through the URL parser.
function isCanonicalGithubSlug(slug) {
  return typeof slug === 'string' && slug.length > 0 && !slug.includes('..') && parseGithubRepoSlug(`https://github.com/${slug}`) === slug;
}

// → { slug, number, url } for an exact https://github.com/<owner>/<repo>/pull/<n> URL, else null.
export function parseGithubPrUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const m = /^https:\/\/github\.com\/([^/?#\\\s]+)\/([^/?#\\\s]+)\/pull\/([1-9]\d*)$/.exec(rawUrl);
  if (!m) return null;
  const slug = `${m[1]}/${m[2]}`;
  const number = Number(m[3]);
  if (!isCanonicalGithubSlug(slug) || !Number.isSafeInteger(number)) return null;
  return { slug, number, url: `https://github.com/${slug}/pull/${number}` };
}

// ── CI checks ──
const STATUS_CONTEXT_BUCKETS = new Map([
  ['SUCCESS', 'passed'], ['PENDING', 'pending'], ['EXPECTED', 'pending'], ['FAILURE', 'failed'], ['ERROR', 'failed'],
]);
const CHECK_RUN_PENDING = new Set(['QUEUED', 'IN_PROGRESS', 'WAITING', 'PENDING', 'REQUESTED']);
const CHECK_RUN_CONCLUSION_BUCKETS = new Map([
  ['SUCCESS', 'passed'], ['SKIPPED', 'neutral'], ['NEUTRAL', 'neutral'],
  ['FAILURE', 'failed'], ['TIMED_OUT', 'failed'], ['CANCELLED', 'failed'], ['ACTION_REQUIRED', 'failed'], ['STALE', 'failed'],
  ['STARTUP_FAILURE', 'failed'],
]);

// → { bucket, state } where state is GitHub's own word for it (null when unrecognizable).
function classifyCheck(el) {
  if (!isPlainObject(el)) return { bucket: 'unknown', state: null };
  const type = el.__typename;
  const untyped = type === undefined;
  if (type === 'StatusContext' || (untyped && typeof el.state === 'string' && el.status === undefined && el.conclusion === undefined)) {
    return { bucket: STATUS_CONTEXT_BUCKETS.get(el.state) ?? 'unknown', state: el.state };
  }
  if (type === 'CheckRun' || (untyped && (typeof el.status === 'string' || typeof el.conclusion === 'string'))) {
    if (CHECK_RUN_PENDING.has(el.status)) return { bucket: 'pending', state: el.status };
    if (el.status === 'COMPLETED') return { bucket: CHECK_RUN_CONCLUSION_BUCKETS.get(el.conclusion) ?? 'unknown', state: el.conclusion };
    return { bucket: 'unknown', state: el.status };
  }
  return { bucket: 'unknown', state: null };
}

function compactCheck(el, { bucket, state }) {
  const name = [el?.name, el?.context].find(isNonEmptyString) ?? 'Unnamed check';
  const url = [el?.detailsUrl, el?.targetUrl].find((u) => typeof u === 'string' && u.length <= 300 && /^https?:\/\/\S+$/.test(u)) ?? null;
  return { name: name.slice(0, 120), bucket, state: typeof state === 'string' ? state.slice(0, 40) : null, url };
}

// Summarizes `statusCheckRollup` (CheckRun and StatusContext entries). Counts cover every entry; `items` is capped.
export function evaluatePrChecks(statusCheckRollup) {
  const counts = { passed: 0, failed: 0, pending: 0, neutral: 0, unknown: 0 };
  const items = [];
  if (!Array.isArray(statusCheckRollup)) return { status: 'unknown', truncated: false, total: 0, ...counts, items };
  for (const el of statusCheckRollup) {
    const cls = classifyCheck(el);
    counts[cls.bucket] += 1;
    if (items.length < MAX_CHECK_ITEMS) items.push(compactCheck(el, cls));
  }
  const truncated = statusCheckRollup.length >= MAX_GH_ROLLUP_CONTEXTS;
  let status = 'none'; // also when everything was skipped or neutral: nothing actually passed
  if (counts.failed > 0) status = 'failing';
  else if (counts.pending > 0) status = 'pending';
  else if (counts.unknown > 0 || truncated) status = 'unknown';
  else if (counts.passed > 0) status = 'passing';
  return { status, truncated, total: statusCheckRollup.length, ...counts, items };
}

// ── Merge readiness ──
const MERGE_REASONS = {
  pr_not_open: 'This pull request is not open.',
  missing_head_branch: 'GitHub did not report which branch this pull request comes from.',
  stash_status_unknown: 'Could not check whether this branch has parked work.',
  branch_parked: 'This branch has parked work that needs your attention first.',
  pr_draft: 'This pull request is still a draft.',
  pr_draft_unknown: 'GitHub did not confirm whether this pull request is a draft.',
  pr_fork_or_unknown: 'This pull request comes from a fork, or its source repository could not be confirmed.',
  base_branch_mismatch: 'This pull request does not target the confirmed base branch of this project.',
  missing_head_sha: 'GitHub did not report the latest commit of this pull request.',
  no_studio_run: 'No Studio run is linked to this pull request.',
  run_not_passed: 'The linked Studio run did not pass.',
  pr_unreviewed: 'The Studio review does not match this pull request.',
  missing_reviewed_commit: 'The full reviewed commit ID is not available.',
  changes_since_review: 'The code changed after it was reviewed.',
  merge_conflict: 'This pull request has merge conflicts.',
  mergeability_unknown: 'GitHub has not confirmed that this pull request can be merged.',
  merge_state_blocked: 'GitHub does not report this pull request as clear to merge.',
  review_blocked: 'GitHub still requires a review or has changes requested.',
  review_decision_unknown: 'GitHub reported an unrecognized review decision.',
  ci_failing: 'At least one GitHub CI check failed.',
  ci_pending: 'GitHub CI checks are still running.',
  ci_none: 'No GitHub CI check has passed on this pull request.',
  ci_truncated: 'There are too many GitHub CI checks to confirm that all of them passed.',
  ci_unknown: 'The result of the GitHub CI checks could not be confirmed.',
  ready: 'All GitHub CI checks passed and the reviewed commit matches.',
};

// First failing gate, or 'ready'. The order is part of the contract.
function mergeReasonCode(pr, checks, { git, run, reviewMatchesPr, codeUpdatedSinceRun, commitSha }) {
  if (!pr || pr.state !== 'OPEN') return 'pr_not_open';
  if (!isNonEmptyString(pr.headRefName)) return 'missing_head_branch';
  if (!Array.isArray(git?.stashedBranches)) return 'stash_status_unknown';
  if (git.stashedBranches.includes(pr.headRefName) || (typeof run?.branch === 'string' && git.stashedBranches.includes(run.branch))) return 'branch_parked';
  if (pr.isDraft === true) return 'pr_draft';
  if (pr.isDraft !== false) return 'pr_draft_unknown';
  if (pr.isCrossRepository !== false) return 'pr_fork_or_unknown';
  if (!git.baseBranch || typeof pr.baseRefName !== 'string' || pr.baseRefName !== git.baseBranch) return 'base_branch_mismatch';
  if (typeof pr.headRefOid !== 'string' || !FULL_SHA_RE.test(pr.headRefOid)) return 'missing_head_sha';
  if (!run) return 'no_studio_run';
  if (run.verdict !== 'PASS') return 'run_not_passed';
  if (!reviewMatchesPr) return 'pr_unreviewed';
  // Full SHA only: an abbreviated prefix is ambiguous and never authorizes a merge.
  if (typeof commitSha !== 'string' || !FULL_SHA_RE.test(commitSha)) return 'missing_reviewed_commit';
  if (codeUpdatedSinceRun || pr.headRefOid.toLowerCase() !== commitSha.toLowerCase()) return 'changes_since_review';
  if (pr.mergeable !== 'MERGEABLE') return pr.mergeable === 'CONFLICTING' ? 'merge_conflict' : 'mergeability_unknown';
  if (pr.mergeStateStatus !== 'CLEAN' && pr.mergeStateStatus !== 'HAS_HOOKS') return 'merge_state_blocked';
  if (pr.reviewDecision === 'CHANGES_REQUESTED' || pr.reviewDecision === 'REVIEW_REQUIRED') return 'review_blocked';
  if (pr.reviewDecision !== 'APPROVED' && pr.reviewDecision !== '' && pr.reviewDecision !== null) return 'review_decision_unknown';
  if (checks.status === 'passing') return 'ready';
  if (checks.status === 'unknown') return checks.truncated ? 'ci_truncated' : 'ci_unknown';
  return `ci_${checks.status}`;
}

// May this PR be merged from Studio? → { eligible, reasonCode, reason, checks }; eligible only when every gate is proven.
export function evaluateMergeReadiness(pr, {
  git = null, run = null, reviewMatchesPr = false, codeUpdatedSinceRun = false, reviewedCommitSha = null,
} = {}) {
  const checks = evaluatePrChecks(pr?.statusCheckRollup);
  const commitSha = reviewedCommitSha ?? run?.commit_sha;
  const reasonCode = mergeReasonCode(pr, checks, { git, run, reviewMatchesPr, codeUpdatedSinceRun, commitSha });
  return { eligible: reasonCode === 'ready', reasonCode, reason: MERGE_REASONS[reasonCode], checks };
}

// ── Origin resolution ──
// sanitizedGitEnv() of lib/studio.mjs plus GIT_CONFIG, which redirects `git config` only and would desynchronize it from
// `git remote`. GIT_CONFIG_GLOBAL / GIT_CONFIG_NOSYSTEM are kept on purpose.
const GIT_OVERRIDE_VARS = new Set([
  'GIT_CONFIG', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
]);
function originGitEnv(env) {
  const safeEnv = sanitizedChildEnv(env);
  for (const k of Object.keys(safeEnv)) {
    if (GIT_OVERRIDE_VARS.has(k.toUpperCase()) || /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/i.test(k)) delete safeEnv[k];
  }
  return safeEnv;
}

// For single parsed values only, after git's own \0 / \n delimiters are gone. U+FFFD marks undecodable output.
const VALUE_CTRL_RE = /[\x00-\x1f\x7f\uFFFD]/;

// Carries a fixed, safe-to-show message; any other exception is reported generically.
class OriginError extends Error {}
const refuse = (message) => {
  throw new OriginError(message);
};

// Which single GitHub repository does `origin` fetch from AND push to? Read-only, non-blocking and fail-closed. Never
// rejects; errors never carry git output, config values or env values.
// → { ok: true, kind: 'github' | 'non-github' | 'no-origin', slug, error: null } | { ok: false, kind: 'error', slug: null, error }
export async function resolveGithubOriginSlugAsync(root, { env = process.env, runGit = gitAsync } = {}) {
  const failClosed = (error) => ({ ok: false, kind: 'error', slug: null, error });
  if (typeof root !== 'string' || !root || root !== root.trim() || root.includes('\0')) return failClosed('Invalid repository root for the origin check');
  if (env === null || typeof env !== 'object' || Array.isArray(env)) return failClosed('Invalid environment for the origin check');
  if (typeof runGit !== 'function') return failClosed('Invalid Git runner for the origin check');
  try {
    return { ok: true, ...(await resolveOrigin(root, originGitEnv(env), runGit)), error: null };
  } catch (err) {
    return failClosed(err instanceof OriginError ? err.message : 'Unable to verify origin safely');
  }
}

async function resolveOrigin(root, gitEnv, runGit) {
  // path.resolve first: lstat('link/') would follow the link.
  const absRoot = path.resolve(root);
  let realRoot;
  try {
    const st = await fs.lstat(absRoot);
    if (st.isSymbolicLink() || !st.isDirectory()) refuse('Repository root is not a real directory');
    realRoot = await fs.realpath(absRoot);
  } catch (err) {
    if (err instanceof OriginError) throw err;
    refuse('Unable to inspect the repository root');
  }

  const run = async (args) => {
    const r = await runGit(realRoot, args, { env: gitEnv });
    if (!r || r.error || typeof r.stdout !== 'string') refuse('Unable to run git safely');
    return r;
  };
  const isAbsent = (r) => r.status === 1 && r.stdout === ''; // how `git config` reports a missing key
  const readDirPath = async (flag) => {
    const r = await run(['rev-parse', flag]);
    const dir = r.stdout.slice(0, -1);
    if (r.status !== 0 || !r.stdout.endsWith('\n') || !dir || VALUE_CTRL_RE.test(dir)) refuse('Unable to locate the Git repository safely');
    return dir;
  };
  // → null when the key is absent, else its non-empty list of \0-terminated records.
  const readConfigRecords = async (args, label) => {
    const r = await run(['config', ...args]);
    if (isAbsent(r)) return null;
    if (r.status !== 0 || !r.stdout.endsWith('\0')) refuse(`Unable to read ${label} safely`);
    return r.stdout.slice(0, -1).split('\0');
  };
  const readConfigValues = async (key) => {
    const values = await readConfigRecords(['--get-all', '--null', key], key);
    if (values?.some((v) => !v || VALUE_CTRL_RE.test(v))) refuse(`${key} contains an empty value or forbidden character`);
    return { present: values !== null, values: values ?? [] };
  };

  const topDir = await readDirPath('--show-toplevel');
  let realTop;
  try {
    realTop = await fs.realpath(topDir);
  } catch {
    refuse('Unable to inspect the Git top-level directory');
  }
  if (realTop !== realRoot) refuse('Project folder is not the top level of its Git repository');

  // Legacy .git/remotes/origin and .git/branches/origin define a remote that `git remote` omits.
  const gitDirs = new Set();
  for (const flag of ['--git-dir', '--git-common-dir']) gitDirs.add(path.resolve(realRoot, await readDirPath(flag)));
  for (const dir of gitDirs) {
    for (const sub of ['remotes', 'branches']) await refuseLegacyOrigin(path.join(dir, sub));
  }

  const insteadOfPrefixes = [];
  const rewrites = await readConfigRecords(['--get-regexp', '--null', '^url\\..*\\.(push)?insteadof$'], 'Git URL rewrite rules');
  for (const rec of rewrites ?? []) {
    const nl = rec.indexOf('\n'); // '<key>\n<value>'
    const value = rec.slice(nl + 1);
    if (nl <= 0 || !value || VALUE_CTRL_RE.test(rec.slice(0, nl)) || VALUE_CTRL_RE.test(value)) refuse('Git URL rewrite rules contain a malformed entry');
    insteadOfPrefixes.push(value);
  }
  // remote.origin.vcs hands origin to an external helper, whatever the URL says.
  if ((await readConfigValues('remote.origin.vcs')).present) refuse('origin uses an external remote helper (remote.origin.vcs)');
  const urlCfg = await readConfigValues('remote.origin.url');
  const pushCfg = await readConfigValues('remote.origin.pushurl');

  const rem = await run(['remote']);
  if (rem.status !== 0 || (rem.stdout !== '' && !rem.stdout.endsWith('\n'))) refuse('Unable to list Git remotes safely');
  const remotes = rem.stdout.slice(0, -1).split('\n');
  if (remotes.some((name) => VALUE_CTRL_RE.test(name))) refuse('Git remote list contains a forbidden character');
  if (!remotes.includes('origin')) {
    if (urlCfg.present || pushCfg.present) refuse('origin is configured but not listed as a remote');
    // With no such remote, git treats 'origin' itself as a URL and still applies the rewrite rules to it.
    if (insteadOfPrefixes.some((prefix) => 'origin'.startsWith(prefix))) refuse('A Git URL rewrite rule matches the bare remote name "origin"');
    return { kind: 'no-origin', slug: null };
  }
  if (!urlCfg.present) refuse('origin has no configured URL');

  const resolveUrls = async (flags, expectedCount) => {
    const r = await run(['remote', 'get-url', ...flags, '--all', 'origin']);
    if (r.status !== 0 || !r.stdout.endsWith('\n')) refuse('Unable to resolve origin URLs safely');
    const lines = r.stdout.slice(0, -1).split('\n'); // '\n' only: a trailing '\r' must be refused, not trimmed
    if (lines.some((line) => VALUE_CTRL_RE.test(line))) refuse('A resolved origin URL contains a forbidden character');
    if (lines.length !== expectedCount) refuse('Resolved origin URL count does not match the configured entries');
    return lines;
  };
  const urls = [
    ...(await resolveUrls([], urlCfg.values.length)),
    ...(await resolveUrls(['--push'], (pushCfg.present ? pushCfg : urlCfg).values.length)),
  ];

  const slugs = new Map(); // lowercase slug → first spelling
  let nonGithub = 0;
  for (const url of urls) {
    const cls = classifyOriginPushUrl(url);
    if (cls.kind === 'non-github') {
      nonGithub += 1;
      continue;
    }
    if (cls.kind !== 'github') refuse('An origin URL could not be verified as GitHub or non-GitHub');
    if (!isCanonicalGithubSlug(cls.slug)) refuse('origin points to an ambiguous GitHub repository name');
    if (!slugs.has(cls.slug.toLowerCase())) slugs.set(cls.slug.toLowerCase(), cls.slug);
  }
  if (slugs.size === 0) return { kind: 'non-github', slug: null };
  if (nonGithub > 0) refuse('origin mixes GitHub and non-GitHub URLs');
  if (slugs.size > 1) refuse('origin points to more than one GitHub repository');
  return { kind: 'github', slug: [...slugs.values()][0] };
}

async function refuseLegacyOrigin(dir) {
  let names;
  try {
    const st = await fs.lstat(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) refuse('Legacy Git remote directory is not a safe directory');
    names = await fs.readdir(dir);
  } catch (err) {
    if (err instanceof OriginError) throw err;
    if (err?.code === 'ENOENT') return;
    refuse('Unable to inspect legacy Git remote directory');
  }
  if (names.some((name) => name.toLowerCase() === 'origin')) refuse('origin is defined via legacy .git/remotes or .git/branches');
}

// ── Merged PRs ──
// True only when a passed run's own PR (exact URL match) was merged after that run, before the next one, with a head commit
// other than the reviewed one. It proves that mismatch alone, not how the two commits relate.
export function isUnverifiedMergedPr(pr, run, git = null, {
  nextRunTs = Infinity, openPrs = [], linkedPrUrl = null, reviewedCommitSha = null,
} = {}) {
  if (run?.verdict !== 'PASS' || !isNonEmptyString(run.branch)) return false;
  const runTs = parseTs(run.timestamp);
  if (!Number.isFinite(runTs)) return false;
  const prUrl = linkedPrUrl ?? run.pr_url;
  if (!isNonEmptyString(prUrl) || pr?.url !== prUrl) return false;
  if (pr.state !== 'MERGED' || pr.headRefName !== run.branch) return false;
  if (Array.isArray(git?.stashedBranches) && git.stashedBranches.includes(run.branch)) return false;
  if (nextRunTs === Infinity
    && (!Array.isArray(openPrs) || openPrs.some((p) => p?.state === 'OPEN' && p.headRefName === run.branch))) return false;
  const mergedAt = parseTs(pr.mergedAt);
  if (!Number.isFinite(mergedAt) || !(mergedAt > runTs && mergedAt <= nextRunTs)) return false;
  const commitSha = reviewedCommitSha ?? run.commit_sha;
  if (typeof commitSha !== 'string' || !SHA_PREFIX_RE.test(commitSha)) return false;
  if (typeof pr.headRefOid !== 'string' || !FULL_SHA_RE.test(pr.headRefOid)) return false;
  return !pr.headRefOid.toLowerCase().startsWith(commitSha.toLowerCase());
}

// ── gh record validation ──
const VALID_REVIEW_DECISIONS = new Set(['', 'APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED']);

// Returns `raw` itself when it is a well-formed `gh` PR record (for the expected PR / repository, if given), else null.
export function validateGhPrObject(raw, { expectedNumber = null, expectedSlug = null } = {}) {
  if (!isPlainObject(raw)) return null;
  if (!Number.isInteger(raw.number) || raw.number <= 0 || (expectedNumber !== null && raw.number !== expectedNumber)) return null;
  if (!VALID_PR_STATES.has(raw.state) || !isNonEmptyString(raw.headRefName)) return null;
  const parsed = parseGithubPrUrl(raw.url);
  if (!parsed || parsed.number !== raw.number) return null;
  if (expectedSlug !== null && (typeof expectedSlug !== 'string' || parsed.slug.toLowerCase() !== expectedSlug.toLowerCase())) return null;
  if (typeof raw.isDraft !== 'boolean' && (raw.state === 'OPEN' || raw.isDraft !== undefined)) return null;
  if (raw.reviewDecision !== undefined && raw.reviewDecision !== null && !VALID_REVIEW_DECISIONS.has(raw.reviewDecision)) return null;
  if (raw.isCrossRepository !== undefined && typeof raw.isCrossRepository !== 'boolean') return null;
  if (raw.headRefOid !== undefined && raw.headRefOid !== null && typeof raw.headRefOid !== 'string') return null;
  return raw;
}
