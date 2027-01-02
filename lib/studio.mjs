// `project000 studio` — Mission Studio v2.4: local visual founder cockpit. Zero dependencies (Node.js >= 22 built-ins).
// Serves strictly on 127.0.0.1. Views over STATUS.md / TASKS.md / .handoff/ + doctor + Kaizen, 1-click sync / OS-rules
// upgrade / plan review, in-memory Word (.docx) export, Cycles & Weeks (.handoff/cycles.json, version-checked saves),
// and a Gear 1/2/3 launcher (argv-only spawn, shell: false).
// Every /api/projects/:id/* call resolves :id ONLY through the validated local registry, which is shared with
// `project000 register` (all changes go through mutateRegistry: lock + fail-closed read + atomic write).
// The request path never blocks the event loop: Git, Doctor, Kaizen, sync, and upgrade all run as async children
// with the loader-sanitized env and bounded timeouts.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  isSecretPath, validateHandoffPaths, lstatOrNull, branchNameError, branchNameErrorAsync, parseBriefFrontmatter, gitAsync, resolveBuildModel, resolveReviewModel,
  queueStashBranches, receiptMatchesBrief, firstLine, hardenedGitArgs, hardenedGitEnv, normalizeLiveState, LIVE_STATE_REL,
  classifyOriginPushUrl,
} from './runner.mjs';
import { parseQueueBrief } from './queue.mjs';
import { runDoctorChecksAsync, ghDoctorCheckAsync } from './doctor.mjs';
import { analyzeKaizenAsync, isReviewSkipped, POST_PASS_ERROR_VERDICTS, isPolicyRefusal } from './kaizen.mjs';
import { checkOsUpdate, CLI_VERSION, readRepoOsVersion } from './updates.mjs';
import { ZONE1_FILES } from './upgrade.mjs';
import { sanitizedChildEnv } from './sandbox.mjs';
import { buildDocx, deriveSlug } from './workbook.mjs';
import { defaultConfigPath, validateProjectDir, readRegistry, mutateRegistry } from './registry.mjs';
import {
  GH_CLOSED_PR_FIELDS, GH_OPEN_PR_FIELDS, MAX_PR_VIEW_CACHE, MAX_PR_VIEW_LOOKUPS, PR_VIEW_FIELDS, evaluateMergeReadiness, evaluatePrChecks,
  isUnverifiedMergedPr, parseGithubPrUrl, resolveGithubOriginSlugAsync, validateGhPrObject,
} from './studio-gh.mjs';
import { buildPrPlayback, parseDigestPrMeta, readAttemptsSafe, readGhostsSafe, readPlanReviewsSafe, readRunsSafe, resolveMissionContexts } from './studio-telemetry.mjs';
import {
  BUILDER_MODEL_PRESETS, DEFAULT_REVIEWER_MODEL, MAX_DISMISS_BATCH, MAX_DISMISSED_RUNS_PER_PROJECT, buildOsWraps, defaultProjectModelSettings,
  dismissProjectRuns, isStrictIsoTimestamp, isValidRunKey, latestAckableEventMs, latestObservedEventMs, projectDismissedRunsFor, projectSettingsFor,
  readStudioSettings, resolveEffectiveBuilderModel, restoreProjectRun, updateProjectSettings, updateWrapWatermark, validateProjectModelSettings,
} from './studio-settings.mjs';

const CLI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'project000.mjs');
const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const HOST = '127.0.0.1';
const DEFAULT_PORT = 4310;
const MAX_BODY = 64 * 1024;
export const MAX_CYCLES_FILE = 256 * 1024; // pretty-printed cycles.json can outgrow the 64 KB compact request body
// Only PUT /cycles may send more than MAX_BODY: a multi-cycle history outgrows 64 KB. Strictly ABOVE MAX_CYCLES_FILE so
// a full-size (256 KiB) loaded document plus its expectedVersion metadata always fits one save request.
export const MAX_CYCLES_BODY = 280 * 1024;
const MAX_BRIEF_FILE = 256 * 1024;
const MAX_CLI_OUTPUT = 1024 * 1024;
const MAX_GIT_DIAG_OUTPUT = 4 * 1024 * 1024;
const MAX_TEXT = 2 * 1024 * 1024;
const MAX_RUNS = 50;
const HOST_RE = /^(127\.0\.0\.1|localhost)(:\d+)?$/i;
const ORIGIN_RE = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
const MUTATING = new Set(['POST', 'DELETE', 'PUT', 'PATCH']);
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const GH_TIMEOUT_MS = 3000;
const GH_TTL_MS = 60000;
const GH_MAX_OUTPUT = 4 * 1024 * 1024;
const GH_OPEN_LIMIT = 100;
const GH_CLOSED_LIMIT = 200; // `--state closed` includes merged PRs
const GH_MAX_ORIGIN_BUCKETS = 4; // cached origins per project
const MAX_LOG_LINES = 300;
const MAX_LOG_LINE = 400;
const DEFAULT_NORTH_STAR = 'Ship verified milestones with Single-Pass Review and Max 2 Attempts.';

export { defaultConfigPath, validateProjectDir };

export function projectId(realPath) {
  return crypto.createHash('sha256').update(realPath).digest('hex').slice(0, 12);
}

// Reads <root>/<rel> as UTF-8 only if it is a real, non-secret regular file inside root (O_NOFOLLOW). null otherwise.
function readTextSafe(root, rel, max = MAX_TEXT) {
  const full = path.join(root, rel);
  if (isSecretPath(full)) return null;
  let realDir;
  try {
    const st = lstatOrNull(full);
    if (!st || st.isSymbolicLink() || !st.isFile() || st.size > max) return null;
    realDir = fs.realpathSync(path.dirname(full));
  } catch {
    return null; // the folder cannot be accessed, or the file vanished between lstat and realpath
  }
  if (realDir !== root && !realDir.startsWith(root + path.sep)) return null;
  let fd;
  try {
    fd = fs.openSync(full, fs.constants.O_RDONLY | O_NOFOLLOW);
    return fs.readFileSync(fd, 'utf8');
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// Raw-byte fingerprint of each Zone 1 rule file (the only files an OS upgrade may write): sha256, or 'missing'.
// null when any of them cannot be read safely — then "what changed" cannot be established.
function zone1Fingerprint(root) {
  const out = {};
  for (const rel of ZONE1_FILES) {
    const full = path.join(root, rel);
    const st = lstatOrNull(full);
    if (!st) {
      out[rel] = 'missing';
      continue;
    }
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_TEXT) return null;
    let fd;
    try {
      fd = fs.openSync(full, fs.constants.O_RDONLY | O_NOFOLLOW);
      out[rel] = crypto.createHash('sha256').update(fs.readFileSync(fd)).digest('hex');
    } catch {
      return null;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
  return out;
}

// ── Origin snapshot (server-side only, NEVER serialized) ──
// For single parsed values only, after git's own \0 / \n delimiters are gone. U+FFFD marks undecodable output.
const GIT_VALUE_CTRL_RE = /[\x00-\x1f\x7f\uFFFD]/;

// Same check as refuseLegacyOrigin in lib/studio-gh.mjs: .git/remotes/origin and .git/branches/origin define a remote that
// `git remote` omits. True only when `dir` is absent, or a real, readable directory without an 'origin' entry.
async function hasNoLegacyOrigin(dir) {
  try {
    const st = await fs.promises.lstat(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) return false;
    return !(await fs.promises.readdir(dir)).some((name) => name.toLowerCase() === 'origin');
  } catch (err) {
    return err?.code === 'ENOENT';
  }
}

// One parallel, fail-closed read of where `origin` points, with the same guards as resolveOrigin in lib/studio-gh.mjs.
// → { kind: 'github' | 'non-github' | 'invalid' | 'no-origin' | 'error', slug, fingerprint }. The fingerprint is a one-way
// digest of every resolved fetch and push URL (they may hold credentials); null when origin is absent or unverifiable.
async function readOriginSnapshotAsync(root, gitEnv, runGit = gitAsync) {
  const unverified = (kind) => ({ kind, slug: null, fingerprint: null });
  const g = (args) => runGit(root, args, { env: gitEnv, timeoutMs: 10000 });
  const ran = (r) => Boolean(r) && !r.error && typeof r.stdout === 'string';
  // Output lines of a successful call, else null. Split on '\n' only: a trailing '\r' is refused, not trimmed.
  const cleanLines = (r) => {
    if (!ran(r) || r.status !== 0 || !r.stdout.endsWith('\n')) return null;
    const lines = r.stdout.slice(0, -1).split('\n');
    return lines.some((l) => !l || GIT_VALUE_CTRL_RE.test(l)) ? null : lines;
  };
  // \0-terminated `git config` records: [] when the key is absent, null when the answer cannot be trusted.
  const configRecords = (r) => {
    if (!ran(r)) return null;
    if (r.status === 1 && r.stdout === '') return [];
    return r.status === 0 && r.stdout.endsWith('\0') ? r.stdout.slice(0, -1).split('\0') : null;
  };
  const configValues = (r) => {
    const values = configRecords(r);
    return values?.some((v) => !v || GIT_VALUE_CTRL_RE.test(v)) ? null : values;
  };
  // '<key>\n<value>' records → the rewritten URL prefixes.
  const rewritePrefixes = (r) => {
    const pairs = configRecords(r)?.map((rec) => {
      const nl = rec.indexOf('\n');
      return nl > 0 ? [rec.slice(0, nl), rec.slice(nl + 1)] : ['', ''];
    });
    return !pairs || pairs.some((p) => p.some((v) => !v || GIT_VALUE_CTRL_RE.test(v))) ? null : pairs.map(([, value]) => value);
  };
  try {
    const [gitDirRes, commonDirRes, remRes, urlCfgRes, pushCfgRes, vcsRes, rewritesRes, fetchRes, pushRes] = await Promise.all([
      g(['rev-parse', '--git-dir']), g(['rev-parse', '--git-common-dir']), g(['remote']),
      g(['config', '--get-all', '--null', 'remote.origin.url']),
      g(['config', '--get-all', '--null', 'remote.origin.pushurl']),
      g(['config', '--get-all', '--null', 'remote.origin.vcs']),
      g(['config', '--get-regexp', '--null', '^url\\..*\\.(push)?insteadof$']),
      g(['remote', 'get-url', '--all', 'origin']),
      g(['remote', 'get-url', '--push', '--all', 'origin']),
    ]);
    const dirs = [cleanLines(gitDirRes), cleanLines(commonDirRes)];
    if (dirs.some((d) => d?.length !== 1)) return unverified('error');
    const legacyDirs = new Set(dirs.flatMap(([d]) => ['remotes', 'branches'].map((sub) => path.join(path.resolve(root, d), sub))));
    if ((await Promise.all([...legacyDirs].map(hasNoLegacyOrigin))).includes(false)) return unverified('error');

    const remotes = ran(remRes) && remRes.status === 0 && remRes.stdout === '' ? [] : cleanLines(remRes);
    const [urlCfg, pushCfg, vcs, prefixes] = [configValues(urlCfgRes), configValues(pushCfgRes), configValues(vcsRes), rewritePrefixes(rewritesRes)];
    // remote.origin.vcs hands origin to an external helper, whatever the URL says.
    if (!remotes || !urlCfg || !pushCfg || !vcs || !prefixes || vcs.length) return unverified('error');
    if (!remotes.includes('origin')) {
      // With no such remote, git treats 'origin' itself as a URL and still applies the rewrite rules to it.
      const implicit = urlCfg.length || pushCfg.length || prefixes.some((prefix) => 'origin'.startsWith(prefix));
      return unverified(implicit ? 'error' : 'no-origin');
    }
    const [fetchUrls, pushUrls] = [cleanLines(fetchRes), cleanLines(pushRes)];
    if (!urlCfg.length || fetchUrls?.length !== urlCfg.length || pushUrls?.length !== (pushCfg.length || urlCfg.length)) return unverified('error');

    const fingerprint = crypto.createHash('sha256').update(`${fetchRes.stdout}\0${pushRes.stdout}\0`, 'utf8').digest('hex');
    const urls = [...fetchUrls, ...pushUrls].map((u) => classifyOriginPushUrl(u));
    if (urls.every((u) => u.kind === 'non-github')) return { kind: 'non-github', slug: null, fingerprint };
    const { slug } = urls[0];
    const oneRepo = urls.every((u) => u.kind === 'github' && u.slug.toLowerCase() === slug?.toLowerCase());
    return oneRepo ? { kind: 'github', slug, fingerprint } : { kind: 'invalid', slug: null, fingerprint };
  } catch {
    return unverified('error');
  }
}

const BASE_COMMITS_MAX = 20000;

// Branch / HEAD / dirty count via async git only: a slow repository never freezes the Studio event loop.
// `runGit` is injectable only so tests can simulate a single failing Git call (e.g. an unreadable base tip).
// Also: branchShas { name: { sha, committedAtMs } } (one for-each-ref), stashedBranches (parked `queue` stashes; null =
// unknown), hasOrigin (a VERIFIABLE origin), and two server-side-only facts that are never serialized: baseCommits (Set of
// up to 20k commits reachable from <base>, for merge proof) and originFingerprint (key of the GitHub cache).
export async function gitInfoAsync(root, env, runGit = gitAsync) {
  const g = (args) => runGit(root, args, { env, timeoutMs: 10000 });
  const none = {
    branch: null, headSha: null, dirtyCount: 0, baseBranch: null, baseHeadSha: null, localBranches: null, mergedBranches: null,
    atBaseBranches: null, branchShas: {}, stashedBranches: null, hasOrigin: false, originFingerprint: null, baseCommits: null, statusOk: false,
  };
  const top = await g(['rev-parse', '--show-toplevel']);
  if (top.error || top.status !== 0) return none;
  try {
    if (fs.realpathSync(top.stdout.trim()) !== root) return none; // never report a parent repository
  } catch {
    return none;
  }
  const lines = (r) => (r.error || r.status !== 0 ? null : r.stdout.split('\n').map((l) => l.trim()).filter(Boolean));
  // Ref names may legally start or end with Unicode whitespace (e.g. U+00A0), which trim() would strip: split only.
  const refLines = (r) => (r.error || r.status !== 0 ? null : r.stdout.split(/\r?\n/).filter((l) => l.length > 0));
  // %(refname:strip=2) — never %(refname:short), which prints `heads/<name>` when a tag shares the branch name.
  const [br, sha, st, refs, stash, originSnap] = await Promise.all([
    // Full ref, then strip the exact refs/heads/ prefix: `--short` can print `heads/<name>` under a tag collision.
    g(['symbolic-ref', '-q', 'HEAD']), g(['rev-parse', '--short', 'HEAD']), g(['status', '--porcelain']),
    g(['for-each-ref', '--format=%(refname:strip=2)%09%(objectname)%09%(committerdate:unix)', 'refs/heads/']),
    g(['stash', 'list', '--format=%gs']),
    readOriginSnapshotAsync(root, env, runGit),
  ]);
  const branchShas = {};
  const local = refLines(refs)?.map((l) => {
    const [name, oid, unix] = l.split('\t');
    if (name) branchShas[name] = { sha: oid || null, committedAtMs: Number.isFinite(Number(unix)) && unix ? Number(unix) * 1000 : null };
    return name;
  }).filter(Boolean);
  const localBranches = local?.length ? local : null; // unknown ≠ "every branch is gone": callers must fail open
  const baseBranch = localBranches?.includes('main') ? 'main' : localBranches?.includes('master') ? 'master' : null;
  let baseHeadSha = null;
  let mergedBranches = null;
  let atBaseBranches = null;
  let baseCommits = null;
  if (baseBranch) {
    const [tip, merged, revs] = await Promise.all([
      g(['rev-parse', '--verify', '--quiet', `refs/heads/${baseBranch}`]),
      g(['for-each-ref', `--merged=refs/heads/${baseBranch}`, '--format=%(refname:strip=2)%09%(objectname)', 'refs/heads/']),
      g(['rev-list', `--max-count=${BASE_COMMITS_MAX}`, `refs/heads/${baseBranch}`]),
    ]);
    baseHeadSha = lines(tip)?.[0] ?? null;
    const rows = refLines(merged);
    // Unknown base tip ⇒ the at-base comparison is unavailable: leave BOTH lists null so nothing is closed as merged.
    if (rows && baseHeadSha) {
      const pairs = rows.map((l) => l.split('\t')).filter(([n]) => n && n !== baseBranch);
      mergedBranches = pairs.map(([n]) => n);
      atBaseBranches = pairs.filter(([, o]) => o === baseHeadSha).map(([n]) => n);
    }
    const commits = lines(revs);
    if (commits && baseHeadSha) baseCommits = new Set(commits);
  }
  const fullRef = !br.error && br.status === 0 ? br.stdout.replace(/\r?\n$/, '') : '';
  const branchName = fullRef.startsWith('refs/heads/') ? fullRef.slice('refs/heads/'.length) || null : fullRef || null;
  return {
    branch: branchName ?? (sha.status === 0 ? 'HEAD (detached)' : null),
    headSha: sha.status === 0 ? sha.stdout.trim() || null : null,
    dirtyCount: st.status === 0 ? st.stdout.split('\n').filter((l) => l.trim()).length : 0,
    // dirtyCount 0 is only a "clean tree" when `git status` really succeeded: a failed status is never shown as clean.
    statusOk: !st.error && st.status === 0,
    baseBranch,
    baseHeadSha,
    localBranches,
    mergedBranches,
    atBaseBranches,
    branchShas,
    stashedBranches: stash.error || stash.status !== 0 ? null : [...queueStashBranches(stash.stdout)],
    hasOrigin: originSnap.fingerprint !== null,
    originFingerprint: originSnap.fingerprint,
    baseCommits,
  };
}

// Local-Git closure of a run's branch: 'merged' | 'closed_local' | null (= stays Active). Fails open whenever the local
// branch list is unknown, and never closes the base or checked-out branch. Unresolved work is never closed while its
// branch exists: a non-PASS newest run, or a parked queue stash (stash list unknown ⇒ a failure stays Active), stays
// Active even after main advances and makes the old branch tip a vacuous ancestor of <base>.
export function branchClosedReason(r, git) {
  if (!git || !Array.isArray(git.localBranches) || !git.localBranches.length) return null;
  if (typeof r?.branch !== 'string' || !r.branch || r.branch === git.baseBranch || r.branch === git.branch) return null;
  const stashed = Array.isArray(git.stashedBranches) ? git.stashedBranches.includes(r.branch) : null;
  if (stashed) return null;
  if (!git.localBranches.includes(r.branch)) return git.stashedBranches === null && r.verdict !== 'PASS' ? null : 'closed_local';
  if (r.verdict !== 'PASS') return null;
  // Only a LEGACY receipt (no commit_sha field) falls back to the Git heuristic below. A receipt that says it committed
  // nothing (null) or names its commit is closed as merged only by merge proof (isVerifiedMerge), never by ancestry.
  if (r.commit_sha !== undefined) return null;
  if (Array.isArray(git.mergedBranches) && git.mergedBranches.includes(r.branch)) {
    if (!Array.isArray(git.atBaseBranches)) return null; // at-base comparison unavailable: fail open (stays Active)
    // A branch tip that still EQUALS base HEAD merged nothing: never "merged".
    if (!git.atBaseBranches.includes(r.branch)) return 'merged';
  }
  return null;
}

// Strings only, like lib/studio-gh.mjs and lib/studio-telemetry.mjs: Date.parse would coerce a number (2027) into a date.
const tsMs = (v) => {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};

// `commit_sha` (full or ≥ 7-hex prefix) is reachable from <base>, using gitInfoAsync's baseCommits set.
function commitOnBase(sha, git) {
  if (typeof sha !== 'string' || !/^[0-9a-f]{7,64}$/i.test(sha) || !(git?.baseCommits instanceof Set)) return false;
  const s = sha.toLowerCase();
  if (git.baseCommits.has(s)) return true;
  if (s.length >= 40) return false;
  for (const c of git.baseCommits) if (c.startsWith(s)) return true;
  return false;
}

// Newest entry (by `key`) of a GitHub list that satisfies `pred`, or null.
function newestMatching(list, pred, key = 'mergedAt') {
  let best = null;
  for (const p of Array.isArray(list) ? list : []) {
    if (pred(p) && (!best || (tsMs(p[key]) ?? 0) > (tsMs(best[key]) ?? 0))) best = p;
  }
  return best;
}

// Newest PR (by mergedAt / updatedAt) for a branch in a GitHub list, or null.
const newestPrFor = (list, branch, key = 'updatedAt') => newestMatching(list, (pr) => pr?.headRefName === branch, key);

// Same PR link. GitHub owner / repository names are case-insensitive, so two spellings of one PR are equal.
function samePrUrl(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  if (a === b) return true;
  const [pa, pb] = [parseGithubPrUrl(a), parseGithubPrUrl(b)];
  return Boolean(pa && pb) && pa.url.toLowerCase() === pb.url.toLowerCase();
}

// A PR is evidence about THIS receipt only when it links the same PR, or its head is the commit this run created.
function prMatchesRun(pr, run) {
  if (!pr || !run) return false;
  if (samePrUrl(pr.url, run.pr_url)) return true;
  return typeof run.commit_sha === 'string' && /^[0-9a-f]{7,64}$/i.test(run.commit_sha) && typeof pr.headRefOid === 'string'
    && pr.headRefOid.toLowerCase().startsWith(run.commit_sha.toLowerCase());
}

// isVerifiedMerge options for a run: its Gear 3 mission context (resolveMissionContexts), else just its own merge window.
// '' = the mission's tail has no readable timestamp / verdict; null (the default) = the run belongs to no mission.
function missionOptsOf(meta, fallbackNextRunTs = Infinity) {
  if (!meta) return { nextRunTs: fallbackNextRunTs };
  return {
    nextRunTs: meta.nextIndependentRunTs,
    linkedPrUrl: meta.linkedPrUrl,
    reviewedCommitSha: meta.reviewedCommitSha,
    isNoCommitMission: meta.isNoCommitMission,
    windowStartTimestamp: meta.tailTimestamp ?? '',
    missionVerdict: typeof meta.tailVerdict === 'string' ? meta.tailVerdict : '',
  };
}

// GitHub answered, but its lists are incomplete and miss this PASS's own PR: what happened to that PR is unknown, so
// nothing may be credited as merged. Never true while GitHub is unavailable (local checks still apply offline).
function isIncompleteGhHoldingLink(run, effectivePrUrl, github) {
  if (run?.verdict !== 'PASS' || !effectivePrUrl || github?.status !== 'ok') return false;
  if (!github.incompleteOpen && !github.incompleteClosed && !((github.unresolvedPrViews ?? 0) > 0)) return false;
  const lists = (list) => Array.isArray(list) && list.some((p) => samePrUrl(p?.url, effectivePrUrl));
  return !lists(github.openPrs) && !lists(github.closedPrs);
}

// What a merge must match for this run: the mission's link / commit / tail time when given, else the run's own.
function mergeEvidenceOf(run, { linkedPrUrl, reviewedCommitSha, windowStartTimestamp }) {
  const prUrl = textOr(linkedPrUrl, textOr(run.pr_url, null));
  const commit = textOr(reviewedCommitSha, textOr(run.commit_sha, null));
  const timestamp = windowStartTimestamp !== null ? windowStartTimestamp : run.timestamp;
  return { prUrl, commit, runTs: tsMs(timestamp), effectiveRun: { ...run, pr_url: prUrl, commit_sha: commit, timestamp } };
}

// GitHub merge criteria shared by isVerifiedMerge and provingMergedPr: a PR of the run's branch, merged inside
// (runTs, nextRunTs], that is the linked PR and holds the reviewed commit when those are recorded.
function isProvingPr(p, { prUrl, commit, runTs, effectiveRun }, nextRunTs) {
  if (runTs === null || p?.state !== 'MERGED' || p.headRefName !== effectiveRun.branch) return false;
  const at = tsMs(p.mergedAt);
  if (at === null || at <= runTs || at > nextRunTs) return false;
  if (prUrl && !samePrUrl(p.url, prUrl)) return false;
  return commit === null || prMatchesRun({ headRefOid: p.headRefOid }, effectiveRun);
}

// The run's linked PR was merged with another commit than the reviewed one. A PR merges only once, so this refutes the
// run whatever the timestamps, replacement PRs or later runs say.
function isMergedWithOtherHead(p, { prUrl, commit, effectiveRun }) {
  return prUrl !== null && commit !== null && /^[0-9a-f]{7,40}$/i.test(commit)
    && p?.state === 'MERGED' && p.headRefName === effectiveRun.branch && samePrUrl(p.url, prUrl)
    && typeof p.headRefOid === 'string' && /^[0-9a-f]{40}$/i.test(p.headRefOid)
    && !p.headRefOid.toLowerCase().startsWith(commit.toLowerCase());
}

// Honest merge proof for ONE receipt — the single rule shared by the Board, the Weekly | Monthly reviews and brief
// closure, NEVER inferred from a PASS, a PR link, or a missing branch. Never while the branch has a parked queue stash,
// for a mission that committed nothing or whose tail time is unreadable, or for a PASS in a mission that ended otherwise.
// Then either:
//   (a) GitHub confirms a MERGED PR for the branch merged AFTER this receipt and before the branch's next receipt
//       (`nextRunTs`; Infinity for the newest), whose head is this run's commit when one was recorded — and, for the
//       newest receipt, no OPEN PR on the branch now (a replacement is still unresolved); or
//   (b) a PASS whose commit_sha (the commit this run created) is reachable from <base> — unless GitHub shows its linked
//       PR merged with another commit, or answered incompletely about that PR.
// Gear 3 missions pass their shared context through the other options (see missionOptsOf).
export function isVerifiedMerge(run, git, github, {
  nextRunTs = Infinity, linkedPrUrl = null, reviewedCommitSha = null, isNoCommitMission = false, windowStartTimestamp = null, missionVerdict = null,
} = {}) {
  if (!run || typeof run.branch !== 'string' || !run.branch || run.verdict === 'QUEUE_BRIEF_CHANGED') return false;
  if (Array.isArray(git?.stashedBranches) && git.stashedBranches.includes(run.branch)) return false;
  if (isNoCommitMission) return false;
  // An earlier PASS brick never inherits the unreviewed commit of a later failed one.
  if (run.verdict === 'PASS' && missionVerdict !== null && missionVerdict !== 'PASS') return false;
  const evidence = mergeEvidenceOf(run, { linkedPrUrl, reviewedCommitSha, windowStartTimestamp });
  if (windowStartTimestamp !== null && evidence.runTs === null) return false;
  if (github?.status === 'ok') {
    const closedPrs = Array.isArray(github.closedPrs) ? github.closedPrs : [];
    const open = nextRunTs === Infinity ? newestPrFor(github.openPrs, run.branch) : null;
    if (!open && closedPrs.some((p) => isProvingPr(p, evidence, nextRunTs))) return true;
    if (closedPrs.some((p) => isMergedWithOtherHead(p, evidence))) return false;
  }
  if (isIncompleteGhHoldingLink(run, evidence.prUrl, github)) return false;
  return run.verdict === 'PASS' && commitOnBase(evidence.commit, git);
}

// For every receipt (by object identity): timestamp of the next newer receipt on the same branch, else Infinity.
// Preflight rejections (QUEUE_BRIEF_CHANGED: nothing ran) never bound an earlier run's merge window.
function nextRunTimes(runs) {
  const out = new Map();
  const byBranch = new Map();
  for (const r of runs) {
    if (typeof r?.branch !== 'string' || !r.branch || tsMs(r.timestamp) === null) continue;
    if (!byBranch.has(r.branch)) byBranch.set(r.branch, []);
    byBranch.get(r.branch).push(r);
  }
  for (const list of byBranch.values()) {
    const sorted = list.slice().sort((a, b) => tsMs(a.timestamp) - tsMs(b.timestamp));
    let next = Infinity;
    for (let i = sorted.length - 1; i >= 0; i--) {
      out.set(sorted[i], next);
      if (sorted[i].verdict !== 'QUEUE_BRIEF_CHANGED') next = tsMs(sorted[i].timestamp);
    }
  }
  return out;
}

const PAUSED_VERDICTS = new Set(['DRY_RUN', 'STOPPED', 'SKIPPED', 'STASHED', 'PAUSED']);
const isFailureVerdict = (r) => Boolean(r?.verdict) && r.verdict !== 'PASS' && !PAUSED_VERDICTS.has(r.verdict);

// Display-only label source for an already-verified merge: the newest MERGED PR that satisfies exactly the GitHub
// criteria of isVerifiedMerge (isProvingPr). Never an unrelated closed or unmerged PR. null ⇒ the merge was proven
// locally (commit on base) or no PR qualifies.
function provingMergedPr(run, github, {
  nextRunTs = Infinity, linkedPrUrl = null, reviewedCommitSha = null, isNoCommitMission = false, windowStartTimestamp = null,
} = {}) {
  if (github?.status !== 'ok' || typeof run?.branch !== 'string' || !run.branch || isNoCommitMission) return null;
  const evidence = mergeEvidenceOf(run, { linkedPrUrl, reviewedCommitSha, windowStartTimestamp });
  let best = null;
  for (const p of Array.isArray(github.closedPrs) ? github.closedPrs : []) {
    if (isProvingPr(p, evidence, nextRunTs) && (!best || tsMs(p.mergedAt) > tsMs(best.mergedAt))) best = p;
  }
  return best;
}
const MAX_HISTORY = 50;
const prView = (pr) => (pr ? {
  number: Number.isInteger(pr.number) ? pr.number : null,
  url: typeof pr.url === 'string' && /^https?:\/\/\S+$/.test(pr.url) ? pr.url.slice(0, 300) : null,
  title: typeof pr.title === 'string' ? pr.title.slice(0, 200) : null,
  state: typeof pr.state === 'string' ? pr.state : null,
  isDraft: Boolean(pr.isDraft),
  headRefOid: typeof pr.headRefOid === 'string' ? pr.headRefOid : null,
  updatedAt: typeof pr.updatedAt === 'string' ? pr.updatedAt : null,
  mergedAt: typeof pr.mergedAt === 'string' ? pr.mergedAt : null,
  baseRefName: typeof pr.baseRefName === 'string' ? pr.baseRefName.slice(0, 200) : null,
  isCrossRepository: typeof pr.isCrossRepository === 'boolean' ? pr.isCrossRepository : null,
  mergeable: pr.mergeable === 'MERGEABLE' || pr.mergeable === 'CONFLICTING' || pr.mergeable === 'UNKNOWN' ? pr.mergeable : null,
  mergeStateStatus: typeof pr.mergeStateStatus === 'string' ? pr.mergeStateStatus.slice(0, 40) : null,
  reviewDecision: typeof pr.reviewDecision === 'string' ? pr.reviewDecision.slice(0, 40) : null,
  // The closed list is fetched without checks: null there means "not fetched", never "no checks".
  checks: pr.state === 'OPEN' || pr.statusCheckRollup !== undefined ? evaluatePrChecks(pr.statusCheckRollup) : null,
} : null);

// An unresolved failure older than this is `stale` on the Board.
export const STALE_RUN_AGE_MS = 14 * 24 * 60 * 60 * 1000;

const textOr = (v, fallback) => (typeof v === 'string' && v ? v : fallback);
const normalizeRunKey = (raw) => (isValidRunKey(raw) ? raw : `sha256:${crypto.createHash('sha256').update(raw, 'utf8').digest('hex')}`);
const receiptRunKey = (r, prUrl = '') => normalizeRunKey(`${String(r?.branch || '')}|${String(r?.timestamp || '')}${prUrl ? `|${prUrl}` : ''}`);

function runKeyWithOpenPr(r, openPrUrl) {
  if (r?.board?.kind === 'pr') return normalizeRunKey(`pr|${String((r.board.pr && r.board.pr.url) || r.pr_url || r.branch || '')}`);
  return receiptRunKey(r, openPrUrl || textOr(r?.pr_url, ''));
}

// Server-side dismissal key of a Board card. Built only from the receipt's own PR link or an OPEN PR: a CLOSED / MERGED PR
// attached once GitHub finishes loading never changes the key, while a replacement open PR gets a new one.
export function boardRunKey(r) {
  const pr = r?.board?.pr;
  return runKeyWithOpenPr(r, pr?.state === 'OPEN' ? textOr(pr.url, '') : '');
}

const FULL_COMMIT_RE = /^[0-9a-f]{40}$/i;
// Everything POST /merge accepts. Each method is also the one strategy flag passed to `gh pr merge`.
const MERGE_BODY_KEYS = new Set(['number', 'expectedHeadSha', 'method', 'confirm']);
const MERGE_METHODS = new Set(['merge', 'squash', 'rebase']);

// Which receipt reviewed this live PR, and does that review still cover it? `runs` is newest first, `livePr` a validated
// `gh` record. Pure; the result plugs into evaluateMergeReadiness, and everything unproven comes back as "no match".
// Like classifyBoardRuns, only the branch's newest receipt counts, judged by its Gear 3 mission's shared link, reviewed
// commit and final verdict.
export function findMatchingRunForPr(runs, digestMeta, livePr) {
  const none = { run: null, reviewMatchesPr: false, codeUpdatedSinceRun: false, reviewedCommitSha: null };
  if (!Array.isArray(runs) || typeof livePr?.headRefName !== 'string' || !livePr.headRefName) return none;
  const r = runs.find((x) => typeof x?.branch === 'string' && x.branch === livePr.headRefName);
  if (!r) return none;
  const meta = resolveMissionContexts(runs, { digestMeta }).get(r) ?? null;
  const prUrl = textOr(meta?.linkedPrUrl, textOr(r.pr_url, null));
  let commit = textOr(r.commit_sha, null);
  let verdict = typeof r.verdict === 'string' ? r.verdict : null;
  if (meta) {
    // Missions are ordered by timestamp, the log by write order. When the two name different last commits, which one was
    // reviewed last is unknown: no commit is approved.
    const lastLogged = runs.find((x) => x?.queue_id === meta.queueId && x.verdict !== 'QUEUE_BRIEF_CHANGED' && textOr(x.commit_sha, null) !== null);
    commit = meta.reviewedCommitSha === (lastLogged?.commit_sha ?? null) ? meta.reviewedCommitSha : null;
    // Likewise a failure that is newest in either order blocks.
    if (r.verdict === 'PASS') verdict = typeof meta.tailVerdict === 'string' ? meta.tailVerdict : null;
  }
  const head = typeof livePr.headRefOid === 'string' ? livePr.headRefOid : null;
  const headIsCommit = commit !== null && head !== null && FULL_COMMIT_RE.test(commit) && head.toLowerCase() === commit.toLowerCase();
  return {
    run: { ...r, verdict, pr_url: prUrl, commit_sha: commit },
    // A recorded PR link is decisive: sharing a commit never makes the review count for another PR.
    reviewMatchesPr: prUrl !== null ? samePrUrl(livePr.url, prUrl) : headIsCommit,
    codeUpdatedSinceRun: verdict === 'PASS' && commit !== null && head !== null && !headIsCommit,
    reviewedCommitSha: commit,
  };
}

// Full-history Board classification on the server (never a 50-run slice). Reconciles, per branch, the newest receipt
// with local Git (branches, merged list, tips, parked stashes) and GitHub (open + merged/closed PRs):
//   activeRuns  — unresolved work, uncapped: non-PASS on a local branch, parked stash, open PR, PASS not yet merged,
//                 plus open GitHub PRs that have no Studio receipt at all;
//   historyRuns — first 50 of: verified merges, branches closed locally, paused, and superseded runs (newest first);
//   boardSummary — { activeCount, needsEyeCount, readyCount, openPrCount, historyCount }.
// Each item carries `board`: { mode, status, closedReason, verifiedMerge, stashed, pr, codeUpdatedSinceRun,
// metadataUpdatedSinceRun }. A PASS never becomes "merged" without proof (isVerifiedMerge). Cards with an open PR also
// carry `mergeReadiness` (evaluateMergeReadiness), which never changes `status`: a "ready" card may still be ineligible.
// `dismissedRuns` ({ runKey: dismissedAtIso }) moves matching active cards to dismissedItems, except parked stashes and
// open PRs, which always stay active. Dismissed keys that hide nothing are listed in orphanDismissedRuns so they can still
// be restored. Without a finite `nowMs` no card is stale. A stale card still counts in needsEyeCount.
// `digestMeta` (the last queue digest) links a Gear 3 mission to its combined PR: its newest brick is judged by the
// mission's shared link, reviewed commit and tail time (resolveMissionContexts).
export function classifyBoardRuns(allRuns, git = {}, github = {}, { dismissedRuns = null, nowMs = null, digestMeta = null } = {}) {
  const runs = Array.isArray(allRuns) ? allRuns : [];
  const missionContexts = resolveMissionContexts(runs, { digestMeta });
  const ghOk = github?.status === 'ok';
  const openPrs = ghOk && Array.isArray(github.openPrs) ? github.openPrs : [];
  const closedPrs = ghOk && Array.isArray(github.closedPrs) ? github.closedPrs : [];
  const seen = new Set();
  const latest = [];
  const history = [];
  const supersededKeys = new Map(); // superseded history item → its branch key (for the red → green annotation below)
  const latestGreen = new Map(); // branch key → the branch's newest run is PASS or a verified merge
  for (const r of runs) {
    const k = typeof r?.branch === 'string' && r.branch ? r.branch : `@${r?.timestamp ?? ''}`;
    if (seen.has(k)) {
      const item = { ...r, board: { mode: 'superseded', status: 'superseded', closedReason: null, verifiedMerge: false, resolved: false, resolvedLabel: null } };
      supersededKeys.set(item, k);
      history.push(item);
    } else {
      seen.add(k);
      latest.push(r);
    }
  }
  const active = [];
  const openPrOf = new Map(); // active receipt card → its open PR
  const representedPrKeys = new Set();
  const prKey = (p) => (Number.isInteger(p?.number) ? `#${p.number}` : (typeof p?.url === 'string' && p.url ? p.url : null));
  for (const r of latest) {
    const branch = typeof r.branch === 'string' ? r.branch : null;
    const meta = missionContexts.get(r) ?? null;
    const missionOpts = missionOptsOf(meta);
    const effectivePrUrl = textOr(meta?.linkedPrUrl, textOr(r.pr_url, null));
    const effectiveCommit = meta ? meta.reviewedCommitSha : textOr(r.commit_sha, null);
    const effectiveTsRaw = meta ? (meta.tailTimestamp ?? '') : r.timestamp;
    const effectiveRunTs = tsMs(effectiveTsRaw);
    // A mission always names its commit (null = none), so the legacy ancestry heuristic never closes it as merged.
    const effectiveRun = meta ? { ...r, pr_url: effectivePrUrl, commit_sha: effectiveCommit, timestamp: effectiveTsRaw } : r;
    // The run's own PR is missing from incomplete lists: no other PR of the branch may stand in for it.
    const incompleteGhHoldsLink = isIncompleteGhHoldingLink(r, effectivePrUrl, github);
    const stashed = Boolean(branch && Array.isArray(git?.stashedBranches) && git.stashedBranches.includes(branch));
    const openPr = branch && !incompleteGhHoldsLink
      ? (openPrs.find((p) => p?.headRefName === branch && samePrUrl(p.url, effectivePrUrl)) ?? newestPrFor(openPrs, branch))
      : null;
    if (openPr) {
      const pk = prKey(openPr);
      if (pk) representedPrKeys.add(pk);
    }
    const lastClosed = branch ? newestPrFor(closedPrs, branch) : null;
    const verifiedMerge = isVerifiedMerge(r, git, github, missionOpts);
    const provingPr = verifiedMerge ? provingMergedPr(r, github, missionOpts) : null;
    latestGreen.set(typeof r?.branch === 'string' && r.branch ? r.branch : `@${r?.timestamp ?? ''}`, r.verdict === 'PASS' || verifiedMerge);
    const tip = branch ? git?.branchShas?.[branch] : null;
    // A PASS covers exactly the commit it reviewed: another commit on the PR's GitHub head is never "ready", whatever the
    // two clocks say (same-second stamps, clock skew, or an unreadable receipt time).
    const passedOtherCommit = Boolean(r.verdict === 'PASS' && effectiveCommit
      && typeof openPr?.headRefOid === 'string' && openPr.headRefOid
      && !openPr.headRefOid.toLowerCase().startsWith(effectiveCommit.toLowerCase()));
    let codeUpdatedSinceRun = passedOtherCommit;
    let metadataUpdatedSinceRun = false;
    if (openPr && effectiveRunTs !== null) {
      const prUpdatedAfterRun = openPr.updatedAt ? (tsMs(openPr.updatedAt) ?? 0) > effectiveRunTs : true;
      const unpushedLocalCommit = r.verdict !== 'PASS' && effectiveCommit && typeof tip?.sha === 'string' && tip.sha
        && tip.sha.toLowerCase().startsWith(effectiveCommit.toLowerCase())
        && typeof openPr.headRefOid === 'string' && !openPr.headRefOid.toLowerCase().startsWith(effectiveCommit.toLowerCase());
      const commitMoved = passedOtherCommit || (r.verdict !== 'PR_ERROR' && prUpdatedAfterRun && !unpushedLocalCommit
        && effectiveCommit && typeof openPr.headRefOid === 'string' && openPr.headRefOid
        && !openPr.headRefOid.toLowerCase().startsWith(effectiveCommit.toLowerCase()));
      // Only REMOTE evidence counts: the PR's GitHub head moved forward after the run, or (receipt without a commit
      // sha) the PR's GitHub head IS the local tip and that tip was committed after the run. An unpushed local commit
      // or a failed push (PR_ERROR) never makes an unchanged PR look "updated".
      const pushedNewerTip = r.verdict !== 'PR_ERROR' && !effectiveCommit && typeof tip?.sha === 'string' && tip.sha
        && typeof openPr.headRefOid === 'string' && openPr.headRefOid.toLowerCase() === tip.sha.toLowerCase()
        && (tip.committedAtMs ?? 0) > effectiveRunTs + 2000;
      codeUpdatedSinceRun = Boolean(commitMoved || pushedNewerTip);
      metadataUpdatedSinceRun = !codeUpdatedSinceRun && (tsMs(openPr.updatedAt) ?? 0) > effectiveRunTs;
    }
    // Review evidence binds to a PR only when the receipt links that PR or created its head commit: a replacement PR on a
    // re-used branch never inherits an older PASS (nor its link).
    const reviewMatchesPr = prMatchesRun(openPr, effectiveRun);
    const closedMatches = !incompleteGhHoldsLink && prMatchesRun(lastClosed, effectiveRun);
    // A verified card names only the PR that proves its merge (none when proven locally), never a newer PR that happens to
    // share the commit. A failed run outside a mission keeps its matching closed PR: its label names the proving one.
    const bindsProvingPr = verifiedMerge && (meta !== null || !isFailureVerdict(r));
    const closedPr = bindsProvingPr ? provingPr : closedMatches ? lastClosed : null;
    const board = {
      mode: 'active', status: null, closedReason: null, verifiedMerge, stashed, pr: prView(openPr ?? closedPr),
      reviewMatchesPr, codeUpdatedSinceRun, metadataUpdatedSinceRun,
    };
    if (PAUSED_VERDICTS.has(r.verdict) && !stashed && !openPr) {
      history.push({ ...r, board: { ...board, mode: 'archived', status: 'paused', resolved: false, resolvedLabel: null } });
      continue;
    }
    // Closed on GitHub without merging — only THIS receipt's own PR (same link or head commit), closed after this PASS.
    // A failure is never "resolved" by a closed PR, and an unrelated PR's metadata edit never closes anything.
    const closedUnmerged = r.verdict === 'PASS' && closedMatches && lastClosed.state === 'CLOSED' && !openPr && !stashed && (tsMs(lastClosed.updatedAt) ?? 0) > (effectiveRunTs ?? Infinity);
    const isCurrent = branch && (branch === git?.branch || branch === git?.baseBranch);
    if (!stashed && !openPr && !isCurrent && verifiedMerge) {
      // Red → green: a failed run whose branch was later merged with proof. The PR number comes ONLY from the MERGED PR
      // that proves the merge — never from board.pr (which may be a newer, unrelated closed PR).
      const resolved = isFailureVerdict(r);
      const mergedPrNum = resolved ? provingPr?.number : null;
      const resolvedLabel = resolved ? (Number.isInteger(mergedPrNum) ? `Resolved · PR #${mergedPrNum}` : 'Resolved') : null;
      history.push({ ...r, board: { ...board, mode: 'closed', status: 'merged', closedReason: 'merged', resolved, resolvedLabel } });
      continue;
    }
    // The run's own PR was merged after the review, but with another commit: closed, and never counted as verified.
    const unverifiedMergedPr = ghOk && !stashed && !openPr && !isCurrent
      ? newestMatching(closedPrs, (p) => isUnverifiedMergedPr(p, effectiveRun, git, {
        nextRunTs: missionOpts.nextRunTs, openPrs, linkedPrUrl: samePrUrl(p?.url, effectivePrUrl) ? p.url : effectivePrUrl, reviewedCommitSha: effectiveCommit,
      }))
      : null;
    if (unverifiedMergedPr) {
      history.push({
        ...r,
        board: {
          ...board, mode: 'closed', status: 'merged_unverified', closedReason: 'merged', verifiedMerge: false, mergedAfterReview: true,
          pr: prView(unverifiedMergedPr), resolved: false, resolvedLabel: null,
        },
      });
      continue;
    }
    if (!openPr && closedUnmerged && !isCurrent) {
      history.push({ ...r, board: { ...board, mode: 'closed', status: 'pr_closed', closedReason: 'pr_closed', resolved: false, resolvedLabel: null } });
      continue;
    }
    const localReason = openPr || incompleteGhHoldsLink ? null : branchClosedReason(effectiveRun, git);
    if (localReason) {
      // A preflight brief-hash rejection never built anything or created a branch: its absent branch proves nothing.
      const resolved = isFailureVerdict(r) && r.verdict !== 'QUEUE_BRIEF_CHANGED';
      history.push({ ...r, board: { ...board, mode: 'closed', status: localReason, closedReason: localReason, resolved, resolvedLabel: resolved ? 'Resolved' : null } });
      continue;
    }
    let status;
    if (stashed) status = 'parked';
    else if (r.verdict !== 'PASS') status = 'needs_eye';
    else if (openPr) status = openPr.isDraft ? 'pr_draft' : !reviewMatchesPr ? 'pr_unreviewed' : codeUpdatedSinceRun ? 'changes_since_review' : 'ready';
    else if (effectivePrUrl) status = !ghOk || incompleteGhHoldsLink ? 'pr_unverified' : 'pr_not_open';
    else status = 'passed_local';
    const card = { ...r, board: { ...board, status } };
    if (openPr) {
      card.board.mergeReadiness = evaluateMergeReadiness(openPr, { git, run: r, reviewMatchesPr, codeUpdatedSinceRun, reviewedCommitSha: effectiveCommit });
      openPrOf.set(card, openPr);
    }
    active.push(card);
  }
  // Red → green for older superseded failures: resolved only when the branch's newest run is a PASS or a verified merge.
  for (const [item, k] of supersededKeys) {
    // A preflight brief-hash rejection never built or branched anything, so a later green never "resolves" it.
    if (isFailureVerdict(item) && item.verdict !== 'QUEUE_BRIEF_CHANGED' && latestGreen.get(k) === true) {
      item.board.resolved = true;
      item.board.resolvedLabel = 'Resolved';
    }
  }
  // Open PRs not already represented on a receipt card are live work too (including a 2nd open PR on the same head
  // branch, and preserving parked-stash protection when the PR's branch also has a parked queue stash).
  for (const pr of openPrs) {
    if (typeof pr?.headRefName !== 'string' || !pr.headRefName) continue;
    const pk = prKey(pr);
    if (pk && representedPrKeys.has(pk)) continue;
    if (pk) representedPrKeys.add(pk);
    const prStashed = Boolean(Array.isArray(git?.stashedBranches) && git.stashedBranches.includes(pr.headRefName));
    active.push({
      branch: pr.headRefName, verdict: null, timestamp: pr.updatedAt ?? null, title: typeof pr.title === 'string' ? pr.title.slice(0, 200) : null,
      pr_url: prView(pr).url,
      board: { mode: 'active', status: prStashed ? 'parked' : pr.isDraft ? 'pr_draft' : 'pr_open', kind: 'pr', closedReason: null, verifiedMerge: false, stashed: prStashed, pr: prView(pr), reviewMatchesPr: false, codeUpdatedSinceRun: false, metadataUpdatedSinceRun: false, mergeReadiness: evaluateMergeReadiness(pr, { git, run: null }) },
    });
  }
  // A parked queue stash whose receipt is missing / unreadable is still unresolved work: it never disappears.
  for (const b of Array.isArray(git?.stashedBranches) ? git.stashedBranches : []) {
    if (typeof b !== 'string' || !b || seen.has(b) || active.some((a) => a.branch === b)) continue;
    active.push({
      branch: b, verdict: null, timestamp: null, title: null, pr_url: null,
      board: { mode: 'active', status: 'parked', kind: 'stash', closedReason: null, verifiedMerge: false, stashed: true, pr: null, reviewMatchesPr: false, codeUpdatedSinceRun: false, metadataUpdatedSinceRun: false },
    });
  }
  const byTime = (a, b) => (tsMs(b.timestamp) ?? 0) - (tsMs(a.timestamp) ?? 0);
  active.sort(byTime);
  history.sort(byTime);
  const dismissedMap = Object.create(null);
  if (dismissedRuns && typeof dismissedRuns === 'object' && !Array.isArray(dismissedRuns)) {
    for (const [k, v] of Object.entries(dismissedRuns)) if (isValidRunKey(k) && isStrictIsoTimestamp(v)) dismissedMap[k] = v;
  }
  const validNow = typeof nowMs === 'number' && Number.isFinite(nowMs);
  const remainingActive = [];
  const dismissedItems = [];
  const matchedDismissed = new Set();
  const protectedByKey = new Map();
  const historyByKey = new Map();
  const index = (map, key, item) => {
    if (!map.has(key)) map.set(key, item); // both lists are newest first: the newest card wins
  };
  for (const r of active) {
    const openPr = openPrOf.get(r) ?? null;
    const hasOpenPr = Boolean(openPr) || r.board.kind === 'pr';
    const runTs = tsMs(r.timestamp);
    // GitHub's list decides that a PR is open, even if the entry itself carries no `state`.
    const runKey = openPr ? runKeyWithOpenPr(r, prView(openPr).url || '') : boardRunKey(r);
    const stale = Boolean(validNow && r.board.status === 'needs_eye' && !hasOpenPr && !r.board.stashed
      && !(r.board.pr && r.board.codeUpdatedSinceRun) && runTs !== null && nowMs - runTs > STALE_RUN_AGE_MS);
    const isProtected = Boolean(r.board.stashed || r.board.status === 'parked' || r.board.kind === 'stash' || hasOpenPr || r.board.pr?.state === 'OPEN');
    if (!isProtected && Object.hasOwn(dismissedMap, runKey)) {
      matchedDismissed.add(runKey);
      dismissedItems.push({
        ...r,
        board: {
          ...r.board, mode: 'dismissed', status: 'dismissed', originalStatus: r.board.status, runKey, stale, dismissed: true, dismissedAt: dismissedMap[runKey], dismissable: true,
        },
      });
      continue;
    }
    remainingActive.push({ ...r, board: { ...r.board, runKey, stale, dismissed: false, dismissedAt: null, dismissable: !isProtected } });
    if (isProtected) {
      // Also under the keys this card had before it gained the open PR or stash.
      index(protectedByKey, runKey, r);
      index(protectedByKey, receiptRunKey(r), r);
      if (textOr(r.pr_url, '')) index(protectedByKey, receiptRunKey(r, r.pr_url), r);
    }
  }
  const orphanKeys = Object.keys(dismissedMap).filter((k) => !matchedDismissed.has(k));
  if (orphanKeys.length) {
    for (const h of history) { // the full history, not the MAX_HISTORY slice
      index(historyByKey, boardRunKey(h), h);
      index(historyByKey, receiptRunKey(h), h);
      if (h.board?.pr?.url) index(historyByKey, receiptRunKey(h, h.board.pr.url), h);
    }
  }
  const orphanDismissedRuns = orphanKeys.map((key) => {
    const item = protectedByKey.get(key) ?? historyByKey.get(key) ?? null;
    const reason = protectedByKey.has(key) ? 'protected_active' : item ? 'closed_or_superseded' : 'unmatched';
    return { key, dismissedAt: dismissedMap[key], reason, branch: item?.branch ?? null, title: item?.title ?? null, timestamp: item?.timestamp ?? null };
  });
  dismissedItems.sort((x, y) => tsMs(y.board.dismissedAt) - tsMs(x.board.dismissedAt) || byTime(x, y));
  orphanDismissedRuns.sort((x, y) => tsMs(y.dismissedAt) - tsMs(x.dismissedAt) || (x.key < y.key ? -1 : 1));
  const boardSummary = {
    activeCount: remainingActive.length,
    // An open PR whose code moved after the failed run (a fix pushed since) is shown calm ("Updated Since Last Run"),
    // so it is not counted as needing the founder's eye — the rail and the Board always agree.
    needsEyeCount: remainingActive.filter((r) => r.board.status === 'parked' || (r.board.status === 'needs_eye' && !(r.board.pr && r.board.codeUpdatedSinceRun) && !r.board.stale)).length,
    readyCount: remainingActive.filter((r) => r.board.status === 'ready').length,
    openPrCount: openPrs.filter((p) => typeof p?.headRefName === 'string' && p.headRefName).length,
    historyCount: history.length,
  };
  return {
    activeRuns: remainingActive,
    historyRuns: history.slice(0, MAX_HISTORY),
    boardSummary,
    staleNeedsEyeCount: remainingActive.filter((r) => r.board.stale).length,
    dismissedCount: dismissedItems.length,
    dismissedItems,
    orphanDismissedRuns,
  };
}

// Compact, dismissal-ready summary of each active board card (keyed identically to Studio UI's runKey).
// Sent on GET /api/projects so background rail polls preserve local browser dismissals across unrelated PR edits
// without hiding newly added or superseding runs — and without overwriting fresh running-job state.
// `key` is the browser's own identity; `runKey` is the one the server-side dismiss / restore routes take.
export function activeCardsOf(board) {
  return (board?.activeRuns || []).map((r) => ({
    key: r.board?.kind === 'pr'
      ? `pr|${String((r.board?.pr && r.board.pr.url) || r.pr_url || r.branch || '')}`
      : `${String(r.branch || '')}|${String(r.timestamp || '')}`,
    needsEye: Boolean(r.board && (r.board.status === 'parked' || (r.board.status === 'needs_eye' && !(r.board.pr && r.board.codeUpdatedSinceRun) && !r.board.stale))),
    ready: Boolean(r.board && r.board.status === 'ready'),
    openPrKey: r.board?.pr && r.board.pr.state === 'OPEN' ? String(r.board.pr.url || r.pr_url || r.branch || '') : '',
    runKey: r.board?.runKey ?? boardRunKey(r),
    stale: Boolean(r.board?.stale),
    dismissable: r.board?.dismissable !== false,
  }));
}

function readRuns(root) {
  let logFile;
  try {
    ({ logFile } = validateHandoffPaths(root));
  } catch {
    return [];
  }
  if (!lstatOrNull(logFile)) return [];
  let text;
  let fd;
  try {
    fd = fs.openSync(logFile, fs.constants.O_RDONLY | O_NOFOLLOW);
    text = fs.readFileSync(fd, 'utf8');
  } catch {
    return [];
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  const runs = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r && typeof r === 'object' && !Array.isArray(r)) runs.push(r);
    } catch {
      // malformed line: skipped
    }
  }
  return runs.reverse(); // newest first
}

// Real (non-symlink) directory strictly inside root, or null.
function safeSubdir(root, rel) {
  const full = path.join(root, rel);
  const st = lstatOrNull(full);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) return null;
  let real;
  try {
    real = fs.realpathSync(full);
  } catch {
    return null; // vanished between lstat and realpath
  }
  return real.startsWith(root + path.sep) ? full : null;
}

// ── Live Engine ──
export const MAX_LIVE_STATE_BYTES = 128 * 1024;
export const LIVE_STALE_MS = 65 * 60 * 1000;
export const LIVE_POLL_MS = 1000;
export const LIVE_PING_MS = 15000;

// <root>/.handoff/live-state.json → normalized schema-1 object, or null when absent / unsafe / damaged. Fail-closed:
// a symlinked .handoff/ or file, a non-regular file, > 128 KB, invalid UTF-8, or invalid JSON all read as null.
// An `active` pulse not updated for 65 minutes is reported inactive (stale: true) — a killed run never looks live forever.
export function readLiveState(root, now = Date.now()) {
  let fd;
  try {
    const dStat = lstatOrNull(path.join(root, '.handoff'));
    if (!dStat || dStat.isSymbolicLink() || !dStat.isDirectory()) return null;
    const file = path.join(root, LIVE_STATE_REL);
    const lst = lstatOrNull(file);
    if (!lst || lst.isSymbolicLink() || !lst.isFile() || lst.size > MAX_LIVE_STATE_BYTES) return null;
    fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > MAX_LIVE_STATE_BYTES) return null;
    const buf = Buffer.alloc(st.size + 1);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    if (n > MAX_LIVE_STATE_BYTES) return null;
    const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, n)));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.schema !== 1) return null;
    const out = normalizeLiveState(raw);
    const at = Date.parse(out.updated_at ?? '');
    if (out.active && (!Number.isFinite(at) || now - at > LIVE_STALE_MS)) return { ...out, active: false, stale: true };
    return { ...out, stale: false };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close errors: the read already succeeded or is failing closed
      }
    }
  }
}

// ── Local-change ping ──
const HANDOFF_PROBES = ['runs.jsonl', 'builder.md', 'plan-review.md', 'cycles.json', 'queue-last.md'];
const GIT_PROBES = ['HEAD', 'packed-refs'];

function lstatBig(p) {
  try {
    return fs.lstatSync(p, { bigint: true });
  } catch {
    return null; // absent, or not inspectable
  }
}
const sameBigId = (st, id) => st !== null && st.dev === id.dev && st.ino === id.ino;
const isRealDir = (st) => st !== null && !st.isSymbolicLink() && st.isDirectory();
function fileStamp(st) {
  if (st === null) return '0';
  if (st.isSymbolicLink()) return 'L';
  if (st.isFile()) return `F:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`;
  return st.isDirectory() ? 'D' : 'O'; // never a directory inode / mtime
}

// SHA-256 over the lstat metadata of 9 fixed paths: two root docs, five .handoff/ files, two .git/ files. O(1): no
// watcher, directory listing, file open, Git ref parsing, or subprocess. Never throws, never follows a symlinked parent.
// live-state.json and .handoff/ itself are deliberately left out, so a live pulse (even one that creates .handoff/)
// never reads as a local change. root and each parent are re-checked by dev/ino around every child probe; a detected swap
// discards the whole probe (PIN_ERR). That is best-effort pathname detection: Node.js has no fstatat to pin a directory fd.
export function localChangeFingerprint(root) {
  const digest = (parts) => crypto.createHash('sha256').update(parts.map((p) => `${p}\0`).join('')).digest('hex');
  const pinErr = () => digest(['PIN_ERR']);
  try {
    if (typeof root !== 'string' || !root || root.includes('\0')) return pinErr();
    const rootId = lstatBig(root);
    if (!isRealDir(rootId)) return pinErr();
    const isPinnedDir = (dirPath, id) => {
      const st = lstatBig(dirPath);
      return isRealDir(st) && sameBigId(st, id);
    };
    // lstat('link/') follows the link, so the path is checked again without its trailing slashes.
    if (!isPinnedDir(root.replace(/(?:\/\.?)+$/, '') || '/', rootId)) return pinErr();
    const realRoot = fs.realpathSync(root);
    const rootPinned = () => isPinnedDir(realRoot, rootId);
    if (!rootPinned()) return pinErr();

    const probeFiles = (parentDir, parentId, relNames) => {
      const pinned = () => rootPinned() && isPinnedDir(parentDir, parentId);
      const stamps = [];
      for (const name of relNames) {
        if (!pinned()) return null;
        const st = lstatBig(path.join(parentDir, name));
        if (!pinned()) return null;
        stamps.push(fileStamp(st));
      }
      return stamps;
    };
    // The stamps of one fixed subdirectory's files, or null when a pin was lost.
    const probeSubdir = (name, label, relNames, allowPointerFile) => {
      const dir = path.join(realRoot, name);
      if (!rootPinned()) return null;
      const st = lstatBig(dir);
      if (!rootPinned()) return null;
      if (!st) return relNames.map(() => '0'); // same as an empty directory
      if (st.isSymbolicLink()) return [`${label}_LINK`];
      if (allowPointerFile && st.isFile()) {
        // A worktree's .git pointer file: only its own metadata counts, the path inside it is never followed.
        return rootPinned() && sameBigId(lstatBig(dir), st) ? [`${label}_FILE`, fileStamp(st)] : null;
      }
      if (isRealDir(st) && fs.realpathSync(dir) === dir && rootPinned()) return probeFiles(dir, st, relNames);
      return [`${label}_OTHER`];
    };

    const docs = probeFiles(realRoot, rootId, ['STATUS.md', 'TASKS.md']);
    if (!docs) return pinErr();
    const handoff = probeSubdir('.handoff', 'HANDOFF', HANDOFF_PROBES, false);
    if (!handoff) return pinErr();
    const git = probeSubdir('.git', 'GIT', GIT_PROBES, true);
    if (!git) return pinErr();
    return digest([...docs, ...handoff, ...git]);
  } catch {
    return digest(['ERR']);
  }
}

export const MAX_LOGO_BYTES = 64 * 1024;

// Raw bytes of <root>/assets/logo.svg, or null. Fail-closed at every step: `assets/` must be a real (non-symlink)
// directory directly inside the real root; logo.svg must be a regular, single-link (no hard link), <= 64 KiB file,
// opened O_NOFOLLOW | O_NONBLOCK (a FIFO can never block the server). After open, both `assets/` and logo.svg are
// re-lstat'ed and must still be the exact dev/ino that was checked / opened, and the opened fd must match the pre-open
// lstat's dev/ino (a swap race at any point returns null, never bytes).
export function safeRepoLogo(root) {
  if (typeof root !== 'string' || !root) return null;
  let fd;
  try {
    const realRoot = fs.realpathSync(root);
    const assets = path.join(realRoot, 'assets');
    const dirSt = fs.lstatSync(assets);
    if (dirSt.isSymbolicLink() || !dirSt.isDirectory()) return null;
    if (fs.realpathSync(assets) !== assets) return null;
    const logo = path.join(assets, 'logo.svg');
    const pre = fs.lstatSync(logo);
    if (pre.isSymbolicLink() || !pre.isFile() || pre.size > MAX_LOGO_BYTES) return null;
    fd = fs.openSync(logo, fs.constants.O_RDONLY | O_NOFOLLOW | (fs.constants.O_NONBLOCK ?? 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > MAX_LOGO_BYTES) return null;
    // The opened file must be the exact file that passed the pre-open lstat (a swap between check and open → null).
    if (st.dev !== pre.dev || st.ino !== pre.ino) return null;
    const dirNow = fs.lstatSync(assets);
    if (dirNow.isSymbolicLink() || !dirNow.isDirectory() || dirNow.dev !== dirSt.dev || dirNow.ino !== dirSt.ino) return null;
    const fileNow = fs.lstatSync(logo);
    if (fileNow.isSymbolicLink() || !fileNow.isFile() || fileNow.dev !== st.dev || fileNow.ino !== st.ino) return null;
    // Bounded read (never readFileSync): a file that grows after fstat still cannot exceed the cap.
    const out = Buffer.alloc(MAX_LOGO_BYTES + 1);
    let len = 0;
    while (len < out.length) {
      const n = fs.readSync(fd, out, len, out.length - len, null);
      if (!n) break;
      len += n;
    }
    const buf = out.subarray(0, len);
    return buf.length <= MAX_LOGO_BYTES ? Buffer.from(buf) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed / invalid: nothing to release
      }
    }
  }
}

// ── Built UI assets (studio-ui/ → lib/studio-assets/) ──
const STUDIO_ASSETS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'studio-assets');
export const MAX_ASSET_BYTES = 2 * 1024 * 1024;
// For the page returned by renderStudioAppHtml(): local files only, no inline script or style.
export const STUDIO_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
// The only file names /assets/ ever serves. Null prototype: `constructor` and friends are never a match.
export const STUDIO_ASSET_MAP = Object.freeze(Object.assign(Object.create(null), {
  'app.js': Object.freeze({ contentType: 'text/javascript; charset=utf-8' }),
  'vendor.js': Object.freeze({ contentType: 'text/javascript; charset=utf-8' }),
  'theme-init.js': Object.freeze({ contentType: 'text/javascript; charset=utf-8' }),
  'app.css': Object.freeze({ contentType: 'text/css; charset=utf-8' }),
  'favicon.svg': Object.freeze({ contentType: 'image/svg+xml; charset=utf-8', sandbox: true }),
}));

export function renderStudioAppHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mission Studio</title>
<link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
<script src="/assets/theme-init.js"></script>
<link rel="stylesheet" href="/assets/app.css">
</head>
<body>
<div id="app"></div>
<script type="module" src="/assets/app.js"></script>
</body>
</html>
`;
}

// Raw bytes of one allowlisted asset, or null. Same fail-closed sequence as safeRepoLogo: real directory, regular
// single-link file, O_NOFOLLOW | O_NONBLOCK open, dev/ino re-checked after open, bounded read.
function readStudioAsset(assetsDir, name) {
  if (!Object.prototype.hasOwnProperty.call(STUDIO_ASSET_MAP, name)) return null;
  let fd;
  try {
    const dirSt = fs.lstatSync(assetsDir);
    if (dirSt.isSymbolicLink() || !dirSt.isDirectory() || fs.realpathSync(assetsDir) !== path.resolve(assetsDir)) return null;
    const filePath = path.join(assetsDir, name);
    const pre = fs.lstatSync(filePath);
    if (pre.isSymbolicLink() || !pre.isFile() || pre.nlink !== 1 || pre.size > MAX_ASSET_BYTES) return null;
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | O_NOFOLLOW | (fs.constants.O_NONBLOCK ?? 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > MAX_ASSET_BYTES || st.dev !== pre.dev || st.ino !== pre.ino) return null;
    const dirNow = fs.lstatSync(assetsDir);
    if (dirNow.isSymbolicLink() || !dirNow.isDirectory() || dirNow.dev !== dirSt.dev || dirNow.ino !== dirSt.ino) return null;
    const fileNow = fs.lstatSync(filePath);
    if (fileNow.isSymbolicLink() || !fileNow.isFile() || fileNow.dev !== st.dev || fileNow.ino !== st.ino) return null;
    // One byte beyond the cap, so a file that grows after fstat is still refused.
    const out = Buffer.alloc(MAX_ASSET_BYTES + 1);
    let len = 0;
    while (len < out.length) {
      const n = fs.readSync(fd, out, len, out.length - len, null);
      if (!n) break;
      len += n;
    }
    return len <= MAX_ASSET_BYTES ? out.subarray(0, len) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed / invalid: nothing to release
      }
    }
  }
}

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const mdFiles = (dir) =>
  fs
    .readdirSync(dir)
    .filter((n) => n.toLowerCase().endsWith('.md') && !n.startsWith('.') && !isSecretPath(n))
    .filter((n) => {
      const st = lstatOrNull(path.join(dir, n));
      return st && !st.isSymbolicLink() && st.isFile();
    })
    .sort(byCodeUnit);

// Briefs up to this size are read in FULL for launch fingerprints and model resolution (the runners themselves have no
// cap). Anything larger is reported as unverifiable and Studio will not launch it.
const BRIEF_VERIFY_MAX = 2 * 1024 * 1024;
const QUEUE_PREVIEW_MAX = BRIEF_VERIFY_MAX;
export const QUEUE_DEFAULT_MAX_ITEMS = 5; // lib/queue.mjs default --max-items

// queue-last.md header facts (never the counts' stale prose): { finishedAt, queueId, mode, remainingUnqueued } or null.
export function parseDigestMeta(text) {
  if (typeof text !== 'string' || !text) return null;
  const val = (label) => text.split('\n').find((l) => l.startsWith(`- **${label}:**`))?.slice(`- **${label}:**`.length).trim() ?? null;
  const finished = val('Finished');
  const counts = val('Counts') ?? '';
  const mode = val('Mode');
  const m = /remaining unqueued (\d+)/.exec(counts);
  return {
    finishedAt: finished && Number.isFinite(Date.parse(finished)) ? finished : null,
    queueId: val('Queue ID')?.replace(/`/g, '').slice(0, 120) || null,
    mode: mode ? (mode.startsWith('linked mission') ? 'mission' : mode.slice(0, 60)) : 'queue',
    remainingUnqueued: m ? Number(m[1]) : 0,
  };
}

// Queue inventory with the SAME eligibility rules as `project000 queue` (lib/queue.mjs): dotfiles are skipped; a symlinked,
// non-regular, or secret-named *.md makes the real queue refuse to start, and an unparseable brief fails its preflight —
// each is reported in `warnings` (never silently omitted). `pending[i].eligible` is false for anything the runner refuses;
// `brief` (parsed frontmatter) feeds crewByGear for the selected batch only.
function readQueue(root) {
  const empty = { pending: [], doneCount: 0, failedCount: 0, lastDigest: null, lastDigestMeta: null, warnings: [], maxItems: QUEUE_DEFAULT_MAX_ITEMS };
  try {
    validateHandoffPaths(root);
  } catch {
    return empty;
  }
  if (!safeSubdir(root, '.handoff')) return empty;
  const lastDigest = readTextSafe(root, path.join('.handoff', 'queue-last.md'));
  const out = { ...empty, warnings: [], lastDigest, lastDigestMeta: parseDigestMeta(lastDigest) };
  const qDir = safeSubdir(root, path.join('.handoff', 'queue'));
  if (!qDir) return out;
  let names = [];
  try {
    names = fs.readdirSync(qDir).filter((n) => n.toLowerCase().endsWith('.md')).sort(byCodeUnit);
  } catch {
    out.warnings.push('the queue folder could not be read');
    return out;
  }
  for (const file of names) {
    if (file.startsWith('.')) continue; // hidden: the queue runner skips it too
    const full = path.join(qDir, file);
    const st = lstatOrNull(full);
    if (!st) continue;
    if (isSecretPath(full)) {
      out.warnings.push(`${file}: protected secret-style name — the queue will refuse to start`);
      continue;
    }
    if (st.isSymbolicLink()) {
      out.warnings.push(`${file}: symlinked brief — the queue will refuse to start`);
      continue;
    }
    if (!st.isFile()) {
      out.warnings.push(`${file}: not a regular file — the queue will refuse to start`);
      continue;
    }
    if (st.size > QUEUE_PREVIEW_MAX) {
      out.warnings.push(`${file}: larger than 2 MB — Studio cannot verify its models, so it will not launch this batch (run the queue from the terminal)`);
      out.pending.push({ file, title: file, branch: null, eligible: true, previewed: false });
      continue;
    }
    const text = readTextSafe(root, path.join('.handoff', 'queue', file), QUEUE_PREVIEW_MAX);
    if (text === null) {
      out.warnings.push(`${file}: could not be read safely`);
      continue;
    }
    try {
      const b = parseQueueBrief(text, file);
      out.pending.push({ file, title: b.title, branch: b.branch, eligible: true, previewed: true, modelBuild: b.modelBuild ?? null, modelReview: b.modelReview ?? null });
    } catch (err) {
      out.warnings.push(`${file}: ${String(err.message).replace(/^.*?:\s*/, '').slice(0, 160)} — the queue preflight will fail`);
      out.pending.push({ file, title: file, branch: null, eligible: false, previewed: true });
    }
  }
  for (const [sub, key] of [['done', 'doneCount'], ['failed', 'failedCount']]) {
    const d = safeSubdir(root, path.join('.handoff', 'queue', sub));
    if (d) out[key] = mdFiles(d).length;
  }
  return out;
}

function projectName(root) {
  for (const f of ['STATUS.md', 'README.md']) {
    const m = readTextSafe(root, f)?.match(/^#\s+(.+?)\s*$/m);
    if (m) return m[1].replace(/\s*[—–-]\s*(Current Status|Status)\s*$/i, '').trim() || path.basename(root);
  }
  return path.basename(root);
}

function coffeeBrief(statusMd) {
  if (!statusMd) return null;
  const sec = statusMd.match(/^##\s+2-Sentence Coffee Brief\s*\n([\s\S]*?)(?=^#{1,6}\s|$(?![\s\S]))/im);
  if (sec?.[1].trim()) return sec[1].trim();
  const para = statusMd.split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !p.startsWith('#'));
  return para || null;
}

const MAX_SCOPE_FENCE_ITEMS = 12;
const MAX_SCOPE_FENCE_TEXT = 500;
const MAX_SCOPE_FENCE_LABEL = 80;

function clipScopeText(raw, max) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  // clipAtBoundary returns '' for one giant token (e.g. a long URL): hard-cut it rather than lose the entry.
  return clipAtBoundary(s, max) || s.slice(0, max - 1) + '…';
}

// STATUS.md Scope Fence → [{ label: string | null, text }] or null. Only what the file says: never fabricated defaults.
// The "## Scope Fence" section wins, even when empty; the one-line "**Scope Fence:** …" form counts only without it.
export function parseScopeFence(statusMd) {
  if (!statusMd) return null;
  if (!/^##[ \t]+Scope Fence[ \t]*$/im.test(statusMd)) {
    // Same line only: horizontal whitespace must follow the delimiter, so an empty label never captures ":" or the next line.
    const line = statusMd.match(/^[ \t]*(?:[-*][ \t]+)?\*\*Scope Fence(?::\*\*|\*\*:?)[ \t]+([^\r\n]+)$/im);
    const text = clipScopeText(line?.[1], MAX_SCOPE_FENCE_TEXT);
    return text ? [{ label: null, text }] : null;
  }
  const sec = statusMd.match(/^##[ \t]+Scope Fence[ \t]*\r?\n([\s\S]*?)(?=^#{1,6}[ \t]|$(?![\s\S]))/im);
  const items = [];
  for (const raw of (sec?.[1] ?? '').split(/\r?\n/)) {
    if (items.length >= MAX_SCOPE_FENCE_ITEMS) break;
    if (/^---+$/.test(raw.trim())) continue;
    const line = raw.replace(/^\s*[-*•]\s+/, '').trim();
    const labelled = line.match(/^\*\*([^*]+?)\*\*[ \t]*:?[ \t]*(.*)$/)
      ?? (/^https?:\/\//i.test(line) ? null : line.match(/^([A-Za-z][A-Za-z0-9 /()_-]{0,40}):[ \t]+(.+)$/));
    const text = clipScopeText(labelled ? labelled[2] : line, MAX_SCOPE_FENCE_TEXT);
    if (!text) continue;
    const label = labelled ? clipScopeText(labelled[1].trim().replace(/:+$/, ''), MAX_SCOPE_FENCE_LABEL) : '';
    items.push({ label: label || null, text });
  }
  return items.length > 0 ? items : null;
}

// True iff <root>/.handoff/builder.md is a real, non-symlink regular file inside root.
function hasBuilderBrief(root) {
  try {
    validateHandoffPaths(root);
  } catch {
    return false;
  }
  if (!safeSubdir(root, '.handoff')) return false;
  const st = lstatOrNull(path.join(root, '.handoff', 'builder.md'));
  return Boolean(st && !st.isSymbolicLink() && st.isFile());
}

const sha256Hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Gear 1 brief facts for the launcher: { exists, branch, title, sha256 }. The hash covers the exact raw bytes (the same
// digest `project000 run` / `plan-review` compute), so the plan-review badge can prove the card matches THIS brief.
// A brief Studio cannot fully read (over BRIEF_VERIFY_MAX, or unreadable) is `unverifiable: true` with sha256 null: its
// models and fingerprint are unknown, so Studio refuses to launch it (the terminal still can) rather than launch unbound.
function readBuilderBriefInfo(root) {
  const none = { exists: false, branch: null, title: null, sha256: null, modelBuild: null, modelReview: null, mtimeMs: null, unverifiable: false };
  if (!hasBuilderBrief(root)) return none;
  const full = path.join(root, '.handoff', 'builder.md');
  if (isSecretPath(full)) return none;
  const unread = { ...none, exists: true, unverifiable: true };
  let fd;
  try {
    fd = fs.openSync(full, fs.constants.O_RDONLY | O_NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > BRIEF_VERIFY_MAX) return unread;
    const buf = fs.readFileSync(fd);
    let branch = null;
    let title = null;
    let modelBuild = null;
    let modelReview = null;
    try {
      const { meta, body } = parseBriefFrontmatter(buf.toString('utf8'), 'builder.md');
      branch = meta.branch;
      title = meta.title ?? body.match(/^#\s+(.+?)\s*$/m)?.[1] ?? null;
      modelBuild = typeof meta.modelBuild === 'string' && meta.modelBuild.trim() ? meta.modelBuild.trim().slice(0, 120) : null;
      modelReview = typeof meta.modelReview === 'string' && meta.modelReview.trim() ? meta.modelReview.trim().slice(0, 120) : null;
    } catch {
      // malformed frontmatter: the run itself reports it; the hash is still valid
    }
    if (buf.length !== st.size) return unread; // changing while read: fingerprint unknown
    return { exists: true, branch, title: title ? title.slice(0, 160) : null, sha256: sha256Hex(buf), modelBuild, modelReview, mtimeMs: st.mtimeMs, unverifiable: false };
  } catch {
    return unread;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

const RUBRIC_HEADING = '## Acceptance Rubric (Fail-Closed)';
const RUBRIC_MAX_ITEMS = 8;

// Saved 15-Second Plan Check Card (.handoff/plan-review.md) → summary, or null when absent/unsafe. Mirrors the runner's
// loadMatchingAcceptanceRubric: only the card ABOVE `## Full Codex Review` counts, and metadata only above the first `## `.
function readPlanReviewSummary(root, briefInfo) {
  try {
    validateHandoffPaths(root);
  } catch {
    return null;
  }
  if (!safeSubdir(root, '.handoff')) return null;
  const text = readTextSafe(root, path.join('.handoff', 'plan-review.md'), MAX_BRIEF_FILE);
  if (text === null) return null;
  const lines = text.split(/\r?\n/);
  const transcript = lines.findIndex((l) => l.trim() === '## Full Codex Review');
  const card = transcript === -1 ? lines : lines.slice(0, transcript);
  const firstHeading = card.findIndex((l) => /^##\s/.test(l.trim()));
  const metaHeader = firstHeading === -1 ? card : card.slice(0, firstHeading);
  const metaValue = (label) => {
    const prefix = `- **${label}:**`;
    const line = metaHeader.find((l) => l.startsWith(prefix));
    return line === undefined ? null : line.slice(prefix.length).trim();
  };
  const clip = (v) => (v && v !== '—' ? v.slice(0, 400) : null);
  let criteriaCount = 0;
  const start = card.findIndex((l) => l.trim() === RUBRIC_HEADING);
  if (start !== -1) {
    for (const line of card.slice(start + 1)) {
      if (!line.trim()) {
        if (criteriaCount) break;
        continue;
      }
      const m = line.match(/^\s*[-*]\s+(.+)$/);
      if (!m) break;
      if (!m[1].replace(/\s+/g, ' ').trim()) continue;
      if (++criteriaCount === RUBRIC_MAX_ITEMS) break;
    }
  }
  let blockerCount = 0;
  const bStart = card.findIndex((l) => l.trim() === '## Blockers');
  if (bStart !== -1) {
    for (const line of card.slice(bStart + 1)) {
      if (/^##\s/.test(line.trim())) break;
      if (/^\s*\d+[.)]\s+\S/.test(line)) blockerCount++;
    }
  }
  const verdict = metaValue('Verdict');
  const briefSha256 = metaValue('Brief SHA-256');
  const branch = metaValue('Branch');
  const briefHashMatches = Boolean(briefInfo?.sha256 && briefSha256 && briefSha256.toLowerCase() === briefInfo.sha256.toLowerCase());
  return {
    exists: true,
    verdict: verdict ? verdict.slice(0, 40) : null,
    branch: branch ? branch.slice(0, 250) : null,
    briefSha256: briefSha256 ? briefSha256.slice(0, 64) : null,
    timestamp: metaValue('Timestamp')?.slice(0, 40) ?? null,
    coreIdea: clip(metaValue('Core idea')),
    blindSpots: clip(metaValue('Blind spots')),
    scopeGaps: clip(metaValue('Scope gaps')),
    criteriaCount,
    blockerCount,
    briefHashMatches,
    // The UI additionally requires `branch === effectiveBranch` (the branch the run would really use).
    rubricEligibleBase: Boolean(verdict?.toUpperCase() === 'APPROVE' && criteriaCount > 0 && briefHashMatches),
  };
}

const TASK_ITEM = /^\s*-\s*\[([ xX])\]\s+(.+)$/;

// The section of TASKS.md being worked on: { title, items: [{ done, text }] }, or null. `## Done` never counts. The first
// section with an open `- [ ]` item wins, so finished, blank or prose-only sections never hide a later open item; when
// nothing is open anywhere, the first section stands.
function activeTasksSection(text) {
  if (typeof text !== 'string') return null;
  const sections = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^##\s/.test(line)) {
      sections.push({ title: line.slice(2).trim(), items: [] });
      continue;
    }
    const section = sections.at(-1);
    if (!section) continue;
    const m = line.match(TASK_ITEM);
    if (m) section.items.push({ done: m[1] !== ' ', text: m[2] });
  }
  const candidates = sections.filter((s) => s.title.toLowerCase() !== 'done');
  return candidates.find((s) => s.items.some((item) => !item.done)) ?? (candidates[0] ?? null);
}

const activeTaskOf = (root) => activeTasksSection(readTextSafe(root, 'TASKS.md'))?.title || null;

const FUTURE_OPEN_MAX = 8;
const FUTURE_DONE_MAX = 4;
const FUTURE_TEXT_MAX = 160;
// Strictly linear O(n) [text](url) → text stripper: avoids catastrophic regex backtracking on pathological `[` input.
function stripMarkdownLinks(s) {
  let out = '';
  let i = 0;
  const n = s.length;
  while (i < n) {
    if (s[i] === '[') {
      const closeBracket = s.indexOf(']', i + 1);
      if (closeBracket === -1) {
        out += s.slice(i);
        break;
      }
      if (closeBracket + 1 < n && s[closeBracket + 1] === '(') {
        const closeParen = s.indexOf(')', closeBracket + 2);
        if (closeParen === -1) {
          out += s.slice(i);
          break;
        }
        out += s.slice(i + 1, closeBracket);
        i = closeParen + 1;
        continue;
      }
      out += s.slice(i, closeBracket + 1);
      i = closeBracket + 1;
      continue;
    }
    const nextBracket = s.indexOf('[', i);
    if (nextBracket === -1) {
      out += s.slice(i);
      break;
    }
    out += s.slice(i, nextBracket);
    i = nextBracket;
  }
  return out;
}
const plainTaskText = (s) => {
  const t = stripMarkdownLinks(String(s))
    .replace(/`+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > FUTURE_TEXT_MAX ? `${t.slice(0, FUTURE_TEXT_MAX - 1).trimEnd()}…` : t;
};

// Checklist of the ACTIVE TASKS.md section only (see activeTasksSection; up to the next `## `): top-level and
// indented `- [ ]` / `- [x]` items as plain single-line text. Capped at 8 open and 4 done. Missing file ⇒ empty lists.
export function parseFutureTasks(root) {
  const out = { open: [], done: [] };
  for (const { done, text } of activeTasksSection(readTextSafe(root, 'TASKS.md'))?.items ?? []) {
    const item = plainTaskText(text);
    if (!item) continue;
    if (!done) {
      if (out.open.length < FUTURE_OPEN_MAX) out.open.push(item);
    } else if (out.done.length < FUTURE_DONE_MAX) out.done.push(item);
    if (out.open.length >= FUTURE_OPEN_MAX && out.done.length >= FUTURE_DONE_MAX) break;
  }
  return out;
}

const trimmedIn = (v, min, max) => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length >= min && t.length <= max ? t : null;
};

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const OPEN_STATES = new Set(['OPEN']);
const CLOSED_STATES = new Set(['MERGED', 'CLOSED']);
// validateGhPrObject plus exact commit IDs, real calendar times, and a merge time on merged PRs only. Returns `raw` or null.
function isStrictGhPrRecord(raw, { expectedNumber = null, expectedSlug = null, allowedStates = null } = {}) {
  if (validateGhPrObject(raw, { expectedNumber, expectedSlug }) === null) return null;
  if (allowedStates && !allowedStates.has(raw.state)) return null;
  const { headRefOid = null, mergedAt = null, updatedAt = null } = raw;
  if (headRefOid !== null && !(typeof headRefOid === 'string' && /^[0-9a-f]{40}$/i.test(headRefOid))) return null;
  if (raw.state === 'MERGED' ? !isStrictIsoTimestamp(mergedAt) : mergedAt !== null) return null;
  if (updatedAt !== null && !isStrictIsoTimestamp(updatedAt)) return null;
  return raw;
}

const MAX_CYCLES = 24;

// Legacy v1 cycles.json / request body: one flat { cycleTitle, northStar, weeks } object (no schemaVersion, no cycles[]).
export function isLegacyV1Cycles(b) {
  return isPlainObject(b) && b.schemaVersion === undefined && !Array.isArray(b.cycles) && ('cycleTitle' in b || 'northStar' in b || 'weeks' in b);
}

// An explicit null, or a real calendar date written exactly as YYYY-MM-DD. A missing field (undefined) is rejected.
function isoDateOrNull(v) {
  if (v === null) return { ok: true, value: null };
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { ok: false };
  const t = Date.parse(`${v}T00:00:00Z`);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== v) return { ok: false };
  return { ok: true, value: v };
}

// Local calendar date (the founder's "today") as YYYY-MM-DD.
function todayIsoDate(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// Strict Cycles & Weeks shape → normalized v2 copy ({ schemaVersion: 2, activeCycleId, cycles[] }), or null when invalid.
// A legacy v1 object is validated with the exact v1 rules and wrapped as a single active cycle 'c-1'.
export function validateCycles(b) {
  if (!isPlainObject(b)) return null;
  if (isLegacyV1Cycles(b)) {
    const v1 = validateCycleBody(b);
    if (!v1) return null;
    return { schemaVersion: 2, activeCycleId: 'c-1', cycles: [{ id: 'c-1', cycleTitle: v1.cycleTitle, northStar: v1.northStar, status: 'active', startedAt: null, endedAt: null, weeks: v1.weeks }] };
  }
  if (b.schemaVersion !== 2 || !Array.isArray(b.cycles) || b.cycles.length < 1 || b.cycles.length > MAX_CYCLES) return null;
  const cycles = [];
  const ids = new Set();
  for (const c of b.cycles) {
    if (!isPlainObject(c)) return null;
    const id = trimmedIn(c.id, 1, 40);
    if (!id || ids.has(id)) return null;
    ids.add(id);
    const body = validateCycleBody(c);
    if (!body) return null;
    if (c.status !== 'active' && c.status !== 'archived') return null;
    const startedAt = isoDateOrNull(c.startedAt);
    const endedAt = isoDateOrNull(c.endedAt);
    if (!startedAt.ok || !endedAt.ok) return null;
    // `reflection` is optional: an omitted one stays omitted (never inserted), so every document Studio can load —
    // up to the exact 262,144-byte cap — serializes back to no more bytes than it had on disk.
    const reflection = c.reflection === undefined ? undefined : trimmedIn(c.reflection, 0, 500);
    if (reflection === null) return null;
    cycles.push({
      id, cycleTitle: body.cycleTitle, northStar: body.northStar, status: c.status, startedAt: startedAt.value, endedAt: endedAt.value,
      ...(reflection === undefined ? {} : { reflection }), weeks: body.weeks,
    });
  }
  const activeCycleId = trimmedIn(b.activeCycleId, 1, 40);
  if (!activeCycleId || !ids.has(activeCycleId)) return null;
  // Single-active invariant: at most one active cycle, and when one is active the pointer must name exactly it.
  const actives = cycles.filter((c) => c.status === 'active');
  if (actives.length > 1) return null;
  if (actives.length === 1 && actives[0].id !== activeCycleId) return null;
  return { schemaVersion: 2, activeCycleId, cycles };
}

// The v1 rules shared by a legacy file and each v2 cycle: cycleTitle 1..120, northStar 0..300, 1..6 weeks of 0..30 items.
function validateCycleBody(b) {
  const cycleTitle = trimmedIn(b.cycleTitle, 1, 120);
  const northStar = trimmedIn(b.northStar, 0, 300);
  if (cycleTitle === null || northStar === null) return null;
  if (!Array.isArray(b.weeks) || b.weeks.length < 1 || b.weeks.length > 6) return null;
  const weeks = [];
  for (const w of b.weeks) {
    if (!w || typeof w !== 'object' || Array.isArray(w)) return null;
    const id = trimmedIn(w.id, 1, 40);
    const label = trimmedIn(w.label, 1, 60);
    if (!id || !label || !Array.isArray(w.items) || w.items.length > 30) return null;
    const items = [];
    for (const it of w.items) {
      if (!it || typeof it !== 'object' || Array.isArray(it)) return null;
      const iid = trimmedIn(it.id, 1, 60);
      const title = trimmedIn(it.title, 1, 160);
      if (!iid || !title || typeof it.done !== 'boolean') return null;
      items.push({ id: iid, title, done: it.done });
    }
    weeks.push({ id, label, items });
  }
  return { cycleTitle, northStar, weeks };
}

// Plain copy for founder-facing text: no raw Markdown bold markers or backticks, whitespace collapsed.
const plainMd = (s) => String(s ?? '').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();

// Clips at a sentence end (when one lands in the back half), else at the last word boundary + "…" — never mid-token.
export function clipAtBoundary(text, max) {
  const t = plainMd(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  // A sentence end only counts when whitespace really follows it: `file.mjs` cut after the `.` is NOT a sentence end.
  const endsAtCut = /[.!?]$/.test(cut) && /\s/.test(t[max] ?? '');
  const sentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), endsAtCut ? cut.length - 1 : -1);
  if (sentence >= Math.floor(max / 2)) return cut.slice(0, sentence + 1);
  // Word boundary: the last space at or before max-1 (room for "…"). When the char right after the room is a space,
  // the room already ends on a whole word.
  const room = t.slice(0, max - 1);
  const space = /\s/.test(t[max - 1] ?? '') ? room.length : room.lastIndexOf(' ');
  // No genuine boundary at all (one giant token): return '' rather than cut through it — callers supply a fallback.
  if (space <= 0) return '';
  const word = room.slice(0, space).replace(/[\s,;:/—–-]+$/, '');
  return word ? `${word}…` : '';
}

// Merges a legacy v1 save ({ cycleTitle, northStar, weeks }) into the ACTIVE cycle of an existing v2 file only: every
// other cycle, and the active cycle's id / status / dates / reflection, are kept exactly as they are on disk.
// Returns null when the target cycle is archived (e.g. the founder archived the active cycle without starting a new
// one): a legacy body must never overwrite an archived cycle's history, so the save is refused instead.
function mergeLegacyIntoActive(live, legacy) {
  const v1 = legacy.cycles[0];
  const next = structuredClone(live);
  const at = Math.max(0, next.cycles.findIndex((c) => c.id === next.activeCycleId));
  if (next.cycles[at].status !== 'active') return null;
  next.cycles[at] = { ...next.cycles[at], cycleTitle: v1.cycleTitle, northStar: v1.northStar, weeks: v1.weeks };
  return next;
}

function defaultCycles(root) {
  const task = activeTaskOf(root);
  const taskTitle = task ? clipAtBoundary(task, 160) : '';
  return {
    schemaVersion: 2,
    activeCycleId: 'c-1',
    cycles: [{
      id: 'c-1',
      cycleTitle: 'Cycle 1',
      northStar: clipAtBoundary(coffeeBrief(readTextSafe(root, 'STATUS.md')) || DEFAULT_NORTH_STAR, 300) || DEFAULT_NORTH_STAR,
      status: 'active',
      startedAt: todayIsoDate(),
      endedAt: null,
      reflection: '',
      weeks: [
        { id: 'w1', label: 'Week 1', items: taskTitle ? [{ id: 't-1', title: taskTitle, done: false }] : [] },
        { id: 'w2', label: 'Week 2', items: [] },
        { id: 'w3', label: 'Week 3', items: [] },
        { id: 'w4', label: 'Week 4', items: [] },
      ],
    }],
  };
}

const CYCLES_UNREADABLE = 'Existing .handoff/cycles.json could not be loaded safely — inspect or fix it before saving';

// Reads .handoff/cycles.json (O_NOFOLLOW, <= 256 KB) WITH a concurrency version, never writing to disk:
//   status 'ok'         — valid file; version = sha256 of its exact raw bytes
//   status 'missing'    — genuinely absent (ENOENT); version = 'missing'; cycles = default
//   status 'unreadable' — something EXISTS but is a symlink / non-file / oversized / unreadable / malformed; version = null.
// 'unreadable' is never treated as "empty": PUT refuses to overwrite it, so a corrupt file is never silently replaced.
export function readCyclesWithVersion(root) {
  const fallback = (status) => ({ cycles: defaultCycles(root), version: status === 'missing' ? 'missing' : null, status, error: status === 'missing' ? null : CYCLES_UNREADABLE });
  let handoffDir;
  try {
    ({ handoffDir } = validateHandoffPaths(root));
  } catch {
    return fallback('unreadable'); // symlinked / escaping / non-directory .handoff
  }
  let fd;
  try {
    try {
      fs.lstatSync(handoffDir);
    } catch (err) {
      return fallback(err.code === 'ENOENT' ? 'missing' : 'unreadable');
    }
    if (!safeSubdir(root, '.handoff')) return fallback('unreadable');
    const file = path.join(handoffDir, 'cycles.json');
    let st;
    try {
      st = fs.lstatSync(file);
    } catch (err) {
      return fallback(err.code === 'ENOENT' ? 'missing' : 'unreadable');
    }
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_CYCLES_FILE) return fallback('unreadable');
    fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.size > MAX_CYCLES_FILE) return fallback('unreadable');
    const raw = fs.readFileSync(fd);
    // Strict UTF-8 decoding: invalid byte sequences must fail closed as unreadable instead of turning into U+FFFD and being overwritten.
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    const parsed = validateCycles(JSON.parse(decoded));
    if (!parsed) return fallback('unreadable');
    return { cycles: parsed, version: sha256Hex(raw), status: 'ok', error: null };
  } catch {
    return fallback('unreadable');
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function hasGitAncestor(dir) {
  let cur = path.resolve(dir);
  for (;;) {
    if (lstatOrNull(path.join(cur, '.git'))) return true;
    const parent = path.dirname(cur);
    if (parent === cur) return false;
    cur = parent;
  }
}

// Inside a Git work tree, writes are allowed only when .handoff/cycles.json is effectively ignored (and untracked),
// so saving Cycles & Weeks can never dirty the working tree. Fail-closed: only a confirmed "not a git repository" with
// no .git ancestor counts as outside Git; a missing git binary, timeout, or broken .git refuses to write.
async function assertCyclesIgnoredAsync(root, env) {
  const g = (args) => gitAsync(root, args, { env, timeoutMs: 10000 });
  const inside = await g(['rev-parse', '--is-inside-work-tree']);
  if (inside.error || inside.status !== 0 || inside.stdout.trim() !== 'true') {
    if (!inside.error && inside.status !== 0 && /not a git repository/i.test(inside.stderr ?? '') && !hasGitAncestor(root)) {
      return;
    }
    const detail = (inside.stderr || inside.error?.message || `exit ${inside.status}`).trim();
    throw new Error(`refusing to save: could not verify Git ignore state for .handoff/cycles.json (${detail})`);
  }
  const rel = path.join('.handoff', 'cycles.json');
  // check-ignore never reports tracked paths, so the tracked check must run before the not-ignored error.
  const [ignored, tracked] = await Promise.all([g(['check-ignore', '-q', '--', rel]), g(['ls-files', '--error-unmatch', '--', rel])]);
  if (!tracked.error && tracked.status === 0) {
    throw new Error('refusing to save: .handoff/cycles.json is tracked by Git — untrack it with "git rm --cached .handoff/cycles.json" first');
  }
  if (tracked.error || (tracked.status !== 0 && tracked.status !== 1)) {
    throw new Error(`refusing to save: could not verify whether .handoff/cycles.json is tracked (${(tracked.stderr || tracked.error?.message || `exit ${tracked.status}`).trim()})`);
  }
  if (ignored.error || ignored.status !== 0) {
    throw new Error('refusing to save: .handoff/ is not Git-ignored in this project — add ".handoff/" to .gitignore first');
  }
}

// Atomic save: unique O_EXCL temp file in .handoff, then rename — an existing cycles.json is never truncated.
// Fully synchronous (no Git): the caller runs assertCyclesIgnoredAsync first, then version-checks and calls this with
// zero awaits in between, so the check-then-write is atomic inside the Studio process.
// Serialization ladder so every document Studio can LOAD (≤ MAX_CYCLES_FILE) can also be SAVED back:
// pretty + "\n", else compact + "\n", else compact without the trailing newline (exact 262,144-byte boundary).
export function serializeCycles(cycles) {
  const fits = (s) => Buffer.byteLength(s, 'utf8') <= MAX_CYCLES_FILE;
  const pretty = `${JSON.stringify(cycles, null, 2)}\n`;
  if (fits(pretty)) return pretty;
  const compact = JSON.stringify(cycles);
  if (fits(`${compact}\n`)) return `${compact}\n`;
  if (fits(compact)) return compact;
  throw new Error(`cycles.json would exceed ${MAX_CYCLES_FILE} bytes — trim some items first`);
}

function writeCycles(root, cycles) {
  const payload = serializeCycles(cycles);
  const { handoffDir } = validateHandoffPaths(root);
  if (!lstatOrNull(handoffDir)) fs.mkdirSync(handoffDir, { mode: 0o700 });
  validateHandoffPaths(root); // re-check: refuses a symlinked / escaping .handoff
  if (!safeSubdir(root, '.handoff')) throw new Error('.handoff is not a real directory inside the project');
  const file = path.join(handoffDir, 'cycles.json');
  const st = lstatOrNull(file);
  if (st && (st.isSymbolicLink() || !st.isFile())) throw new Error('cycles.json is not a regular file');
  const tmp = path.join(handoffDir, `.cycles.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  // Exclusive open stays outside the cleanup try: if it fails (e.g. EEXIST) we created nothing and must remove nothing.
  let fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | O_NOFOLLOW, 0o600);
  try {
    fs.writeFileSync(fd, payload);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, file);
  } catch (err) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
    }
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// Auto-built Weekly Review from real run receipts: the same 7 calendar days (UTC) as buildReviews().weekly[0], or all
// runs when none are recent (labelled all_time).
export function weeklyReview(runs, now = Date.now()) {
  const { start, end } = reviewWindow(now, 7, 0);
  const recent = runs.filter((r) => {
    const t = tsMs(r?.timestamp);
    return t !== null && t >= start && t < end && t <= now + 60000;
  });
  const pool = recent.length ? recent : runs;
  const passes = pool.filter((r) => r.verdict === 'PASS');
  const totalRuns = pool.length;
  return {
    windowDays: 7,
    // Honest label: 'all_time' only when the 7-day window is empty and older runs are being shown instead.
    scope: recent.length || !runs.length ? 'last_7_days' : 'all_time',
    totalRuns,
    passCount: passes.length,
    failCount: totalRuns - passes.length,
    attempt1PassRate: totalRuns ? Math.round((passes.filter((r) => r.rounds === 1).length / totalRuns) * 100) : null,
    recentWins: distinctWins(passes, 3),
  };
}

// Up to `max` distinct, non-empty plain-English wins (learning.what), in receipt order.
function distinctWins(passes, max) {
  const out = [];
  for (const r of passes) {
    const w = typeof r?.learning?.what === 'string' ? r.learning.what.trim() : '';
    if (w && !out.includes(w)) out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortUtcDay = (ms) => {
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
};

// Calendar-day (UTC) window `offset` spans of `days` back from today: [start, end) with end = next UTC midnight.
// Every run inside a window therefore falls on one of the days its rangeLabel prints.
function reviewWindow(now, days, offset) {
  const tomorrow = Math.floor(now / DAY_MS) * DAY_MS + DAY_MS;
  const end = tomorrow - offset * days * DAY_MS;
  return { start: end - days * DAY_MS, end };
}

const branchOf = (r) => (typeof r?.branch === 'string' ? r.branch.trim() : '');

// Per-run merge proof for review statistics: exactly the Board's rule (isVerifiedMerge — same stash and chronology
// protections), applied to each PASS with its own merge window, or its Gear 3 mission's. Never a local PASS on its own.
function runMergeVerified(r, ctx) {
  if (r?.verdict !== 'PASS' || !branchOf(r)) return false;
  return isVerifiedMerge(r, ctx.git, ctx.github, missionOptsOf(ctx.missionContexts?.get(r) ?? null, ctx.nextRun?.get(r) ?? Infinity));
}

function reviewBucket(pool, extra, ctx) {
  const passes = pool.filter((r) => r?.verdict === 'PASS');
  const totalRuns = pool.length;
  // Kaizen-aligned funnel (same rules as `project000 kaizen`): only runs the Reviewer actually decided count as reviewed.
  const reviewed = pool.filter((r) => !isReviewSkipped(r ?? {}));
  const reviewedPasses = reviewed.filter((r) => r?.verdict === 'PASS');
  const approvedTry1 = reviewedPasses.filter((r) => r.rounds === 1).length;
  const postReviewFailed = reviewed.filter((r) => POST_PASS_ERROR_VERDICTS.has(r?.verdict)).length;
  const refusedByReviewer = reviewed.filter((r) => isPolicyRefusal(r)).length;
  return {
    ...extra,
    totalRuns,
    passCount: passes.length,
    uniqueBranchesPassed: new Set(passes.map(branchOf).filter(Boolean)).size,
    // Distinct branches with PROOF of a merge (never an unmerged local pass).
    verifiedMerges: new Set(passes.filter((r) => runMergeVerified(r, ctx)).map(branchOf)).size,
    failCount: totalRuns - passes.length,
    attempt1PassRate: totalRuns ? Math.round((passes.filter((r) => r.rounds === 1).length / totalRuns) * 100) : null,
    recentWins: distinctWins(passes, 5),
    reviewedCount: reviewed.length,
    approvedTry1,
    firstTryPassRate: reviewed.length ? Math.round((approvedTry1 / reviewed.length) * 100) : null,
    caughtByReviewer: Math.max(0, reviewed.length - reviewedPasses.length - postReviewFailed - refusedByReviewer),
    stoppedBeforeReview: totalRuns - reviewed.length,
  };
}

// Weekly (8 × 7 calendar days) and Monthly (6 × 28 calendar days = one 4-week cycle) review buckets from the FULL
// receipt history, on UTC calendar-day boundaries [start, end) so adjacent buckets never share a run and every run
// lands inside its printed range. An empty newest window stays honestly empty (scope 'window'); all-time is its own
// bucket (`allTime`), and `byCycle[cycleId]` covers each dated cycle's own window (startedAt → endedAt, else +28 days;
// null for an undated legacy cycle — never invented numbers). The calendar boundary is absolute: ≤ 60 s of clock skew
// is tolerated only for a receipt that still falls on today's date, never one stamped after the next midnight.
// opts: { git, github, cycles, digestMeta } — merge proof sources, the cycles document, and the last queue digest's metadata.
export function buildReviews(runs, now = Date.now(), { git = null, github = null, cycles = null, digestMeta = null } = {}) {
  const list = Array.isArray(runs) ? runs : [];
  const ctx = { git, github, nextRun: nextRunTimes(list), missionContexts: resolveMissionContexts(list, { digestMeta }) };
  const timed = list.map((r) => ({ r, t: tsMs(r?.timestamp) })).filter((x) => x.t !== null && x.t <= now + 60000);
  const make = (count, days, recentLabel) => Array.from({ length: count }, (_, offset) => {
    const { start, end } = reviewWindow(now, days, offset);
    const pool = timed.filter((x) => x.t >= start && x.t < end).map((x) => x.r);
    const rangeLabel = `${shortUtcDay(start)} – ${shortUtcDay(end - DAY_MS)}`;
    return reviewBucket(pool, { offset, label: offset > 0 ? rangeLabel : recentLabel, rangeLabel, windowDays: days, scope: 'window' }, ctx);
  });
  const dated = timed.map((x) => x.t);
  const allTime = reviewBucket(list, {
    offset: null, label: 'All time', rangeLabel: dated.length ? `${shortUtcDay(Math.min(...dated))} – ${shortUtcDay(Math.max(...dated))}` : '', windowDays: null, scope: 'all_time',
  }, ctx);
  const byCycle = {};
  for (const c of Array.isArray(cycles?.cycles) ? cycles.cycles : []) {
    if (typeof c?.id !== 'string') continue;
    const s = c.startedAt ? Date.parse(`${c.startedAt}T00:00:00Z`) : NaN;
    if (!Number.isFinite(s)) {
      byCycle[c.id] = null;
      continue;
    }
    const e = c.endedAt ? Date.parse(`${c.endedAt}T00:00:00Z`) + DAY_MS : s + 28 * DAY_MS;
    const pool = timed.filter((x) => x.t >= s && x.t < e).map((x) => x.r);
    byCycle[c.id] = reviewBucket(pool, { offset: null, label: c.cycleTitle ?? c.id, rangeLabel: `${shortUtcDay(s)} – ${shortUtcDay(e - DAY_MS)}`, windowDays: Math.round((e - s) / DAY_MS), scope: 'cycle' }, ctx);
  }
  return { weekly: make(8, 7, 'Last 7 days'), monthly: make(6, 28, 'Last 4 Weeks (28d)'), allTime, byCycle };
}

// Crew labels: Builder and Reviewer are formatted separately, so a Builder `auto` is never shown as Codex.
export function formatBuilderModel(slug) {
  const s = typeof slug === 'string' ? slug.trim().toLowerCase() : '';
  if (!s || s === 'auto') return 'Claude (auto)';
  const aliases = {
    opus: 'Claude Opus 5.5', fable: 'Claude Fable 5.2', sonnet: 'Claude Sonnet',
    'opus-5-6': 'Claude Opus 5.6', 'opus-5.6': 'Claude Opus 5.6', 'sonnet-5-6': 'Claude Sonnet 5.6', 'sonnet-5.6': 'Claude Sonnet 5.6',
    'opus-5-5': 'Claude Opus 5.5', 'opus-5.5': 'Claude Opus 5.5', 'sonnet-5-5': 'Claude Sonnet 5.5', 'sonnet-5.5': 'Claude Sonnet 5.5',
    'fable-5-2': 'Claude Fable 5.2', 'fable-5.2': 'Claude Fable 5.2',
  };
  if (Object.hasOwn(aliases, s)) return aliases[s]; // own keys only ("constructor" is not an alias)
  const m = /^claude-(opus|sonnet|fable|haiku)-(\d+)(?:[-.](\d{1,2}))?(?:-(?:\d{8}|\d{4}-\d{2}-\d{2}))?$/.exec(s);
  if (m) return `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`;
  return slug.trim();
}
export function formatReviewerModel(slug) {
  const s = typeof slug === 'string' ? slug.trim().toLowerCase() : '';
  if (!s || s === 'auto') return 'Codex (auto)';
  const names = { 'gpt-6.3-astra': 'GPT-6.3 Astra (High)', 'gpt-6.2-astra': 'GPT-6.2 Astra' };
  return Object.hasOwn(names, s) ? names[s] : slug.trim();
}
// The models a Studio launch would really use (same precedence as `run`: brief frontmatter > env > default; a
// per-launch override typed in Developer View still wins at launch time).
export function crewModels(brief, env = {}) {
  const b = resolveBuildModel(null, brief?.modelBuild ?? null, env.PROJECT000_MODEL_BUILD);
  const r = resolveReviewModel(null, brief?.modelReview ?? null, env.PROJECT000_MODEL_REVIEW);
  return {
    builderSlug: b.model, builderLabel: formatBuilderModel(b.model), builderSource: b.source,
    reviewerSlug: r.model, reviewerLabel: formatReviewerModel(r.model), reviewerSource: r.source,
  };
}

// The models each gear would really launch with. `single`: builder.md > env > default (crewModels). `queue` (Gear 2 and
// Gear 3): ONLY the batch the queue would select — the first QUEUE_DEFAULT_MAX_ITEMS eligible briefs, with the exact
// resolveBuildModel / resolveReviewModel rules lib/queue.mjs applies per brief (builder.md is never consulted).
export function crewByGearFor(brief, queue, env = {}) {
  const single = crewModels(brief, env);
  const batch = (queue?.pending ?? []).filter((p) => p.eligible !== false).slice(0, queue?.maxItems ?? QUEUE_DEFAULT_MAX_ITEMS);
  // A brief Studio could not read in full has UNKNOWN models (never the defaults): the batch is unverifiable.
  const UNKNOWN = { builderSlug: null, builderLabel: 'Unknown (brief too large to verify)', builderSource: 'unverified', reviewerSlug: null, reviewerLabel: 'Unknown (brief too large to verify)', reviewerSource: 'unverified' };
  const items = batch.map((p) => ({
    file: p.file, branch: p.branch ?? null, verified: p.previewed !== false,
    ...(p.previewed === false ? UNKNOWN : crewModels({ modelBuild: p.modelBuild ?? null, modelReview: p.modelReview ?? null }, env)),
  }));
  const unverified = items.some((i) => !i.verified);
  const head = items[0] ?? crewModels(null, env);
  const mixedB = new Set(items.map((i) => `${i.builderSlug}|${i.builderSource}`)).size > 1;
  const mixedR = new Set(items.map((i) => `${i.reviewerSlug}|${i.reviewerSource}`)).size > 1;
  const queueCrew = {
    unverified,
    builderSlug: mixedB || unverified ? null : head.builderSlug,
    builderLabel: unverified ? UNKNOWN.builderLabel : mixedB ? 'Varies per brief' : head.builderLabel,
    builderSource: unverified ? 'unverified' : mixedB ? 'per brief' : head.builderSource,
    reviewerSlug: mixedR || unverified ? null : head.reviewerSlug,
    reviewerLabel: unverified ? UNKNOWN.reviewerLabel : mixedR ? 'Varies per brief' : head.reviewerLabel,
    reviewerSource: unverified ? 'unverified' : mixedR ? 'per brief' : head.reviewerSource,
    mixed: mixedB || mixedR,
    batchSize: items.length,
    maxItems: queue?.maxItems ?? QUEUE_DEFAULT_MAX_ITEMS,
    items,
  };
  return { single, queue: queueCrew, mission: queueCrew };
}

// 'merged' | 'closed_local' | null for the current brief, from its newest receipt: the same merge proof as the reviews
// (isVerifiedMerge with the run's Gear 3 mission context), then local branch evidence.
export function resolveBriefClosedReason(brief, runs, gitFull, git, github = {}, digestMeta = null) {
  const lastBriefRun = brief?.exists && brief.branch ? runs.find((r) => r.branch === brief.branch) : null;
  if (!lastBriefRun) return null;
  // Without a brief hash, receiptMatchesBrief compares times and would coerce a non-string timestamp into a date.
  if (!lastBriefRun.brief_sha256 && typeof lastBriefRun.timestamp !== 'string') return null;
  if (!receiptMatchesBrief(lastBriefRun, brief.sha256, brief.mtimeMs)) return null;
  const stashed = Boolean(Array.isArray(git?.stashedBranches) && git.stashedBranches.includes(brief.branch));
  const openPr = github?.status === 'ok' ? newestPrFor(github.openPrs, brief.branch) : null;
  const isCurrent = brief.branch === git?.branch || brief.branch === git?.baseBranch;
  if (stashed || openPr || isCurrent) return null;
  const meta = resolveMissionContexts(runs, { digestMeta }).get(lastBriefRun) ?? null;
  const effectivePrUrl = textOr(meta?.linkedPrUrl, textOr(lastBriefRun.pr_url, null));
  if (isIncompleteGhHoldingLink(lastBriefRun, effectivePrUrl, github)) return null;
  if (isVerifiedMerge(lastBriefRun, gitFull, github, missionOptsOf(meta))) return 'merged';
  // A mission always names its commit (null = none), so the legacy ancestry heuristic never closes it as merged.
  const effectiveRun = meta
    ? { ...lastBriefRun, pr_url: effectivePrUrl, commit_sha: meta.reviewedCommitSha, timestamp: meta.tailTimestamp ?? '' }
    : lastBriefRun;
  return branchClosedReason(effectiveRun, git);
}

const readDigestPrMetaSafe = (root) => parseDigestPrMeta(readTextSafe(root, path.join('.handoff', 'queue-last.md')));

async function summarizeAsync(root, env) {
  const runs = readRuns(root);
  const queue = readQueue(root);
  const osVersion = readRepoOsVersion(root); // prefers **OS Revision:**, falls back to **OS Version:**
  const wb = lstatOrNull(path.join(root, 'WORKBOOK.md'));
  const brief = readBuilderBriefInfo(root);
  const g = await gitInfoAsync(root, sanitizedGitEnv(env));
  const git = {
    branch: g.branch, headSha: g.headSha, dirtyCount: g.dirtyCount, statusOk: g.statusOk, baseBranch: g.baseBranch,
    localBranches: g.localBranches, mergedBranches: g.mergedBranches, atBaseBranches: g.atBaseBranches,
    branchShas: g.branchShas, stashedBranches: g.stashedBranches, hasOrigin: g.hasOrigin,
  };
  const digestMeta = readDigestPrMetaSafe(root);
  // Positive closure evidence bound to the brief's exact bytes (same rule as `sync` + verified merge proof).
  const briefClosedReason = resolveBriefClosedReason(brief, runs, g, git, {}, digestMeta);
  return {
    brief: { ...brief, closedReason: briefClosedReason },
    git,
    gitFull: g, // incl. baseCommits and originFingerprint: server-side only, never serialized
    digestMeta, // server-side only, never serialized
    crew: crewModels(brief, env),
    crewByGear: crewByGearFor(brief, queue, env),
    project: {
      id: projectId(root),
      name: projectName(root),
      path: root,
      branch: g.branch,
      headSha: g.headSha,
      dirtyCount: g.dirtyCount,
      statusOk: g.statusOk,
      hasLogo: Boolean(safeRepoLogo(root)),
      osVersion: osVersion ? `v${osVersion.replace(/^v/, '')}` : null,
      hasWorkbook: Boolean(wb && !wb.isSymbolicLink() && wb.isFile()),
      runCount: runs.length,
      passCount: runs.filter((r) => r.verdict === 'PASS').length,
      failCount: runs.filter((r) => r.verdict !== 'PASS').length,
      lastVerdict: runs[0]?.verdict ?? null,
      lastTimestamp: runs[0]?.timestamp ?? null,
      queuedCount: queue.pending.length,
      hasBuilderBrief: brief.exists,
      builderBriefBranch: brief.branch,
      builderBriefTitle: brief.title,
      builderBriefSha256: brief.sha256, // Gear 1 launches bind to exactly these bytes (expectedBriefSha256)
      builderBriefUnverifiable: brief.unverifiable, // too large / unreadable: Studio refuses to launch it unbound
      briefClosedReason,
      osUpdate: checkOsUpdate(root),
    },
    runs,
    queue,
  };
}

// Public job view: never leaks the child handle or env.
export function sanitizeJob(j) {
  if (!j) return null;
  const { jobId, mode, branch, dryRun, pr, status, stage, exitCode, startedAt, finishedAt, cancelled } = j;
  return {
    jobId, mode, branch, dryRun, pr, status, stage, exitCode, startedAt, finishedAt, cancelled,
    stepStatus: j.stepStatus ? { ...j.stepStatus } : null,
    stopping: Boolean(j.stopping),
    forcedKill: Boolean(j.forcedKill),
    cleanupWarning: j.cleanupWarning ?? null,
    planVerdict: j.planVerdict ?? null,
    planSaved: Boolean(j.planSaved),
    prUrl: j.prUrl ?? null,
    logTail: j.logLines.slice(),
  };
}

const LAUNCH_MODES = new Set(['single', 'queue', 'mission']);
const CLEANUP_LINE_RE = /WATCHDOG_CLEANUP_FAILED|watchdog cancel could not confirm|process group still alive|stray .*process/i;
// plan-review Reviewer prose (indented card fields, rubric bullets, numbered blockers): text, never a cleanup signal.
const PLAN_REVIEW_PROSE_RE = /^ {2}(?:\d+\. |- |(?:Core idea|Blind spots|Scope gaps)\s{2,})/;
const PLAN_VERDICT_RE = /^\s*Verdict\s+(APPROVE|REVISE|PLAN_REVIEW_ERROR|REVIEWER_TAMPER|WATCHDOG_CLEANUP_FAILED)\b/;
const PLAN_SAVED_RE = /^Saved:\s+\.handoff\/plan-review\.md\b/;
const MISSION_PR_LINE_RE = /^PR\s+(https?:\/\/\S+)\s*$/; // printed only when the linked-mission PR was just created
const PR_URL_RE = /^https?:\/\/\S+$/;
const CLEANUP_UNCONFIRMED = 'Worker cleanup could not be confirmed — a background process may still be running; check active processes before retrying.';
const FORCED_KILL_WARNING = 'Stop required forced kill — worker cleanup could not be verified; check active processes before retrying.';
const TREE_KILL_FAILED_WARNING = 'Stop could not end the whole process tree — only the main process was stopped, so background workers may still be running; check active processes before retrying.';

// Feeds one CLI output line into a job: log tail, live stage, and completion EVIDENCE. Cleanup warnings, the plan
// verdict / saved-card line, and the PR link come only from what the CLI actually printed — never from launch options.
export function noteJobLine(job, raw) {
  const line = String(raw).replace(/\r$/, '');
  if (!line.trim()) return;
  job.logLines.push(line.length > MAX_LOG_LINE ? line.slice(0, MAX_LOG_LINE) : line);
  if (job.logLines.length > MAX_LOG_LINES) job.logLines.splice(0, job.logLines.length - MAX_LOG_LINES);
  const reviewerProse = job.mode === 'plan-review' && PLAN_REVIEW_PROSE_RE.test(line);
  if (!reviewerProse && CLEANUP_LINE_RE.test(line)) job.cleanupWarning ??= CLEANUP_UNCONFIRMED;
  if (job.mode === 'plan-review') {
    const pv = PLAN_VERDICT_RE.exec(line);
    if (pv) job.planVerdict = pv[1];
    if (PLAN_SAVED_RE.test(line)) job.planSaved = true;
  } else if (job.mode === 'mission' && job.pr && !job.dryRun) {
    // Only a CANDIDATE: a link merely mentioned in the output (a goal, a brief, Builder chatter) is never a PR claim.
    // confirmedPrUrl() promotes it to job.prUrl only when the run's own digest names the same link.
    const pr = MISSION_PR_LINE_RE.exec(line);
    if (pr) job.prLine = pr[1].slice(0, 300);
  }
  if (job.status !== 'running') return;
  if (/^SYNC\b/.test(line)) job.stage = 'sync';
  else if (/^BUILD\b/.test(line)) job.stage = 'build';
  else if (/^(?:PASS|FAIL)\s+(?:project000 check|test cmd)/.test(line)) job.stage = 'tests';
  else if (/^REVIEW\b/.test(line)) job.stage = 'review';
  if (job.stepStatus) noteStepLine(job.stepStatus, line);
}

const STEP_KEYS = ['sync', 'check', 'build', 'test', 'review', 'pr'];

// Fresh per-step evidence record for a launch. Only steps the CLI later PROVES (by printing them) become 'done';
// a plan review has no build steps (null).
export function initialStepStatus({ mode, pr, dryRun }) {
  if (mode === 'plan-review') return null;
  const s = Object.fromEntries(STEP_KEYS.map((k) => [k, 'pending']));
  if (!pr || dryRun) s.pr = 'skipped';
  return s;
}

// Durable step evidence from one CLI line (never from the truncated log tail). Each new Builder round restarts the
// downstream steps; a step the run moved past without printing it is 'skipped'.
function noteStepLine(s, line) {
  const pendingTo = (keys, v) => {
    for (const k of keys) if (s[k] === 'pending') s[k] = v;
  };
  if (/^SYNC\s+fast-forwarded\b/.test(line)) s.sync = 'done';
  else if (/^BUILD\b/.test(line)) {
    pendingTo(['sync'], 'skipped');
    s.build = 'running';
    for (const k of ['check', 'test', 'review']) s[k] = 'pending';
  } else if (/^(PASS|FAIL)\s+project000 check\b/.test(line)) {
    if (s.build === 'running') s.build = 'done';
    s.check = line.startsWith('PASS') ? 'done' : 'failed';
  } else if (/^(PASS|FAIL)\s+test cmd\b/.test(line)) {
    s.test = line.startsWith('PASS') ? 'done' : 'failed';
  } else if (/^REVIEW\b/.test(line)) {
    if (s.build === 'running') s.build = 'done';
    pendingTo(['test'], 'skipped');
    s.review = 'running';
  } else if (/^PASS\s+VERDICT: PASS\b/.test(line)) {
    s.review = 'done';
  } else if (/^NOW\s+(\S+)/.test(line)) {
    const verdict = /^NOW\s+(\S+)/.exec(line)[1];
    if (verdict !== 'PASS') {
      for (const k of ['build', 'check', 'test', 'review']) if (s[k] === 'running') s[k] = 'failed';
      pendingTo(['sync', 'check', 'test', 'review'], 'skipped'); // this brief's run is over: they never ran
      if (s.pr === 'pending') s.pr = verdict === 'PR_ERROR' ? 'failed' : 'skipped';
    }
  }
}

// Final step evidence when the CLI exits: running → done/failed, still-pending → skipped (exit 0: never reached or not
// needed) or unknown (failure: we cannot tell). PR is 'done' only with a confirmed PR link.
function finishStepStatus(job, code) {
  const s = job.stepStatus;
  if (!s) return;
  for (const k of STEP_KEYS) {
    if (k === 'pr') continue;
    if (s[k] === 'running') s[k] = code === 0 ? 'done' : 'failed';
    else if (s[k] === 'pending') s[k] = code === 0 ? 'skipped' : 'unknown';
  }
  if (s.pr === 'pending') s.pr = job.prUrl ? 'done' : code === 0 ? 'unknown' : 'skipped';
}

// The pull request THIS job created, or null. Evidence is the run's own records, never a link that merely appears in
// the output: Gear 1 / Gear 2 need a PASS receipt written after the job started (Gear 1: on the job's branch) that
// carries the link; Gear 3 needs the CLI's "PR <url>" creation line AND the same link as the digest's Combined PR.
// A job that did not ask for a PR, a dry run, and a plan review can never have one.
export function confirmedPrUrl(root, job, { runs, digest } = {}) {
  if (!job.pr || job.dryRun || !LAUNCH_MODES.has(job.mode)) return null;
  const ok = (u) => (typeof u === 'string' && PR_URL_RE.test(u) ? u.slice(0, 300) : null);
  if (job.mode === 'mission') {
    const url = ok(job.prLine);
    const text = digest === undefined ? readTextSafe(root, path.join('.handoff', 'queue-last.md')) : digest;
    return url && typeof text === 'string' && text.split('\n').includes(`- **Combined PR:** ${url}`) ? url : null;
  }
  const since = Date.parse(job.startedAt);
  for (const r of runs ?? readRuns(root)) {
    const t = Date.parse(r.timestamp);
    if (!Number.isFinite(t) || !Number.isFinite(since) || t < since) continue;
    if (r.verdict !== 'PASS' || !ok(r.pr_url)) continue;
    if (job.mode === 'single' && r.branch !== job.branch) continue;
    return ok(r.pr_url);
  }
  return null;
}

// Windows Stop: there is no process group to signal or probe, so the only tool is a forced tree kill (taskkill /T /F).
// That never lets the CLI's watchdog confirm its workers exited, and Studio cannot verify descendants afterwards — so
// a Windows stop is ALWAYS reported as forced / unconfirmed, never as "Stopped cleanly". If the tree kill itself fails,
// only the CLI parent is terminated and the warning says descendants may survive.
export function stopJobWindows(job, { spawnFn = spawn } = {}) {
  const pid = job.child.pid;
  job.forcedKill = true;
  job.cleanupWarning ??= FORCED_KILL_WARNING;
  const parentOnly = () => {
    job.cleanupWarning = TREE_KILL_FAILED_WARNING;
    try {
      job.child.kill('SIGTERM');
    } catch {
      // already gone
    }
  };
  let tk;
  try {
    tk = spawnFn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', shell: false, windowsHide: true });
  } catch {
    return parentOnly();
  }
  tk.on('error', parentOnly);
  tk.on('close', (code) => {
    if (code !== 0) parentOnly();
  });
}

// Marks a job finished with the CLI's exit code. Exit 70 is the watchdog's "cancel could not confirm the worker
// process group is gone" code, so it always raises the cleanup warning.
export function closeJob(job, code) {
  if (job.status !== 'running') return;
  clearTimeout(job.killTimer);
  job.killTimer = null;
  job.stopping = false;
  if (code === 70) job.cleanupWarning ??= CLEANUP_UNCONFIRMED;
  finishStepStatus(job, code);
  job.status = code === 0 ? 'done' : 'failed';
  job.stage = code === 0 ? 'done' : 'failed';
  job.exitCode = code ?? 1;
  job.finishedAt = new Date().toISOString();
}

// A single-token model slug (no whitespace, never option-shaped) or '' when omitted; null when invalid.
function modelSlugOf(v) {
  if (v === undefined) return '';
  if (typeof v !== 'string' || /[\r\n\0]/.test(v) || v.trim().length > 120) return null;
  const t = v.trim();
  return /\s/.test(t) || t.startsWith('-') ? null : t;
}

// Strict launch body → { mode, branch, dryRun, pr, argv } or { error }. argv is passed to spawn as-is (never a shell).
// `branchError` is the branch-name guard; Studio's request path passes a no-op and awaits branchNameErrorAsync itself.
export function buildLaunchArgv(root, body, { branchError = branchNameError } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'JSON object body required' };
  const { mode } = body;
  if (!LAUNCH_MODES.has(mode)) return { error: "mode must be 'single', 'queue', or 'mission'" };
  const flag = (k, def = false) => (body[k] === undefined ? def : typeof body[k] === 'boolean' ? body[k] : null);
  const pr = flag('pr');
  const dryRun = flag('dryRun');
  const allowDirty = flag('allowDirty');
  if (pr === null || dryRun === null || allowDirty === null) return { error: 'pr, dryRun, and allowDirty must be booleans' };
  // Parity with `project000 run`: pre-existing WIP must never be published through a PR.
  if (mode === 'single' && allowDirty && pr) return { error: 'allowDirty cannot be combined with pr (commit or stash pre-existing WIP first)' };
  const onFail = body.onFail === undefined ? 'stash' : body.onFail;
  if (onFail !== 'stop' && onFail !== 'stash') return { error: "onFail must be 'stop' or 'stash'" };
  const line = (k, max) => {
    const v = body[k];
    if (v === undefined) return '';
    if (typeof v !== 'string' || /[\r\n\0]/.test(v) || v.trim().length > max) return null;
    return v.trim();
  };
  const title = line('title', 160);
  const testCmd = line('testCmd', 200);
  const modelBuild = line('modelBuild', 120);
  const modelReview = line('modelReview', 120);
  if (title === null) return { error: 'title must be a single line of at most 160 characters' };
  if (testCmd === null) return { error: 'testCmd must be a single line of at most 200 characters' };
  for (const [k, v] of [['modelBuild', modelBuild], ['modelReview', modelReview]]) {
    if (v === null || /\s/.test(v) || v.startsWith('-')) return { error: `invalid ${k}` };
  }
  let branch = null;
  if (mode !== 'queue') {
    branch = typeof body.branch === 'string' ? body.branch.trim() : '';
    if (!branch) return { error: 'branch is required for this gear' };
    if (/[\r\n\0]/.test(branch)) return { error: 'invalid branch name' };
    const err = branchError(root, branch, 'branch');
    if (err) return { error: err };
  }
  // Free-text values use the single-token `--flag=value` form so a leading '-' can never be read as an option.
  const shared = [
    ...(testCmd ? [`--test-cmd=${testCmd}`] : []),
    ...(modelBuild ? ['--model-build', modelBuild] : []),
    ...(modelReview ? ['--model-review', modelReview] : []),
  ];
  const tail = [...(pr ? ['--pr'] : []), ...(dryRun ? ['--dry-run'] : [])];
  // Gear 1 fingerprint: the exact brief bytes the founder saw. `run` refuses (QUEUE_BRIEF_CHANGED) if builder.md changed.
  const expectedSha = body.expectedBriefSha256;
  if (expectedSha !== undefined && expectedSha !== null && (typeof expectedSha !== 'string' || !/^[0-9a-f]{64}$/i.test(expectedSha))) {
    return { error: 'expectedBriefSha256 must be a 64-character hex SHA-256' };
  }
  let argv;
  if (mode === 'single') {
    if (!hasBuilderBrief(root)) return { error: 'missing .handoff/builder.md — ask your Architect to write an approved brief first' };
    // Studio never launches bytes it could not fingerprint (and whose models it could not show).
    if (readBuilderBriefInfo(root).unverifiable) {
      return { error: '.handoff/builder.md is too large (over 2 MB) or unreadable for Studio to verify — run it from the terminal with project000 run' };
    }
    argv = [
      'run', root, '--brief', path.join(root, '.handoff', 'builder.md'), '--branch', branch,
      ...(title ? [`--title=${title}`] : []), ...shared, ...(allowDirty ? ['--allow-dirty'] : []),
      ...(expectedSha ? ['--expected-brief-sha256', expectedSha.toLowerCase()] : []), ...tail,
    ];
  } else if (!(modelBuild && modelReview) && crewByGearFor(null, readQueue(root)).queue.unverified) {
    // A brief in the selected batch is too large to read: its models would be shown as unknown — refuse, never guess.
    return { error: 'a queued brief in the next batch is too large (over 2 MB) for Studio to verify its models — run the queue from the terminal, or name both models for this launch' };
  } else if (mode === 'queue') {
    argv = ['queue', root, '--on-fail', onFail, ...shared, ...tail];
  } else {
    argv = ['queue', root, '--mission-branch', branch, ...shared, ...tail];
  }
  return { mode, branch, dryRun, pr, argv };
}

const POSIX = process.platform !== 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Realpath comparison key for a registry entry (its resolved path once it no longer exists).
function entryKey(p) {
  const abs = path.resolve(p);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

// POSIX: true once no member of process group `pid` remains (ESRCH), polling up to `ms`. Any other answer = still alive.
async function waitGroupGone(pid, ms) {
  for (const deadline = Date.now() + ms; ; ) {
    try {
      process.kill(-pid, 0);
    } catch (err) {
      if (err.code === 'ESRCH') return true;
    }
    if (Date.now() >= deadline) return false;
    await sleep(25);
  }
}

// ── Sync diagnostics ──
// Git env for Sync, its diagnostics, and the repository facts: loader-sanitized, and without inherited repository/index/
// config-injection overrides, so all of them (and lib/studio-gh.mjs) always inspect the same real repository.
// GIT_CONFIG_GLOBAL / GIT_CONFIG_NOSYSTEM are kept on purpose.
const GIT_OVERRIDE_VARS = new Set([
  'GIT_CONFIG', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
]);
export function sanitizedGitEnv(baseEnv = process.env) {
  const out = sanitizedChildEnv(baseEnv);
  for (const k of Object.keys(out)) {
    if (GIT_OVERRIDE_VARS.has(k.toUpperCase()) || /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/i.test(k)) delete out[k];
  }
  return out;
}

// Only these exact (case-sensitive) branch names are ever echoed back; anything else gets neutral wording.
function allowlistedBranch(b) {
  return b === 'main' || b === 'master' ? b : null;
}

// Distinct paths in `git status --porcelain=v1 -z` output: a rename/copy's source record is skipped, and the same path
// listed twice (e.g. staged deletion + untracked re-creation) counts once.
export function countPorcelainZPaths(stdout) {
  const recs = String(stdout ?? '').split('\0');
  const paths = new Set();
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    if (rec.length < 4) continue;
    paths.add(rec.slice(3));
    if (/[RC]/.test(rec.slice(0, 2))) i++; // the next NUL record is the rename/copy source path
  }
  return paths.size;
}

// Plain-English reason for a failed Sync. Returns ONLY curated text plus allowlisted values (main / master / a
// positive file count) — never raw Git output, paths, URLs or arbitrary branch names.
export function plainSyncReason(output, diag = null, { error = null } = {}) {
  if (/timed out/i.test(String(error ?? '')) || /timed out/i.test(String(output ?? ''))) {
    return 'Sync timed out before finishing — check your repository status or try again in a moment.';
  }
  if (error) return 'Sync could not start on this machine — open Developer View for details.';
  const text = String(output ?? '');
  if (/uncommitted changes exist/i.test(text)) {
    if (Number.isInteger(diag?.dirtyFileCount) && diag.dirtyFileCount > 0) {
      const n = diag.dirtyFileCount;
      const safeBranch = allowlistedBranch(diag?.branch);
      const where = safeBranch ? ` on ${safeBranch}` : ' on your current branch';
      return `${n} unsaved ${n === 1 ? 'file' : 'files'}${where} — commit or stash ${n === 1 ? 'it' : 'them'} first.`;
    }
    return 'You have unsaved changes — commit or stash them first.';
  }
  if (/no local main or master branch/i.test(text)) return 'No local main or master branch was found in this repository.';
  if (/git fetch --prune origin failed/i.test(text)) {
    return 'Could not fetch updates from origin — check your internet connection or remote sign-in.';
  }
  const co = /git checkout(?:\s+([^\s:]+))?\s+failed/i.exec(text);
  if (co) {
    const target = allowlistedBranch(co[1]) ?? allowlistedBranch(diag?.baseBranch);
    return target
      ? `Could not switch to ${target} safely — check for conflicting local edits.`
      : 'Could not switch to your base branch safely — check for conflicting local edits.';
  }
  const pl = /git pull --ff-only origin(?:\s+([^\s:]+))?\s+failed/i.exec(text);
  if (pl || /git pull --ff-only\b.*failed/i.test(text)) {
    const target = allowlistedBranch(pl?.[1]) ?? allowlistedBranch(diag?.baseBranch);
    // Only Git's own message after the runner's "(diverged? …)" wrapper is inspected, so the wrapper never counts.
    const m = /failed \(diverged\? nothing was reset or merged\):([\s\S]*)$/i.exec(text) ?? /failed:([\s\S]*)$/i.exec(text);
    const diagText = (m?.[1] ?? '').trim();
    // A "From <remote>" first line is inconclusive (truncated to one line) whatever the remote/path is called.
    if (!/^From\s+/i.test(diagText)
      && /^fatal:\s*(?:Not possible to fast-forward|Need to specify how to reconcile divergent branches)/i.test(diagText)) {
      return target
        ? `Your local ${target} branch has diverged from origin — resolve it in Git before syncing.`
        : 'Your local base branch has diverged from origin — resolve it in Git before syncing.';
    }
    return target
      ? `Could not fast-forward ${target} from origin — check your connection, sign-in, or Git history.`
      : 'Could not fast-forward your base branch from origin — check your connection, sign-in, or Git history.';
  }
  if (/not inside a Git work tree|requires the repository root/i.test(text)) {
    return 'This folder is not a Git repository root, so Sync could not run.';
  }
  if (/target is a symlink|target is not a directory/i.test(text)) {
    return 'This project folder is missing or is a symbolic link, so Sync did not run.';
  }
  return 'Sync stopped before finishing — open Developer View for the full Git message.';
}

// Kills a child's whole process group (POSIX) / process tree (Windows) without blocking the event loop.
function killChildTree(child) {
  if (!child.pid) return;
  if (POSIX) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
    return;
  }
  const tk = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', shell: false, windowsHide: true });
  tk.on('error', () => child.kill('SIGKILL'));
}

// ── Native folder picker (macOS Finder "Browse…") ──
export const FOLDER_PICKER_TIMEOUT_MS = 60_000;
const OSASCRIPT_BIN = '/usr/bin/osascript';
const FOLDER_PICKER_ARGS = ['-e', 'POSIX path of (choose folder with prompt "Choose a project folder for Mission Studio")'];
const MAX_PICKER_OUTPUT = 64 * 1024;
const PICKER_CANCEL_RE = /-128|User cancell?ed/i;

// Runs ONE picker child (argv only, shell: false) with the env it is handed — the server passes its childEnv(), never
// process.env. `track` / `untrack` register the child with the server so close() can kill it. Never rejects; resolves
// { path } | { cancelled: true } | { timedOut: true } | { error }. `command` / `args` exist so tests can run a stand-in
// child instead of opening a real Finder dialog.
export function runFolderPickerChild({ command = OSASCRIPT_BIN, args = FOLDER_PICKER_ARGS, env, timeoutMs = FOLDER_PICKER_TIMEOUT_MS, track = () => {}, untrack = () => {} } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      // detached (POSIX): the picker leads its own process group so killChildTree() (timeout / close()) reaps any
      // descendants too — otherwise a grandchild holding the output pipes survives and delays 'close'.
      child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsHide: true, detached: POSIX });
    } catch (err) {
      resolve({ error: `could not start the folder picker: ${err.message}` });
      return;
    }
    track(child);
    const bufs = { stdout: [], stderr: [] };
    let bytes = 0;
    let timedOut = false;
    let settled = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killChildTree(child);
    }, timeoutMs);
    const done = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      untrack(child);
      resolve(res);
    };
    for (const key of ['stdout', 'stderr']) {
      child[key].on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes <= MAX_PICKER_OUTPUT) bufs[key].push(chunk);
      });
    }
    child.on('error', (err) => done({ error: `folder picker failed: ${err.message}` }));
    child.on('close', (code, signal) => {
      const stdout = Buffer.concat(bufs.stdout).toString('utf8');
      const stderr = Buffer.concat(bufs.stderr).toString('utf8');
      if (timedOut) return done({ timedOut: true });
      if (code === 0) return done({ path: stdout });
      if (code === 1 && PICKER_CANCEL_RE.test(stderr)) return done({ cancelled: true });
      done({ error: `folder picker ${signal ? `was stopped (${signal})` : `exited with code ${code}`}${stderr.trim() ? `: ${firstLine(stderr.trim())}` : ''}` });
    });
  });
}

const macosFolderPicker = (ctx) => runFolderPickerChild(ctx);

// Picker output → a clean absolute path: surrounding whitespace / newline removed, trailing "/" stripped (except root).
export function normalizePickedPath(raw) {
  const p = String(raw ?? '').trim();
  if (p === '/' || !p) return p;
  return p.replace(/\/+$/, '') || '/';
}

export function createStudioServer({
  projects = [], port = DEFAULT_PORT, configPath = defaultConfigPath(), env = process.env, cancelGraceMs = 5000,
  pickFolder, pickerTimeoutMs = FOLDER_PICKER_TIMEOUT_MS, assetsDir = STUDIO_ASSETS_DIR,
  // For tests, never read from the environment: may `gh` run for a project whose origin is not on GitHub?
  allowNonGithubOriginGh = false, resolveOriginSlug = resolveGithubOriginSlugAsync,
} = {}) {
  // Every child (git, doctor probes, kaizen, CLI, folder picker) gets the loader-sanitized env — never the raw host env.
  const childEnv = () => sanitizedChildEnv(env);
  const registry = new Map(); // id -> realPath (an in-memory view of the shared on-disk registry)
  let registeredIds = new Set(); // ids on disk at the last good refresh (registry may also keep removed-but-busy ones)
  const activeJobs = new Map(); // id -> job (latest launch per project)
  const busyOps = new Map(); // id -> 'sync' | 'merge' | 'upgrade' | 'launch' (short exclusive operations)
  const liveChildren = new Set(); // sync / upgrade / folder-picker children, reaped on close()
  const liveStreams = new Set(); // open Live Engine SSE responses ({ res, poll, ping, stop }), ended on close()
  let closed = false;
  // undefined → the native macOS picker on darwin, none elsewhere; tests inject a mock or null.
  const activePicker = pickFolder === undefined ? (process.platform === 'darwin' ? macosFolderPicker : null) : typeof pickFolder === 'function' ? pickFolder : null;
  let pickingFolder = false; // single-flight: at most one picker dialog at a time
  let pickerAbort = null; // aborted by close() so an injected picker can stop too
  const isProjectBusy = (id) => activeJobs.get(id)?.status === 'running' || busyOps.has(id);

  const isRegisteredOnDisk = (targetRoot) =>
    readRegistry(configPath).some((e) => path.resolve(e) === targetRoot || (!lstatOrNull(e)?.isSymbolicLink() && entryKey(e) === targetRoot));

  // Rebuilds the in-memory view from disk so `project000 register` changes show up without a restart. Throws when the
  // registry is malformed / not a regular file (callers decide: reads keep the last good view, writes fail closed).
  // A project with live work stays reachable even if another process just unregistered it.
  // Returns the errors of registered projects that could not be inspected at all; a deleted or invalid one is not an error.
  function refreshRegistryFromDisk() {
    const next = new Map();
    const unverified = [];
    for (const p of readRegistry(configPath)) {
      const v = validateProjectDir(p);
      if (!v.error) {
        next.set(projectId(v.realPath), v.realPath);
        continue;
      }
      try {
        lstatOrNull(path.resolve(p.trim()));
      } catch (err) {
        unverified.push(err.message);
      }
    }
    registeredIds = new Set(next.keys());
    for (const [id, root] of registry) if (isProjectBusy(id) && !next.has(id)) next.set(id, root);
    registry.clear();
    for (const [id, root] of next) registry.set(id, root);
    return unverified;
  }

  // Startup: given dirs are merged into the shared registry under its lock (existing entries are never dropped).
  const given = [];
  for (const p of projects) {
    const v = validateProjectDir(p);
    if (v.error) throw new Error(v.error);
    given.push(v.realPath);
  }
  if (given.length) {
    mutateRegistry(configPath, (existing) => {
      const keys = new Set(existing.map(entryKey));
      const add = given.filter((p) => !keys.has(p) && keys.add(p));
      return add.length ? [...existing, ...add] : null;
    });
  }
  refreshRegistryFromDisk();

  // ── GitHub PR status: a per-project, per-origin, NON-BLOCKING background cache ──
  // Request paths never await a cold `gh`: they read the cache (status 'loading' while the first fetch runs) and a
  // bounded background refresh (origin check, two `gh pr list` calls, then up to MAX_PR_VIEW_LOOKUPS parallel `gh pr view`
  // calls for linked PRs past a full list, 3 s each) fills it. Open PRs are queried separately so recently closed PRs can
  // never crowd them out. Evidence is keyed by the origin it was fetched for, so a
  // changed origin never sees it. No verified GitHub origin / PROJECT000_STUDIO_NO_GH / any gh failure → 'unavailable'.
  const ghCache = new Map(); // root -> Map(originFingerprint -> entry), at most GH_MAX_ORIGIN_BUCKETS per root
  const ghBucket = (root, fp) => {
    let buckets = ghCache.get(root);
    if (!buckets) {
      buckets = new Map();
      ghCache.set(root, buckets);
    }
    let e = buckets.get(fp);
    if (!e) {
      if (buckets.size >= GH_MAX_ORIGIN_BUCKETS) buckets.delete(buckets.keys().next().value);
      // generation: bumped to disown a running refresh; only a refresh of the current generation may write to the entry.
      e = {
        status: 'idle', openPrs: [], closedPrs: [], checkedAt: null, checkedAtMs: 0, incompleteOpen: false, incompleteClosed: false,
        originSlug: null, error: null, inFlight: null, stale: true, generation: 0,
        unresolvedPrViews: 0, // linked PRs past a full list that the last refresh could not look up
        prViewCache: new Map(), // lowercase PR URL -> MERGED record only: a CLOSED PR can be reopened
      };
      buckets.set(fp, e);
    }
    return e;
  };
  const ghView = (e) => ({ status: e.status === 'idle' ? 'loading' : e.status, openPrs: e.openPrs, closedPrs: e.closedPrs, checkedAt: e.checkedAt, incompleteOpen: e.incompleteOpen, incompleteClosed: Boolean(e.incompleteClosed), unresolvedPrViews: e.unresolvedPrViews ?? 0, originSlug: e.originSlug ?? null, error: e.error, refreshing: Boolean(e.inFlight) });
  const ghUnavailable = (error) => ({ status: 'unavailable', openPrs: [], closedPrs: [], checkedAt: null, incompleteOpen: false, incompleteClosed: false, unresolvedPrViews: 0, originSlug: null, error, refreshing: false });
  const resetPrViews = (e) => {
    e.prViewCache.clear();
    e.unresolvedPrViews = 0;
  };
  const clearGhEntry = (e, error, { stampNow = false, nextStatus = 'unavailable', bumpGeneration = true } = {}) => {
    if (bumpGeneration) {
      e.generation += 1;
      e.inFlight = null;
    }
    resetPrViews(e);
    const now = new Date();
    Object.assign(e, {
      status: nextStatus, openPrs: [], closedPrs: [], incompleteOpen: false, incompleteClosed: false, originSlug: null, error,
      checkedAt: stampNow ? now.toISOString() : null, checkedAtMs: stampNow ? now.getTime() : 0, stale: !stampNow,
    });
  };
  const invalidateGithub = (root) => {
    for (const e of ghCache.get(root)?.values() ?? []) {
      e.generation += 1;
      e.stale = true;
      e.inFlight = null;
      resetPrViews(e);
    }
  };

  // Env of every `gh` child. An ambient GH_REPO / GH_HOST must never redirect a call away from its `cwd` / `--repo`.
  function ghEnv() {
    const genv = { ...childEnv(), NO_COLOR: '1', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GIT_TERMINAL_PROMPT: '0' };
    delete genv.NODE_OPTIONS;
    for (const k of Object.keys(genv)) {
      if (/^GH_(?:REPO|HOST)$/i.test(k)) delete genv[k];
    }
    return genv;
  }

  // Runs ONE live `gh` command (argv only, shell: false). Never rejects; resolves { ok, exitCode, timedOut, spawnFailed,
  // data, error }. `error` is always a fixed message: gh's stderr, the executable's path and env values never get into it.
  function runGhCommand(root, args, { timeoutMs = 15000, expectJson = false } = {}) {
    const result = (over) => ({ ok: false, exitCode: null, timedOut: false, spawnFailed: false, data: null, error: null, ...over });
    if (closed) return Promise.resolve(result({ spawnFailed: true, error: 'studio server is shutting down' }));
    return new Promise((resolve) => {
      let child;
      try {
        // detached (POSIX): gh leads its own process group, so killChildTree() also reaps its descendants.
        child = spawn(env.PROJECT000_GH_BIN || 'gh', args, {
          cwd: root, env: ghEnv(), stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsHide: true, detached: POSIX,
        });
      } catch {
        resolve(result({ spawnFailed: true, error: 'gh failed to start' }));
        return;
      }
      liveChildren.add(child);
      const chunks = [];
      let bytes = 0;
      let settled = false;
      const done = (over) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        liveChildren.delete(child);
        resolve(result(over));
      };
      const timer = setTimeout(() => {
        killChildTree(child);
        done({ timedOut: true, error: `gh timed out after ${Math.round(timeoutMs / 1000)}s` });
      }, timeoutMs);
      // Counts stdout and stderr together; false once the command is settled or over the cap.
      const withinCap = (chunk) => {
        if (settled) return false;
        bytes += chunk.length;
        if (bytes <= GH_MAX_OUTPUT) return true;
        killChildTree(child);
        done({ error: 'gh output too large' });
        return false;
      };
      child.stdout.on('data', (chunk) => {
        if (withinCap(chunk) && expectJson) chunks.push(chunk);
      });
      child.stderr.on('data', withinCap); // drained and counted, never kept
      child.on('error', () => done({ spawnFailed: true, error: 'gh failed to start' }));
      child.on('close', (code) => {
        if (code === null) return done({ error: 'gh terminated before exiting' });
        if (code !== 0) return done({ exitCode: code, error: `gh exited ${code}` });
        if (!expectJson) return done({ ok: true, exitCode: 0 });
        let data;
        try {
          data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return done({ exitCode: 0, error: 'unreadable gh output' });
        }
        return done(isPlainObject(data) ? { ok: true, exitCode: 0, data } : { exitCode: 0, error: 'unexpected gh output' });
      });
    });
  }

  // → { list } (expect 'array', every element exactly as gh sent it, so callers must validate) | { data } (expect 'object') | { error }
  function ghJson(root, args, { expect = 'array' } = {}) {
    return new Promise((resolve) => {
      let child;
      try {
        child = spawn(env.PROJECT000_GH_BIN || 'gh', args, { cwd: root, env: ghEnv(), stdio: ['ignore', 'pipe', 'pipe'], shell: false, windowsHide: true });
      } catch (err) {
        resolve({ error: err.message });
        return;
      }
      liveChildren.add(child);
      const chunks = [];
      let bytes = 0;
      let settled = false;
      const done = (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        liveChildren.delete(child);
        resolve(res);
      };
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // already gone
        }
        done({ error: `gh timed out after ${GH_TIMEOUT_MS / 1000}s` });
      }, GH_TIMEOUT_MS);
      child.stdout.on('data', (c) => {
        bytes += c.length;
        if (bytes <= GH_MAX_OUTPUT) chunks.push(c);
      });
      child.stderr.on('data', () => {});
      child.on('error', (err) => done({ error: err.message }));
      child.on('close', (code) => {
        if (code !== 0) return done({ error: `gh exited ${code}` });
        if (bytes > GH_MAX_OUTPUT) return done({ error: 'gh output too large' });
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (expect === 'object') done(isPlainObject(v) ? { data: v } : { error: 'unexpected gh output' });
          else done(Array.isArray(v) ? { list: v } : { error: 'unexpected gh output' });
        } catch {
          done({ error: 'unreadable gh output' });
        }
      });
    });
  }

  // PRs that local evidence links to, most relevant first: the latest run of each branch, the queue digest's combined PR,
  // then older runs. Only PRs of `expectedSlug` (when known), each at most once.
  function linkedPrCandidates(root, expectedSlug) {
    const latest = [];
    const older = [];
    const branches = new Set();
    for (const r of readRuns(root)) {
      const isLatest = typeof r.branch === 'string' && r.branch !== '' && !branches.has(r.branch);
      if (isLatest) branches.add(r.branch);
      (isLatest ? latest : older).push(r.pr_url);
    }
    const digest = readDigestPrMetaSafe(root);
    const seenUrls = new Set();
    const seenNums = new Set();
    const out = [];
    for (const url of [...latest, digest?.combinedPrUrl || digest?.prUrl, ...older]) {
      const c = parseGithubPrUrl(url);
      if (!c || (expectedSlug !== null && c.slug.toLowerCase() !== expectedSlug.toLowerCase())) continue;
      const key = c.url.toLowerCase();
      if (seenUrls.has(key) || seenNums.has(c.number)) continue;
      seenUrls.add(key);
      seenNums.add(c.number);
      out.push({ ...c, key });
    }
    return out;
  }

  // Refreshes ONE (root, origin) entry. The origin is re-read around every slow step: once it no longer matches the entry's
  // fingerprint, the result is discarded together with the entry. Never rejects.
  function triggerGithubRefresh(root, fp, { force = false } = {}) {
    const e = ghBucket(root, fp);
    if (force) {
      e.generation += 1;
      e.inFlight = null;
      resetPrViews(e);
    }
    if (e.inFlight) return e.inFlight;
    const gen = e.generation;
    const gitEnv = sanitizedGitEnv(env);
    const isStale = () => closed || e.generation !== gen || ghCache.get(root)?.get(fp) !== e;
    const settleUnavailable = (error) => clearGhEntry(e, error, { stampNow: true, bumpGeneration: false });
    const abortBucket = () => {
      clearGhEntry(e, null, { nextStatus: 'idle' });
      if (ghCache.get(root)?.get(fp) === e) ghCache.get(root).delete(fp);
    };
    if (e.status === 'idle') e.status = 'loading';
    e.stale = false;

    const refresh = async () => {
      const snapBefore = await readOriginSnapshotAsync(root, gitEnv);
      if (isStale()) return;
      if (snapBefore.fingerprint !== fp) {
        abortBucket();
        return;
      }
      const originInfo = await resolveOriginSlug(root, { env: childEnv() });
      if (isStale()) return;
      const snapAfter = await readOriginSnapshotAsync(root, gitEnv);
      if (isStale()) return;
      // Equal fingerprints alone miss an origin that changed and changed back while it was being resolved: the resolver
      // must also have seen the same repository as the snapshot.
      const { ok, kind } = originInfo;
      const sameIdentity = !ok || kind === 'no-origin'
        || (kind === snapBefore.kind && (kind !== 'github' || snapBefore.slug.toLowerCase() === originInfo.slug.toLowerCase()));
      if (snapAfter.fingerprint !== fp || !sameIdentity) {
        abortBucket();
        return;
      }
      if (!ok || kind === 'no-origin' || (kind === 'non-github' && !allowNonGithubOriginGh)) {
        settleUnavailable(originInfo.error || (kind === 'non-github' ? 'origin is not a GitHub remote' : 'no origin remote'));
        return;
      }
      const expectedSlug = kind === 'github' ? originInfo.slug : null;
      const repoArgs = expectedSlug ? ['--repo', `github.com/${expectedSlug}`] : [];
      const [openRes, closedRes] = await Promise.all([
        ghJson(root, ['pr', 'list', ...repoArgs, '--state', 'open', '--limit', String(GH_OPEN_LIMIT), '--json', GH_OPEN_PR_FIELDS]),
        ghJson(root, ['pr', 'list', ...repoArgs, '--state', 'closed', '--limit', String(GH_CLOSED_LIMIT), '--json', GH_CLOSED_PR_FIELDS]),
      ]);
      if (isStale()) return;
      if (!openRes.list || !closedRes.list) {
        settleUnavailable(openRes.error || closedRes.error || 'gh unavailable');
        return;
      }
      // One bad record discards both lists: dropping only that record could hide unresolved work.
      if (!openRes.list.every((p) => isStrictGhPrRecord(p, { expectedSlug, allowedStates: OPEN_STATES }))
        || !closedRes.list.every((p) => isStrictGhPrRecord(p, { expectedSlug, allowedStates: CLOSED_STATES }))) {
        settleUnavailable('GitHub returned an invalid or mismatched pull request record');
        return;
      }

      // Stage 2: linked PRs that a full list may have cut off are looked up one by one, within a fixed budget.
      const incompleteOpen = openRes.list.length >= GH_OPEN_LIMIT;
      const incompleteClosed = closedRes.list.length >= GH_CLOSED_LIMIT;
      const openPrs = [...openRes.list];
      const closedPrs = [...closedRes.list];
      let unresolvedPrViews = 0;
      const knownUrls = new Set([...openPrs, ...closedPrs].map((p) => p.url.toLowerCase()));
      const knownNums = new Set([...openPrs, ...closedPrs].map((p) => p.number));
      const cache = e.prViewCache;
      if (!incompleteClosed) cache.clear(); // a complete closed list already contains every merged PR
      for (const [key, pr] of cache) {
        if (knownUrls.has(key) || knownNums.has(pr.number)) cache.delete(key);
      }
      if (incompleteOpen || incompleteClosed) {
        const uncached = [];
        for (const c of linkedPrCandidates(root, expectedSlug)) {
          if (knownUrls.has(c.key) || knownNums.has(c.number)) continue;
          const cached = cache.get(c.key); // always empty here unless the closed list is full
          if (!cached) {
            uncached.push(c);
            continue;
          }
          closedPrs.push(cached);
          knownUrls.add(c.key);
          knownNums.add(c.number);
        }
        const batch = uncached.slice(0, MAX_PR_VIEW_LOOKUPS);
        unresolvedPrViews = uncached.length - batch.length;
        if (batch.length > 0 && !isStale()) {
          const views = await Promise.all(batch.map((c) => (
            ghJson(root, ['pr', 'view', String(c.number), ...repoArgs, '--json', PR_VIEW_FIELDS], { expect: 'object' }))));
          if (isStale()) return;
          batch.forEach((c, i) => {
            const pr = isStrictGhPrRecord(views[i].data, { expectedNumber: c.number, expectedSlug });
            if (!pr) {
              unresolvedPrViews += 1;
              return;
            }
            (pr.state === 'OPEN' ? openPrs : closedPrs).push(pr);
            if (pr.state !== 'MERGED' || !incompleteClosed) return;
            if (!cache.has(c.key) && cache.size >= MAX_PR_VIEW_CACHE) cache.delete(cache.keys().next().value);
            cache.set(c.key, pr);
          });
        }
      }

      const snapFinal = await readOriginSnapshotAsync(root, gitEnv);
      if (isStale()) return;
      if (snapFinal.fingerprint !== fp) {
        abortBucket();
        return;
      }
      const now = new Date();
      Object.assign(e, {
        status: 'ok', openPrs, closedPrs, incompleteOpen, incompleteClosed, unresolvedPrViews,
        originSlug: expectedSlug, error: null, checkedAt: now.toISOString(), checkedAtMs: now.getTime(),
      });
    };
    const task = refresh()
      .catch(() => {
        if (!isStale()) settleUnavailable('GitHub check failed');
      })
      .finally(() => {
        if (e.inFlight === task) e.inFlight = null;
      });
    e.inFlight = task;
    return task;
  }

  // Cache key of the verified origin, or null. Needs the full Git facts: `s.git` carries no fingerprint.
  const originKeyOf = (git) => (git?.hasOrigin ? git.originFingerprint : null);
  // Why GitHub cannot be consulted for this origin key, or null when it can.
  const ghBlockedReason = (fp) => {
    if (env.PROJECT000_STUDIO_NO_GH) return 'GitHub checks disabled (PROJECT000_STUDIO_NO_GH)';
    return typeof fp === 'string' && fp ? null : 'no origin remote';
  };

  // Cached GitHub view for a project, starting a background refresh when cold, stale, or forced — NEVER awaited here.
  function getGithubPrsCached(root, git, { refresh = false } = {}) {
    const fp = originKeyOf(git);
    const blocked = ghBlockedReason(fp);
    if (blocked) return ghUnavailable(blocked);
    const e = ghBucket(root, fp);
    if (!closed && (refresh || e.stale || e.status === 'idle' || Date.now() - e.checkedAtMs > GH_TTL_MS)) triggerGithubRefresh(root, fp, { force: refresh });
    return ghView(e);
  }

  // The view for the origin a request started with. Strictly read-only: never starts a refresh or creates an entry.
  function readGithubViewReadOnly(root, fp) {
    const blocked = ghBlockedReason(fp);
    if (blocked) return ghUnavailable(blocked);
    const e = ghCache.get(root)?.get(fp);
    return e ? ghView(e) : ghUnavailable('origin changed during request');
  }

  // The cached PRs only, under the same availability rules as getGithubPrsCached: never starts a refresh, null when unknown.
  function cachedGithubFor(root, git) {
    const fp = originKeyOf(git);
    if (ghBlockedReason(fp)) return null;
    const e = ghCache.get(root)?.get(fp);
    return e && e.status === 'ok' ? ghView(e) : null;
  }

  function playbackFor(root, { github, git, maxItems }) {
    const runs = readRunsSafe(root);
    const attempts = readAttemptsSafe(root);
    const planReviews = readPlanReviewsSafe(root);
    return {
      ...buildPrPlayback({ runs: runs.entries, attempts: attempts.entries, planReviews: planReviews.entries, github, digestMeta: readDigestPrMetaSafe(root), git, maxItems }),
      runsStatus: runs.status,
      runsError: runs.error,
      attemptsStatus: attempts.status,
      attemptsError: attempts.error,
      planReviewsStatus: planReviews.status,
      planReviewsError: planReviews.error,
    };
  }

  // The displayed crew must name the models POST /launch really uses. The launch hands the saved choice to the CLI as
  // PROJECT000_MODEL_BUILD, so it is resolved here through the same env slot and only its source label is changed.
  function applyProjectPickerToCrew(brief, queue, projSettings, ce) {
    if (!projSettings?.modelBuild) return { crew: crewModels(brief, ce), crewByGear: crewByGearFor(brief, queue, ce) };
    const pickerEnv = { ...ce, PROJECT000_MODEL_BUILD: projSettings.modelBuild };
    const relabel = (c) => (c.builderSource === 'env' ? { ...c, builderSource: 'project picker' } : c);
    const relabelBatch = (c) => ({ ...relabel(c), items: c.items.map(relabel) });
    const byGear = crewByGearFor(brief, queue, pickerEnv);
    return {
      crew: relabel(crewModels(brief, pickerEnv)),
      crewByGear: { single: relabel(byGear.single), queue: relabelBatch(byGear.queue), mission: relabelBatch(byGear.mission) },
    };
  }

  // One project's input for buildOsWraps. The ack needs no Git facts, so it reads the logbooks without waiting for any.
  async function wrapSnapshot(root, withGit) {
    const git = withGit ? await gitInfoAsync(root, sanitizedGitEnv(env)).catch(() => null) : null;
    const runs = readRunsSafe(root);
    const attempts = readAttemptsSafe(root);
    const planReviews = readPlanReviewsSafe(root);
    return {
      id: projectId(root),
      name: projectName(root),
      runs: runs.entries,
      attempts: attempts.entries,
      planReviews: planReviews.entries,
      readErrors: Object.entries({ runs, attempts, plan_reviews: planReviews })
        .filter(([, res]) => res.status === 'error')
        .map(([source, res]) => ({ source, error: res.error })),
      digestMeta: readDigestPrMetaSafe(root),
      git,
      github: cachedGithubFor(root, git),
    };
  }

  // Shared by GET /api/wraps and its ack, so both judge the same projects by the same rules. readErrors: failures that leave
  // the set of projects itself in doubt, so the wrap is incomplete even when every project it does show reads cleanly.
  async function collectWrapInputs(snapshotNow, { withGit = false } = {}) {
    let readErrors;
    try {
      readErrors = refreshRegistryFromDisk().map((error) => ({ source: 'project', error }));
    } catch (err) {
      readErrors = [{ source: 'registry', error: err.message }]; // the last good view is shown, but may be out of date
    }
    // A project removed while its job still runs stays reachable, but is no longer part of the founder's wrap.
    const roots = [...registry].filter(([rid, r]) => registeredIds.has(rid) && validateProjectDir(r).realPath === r).map(([, r]) => r);
    const snapshots = await Promise.all(roots.map((r) => wrapSnapshot(r, withGit)));
    return {
      snapshots,
      readErrors,
      incomplete: readErrors.length > 0 || snapshots.some((s) => s.readErrors.length > 0),
      latestObservedMs: latestObservedEventMs(snapshots, snapshotNow),
      latestAckableMs: latestAckableEventMs(snapshots, snapshotNow),
    };
  }

  // Doctor's GitHub CLI probe (`gh --version` + `gh auth status`, up to 5 s each) never runs on the request path either:
  // the first state read shows a non-required "checking…" row while one background probe fills a short-lived cache.
  const ghDoctor = { result: null, checkedAtMs: 0, inFlight: null };
  function ghDoctorCheckCached() {
    if (!closed && !ghDoctor.inFlight && (!ghDoctor.result || Date.now() - ghDoctor.checkedAtMs > GH_TTL_MS)) {
      ghDoctor.inFlight = ghDoctorCheckAsync(childEnv())
        .catch((err) => [{ id: 'gh', status: 'WARN', required: false, detail: `gh check failed: ${firstLine(err?.message ?? String(err))}`, fix: null }])
        .then((r) => {
          ghDoctor.result = r;
          ghDoctor.checkedAtMs = Date.now();
        })
        .finally(() => {
          ghDoctor.inFlight = null;
        });
    }
    return ghDoctor.result ?? [{ id: 'gh', status: 'WARN', required: false, detail: 'GitHub CLI check is running in the background — refresh in a moment', fix: null, pending: true }];
  }

  const runningJobOf = (id) => {
    const j = activeJobs.get(id);
    return j?.status === 'running' ? j : null;
  };

  // Rail summary: unresolved decisions + running job, computed from the FULL receipt history (never a historical count).
  // studioSettingsRes: a full readStudioSettings() result, so a list reads the file once and keeps its status.
  async function listSummaryAsync(root, ce, studioSettingsRes = null) {
    const s = await summarizeAsync(root, ce);
    const github = getGithubPrsCached(root, s.gitFull);
    const settingsRes = studioSettingsRes ?? readStudioSettings(configPath);
    const runsRes = readRunsSafe(root);
    const live = readLiveState(root);
    const board = classifyBoardRuns(s.runs, s.gitFull, github, {
      dismissedRuns: projectDismissedRunsFor(settingsRes.settings, root), nowMs: Date.now(), digestMeta: s.digestMeta,
    });
    const { boardSummary } = board;
    const { headSha: _omit, ...project } = s.project;
    const job = runningJobOf(projectId(root));
    return {
      ...project,
      briefClosedReason: resolveBriefClosedReason(s.brief, s.runs, s.gitFull, s.git, github, s.digestMeta),
      activeCount: boardSummary.activeCount,
      needsEyeCount: boardSummary.needsEyeCount,
      readyCount: boardSummary.readyCount,
      openPrCount: boardSummary.openPrCount,
      staleNeedsEyeCount: board.staleNeedsEyeCount,
      dismissedCount: board.dismissedCount,
      activeCards: activeCardsOf(board),
      githubStatus: github.status,
      githubRefreshing: Boolean(github.refreshing),
      runsStatus: runsRes.status,
      dismissedSettingsStatus: settingsRes.status,
      liveActive: Boolean(live?.active === true && !live?.stale),
      runningJobId: job?.jobId ?? null,
      runningMode: job?.mode ?? null,
    };
  }

  const listAllAsync = () => {
    const settingsRes = readStudioSettings(configPath);
    return Promise.all([...registry.values()].map((root) => listSummaryAsync(root, childEnv(), settingsRes)));
  };

  // Stop: SIGTERM the job's whole process group (POSIX) / taskkill the tree (Windows), then give the CLI's watchdog
  // supervisor `cancelGraceMs` to kill its detached worker group and confirm it is gone. Only if the CLI is still alive
  // after the grace window is it SIGKILLed — and then worker cleanup is unverifiable, so the job says so.
  function terminateJob(job) {
    const pid = job.child.pid;
    if (!pid || job.status !== 'running' || job.stopping) return;
    job.stopping = true;
    if (POSIX) {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        job.child.kill('SIGTERM');
      }
    } else {
      stopJobWindows(job);
    }
    job.killTimer = setTimeout(() => {
      if (job.status !== 'running') return;
      job.forcedKill = true;
      job.cleanupWarning = FORCED_KILL_WARNING;
      if (!POSIX) return void job.child.kill('SIGKILL');
      for (const target of [-pid, pid]) {
        try {
          process.kill(target, 'SIGKILL');
        } catch {
          // already gone
        }
      }
    }, cancelGraceMs);
  }

  // Spawns the CLI with a fixed argv (shell: false) and tracks the live stage + completion evidence from its output.
  // detached (POSIX): the CLI leads its own process group so Stop/shutdown can signal the entire tree.
  // extraEnv: per-launch additions to the child's env (the saved project model choice).
  function startJob(root, plan, extraEnv = null) {
    const child = spawn(process.execPath, [CLI_PATH, ...plan.argv], {
      cwd: root,
      env: { ...childEnv(), ...(extraEnv || {}), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      detached: POSIX,
      windowsHide: true,
    });
    const job = {
      jobId: crypto.randomBytes(6).toString('hex'),
      mode: plan.mode,
      branch: plan.branch,
      dryRun: plan.dryRun,
      pr: plan.pr,
      status: 'running',
      stage: 'sync',
      exitCode: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      cancelled: false,
      stopping: false,
      forcedKill: false,
      cleanupWarning: null,
      planVerdict: null,
      planSaved: false,
      prUrl: null,
      stepStatus: initialStepStatus(plan),
      killTimer: null,
      logLines: [],
      child,
    };
    const onLine = (raw) => noteJobLine(job, raw);
    for (const stream of [child.stdout, child.stderr]) {
      let buf = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        buf += chunk;
        const parts = buf.split('\n');
        buf = parts.pop();
        for (const l of parts) onLine(l);
      });
      stream.on('end', () => {
        if (buf) onLine(buf);
        buf = '';
      });
    }
    const finish = (code) => {
      // Set before the status flips, so a poller never sees a finished job without its (confirmed) PR link.
      if (job.status === 'running' && code === 0) job.prUrl = confirmedPrUrl(root, job);
      closeJob(job, code);
      invalidateGithub(root); // a finished job may have opened a PR: the next state read refreshes in the background
    };
    child.on('error', (err) => {
      onLine(`ERROR  ${err.message}`);
      finish(1);
    });
    child.on('close', (code) => {
      if (!job.stopping || !POSIX || !child.pid) return finish(code);
      // A stopped job is reported finished only after its process group is confirmed gone (ESRCH); a survivor is
      // SIGKILLed and the stop is flagged unconfirmed instead of "clean".
      waitGroupGone(child.pid, 1000).then((gone) => {
        if (!gone) {
          job.cleanupWarning ??= CLEANUP_UNCONFIRMED;
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            // already gone
          }
        }
        finish(code);
      });
    });
    return job;
  }

  // Short, tracked, read-only git diagnostic (failed-Sync reason): sanitized + hardened env, bounded time and output,
  // reaped on close(). Never spawns once the server is closing.
  function runGitTracked(root, args, { timeoutMs = 5000 } = {}) {
    if (closed) return Promise.resolve({ status: null, stdout: '', stderr: '', error: new Error('server closed') });
    return new Promise((resolve) => {
      let child;
      try {
        child = spawn('git', hardenedGitArgs(args), {
          cwd: root,
          env: hardenedGitEnv(sanitizedGitEnv(env)),
          stdio: ['ignore', 'pipe', 'pipe'],
          shell: false,
          detached: process.platform !== 'win32',
          windowsHide: true,
        });
      } catch (err) {
        resolve({ status: null, stdout: '', stderr: '', error: err });
        return;
      }
      liveChildren.add(child);
      const bufs = { stdout: [], stderr: [] };
      let bytes = 0;
      let failure = null;
      let settled = false;
      const timer = setTimeout(() => {
        failure ??= new Error(`timed out after ${timeoutMs}ms`);
        killChildTree(child);
      }, timeoutMs);
      const finish = (status) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        liveChildren.delete(child);
        resolve({
          status: failure ? null : status,
          stdout: Buffer.concat(bufs.stdout).toString('utf8'),
          stderr: Buffer.concat(bufs.stderr).toString('utf8'),
          error: failure,
        });
      };
      for (const key of ['stdout', 'stderr']) {
        child[key].on('data', (chunk) => {
          bytes += chunk.length;
          if (bytes <= MAX_GIT_DIAG_OUTPUT) bufs[key].push(chunk);
          else if (!failure) {
            failure = new Error('output too large');
            killChildTree(child);
          }
        });
      }
      child.on('error', (err) => {
        failure ??= err;
        finish(null);
      });
      child.on('close', (code) => finish(code));
    });
  }

  // Runs a short CLI command (sync / upgrade) off the event loop: argv-only spawn, sanitized env, bounded time + output.
  // Resolves { exitCode, stdout, stderr, error } — exitCode is null on spawn failure or timeout.
  function runCliAsync(argv, { cwd, env: baseEnv = env, timeoutMs = 30000 }) {
    return new Promise((resolve) => {
      let child;
      try {
        child = spawn(process.execPath, [CLI_PATH, ...argv], {
          cwd,
          env: { ...sanitizedChildEnv(baseEnv), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
          stdio: ['ignore', 'pipe', 'pipe'],
          shell: false,
          detached: POSIX,
          windowsHide: true,
        });
      } catch (err) {
        resolve({ exitCode: null, stdout: '', stderr: '', error: err.message });
        return;
      }
      liveChildren.add(child);
      const bufs = { stdout: [], stderr: [] };
      let bytes = 0;
      let timedOut = false;
      let spawnErr = null;
      let settled = false;
      const timer = setTimeout(() => {
        timedOut = true;
        killChildTree(child);
      }, timeoutMs);
      const done = (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        liveChildren.delete(child);
        resolve({
          exitCode: timedOut || spawnErr ? null : code,
          stdout: Buffer.concat(bufs.stdout).toString('utf8'),
          stderr: Buffer.concat(bufs.stderr).toString('utf8'),
          error: timedOut ? `timed out after ${Math.round(timeoutMs / 1000)}s` : spawnErr?.message ?? null,
        });
      };
      for (const key of ['stdout', 'stderr']) {
        child[key].on('data', (chunk) => {
          bytes += chunk.length;
          if (bytes <= MAX_CLI_OUTPUT) bufs[key].push(chunk);
        });
      }
      child.on('error', (err) => {
        spawnErr = err;
        done(null);
      });
      child.on('close', (code) => done(code));
    });
  }

  // Runs `project000 sync` and explains a failure in plain words. The caller must already hold the project's busyOps claim.
  async function runProjectSync(root) {
    // Sync and its diagnostics share one sanitized Git env, so both always inspect the same repository and index.
    const r = await runCliAsync(['sync', root], { cwd: root, env: sanitizedGitEnv(env), timeoutMs: 30000 });
    invalidateGithub(root);
    const output = `${r.stdout}${r.stderr}`.trim() || r.error || '';
    let diag = null;
    if (r.exitCode !== 0 && !closed && /uncommitted changes exist/i.test(output)) {
      const [statusRes, brRes] = await Promise.all([
        runGitTracked(root, ['status', '--porcelain=v1', '-z', '-uall']),
        runGitTracked(root, ['symbolic-ref', '-q', 'HEAD']),
      ]);
      diag = {};
      // A count is trusted only from a complete, successful status run.
      if (statusRes.status === 0 && !statusRes.error) diag.dirtyFileCount = countPorcelainZPaths(statusRes.stdout);
      if (brRes.status === 0 && !brRes.error) {
        const ref = brRes.stdout.replace(/\r?\n$/, '');
        diag.branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null;
      }
    }
    const reason = r.exitCode === 0 ? null : plainSyncReason(output, diag, { error: r.error });
    return { ok: r.exitCode === 0, exitCode: r.exitCode, output, reason };
  }

  // Registered and still the same real directory? Anything that cannot be read counts as no.
  const projectStillValid = (root) => {
    try {
      return isRegisteredOnDisk(root) && validateProjectDir(root).realPath === root;
    } catch {
      return false;
    }
  };
  const externalRunActive = (root) => {
    const live = readLiveState(root);
    return live?.active === true && !live?.stale;
  };
  const sameGithubOrigin = (now, origin) => now.ok && now.kind === 'github' && now.slug.toLowerCase() === origin.slug.toLowerCase();
  const worktreeStatus = (root) => runGitTracked(root, ['status', '--porcelain=v1', '-z', '-uall']);
  const isCleanStatus = (r) => r.status === 0 && !r.error && r.stdout === '';

  // Merges one confirmed PR on GitHub (phase 1), then syncs the local base branch (phase 2). Fail-closed: `merged` is
  // true only once GitHub reports the approved head as MERGED, null when the outcome is unknown; `synced` is true only
  // once that merge commit is on the local base branch. The caller validated the input and holds the busyOps claim.
  async function mergeAndSync(api, root, { number, expectedHeadSha, mergeMethod }) {
    const gitEnv = sanitizedGitEnv(env);
    const failPre = (status, reasonCode, error, extra = {}) =>
      api(status, { ok: false, merged: false, mergeState: 'blocked', synced: false, reasonCode, error, ...extra });
    const runsUnreadable = (res) => res.status === 'error' || (res.malformed ?? 0) > 0;
    const failRuns = () => failPre(409, 'runs_unreadable', 'Local Studio run history could not be read or contains malformed records.');

    // Local facts, before anything talks to GitHub.
    if (env.PROJECT000_STUDIO_NO_GH) return failPre(409, 'gh_disabled', 'GitHub checks are disabled (PROJECT000_STUDIO_NO_GH).');
    if (externalRunActive(root)) {
      return failPre(409, 'external_run_active', 'An external project000 run is active for this project — wait for it to finish before merging.');
    }
    if (runsUnreadable(readRunsSafe(root))) return failRuns();
    // allowNonGithubOriginGh never applies here.
    const origin = await resolveOriginSlug(root, { env: childEnv() });
    if (!origin.ok || origin.kind !== 'github') {
      return failPre(409, 'non_github_origin', origin.error || 'Repository origin must be a canonical GitHub remote.');
    }
    const git = await gitInfoAsync(root, gitEnv);
    if (!git.statusOk || git.dirtyCount !== 0) {
      return failPre(409, 'local_git_not_clean', 'Local working tree has uncommitted changes or unreadable status — commit or stash before merging.');
    }
    if (!git.baseBranch) return failPre(409, 'base_branch_missing', 'No local main or master base branch found.');
    if (!Array.isArray(git.stashedBranches)) return failPre(409, 'stash_status_unknown', 'Local parked-stash status could not be verified.');
    if (!git.hasOrigin || typeof git.originFingerprint !== 'string' || !git.originFingerprint) {
      return failPre(409, 'non_github_origin', 'Repository origin fingerprint could not be verified.');
    }

    // The PR as GitHub sees it now.
    const viewLivePr = (fields) =>
      runGhCommand(root, ['pr', 'view', String(number), '--repo', `github.com/${origin.slug}`, '--json', fields], { timeoutMs: 15000, expectJson: true });
    const strictPr = (data) => isStrictGhPrRecord(data, { expectedNumber: number, expectedSlug: origin.slug });
    const isExpectedHead = (pr) => typeof pr.headRefOid === 'string' && pr.headRefOid.toLowerCase() === expectedHeadSha.toLowerCase();
    const ghRes = await viewLivePr(PR_VIEW_FIELDS);
    if (!ghRes.ok) return failPre(502, 'gh_view_failed', ghRes.error || 'Unable to fetch live pull request status from GitHub.');
    const livePr = strictPr(ghRes.data);
    if (!livePr) return failPre(502, 'gh_view_invalid', 'GitHub returned an invalid or mismatched pull request record.');
    if (!isExpectedHead(livePr)) {
      return failPre(409, 'head_sha_changed', 'New commits were pushed after you opened the confirmation dialog — refresh and re-verify before merging.');
    }

    // Everything local again, strictly one step after the other so that the working tree is read last.
    const originChanged = () => failPre(409, 'origin_changed', 'Repository origin changed while verifying this pull request.');
    if (!sameGithubOrigin(await resolveOriginSlug(root, { env: childEnv() }), origin)) return originChanged();
    const gitNow = await gitInfoAsync(root, gitEnv);
    if (!gitNow.hasOrigin || gitNow.originFingerprint !== git.originFingerprint) return originChanged();
    if (!gitNow.statusOk || gitNow.dirtyCount !== 0) {
      return failPre(409, 'local_git_not_clean', 'Local working tree changed while verifying this pull request.');
    }
    if (!gitNow.baseBranch || gitNow.baseBranch !== git.baseBranch) {
      return failPre(409, 'base_branch_missing', 'Local base branch changed while verifying this pull request.');
    }
    if (!Array.isArray(gitNow.stashedBranches)) return failPre(409, 'stash_status_unknown', 'Local parked-stash status could not be verified.');
    if (!isCleanStatus(await worktreeStatus(root))) {
      return failPre(409, 'local_git_not_clean', 'Local working tree changed right before merging.');
    }
    // NO await from here until `gh pr merge` has been spawned.
    if (closed) return api(503, { ok: false, merged: false, mergeState: 'blocked', synced: false, error: 'studio server is shutting down' });
    if (!projectStillValid(root)) return failPre(404, 'project_unavailable', 'project path is no longer registered or valid');
    if (externalRunActive(root)) return failPre(409, 'external_run_active', 'An external project000 run became active before merging.');
    const runsNow = readRunsSafe(root);
    if (runsUnreadable(runsNow)) return failRuns();
    const matchNow = findMatchingRunForPr(runsNow.entries, readDigestPrMetaSafe(root), livePr);
    const readinessNow = evaluateMergeReadiness(livePr, { git: gitNow, ...matchNow });
    if (!readinessNow.eligible) return failPre(409, readinessNow.reasonCode, readinessNow.reason, { checks: readinessNow.checks });

    // Phase 1. Never --admin, --auto or --delete-branch.
    const mergeRes = await runGhCommand(
      root,
      ['pr', 'merge', String(number), '--repo', `github.com/${origin.slug}`, `--${mergeMethod}`, '--match-head-commit', expectedHeadSha],
      { timeoutMs: 30000, expectJson: false },
    );
    invalidateGithub(root); // whatever the outcome, cached PR lists can no longer be trusted
    const facts = { number, url: livePr.url, method: mergeMethod, headSha: expectedHeadSha };
    const notConfirmed = (status, merged, mergeState, reasonCode, error) =>
      api(status, { ok: false, merged, mergeState, synced: false, ...facts, reasonCode, error });
    if (mergeRes.timedOut) {
      return notConfirmed(504, null, 'uncertain', 'merge_timeout_uncertain',
        'GitHub merge timed out after submission — check GitHub to confirm whether the pull request merged before retrying.');
    }
    if (!mergeRes.ok && mergeRes.exitCode === null && !mergeRes.spawnFailed) {
      return notConfirmed(502, null, 'uncertain', 'merge_outcome_uncertain',
        'GitHub merge was interrupted after submission — check GitHub to confirm whether the pull request merged before retrying.');
    }
    if (!mergeRes.ok || mergeRes.exitCode !== 0) {
      return notConfirmed(502, false, 'failed', 'merge_failed', mergeRes.error || 'GitHub refused to merge the pull request.');
    }
    // Exit 0 proves nothing: gh may only have queued the merge, or the PR was already merged with another head.
    const postRes = await viewLivePr(`${PR_VIEW_FIELDS},mergeCommit`);
    const postPr = postRes.ok ? strictPr(postRes.data) : null;
    if (postPr?.state === 'OPEN') {
      return notConfirmed(202, false, 'pending', 'merge_pending',
        'GitHub accepted the merge request, but the pull request is still open (for example, waiting in a merge queue) — local sync did not run.');
    }
    if (postPr?.state !== 'MERGED' || !isExpectedHead(postPr) || postPr.baseRefName !== git.baseBranch || postPr.headRefName !== livePr.headRefName) {
      return notConfirmed(502, null, 'uncertain', 'merge_outcome_uncertain',
        'GitHub merge command exited 0, but Studio could not confirm the approved pull request head and base were merged — check GitHub before running project000 sync.');
    }
    const oid = postRes.data?.mergeCommit?.oid;
    const mergeCommitOid = typeof oid === 'string' && FULL_COMMIT_RE.test(oid) ? oid : null;

    // Phase 2. The PR is merged, so every reply from here on says so. The merge took a while: re-check before touching Git.
    const mergedReply = (synced, syncReason, { exitCode = null, output = '' } = {}) => api(200, {
      ok: synced, merged: true, mergeState: 'merged', synced, ...facts, mergeCommitOid, syncExitCode: exitCode, syncReason, syncOutput: output,
    });
    const partialMerged = (syncReason, syncRes) => mergedReply(false, syncReason, syncRes);
    const shuttingDown = () => partialMerged('Merged on GitHub, but Studio is shutting down — run project000 sync to finish.');
    const originMoved = () => partialMerged('Merged on GitHub, but the repository origin changed — local sync was skipped for safety.');
    if (closed) return shuttingDown();
    if (!sameGithubOrigin(await resolveOriginSlug(root, { env: childEnv() }), origin)) return originMoved();
    const gitPreSync = await gitInfoAsync(root, gitEnv);
    if (!gitPreSync.hasOrigin || gitPreSync.originFingerprint !== git.originFingerprint) return originMoved();
    if (!gitPreSync.statusOk || gitPreSync.dirtyCount !== 0 || gitPreSync.baseBranch !== git.baseBranch) {
      return partialMerged('Merged on GitHub, but local Git state changed — resolve it and run project000 sync.');
    }
    const statusPreSync = await worktreeStatus(root);
    if (closed) return shuttingDown(); // a closing server fails the status check too
    if (!isCleanStatus(statusPreSync)) {
      return partialMerged('Merged on GitHub, but local working tree changed — resolve it and run project000 sync.');
    }
    // NO await from here until the sync has been spawned.
    if (!projectStillValid(root)) {
      return partialMerged('Merged on GitHub, but the project folder is no longer registered or valid — local sync was skipped for safety.');
    }
    if (externalRunActive(root)) {
      return partialMerged('Merged on GitHub, but an external project000 run is active — run project000 sync once it finishes.');
    }
    const syncRes = await runProjectSync(root);
    const gitAfter = await gitInfoAsync(root, gitEnv).catch(() => null);
    if (!closed && gitAfter) {
      const fp = originKeyOf(gitAfter);
      if (fp && !ghBlockedReason(fp)) triggerGithubRefresh(root, fp, { force: true });
    }
    if (!syncRes.ok) return partialMerged(syncRes.reason || 'Merged on GitHub, but local sync failed — run project000 sync to finish.', syncRes);
    if (!mergeCommitOid) {
      return partialMerged('Merged on GitHub, but GitHub did not return the merge commit ID needed to verify local sync — run project000 sync to confirm.', syncRes);
    }
    // Sync exits 0 without pulling when the remote-tracking base ref is missing.
    const landedOnBase = Boolean(gitAfter && gitAfter.statusOk && gitAfter.branch === git.baseBranch && commitOnBase(mergeCommitOid, gitAfter));
    if (!landedOnBase) {
      return partialMerged('Merged on GitHub, but local sync did not pull the confirmed merge commit onto your base branch — check your Git fetch configuration and run project000 sync.', syncRes);
    }
    return mergedReply(true, null, syncRes);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (!res.headersSent) send(res, 500, { error: `internal error: ${err.message}` });
      else res.destroy();
    });
  });

  function send(res, status, body, headers = {}) {
    const isJson = !Buffer.isBuffer(body) && typeof body !== 'string';
    const payload = isJson ? JSON.stringify(body) : body;
    res.writeHead(status, {
      'X-Content-Type-Options': 'nosniff',
      ...(isJson ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
      ...headers,
      'Content-Length': Buffer.byteLength(payload),
    });
    res.end(payload);
  }

  function readJson(req, limit = MAX_BODY) {
    return new Promise((resolve) => {
      // Over-cap bodies are drained (never buffered) so the 413 reaches the client cleanly.
      const chunks = [];
      let size = 0;
      let tooBig = Number(req.headers['content-length'] ?? 0) > limit;
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) tooBig = true;
        if (!tooBig) chunks.push(c);
      });
      req.on('end', () => {
        if (tooBig) return resolve({ status: 413 });
        const raw = Buffer.concat(chunks).toString('utf8');
        if (!raw.trim()) return resolve({ body: {} });
        try {
          resolve({ body: JSON.parse(raw) });
        } catch {
          resolve({ status: 400 });
        }
      });
      req.on('error', () => resolve({ status: 400 }));
    });
  }

  async function handle(req, res) {
    const host = req.headers.host;
    if (typeof host !== 'string' || !HOST_RE.test(host)) return send(res, 403, { error: 'forbidden: invalid host' });
    const method = req.method ?? 'GET';
    if (MUTATING.has(method)) {
      const origin = req.headers.origin;
      if (req.headers['x-project000-studio'] !== '1' || (origin !== undefined && !ORIGIN_RE.test(origin))) {
        return send(res, 403, { error: 'forbidden: missing studio header or invalid origin' }, { 'Cache-Control': 'no-store' });
      }
    }
    // Matched on the raw request path, before any normalized route: URL parsing would already have resolved `..`
    // segments, turning `/assets/..` into the home page or an allowed asset name.
    const rawPath = (req.url ?? '/').split('?', 1)[0];
    if (rawPath.startsWith('/assets/')) {
      const name = rawPath.slice('/assets/'.length);
      const bytes = method === 'GET' ? readStudioAsset(assetsDir, name) : null;
      if (!bytes) return send(res, 404, { error: 'not found' }, { 'Cache-Control': 'no-store' });
      const { contentType, sandbox } = STUDIO_ASSET_MAP[name];
      return send(res, 200, bytes, {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
        ...(sandbox ? { 'Content-Security-Policy': "default-src 'none'; sandbox" } : {}),
      });
    }

    const url = new URL(req.url ?? '/', `http://${HOST}`);
    const p = url.pathname;
    if (p === '/' && method === 'GET') {
      return send(res, 200, renderStudioAppHtml(), {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': STUDIO_CSP,
      });
    }
    if (p === '/favicon.ico' && method === 'GET') {
      return send(res, 204, '', { 'Cache-Control': 'no-store' });
    }
    if (!p.startsWith('/api/')) return send(res, 404, { error: 'not found' });

    const api = (status, body, headers = {}) => send(res, status, body, { 'Cache-Control': 'no-store', ...headers });
    // Parsed JSON object body, or null after the 413 / 400 reply has been sent.
    const jsonBody = async (limit = MAX_BODY) => {
      const { status, body } = await readJson(req, limit);
      if (status === 413) return void api(413, { error: `request body exceeds ${limit} bytes` });
      if (status) return void api(400, { error: 'invalid JSON body' });
      if (!body || typeof body !== 'object' || Array.isArray(body)) return void api(400, { error: 'JSON object body required' });
      return body;
    };

    if (p === '/api/projects') {
      if (method === 'GET') {
        let registryError = null;
        try {
          refreshRegistryFromDisk();
        } catch (err) {
          registryError = err.message; // keep serving the last good view; never "repair" a broken registry
        }
        return api(200, { projects: await listAllAsync(), pickerSupported: Boolean(activePicker), ...(registryError ? { registryError } : {}) });
      }
      if (method === 'POST') {
        const body = await jsonBody();
        if (!body) return undefined;
        const v = validateProjectDir(body.path);
        if (v.error) return api(400, { error: v.error });
        try {
          mutateRegistry(configPath, (existing) => (existing.some((e) => entryKey(e) === v.realPath) ? null : [...existing, v.realPath]));
          refreshRegistryFromDisk();
        } catch (err) {
          return api(500, { error: err.message });
        }
        if (!registry.has(projectId(v.realPath))) return api(400, { error: `path is no longer a valid directory: ${v.realPath}` });
        return api(201, { project: await listSummaryAsync(v.realPath, childEnv()), projects: await listAllAsync() });
      }
      return api(405, { error: 'method not allowed' });
    }

    // Native folder picker: only ever returns a path for the UI to submit to POST /api/projects (which validates it);
    // it never touches the registry itself. Same Host / CSRF header / Origin / no-store gates as every mutating route.
    if (p === '/api/browse-folder') {
      if (method !== 'POST') return api(405, { error: 'method not allowed' });
      const body = await jsonBody();
      if (!body) return undefined;
      // No await between these gates and the picker start, so close() and a second click can never slip in between.
      if (closed) return api(503, { error: 'Studio is shutting down.' });
      if (!activePicker) return api(501, { error: 'Native folder picker is only available on macOS.' });
      if (pickingFolder) return api(409, { error: 'A folder picker is already open.' });
      pickingFolder = true;
      pickerAbort = new AbortController();
      let result;
      try {
        result = await activePicker({
          env: childEnv(),
          timeoutMs: pickerTimeoutMs,
          signal: pickerAbort.signal,
          track: (child) => liveChildren.add(child),
          untrack: (child) => liveChildren.delete(child),
        });
      } catch (err) {
        result = { error: err?.message || String(err) };
      } finally {
        pickingFolder = false;
        pickerAbort = null;
      }
      if (closed) return api(503, { error: 'Studio is shutting down.' });
      if (result?.cancelled) return api(200, { cancelled: true });
      if (result?.timedOut) return api(504, { error: 'Folder picker timed out.' });
      if (result?.error) return api(500, { error: String(result.error) });
      const picked = typeof result?.path === 'string' ? normalizePickedPath(result.path) : '';
      if (!picked) return api(500, { error: 'Folder picker returned no folder.' });
      return api(200, { path: picked });
    }

    if (p === '/api/wraps') {
      if (method !== 'GET') return api(405, { error: 'method not allowed' });
      // Taken before any file is read, so a run that finishes during collection is left for the next wrap.
      const snapshotNow = Date.now();
      const settingsRes = readStudioSettings(configPath);
      const { snapshots, readErrors } = await collectWrapInputs(snapshotNow, { withGit: true });
      const wraps = buildOsWraps(snapshots, { watermarkIso: settingsRes.settings.wrapWatermark.lastSeenAt, now: snapshotNow, readErrors });
      return api(200, { ok: true, ...wraps, registryErrors: readErrors, settingsStatus: settingsRes.status, settingsError: settingsRes.error });
    }
    if (p === '/api/wraps/ack') {
      if (method !== 'POST') return api(405, { error: 'method not allowed' });
      const body = await jsonBody();
      if (!body) return undefined;
      if (closed) return api(503, { error: 'studio server is shutting down' });
      // Always explicit: defaulting to "now" would hide runs that finished after the wrap the founder actually saw.
      if (!isStrictIsoTimestamp(body.timestamp)) return api(400, { error: 'timestamp must be a valid ISO-8601 date and time' });
      if (Date.parse(body.timestamp) > Date.now()) return api(400, { error: 'timestamp cannot be in the future' });
      const { incomplete, latestObservedMs, latestAckableMs } = await collectWrapInputs(Date.now());
      if (incomplete) return api(409, { error: 'cannot acknowledge wrap while project telemetry has read errors', incomplete: true });
      // A run is timestamped just before its log line is written, so time after the last recorded event is never "seen".
      if (latestObservedMs === null || Date.parse(body.timestamp) > latestObservedMs) {
        return api(409, { error: 'cannot advance watermark past the latest recorded event' });
      }
      if (latestAckableMs === null || Date.parse(body.timestamp) > latestAckableMs) {
        return api(409, { error: 'cannot acknowledge events from the last minute yet' });
      }
      try {
        return api(200, { ok: true, watermark: updateWrapWatermark(configPath, body.timestamp) });
      } catch (err) {
        return api(500, { error: err.message });
      }
    }

    const m = p.match(/^\/api\/projects\/([^/]+)(?:\/(state|sync|merge|workbook|cycles|launch|job|job\/cancel|kaizen|upgrade|plan-review|logo|live|playback|ghosts|settings|runs\/dismiss|runs\/restore|pr\/([1-9]\d*)))?$/);
    if (!m) return api(404, { error: 'not found' });
    const [, id, action, prNumStr] = m;
    const prNum = prNumStr === undefined ? null : Number(prNumStr);
    if (prNum !== null && !Number.isSafeInteger(prNum)) return api(404, { error: 'not found' });
    // Always refresh from disk so CLI `project000 register` additions AND removals take effect immediately.
    try {
      refreshRegistryFromDisk();
    } catch {
      // malformed registry: reads keep the last good view; mutating gates below re-check and fail closed
    }
    const root = registry.get(id);
    if (!root) return api(404, { error: 'unknown project id' });
    if (!action && method === 'DELETE') {
      // Same protections as every mutating route: the body is consumed first (MAX_BODY → 413), then — with no await
      // before the registry change — membership, the directory, and exclusion are re-checked.
      if (!(await jsonBody())) return undefined;
      if (closed) return api(503, { error: 'studio server is shutting down' });
      let registered;
      try {
        registered = isRegisteredOnDisk(root);
        refreshRegistryFromDisk();
      } catch (err) {
        return api(500, { error: err.message });
      }
      if (!registered) return api(404, { error: 'unknown project id' });
      const dirNow = validateProjectDir(root);
      if (dirNow.error || dirNow.realPath !== root) return api(404, { error: 'project path is no longer a valid directory' });
      if (activeJobs.get(id)?.status === 'running') {
        return api(409, { error: 'cannot remove project while a run is in progress — stop the active job first' });
      }
      if (busyOps.has(id)) return api(409, { error: `cannot remove project while a ${busyOps.get(id)} is in progress` });
      try {
        // Registry entry only — never touches files on disk. Unrelated entries (even ones Studio cannot load) are kept.
        mutateRegistry(configPath, (existing) => {
          const next = existing.filter((e) => entryKey(e) !== root && path.resolve(e) !== root);
          return next.length === existing.length ? null : next;
        });
        activeJobs.delete(id);
        registry.delete(id);
        refreshRegistryFromDisk();
      } catch (err) {
        return api(500, { error: err.message });
      }
      return api(200, { ok: true, projects: await listAllAsync() });
    }
    // Re-validate at use time: a registered dir swapped for a symlink (or deleted) is refused.
    const v = validateProjectDir(root);
    if (v.error || v.realPath !== root) return api(404, { error: 'project path is no longer a valid directory' });

    // Post-body gate for mutating routes. Callers run it AFTER the request body has been read and claim exclusion
    // right after it with ZERO awaits in between, so two overlapping requests can never both pass.
    // Returns null when clear, else the [status, body] to reply with.
    const gate = (runningMsg) => {
      if (closed) return [503, { error: 'studio server is shutting down' }];
      let registered;
      try {
        registered = isRegisteredOnDisk(root);
        refreshRegistryFromDisk();
      } catch (err) {
        return [500, { error: err.message }];
      }
      if (!registered) return [404, { error: 'unknown project id' }];
      const now = validateProjectDir(root);
      if (now.error || now.realPath !== root) return [404, { error: 'project path is no longer a valid directory' }];
      if (activeJobs.get(id)?.status === 'running') return [409, { error: runningMsg }];
      if (busyOps.has(id)) return [409, { error: `a ${busyOps.get(id)} is already in progress for this project` }];
      return null;
    };

    if (action === 'state' && method === 'GET') {
      const ce = childEnv();
      const [s, doctor, kaizen] = await Promise.all([
        summarizeAsync(root, ce),
        runDoctorChecksAsync({ targetDir: root, env: ce, ghCheck: async () => ghDoctorCheckCached() }),
        analyzeKaizenAsync(root, { env: ce }).catch(() => null),
      ]);
      // ?refresh=1 forces a BACKGROUND GitHub refresh (never awaited); ?awaitGh=1 (tests / explicit callers only) waits
      // at most GH_TIMEOUT_MS + 1 s for it.
      const refresh = url.searchParams.get('refresh') === '1';
      const fp = s.gitFull.originFingerprint;
      let github = getGithubPrsCached(root, s.gitFull, { refresh });
      const pending = fp ? ghCache.get(root)?.get(fp)?.inFlight : null;
      if (url.searchParams.get('awaitGh') === '1' && pending) {
        await Promise.race([pending, sleep(GH_TIMEOUT_MS + 1000)]);
        github = readGithubViewReadOnly(root, fp); // the origin may have changed meanwhile: only ever this origin's PRs
      }
      const cv = readCyclesWithVersion(root);
      const settingsRes = readStudioSettings(configPath);
      const dismissedRuns = projectDismissedRunsFor(settingsRes.settings, root);
      const board = classifyBoardRuns(s.runs, s.gitFull, github, { dismissedRuns, nowMs: Date.now(), digestMeta: s.digestMeta });
      const liveBriefClosedReason = resolveBriefClosedReason(s.brief, s.runs, s.gitFull, s.git, github, s.digestMeta);
      const projSettings = projectSettingsFor(settingsRes.settings, root);
      const { crew, crewByGear } = applyProjectPickerToCrew(s.brief, s.queue, projSettings, ce);
      const statusMd = readTextSafe(root, 'STATUS.md');
      return api(200, {
        project: { ...s.project, briefClosedReason: liveBriefClosedReason, activeCount: board.boardSummary.activeCount, needsEyeCount: board.boardSummary.needsEyeCount },
        git: s.git,
        github,
        crew,
        crewByGear,
        coffeeBrief: coffeeBrief(statusMd),
        scopeFence: parseScopeFence(statusMd),
        activeTask: activeTaskOf(root),
        futureTasks: parseFutureTasks(root),
        runs: s.runs.slice(0, MAX_RUNS),
        activeRuns: board.activeRuns, // uncapped: outstanding work is computed over the full history
        historyRuns: board.historyRuns,
        boardSummary: board.boardSummary,
        staleNeedsEyeCount: board.staleNeedsEyeCount,
        dismissedCount: board.dismissedCount,
        dismissedItems: board.dismissedItems,
        orphanDismissedRuns: board.orphanDismissedRuns,
        dismissedRuns,
        dismissedMaxRetained: MAX_DISMISSED_RUNS_PER_PROJECT,
        dismissedSettingsStatus: settingsRes.status,
        dismissedSettingsError: settingsRes.error,
        queue: s.queue,
        doctor,
        cycles: cv.cycles,
        cyclesVersion: cv.version,
        cyclesStatus: cv.status,
        cyclesError: cv.error,
        weeklyReview: weeklyReview(s.runs),
        // full receipt history, never the MAX_RUNS slice sent for the cards
        reviews: buildReviews(s.runs, Date.now(), { git: s.gitFull, github, cycles: cv.cycles, digestMeta: s.digestMeta }),
        kaizen,
        planReview: readPlanReviewSummary(root, s.brief),
        job: sanitizeJob(activeJobs.get(id)),
        liveState: readLiveState(root),
        playback: playbackFor(root, { github, git: s.git }),
        ghosts: readGhostsSafe(root),
        modelSettings: { settings: projSettings, defaults: defaultProjectModelSettings(), presets: BUILDER_MODEL_PRESETS, status: settingsRes.status, error: settingsRes.error },
        kaizenAdvisory: { cusumAdvisory: true, minSupportedRuns: 10 },
      });
    }
    if (prNum !== null) {
      // On-demand live pre-check of one PR. Read-only, and only ever about the verified GitHub origin: unlike the Board's
      // PR lists, allowNonGithubOriginGh does not apply here.
      if (method !== 'GET') return api(405, { error: 'method not allowed' });
      if (closed) return api(503, { ok: false, error: 'studio server is shutting down' });
      if (env.PROJECT000_STUDIO_NO_GH) {
        return api(409, { ok: false, reasonCode: 'gh_disabled', error: 'GitHub checks are disabled (PROJECT000_STUDIO_NO_GH).' });
      }
      const origin = await resolveOriginSlug(root, { env: childEnv() });
      if (!origin.ok || origin.kind !== 'github') {
        return api(409, { ok: false, reasonCode: 'non_github_origin', error: origin.error || 'Repository origin must be a canonical GitHub remote.' });
      }
      const [git, ghRes] = await Promise.all([
        gitInfoAsync(root, sanitizedGitEnv(env)),
        runGhCommand(root, ['pr', 'view', String(prNum), '--repo', `github.com/${origin.slug}`, '--json', PR_VIEW_FIELDS], { timeoutMs: 15000, expectJson: true }),
      ]);
      // The origin may have been changed while gh was answering: that answer would describe another repository.
      const originAfter = await resolveOriginSlug(root, { env: childEnv() });
      if (!originAfter.ok || originAfter.kind !== 'github' || originAfter.slug.toLowerCase() !== origin.slug.toLowerCase()) {
        return api(409, { ok: false, reasonCode: 'origin_changed', error: 'Repository origin changed while checking GitHub.' });
      }
      if (!ghRes.ok) return api(502, { ok: false, error: ghRes.error || 'Unable to fetch live pull request status from GitHub.' });
      const livePr = isStrictGhPrRecord(ghRes.data, { expectedNumber: prNum, expectedSlug: origin.slug });
      if (!livePr) return api(502, { ok: false, error: 'GitHub returned an invalid or mismatched pull request record.' });
      const runsRes = readRunsSafe(root);
      const runsMalformed = runsRes.malformed ?? 0;
      // A damaged line may be the newest receipt (e.g. a failure), so an older PASS must not stand in for it.
      const mergeReadiness = runsRes.status === 'error' || runsMalformed > 0
        ? {
          eligible: false, reasonCode: 'runs_unreadable', reason: 'Local Studio run history could not be read or contains malformed records.',
          checks: evaluatePrChecks(livePr.statusCheckRollup),
        }
        : evaluateMergeReadiness(livePr, { git, ...findMatchingRunForPr(runsRes.entries, readDigestPrMetaSafe(root), livePr) });
      const live = readLiveState(root);
      return api(200, {
        ok: true,
        originSlug: origin.slug,
        pr: prView(livePr),
        mergeReadiness,
        runsStatus: runsRes.status,
        runsMalformed,
        gitClean: Boolean(git.statusOk && git.dirtyCount === 0),
        baseBranch: git.baseBranch,
        dirtyCount: git.dirtyCount,
        externalRunActive: Boolean(live?.active === true && !live?.stale),
        checkedAt: new Date().toISOString(),
      });
    }
    if (action === 'playback' && method === 'GET') {
      const limit = url.searchParams.get('limit');
      if (limit !== null && !/^[1-9]\d*$/.test(limit)) return api(400, { error: 'limit must be a positive whole number' });
      const git = await gitInfoAsync(root, sanitizedGitEnv(env)).catch(() => null);
      const maxItems = limit === null ? 50 : Math.min(100, Number(limit));
      return api(200, { ok: true, ...playbackFor(root, { github: cachedGithubFor(root, git), git, maxItems }) });
    }
    if (action === 'ghosts' && method === 'GET') return api(200, { ok: true, ...readGhostsSafe(root) });
    if (action === 'settings' && method === 'GET') {
      const settingsRes = readStudioSettings(configPath);
      const proj = projectSettingsFor(settingsRes.settings, root);
      const effective = resolveEffectiveBuilderModel(proj, { briefModelBuild: readBuilderBriefInfo(root).modelBuild, envModelBuild: env.PROJECT000_MODEL_BUILD });
      return api(200, {
        ok: true,
        settings: proj,
        defaults: defaultProjectModelSettings(),
        presets: BUILDER_MODEL_PRESETS,
        effective: {
          ...effective,
          builderLabel: formatBuilderModel(effective.model),
          reviewerModel: DEFAULT_REVIEWER_MODEL,
          reviewerLabel: formatReviewerModel(DEFAULT_REVIEWER_MODEL),
          reviewerFixed: true,
        },
        status: settingsRes.status,
        error: settingsRes.error,
      });
    }
    if (action === 'settings' && method === 'PUT') {
      const body = await jsonBody();
      if (!body) return undefined;
      const validated = validateProjectModelSettings(body);
      if (validated.error) return api(400, { error: validated.error });
      // Allowed while a job runs: only the settings file beside the registry is written, and a live job keeps its env.
      if (closed) return api(503, { error: 'studio server is shutting down' });
      try {
        if (!isRegisteredOnDisk(root)) return api(404, { error: 'unknown project id' });
        const now = validateProjectDir(root);
        if (now.error || now.realPath !== root) return api(404, { error: 'project path is no longer a valid directory' });
        const saved = updateProjectSettings(configPath, root, validated.value);
        return api(200, { ok: true, settings: saved.settings, defaults: defaultProjectModelSettings(), presets: BUILDER_MODEL_PRESETS, status: 'ok' });
      } catch (err) {
        return api(500, { error: err.message });
      }
    }
    if (action === 'runs/dismiss' || action === 'runs/restore') {
      if (method !== 'POST') return api(405, { error: 'method not allowed' });
      const body = await jsonBody();
      if (!body) return undefined;
      const dismissing = action === 'runs/dismiss';
      if (dismissing) {
        const { keys } = body;
        if (!Array.isArray(keys) || keys.length < 1 || keys.length > MAX_DISMISS_BATCH || ![...keys].every(isValidRunKey)) {
          return api(400, { error: `keys must be an array of 1 to ${MAX_DISMISS_BATCH} valid run keys` });
        }
      } else if (!isValidRunKey(body.key)) {
        return api(400, { error: 'key must be a valid run key' });
      }
      // Allowed while a job runs, like PUT /settings: only the settings file beside the registry is written.
      if (closed) return api(503, { error: 'studio server is shutting down' });
      try {
        if (!isRegisteredOnDisk(root)) return api(404, { error: 'unknown project id' });
        const now = validateProjectDir(root);
        if (now.error || now.realPath !== root) return api(404, { error: 'project path is no longer a valid directory' });
        if (!dismissing) return api(200, { ok: true, ...restoreProjectRun(configPath, root, body.key) });
        return api(200, { ok: true, ...dismissProjectRuns(configPath, root, body.keys), maxRetained: MAX_DISMISSED_RUNS_PER_PROJECT });
      } catch (err) {
        return api(500, { error: err.message });
      }
    }
    if (action === 'live' && method === 'GET') {
      // Loopback Server-Sent Events: the current pulse immediately, then only on change (polled every second), plus a
      // `: ping` comment every 15 s. `event: changed` (a timestamp only) says a watched local file changed since the last
      // poll; it is independent of the pulse and never sent on connect. Every stream is tracked and ended on client
      // disconnect AND on server close().
      if (closed) return api(503, { error: 'studio server is shutting down' });
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Content-Type-Options': 'nosniff',
      });
      const conn = { res, poll: null, ping: null, stop: null };
      let last = null;
      let lastFp = null;
      // Authorization is re-proven on EVERY poll, not just at connect: the project must still be registered under this
      // id at this exact real path, and the root must still be a real (non-symlink) directory. Anything else — removal,
      // a malformed registry, a root swapped for a symlink — ends the stream before another byte is read.
      const stillAuthorized = () => {
        if (closed) return false;
        try {
          refreshRegistryFromDisk();
        } catch {
          return false;
        }
        // `registry` alone keeps a removed project while its job runs; `registeredIds` holds only what is on disk.
        if (!registeredIds.has(id) || registry.get(id) !== root) return false;
        const now = validateProjectDir(root);
        return !now.error && now.realPath === root;
      };
      const push = () => {
        if (res.writableEnded || res.destroyed) return;
        if (!stillAuthorized()) {
          conn.stop?.();
          return;
        }
        const json = JSON.stringify(readLiveState(root));
        if (json !== last) {
          last = json;
          res.write(`event: live\ndata: ${json}\n\n`);
        }
        if (res.writableEnded || res.destroyed) return;
        const fp = localChangeFingerprint(root);
        if (fp === lastFp) return;
        const isBaseline = lastFp === null;
        lastFp = fp;
        if (!isBaseline) res.write(`event: changed\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`);
      };
      conn.stop = () => {
        clearInterval(conn.poll);
        clearInterval(conn.ping);
        liveStreams.delete(conn);
        if (!res.writableEnded) {
          try {
            res.end();
          } catch {
            // socket already gone
          }
        }
      };
      liveStreams.add(conn);
      push();
      conn.poll = setInterval(push, LIVE_POLL_MS);
      conn.ping = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
      }, LIVE_PING_MS);
      conn.poll.unref?.();
      conn.ping.unref?.();
      // In Node.js 18+/22+, req 'close' fires immediately when a bodyless GET finishes; res 'close' tracks the SSE socket.
      res.on('close', conn.stop);
      return undefined;
    }
    if (action === 'logo' && method === 'GET') {
      const svg = safeRepoLogo(root);
      if (!svg) return api(404, { error: 'logo not found' });
      // Served as an inert image: CSP sandbox + default-src 'none' blocks any script / external load inside the SVG.
      return api(200, svg, {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
    }
    if (action === 'kaizen' && method === 'GET') {
      const window = url.searchParams.get('window') ?? '7d';
      if (!['7d', '30d', 'all'].includes(window)) return api(400, { error: "window must be '7d', '30d', or 'all'" });
      try {
        const kaizen = await analyzeKaizenAsync(root, { days: window === '30d' ? 30 : 7, all: window === 'all', env: childEnv() });
        return api(200, { ok: true, kaizen });
      } catch (err) {
        return api(400, { error: err.message });
      }
    }
    if (action === 'cycles' && method === 'PUT') {
      const body = await jsonBody(MAX_CYCLES_BODY);
      if (!body) return undefined;
      // A legacy v1 body (an older client) only ever edits the active cycle — it can never erase archived history.
      const legacy = isLegacyV1Cycles(body);
      let cycles = validateCycles(body);
      if (!cycles) return api(400, { error: 'invalid cycles shape' });
      let expectedVersion = body.expectedVersion;
      const ifMatch = req.headers['if-match'];
      if (expectedVersion === undefined && typeof ifMatch === 'string') expectedVersion = ifMatch.trim().replace(/^W\//, '').replace(/^"(.*)"$/, '$1');
      if (expectedVersion !== undefined && (typeof expectedVersion !== 'string' || !expectedVersion || expectedVersion.length > 128)) {
        return api(400, { error: 'expectedVersion must be a non-empty string' });
      }
      if (body.allowDelete !== undefined && typeof body.allowDelete !== 'boolean') return api(400, { error: 'allowDelete must be a boolean' });
      const allowDelete = body.allowDelete === true;
      try {
        await assertCyclesIgnoredAsync(root, childEnv());
      } catch (err) {
        return api(400, { error: err.message });
      }
      // From here to the rename there is no await: the version check and the write cannot interleave with another save.
      if (closed) return api(503, { error: 'studio server is shutting down' });
      let registered;
      try {
        registered = isRegisteredOnDisk(root);
        refreshRegistryFromDisk();
      } catch (err) {
        return api(500, { error: err.message });
      }
      if (!registered) return api(404, { error: 'unknown project id' });
      const now = validateProjectDir(root);
      if (now.error || now.realPath !== root) return api(404, { error: 'project path is no longer a valid directory' });
      const live = readCyclesWithVersion(root);
      if (live.status === 'unreadable') {
        return api(409, { error: live.error, cycles: live.cycles, cyclesVersion: null, cyclesStatus: 'unreadable' });
      }
      const conflict = (error) => api(409, { error, cycles: live.cycles, cyclesVersion: live.version, cyclesStatus: live.status });
      // A v2 body replaces the WHOLE history: over an existing file it must prove it saw the current version.
      if (!legacy && live.status === 'ok' && expectedVersion === undefined) {
        return conflict('expectedVersion is required when updating existing cycle history');
      }
      if (expectedVersion !== undefined && expectedVersion !== live.version) {
        return conflict('Cycles were updated in another tab — reloaded the latest version');
      }
      // Ordinary saves may add, edit, and archive cycles, but never silently drop one: removal must be explicit.
      if (!legacy && live.status === 'ok' && !allowDelete) {
        const incoming = new Set(cycles.cycles.map((c) => c.id));
        const dropped = live.cycles.cycles.map((c) => c.id).filter((cid) => !incoming.has(cid));
        if (dropped.length) {
          return conflict(`refusing to remove existing cycle(s) ${dropped.join(', ')} — send allowDelete: true to remove them on purpose`);
        }
      }
      if (legacy && live.status === 'ok' && live.cycles) {
        cycles = mergeLegacyIntoActive(live.cycles, cycles);
        if (!cycles) {
          return api(409, { error: 'The current cycle is archived — an older client cannot overwrite it. Reload and start or reactivate a cycle.', cycles: live.cycles, cyclesVersion: live.version, cyclesStatus: live.status });
        }
      }
      try {
        writeCycles(root, cycles);
      } catch (err) {
        return api(400, { error: err.message });
      }
      return api(200, { ok: true, cycles, cyclesVersion: readCyclesWithVersion(root).version, cyclesStatus: 'ok' });
    }
    if (action === 'launch' && method === 'POST') {
      const body = await jsonBody();
      if (!body) return undefined;
      const plan = buildLaunchArgv(root, body, { branchError: () => null });
      if (plan.error) return api(400, { error: plan.error });
      // Claim per-project exclusion synchronously BEFORE async branch validation so concurrent sync/upgrade/launch
      // requests or server shutdown cannot interleave before startJob() runs.
      const blocked = gate('a run is already in progress for this project');
      if (blocked) return api(...blocked);
      busyOps.set(id, 'launch');
      try {
        if (plan.branch) {
          const err = await branchNameErrorAsync(root, plan.branch, 'branch', { env: childEnv() });
          if (err) return api(400, { error: err });
        }
        if (closed) return api(503, { error: 'studio server is shutting down' });
        let stillRegistered = false;
        try {
          stillRegistered = isRegisteredOnDisk(root);
        } catch (err) {
          return api(500, { error: err.message });
        }
        if (!stillRegistered) return api(404, { error: 'unknown project id' });
        const now = validateProjectDir(root);
        if (now.error || now.realPath !== root) return api(404, { error: 'project path is no longer a valid directory' });
        // The saved project choice travels as the child's env, never as a flag: the CLI itself then ranks it below an
        // explicit launch override and below a brief's own model_build, at the moment it reads the brief.
        const proj = projectSettingsFor(readStudioSettings(configPath).settings, root);
        const job = startJob(root, plan, proj.modelBuild ? { PROJECT000_MODEL_BUILD: proj.modelBuild } : null);
        activeJobs.set(id, job);
        return api(202, { ok: true, job: sanitizeJob(job) });
      } finally {
        busyOps.delete(id);
      }
    }
    if (action === 'plan-review' && method === 'POST') {
      const body = await jsonBody();
      if (!body) return undefined;
      const dryRun = body.dryRun === undefined ? false : body.dryRun;
      if (typeof dryRun !== 'boolean') return api(400, { error: 'dryRun must be a boolean' });
      const modelReview = modelSlugOf(body.modelReview);
      if (modelReview === null) return api(400, { error: 'invalid modelReview' });
      const blocked = gate('a run is already in progress for this project');
      if (blocked) return api(...blocked);
      const brief = readBuilderBriefInfo(root);
      if (!brief.exists) return api(400, { error: 'missing .handoff/builder.md — ask your Architect to write an approved brief first' });
      const argv = ['plan-review', root, ...(modelReview ? ['--model-review', modelReview] : []), ...(dryRun ? ['--dry-run'] : [])];
      const job = startJob(root, { mode: 'plan-review', branch: brief.branch, dryRun, pr: false, argv });
      activeJobs.set(id, job);
      return api(202, { ok: true, job: sanitizeJob(job) });
    }
    if (action === 'job' && method === 'GET') return api(200, { job: sanitizeJob(activeJobs.get(id)) });
    if (action === 'job/cancel' && method === 'POST') {
      // Job-scoped Stop: the optional { jobId } names the job the user saw; a different running job is never stopped.
      const body = await jsonBody();
      if (!body) return undefined;
      if (body.jobId !== undefined && body.jobId !== null && (typeof body.jobId !== 'string' || body.jobId.length > 64)) {
        return api(400, { error: 'jobId must be a string' });
      }
      const job = activeJobs.get(id);
      if (job?.status !== 'running') return api(404, { error: 'no active job to cancel' });
      if (typeof body.jobId === 'string' && body.jobId !== job.jobId) {
        return api(409, { error: 'a different job is running now — nothing was stopped', job: sanitizeJob(job) });
      }
      job.cancelled = true;
      terminateJob(job);
      return api(200, { ok: true, job: sanitizeJob(job) });
    }
    if (action === 'sync' && method === 'POST') {
      // Sync checks out <base> and prunes branches — never under a live Builder/Reviewer run or another sync/upgrade.
      // The (normally empty) body is consumed first so MAX_BODY and the post-body gate apply here too.
      if (!(await jsonBody())) return undefined;
      const blocked = gate('cannot sync while a run is in progress for this project');
      if (blocked) return api(...blocked);
      busyOps.set(id, 'sync');
      try {
        return api(200, await runProjectSync(root));
      } finally {
        busyOps.delete(id);
      }
    }
    if (action === 'merge') {
      if (method !== 'POST') return api(405, { error: 'method not allowed' });
      const body = await jsonBody();
      if (!body) return undefined;
      for (const k of Object.keys(body)) {
        if (!MERGE_BODY_KEYS.has(k)) return api(400, { error: `unsupported field: ${k}` });
      }
      if (!Number.isSafeInteger(body.number) || body.number <= 0) return api(400, { error: 'number must be a positive whole number' });
      if (typeof body.expectedHeadSha !== 'string' || !FULL_COMMIT_RE.test(body.expectedHeadSha)) {
        return api(400, { error: 'expectedHeadSha must be a full 40-character commit ID' });
      }
      const mergeMethod = body.method === undefined ? 'merge' : body.method;
      if (!MERGE_METHODS.has(mergeMethod)) return api(400, { error: 'method must be merge, squash or rebase' });
      if (body.confirm !== true) return api(400, { error: 'explicit Boss confirmation (confirm: true) is required before merging' });
      const blocked = gate('cannot merge while a run is in progress for this project');
      if (blocked) return api(...blocked);
      busyOps.set(id, 'merge');
      try {
        return await mergeAndSync(api, root, { number: body.number, expectedHeadSha: body.expectedHeadSha, mergeMethod });
      } finally {
        busyOps.delete(id);
      }
    }
    if (action === 'upgrade' && method === 'POST') {
      const body = await jsonBody();
      if (!body) return undefined;
      if ('force' in body) return api(400, { error: 'force is never allowed from Studio — resolve the warning in a terminal instead' });
      const dryRun = body.dryRun === undefined ? false : body.dryRun;
      if (typeof dryRun !== 'boolean') return api(400, { error: 'dryRun must be a boolean' });
      const blocked = gate('cannot upgrade while a run is in progress for this project');
      if (blocked) return api(...blocked);
      busyOps.set(id, 'upgrade');
      try {
        // Zone 1 rule files only; never --force (dirty / customised / newer repos are refused by the CLI itself).
        // The CLI writes the rule files one by one and can fail partway, so "nothing changed" is never assumed from
        // its exit code: the files are fingerprinted before and after, and the reply lists what REALLY changed
        // (changedFiles: null = could not be established → the UI asks for an inspection).
        const before = zone1Fingerprint(root);
        const r = await runCliAsync(['upgrade', root, ...(dryRun ? ['--dry-run'] : []), '--json'], { cwd: root, env, timeoutMs: 30000 });
        const after = zone1Fingerprint(root);
        const changedFiles = before && after ? ZONE1_FILES.filter((rel) => before[rel] !== after[rel]) : null;
        let result = null;
        try {
          result = JSON.parse(r.stdout)?.results?.[0] ?? null;
        } catch {
          // non-JSON stdout (crash / timeout): surfaced through `output`
        }
        const output = (r.stderr.trim() || r.error || (result ? '' : r.stdout.trim())).slice(0, 8000);
        return api(200, { ok: r.exitCode === 0, dryRun, exitCode: r.exitCode, result, output, changedFiles });
      } finally {
        busyOps.delete(id);
      }
    }
    if (action === 'workbook' && method === 'GET') {
      const theme = url.searchParams.get('theme') ?? 'light';
      if (theme !== 'light' && theme !== 'dark') return api(400, { error: 'theme must be light or dark' });
      const md = readTextSafe(root, 'WORKBOOK.md', 16 * 1024 * 1024);
      if (md === null) return api(404, { error: 'WORKBOOK.md not found' });
      let buf;
      try {
        buf = buildDocx(md, { baseDir: root, theme });
      } catch (err) {
        return api(400, { error: err.message });
      }
      const name = `${deriveSlug(md, path.basename(root))}_Workbook${theme === 'dark' ? '_dark' : ''}.docx`;
      return api(200, buf, { 'Content-Type': DOCX_TYPE, 'Content-Disposition': `attachment; filename="${name}"` });
    }
    return api(405, { error: 'method not allowed' });
  }

  let boundPort = null;
  return {
    server,
    get port() {
      return boundPort;
    },
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, HOST, () => {
          server.off('error', reject);
          boundPort = server.address().port;
          resolve(boundPort);
        });
      });
    },
    // Never leaves orphan work behind: running jobs get the same graceful Stop (then forced kill), short CLI
    // children are killed, new launches are refused immediately, and the server closes once they are gone.
    async close() {
      closed = true;
      for (const conn of [...liveStreams]) conn.stop();
      const running = [...activeJobs.values()].filter((job) => job.status === 'running');
      for (const job of running) terminateJob(job);
      pickerAbort?.abort();
      for (const child of liveChildren) killChildTree(child);
      const deadline = Date.now() + cancelGraceMs + 2000;
      while (Date.now() < deadline && (running.some((job) => job.status === 'running') || liveChildren.size || busyOps.size || pickingFolder)) await sleep(25);
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
    projectCount: () => registry.size,
    liveStreamCount: () => liveStreams.size,
  };
}

function openBrowser(url) {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, shell: false });
    child.on('error', () => {});
    child.unref();
  } catch {
    // best effort only
  }
}

export async function runStudio(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { port: { type: 'string' }, 'no-open': { type: 'boolean' } } });
  } catch (err) {
    console.error(`ERROR  ${err.message}`);
    return 1;
  }
  const { values, positionals } = parsed;
  const portRaw = values.port ?? String(DEFAULT_PORT);
  if (!/^\d+$/.test(portRaw) || Number(portRaw) > 65535) {
    console.error('ERROR  --port must be an integer 0..65535');
    return 1;
  }
  const port = Number(portRaw);
  const configPath = defaultConfigPath();
  let studio;
  try {
    const saved = readRegistry(configPath);
    const dirs = positionals.length ? positionals : saved.length ? [] : ['.'];
    studio = createStudioServer({ projects: dirs, port, configPath });
    await studio.start();
  } catch (err) {
    console.error(`ERROR  ${err.code === 'EADDRINUSE' ? `port ${port} is already in use (try --port <n>)` : err.message}`);
    return 1;
  }
  const url = `http://${HOST}:${studio.port}`;
  const n = studio.projectCount();
  console.log(`Mission Studio (v${CLI_VERSION}) → ${url}\n${n} project${n === 1 ? '' : 's'} loaded · registry ${configPath}\nPress Ctrl+C to stop.`);
  if (!values['no-open'] && port !== 0 && process.stdout.isTTY) openBrowser(url);
  let stopping = false;
  const shutdown = () => {
    if (stopping) return; // a second SIGINT/SIGTERM never re-enters close()
    stopping = true;
    studio.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return 0;
}
