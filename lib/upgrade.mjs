// `project000 upgrade` — opt-in sync of Zone 1 OS Rule files from project-template/. Zero dependencies.
// Zone 2 Project Brain + Zone 3 App Code are never touched; nothing is ever pushed, and nothing is staged or
// committed unless --commit is passed (single target only; commits ONLY the Zone 1 files this run wrote).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CLI_VERSION, readRepoOsVersion, compareSemver } from './updates.mjs';
import { defaultConfigPath, readRegistry, isProject000AgentsFile } from './registry.mjs';
import {
  ZONE1_FILES, PS_OPEN, lstatOrNull, isInside, readNoFollow, checkAncestorDirs, extractRepoIdentity, renderZone1Template,
  extractProjectSpecificBlocks, stripProjectSpecificBlocks, isPlaceholderBlock, readTemplates,
} from './zone1.mjs';

export { ZONE1_FILES, extractRepoIdentity, extractProjectSpecificBlocks, stripProjectSpecificBlocks };

const CLI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const COMMIT_MSG = `chore(os): upgrade Project 000 OS rules to v${CLI_VERSION}`;

// Headings from older template revisions, scoped per file so one file's headings never exempt another's.
const HISTORICAL_HEADINGS_BY_FILE = {
  'AGENTS.md': ['two-layer brain', 'crew lanes', 'standing 3-llm crew', 'session start', 'workflow & automation', 'boundaries', 'core operating laws', 'explicit approval gates', 'security & tone pointers'],
  'PROFILE.md': ['communication style', 'founder priorities & guardrails', 'answer shape for checkpoints & decisions'],
  '.github/pull_request_template.md': ['summary', '30-second learning card', 'verification', 'checklist'],
  'GEMINI.md': [],
  'CLAUDE.md': [],
};

// Expands leading tabs using CommonMark 4-column tab stops so indentation comparisons stay spec-accurate.
function expandLeadingTabs(line) {
  let i = 0;
  let col = 0;
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) {
    col = line[i] === '\t' ? col + (4 - (col % 4)) : col + 1;
    i++;
  }
  return ' '.repeat(col) + line.slice(i);
}

// Raw ATX H2 lines outside fenced code blocks and HTML comments (CommonMark tab, info-string & list-container rules).
function h2Lines(text) {
  const found = [];
  let fence = null; // { ch, len, minIndent }
  let inHtmlComment = false;
  const listStack = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = expandLeadingTabs(rawLine);
    const spaces = line.match(/^ */)[0].length;
    const trimmed = line.trim();
    if (fence) {
      // A non-blank line dedented past a list item's content column ends both the list item and its inner fence.
      if (trimmed && fence.minIndent > 0 && spaces < fence.minIndent) {
        fence = null;
      } else {
        const close = line.match(/^( *)(`{3,}|~{3,})\s*$/);
        if (close && close[1].length <= fence.minIndent + 3 && close[2][0] === fence.ch && close[2].length >= fence.len) {
          fence = null;
        }
        continue;
      }
    }
    if (inHtmlComment) {
      if (line.includes('-->')) inHtmlComment = false;
      continue;
    }
    if (trimmed) {
      while (listStack.length && spaces < listStack[listStack.length - 1]) listStack.pop();
    }
    const listIndent = listStack.length ? listStack[listStack.length - 1] : 0;
    if (spaces <= listIndent + 3 && trimmed.startsWith('<!--')) {
      if (!line.includes('-->')) inHtmlComment = true;
      continue;
    }
    const item = line.match(/^( *)([-*+]|\d+[.)])([ \t]+)(.*)$/);
    if (item && item[1].length <= listIndent + 3) {
      const markerCol = item[1].length + item[2].length;
      let col = markerCol;
      for (const ch of item[3]) col = ch === '\t' ? col + (4 - (col % 4)) : col + 1;
      listStack.push(col);
      const openInItem = item[4].match(/^(`{3,}|~{3,})(.*)$/);
      if (openInItem && !(openInItem[1][0] === '`' && openInItem[2].includes('`'))) {
        fence = { ch: openInItem[1][0], len: openInItem[1].length, minIndent: col };
        continue;
      }
    }
    const open = line.match(/^( *)(`{3,}|~{3,})(.*)$/);
    if (open && open[1].length <= listIndent + 3 && !(open[2][0] === '`' && open[3].includes('`'))) {
      fence = { ch: open[2][0], len: open[2].length, minIndent: listIndent };
      continue;
    }
    const m = line.match(/^ {0,3}##\s+(.+?)\s*$/);
    if (m) found.push({ raw: line.trim(), title: m[1].trim().toLowerCase() });
  }
  return found;
}

// Returns unique raw `## ` lines in existingText that are neither template nor historical headings for this file.
export function findUnwrappedCustomSections(existingText, renderedTemplateText, rel = '') {
  const standard = new Set([
    ...h2Lines(stripProjectSpecificBlocks(renderedTemplateText)).map((h) => h.title),
    ...(HISTORICAL_HEADINGS_BY_FILE[rel] ?? []),
  ]);
  const custom = h2Lines(stripProjectSpecificBlocks(existingText)).filter((h) => !standard.has(h.title)).map((h) => h.raw);
  return [...new Set(custom)];
}

const firstLine = (s) => String(s ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? '';
const nulTokens = (s) => String(s ?? '').split('\0').filter(Boolean);
const SHA1_RE = /^[0-9a-f]{40}$/i;

// Inherited repository/index/config-injection overrides are stripped so Git always inspects the real target repo (same
// policy as Studio's sanitizedGitEnv). GIT_CONFIG_GLOBAL / GIT_CONFIG_NOSYSTEM are kept on purpose.
const GIT_OVERRIDE_VARS = new Set([
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
]);
function sanitizedUpgradeGitEnv(baseEnv = process.env) {
  const out = { ...baseEnv };
  for (const k of Object.keys(out)) {
    if (GIT_OVERRIDE_VARS.has(k.toUpperCase()) || /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/i.test(k)) delete out[k];
  }
  out.GIT_OPTIONAL_LOCKS = '0';
  out.GIT_TERMINAL_PROMPT = '0';
  return out;
}

function gitUpgrade(target, args, encoding = 'utf8') {
  return spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd: target, encoding, env: sanitizedUpgradeGitEnv(), stdio: ['ignore', 'pipe', 'pipe'], shell: false, maxBuffer: 16 * 1024 * 1024,
  });
}
// Exact changed paths: no rename pairing, and submodule pointers always listed. The explicit flag beats diff.ignoreSubmodules
// and submodule.<name>.ignore, which would otherwise hide a changed pointer that `git commit` still records.
const EXACT_PATHS = ['--no-renames', '--ignore-submodules=none', '--name-only', '-z'];
const gitUpgradeRaw = (target, args) => gitUpgrade(target, args, 'buffer');
const gitFailed = (res) => Boolean(res.error) || res.status !== 0;
const gitReason = (res) => firstLine(res.stderr || res.stdout || res.error?.message) || `exit ${res.status}`;

// Zone 1 index entries whose `ls-files -v` tag is not plain 'H' (assume-unchanged, skip-worktree, unmerged, ...):
// `git status` can report such files as clean. Paths are relative to target.
function flaggedZone1(target) {
  const res = gitUpgrade(target, ['ls-files', '-v', '-z', '--', ...ZONE1_FILES]);
  if (gitFailed(res)) throw new Error(`git ls-files failed: ${gitReason(res)}`);
  return nulTokens(res.stdout).filter((e) => e[0] !== 'H').map((e) => e.slice(2));
}

// Returns the dirty Zone 1 files (modified, staged, untracked, or hidden behind an index flag) when target is inside a Git work tree.
// Fail-closed: only a genuine "not a git repository" (with no .git entry in the target) counts as "nothing to check";
// a missing git binary, a corrupt repo, or any other Git error throws instead of being read as a clean Zone 1.
function dirtyZone1(target) {
  const rp = gitUpgrade(target, ['rev-parse', '--is-inside-work-tree', '--show-prefix']);
  if (rp.error || rp.status !== 0) {
    if (/not a git repository/i.test(rp.stderr) && !lstatOrNull(path.join(target, '.git'))) return [];
    throw new Error(`git rev-parse failed (refusing to assume clean Zone 1): ${(rp.stderr || rp.error?.message || '').trim()}`);
  }
  const prefix = rp.stdout.split('\n')[1] ?? '';
  const st = gitUpgrade(target, ['status', '--porcelain', '-z', '--untracked-files=all', '--', ...ZONE1_FILES]);
  if (st.error || st.status !== 0) throw new Error(`git status failed: ${(st.stderr || st.error?.message || '').trim()}`);
  const paths = new Set(st.stdout.split('\0').filter(Boolean).map((e) => (/^.. /.test(e) ? e.slice(3) : e)));
  const flagged = new Set(flaggedZone1(target));
  return ZONE1_FILES.filter((rel) => paths.has(prefix + rel) || flagged.has(rel));
}

const IN_PROGRESS_MARKERS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REBASE_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply', 'sequencer'];

// Read-only --commit gate, run before any write (and during --dry-run --commit). Any Git state that cannot be positively
// verified is refused. Returns { ok: true, hasHead, expectedParent } or { ok: false, error }.
function validateCommitPreconditions(target, realTarget) {
  const refuse = (why) => ({ ok: false, error: `refusing --commit: ${why}` });

  const rp = gitUpgrade(target, ['rev-parse', '--is-inside-work-tree', '--show-toplevel', '--git-dir']);
  if (gitFailed(rp)) return refuse(`target is not a usable Git work tree (${gitReason(rp)})`);
  const [inside, topLevel, rawGitDir] = rp.stdout.split('\n');
  if (inside !== 'true' || !topLevel || !rawGitDir) return refuse('target is not inside a Git work tree');
  if (fs.realpathSync(topLevel) !== realTarget) return refuse(`target is not the root of its Git repository (root is ${topLevel})`);

  const gitDir = path.resolve(target, rawGitDir);
  const active = IN_PROGRESS_MARKERS.filter((m) => lstatOrNull(path.join(gitDir, m)));
  if (active.length) return refuse(`a Git operation is in progress (${active.join(', ')}); finish or abort it first`);

  const sym = gitUpgrade(target, ['symbolic-ref', '-q', 'HEAD']);
  const branchRef = gitFailed(sym) ? '' : sym.stdout.trim();
  if (!branchRef.startsWith('refs/heads/')) return refuse('HEAD is not attached to a branch (detached HEAD); check out a branch first');

  const st = gitUpgrade(target, ['status', '--porcelain=v1', '-z', '--untracked-files=no']);
  if (gitFailed(st)) return refuse(`git status failed (${gitReason(st)})`);
  const recs = st.stdout.split('\0');
  for (let i = 0; i < recs.length; i++) {
    if (!recs[i]) continue;
    const x = recs[i][0];
    if (x !== ' ' && x !== '?' && x !== '!') {
      return refuse('repository already has staged changes in the Git index; commit or unstage them first');
    }
    if (/[RC]/.test(recs[i].slice(0, 2))) i++; // the next NUL record is the rename/copy source path
  }

  const flagged = flaggedZone1(target);
  if (flagged.length) return refuse(`Zone 1 file(s) carry hidden Git index flags (assume-unchanged / skip-worktree): ${flagged.join(', ')}`);

  // No -z: check-ignore exits 128 for -z without --stdin. Exit 1 with no output is the only "nothing is ignored" answer.
  const ign = gitUpgrade(target, ['check-ignore', '--', ...ZONE1_FILES]);
  if (ign.error || ign.status !== 1 || ign.stdout !== '') {
    return refuse(!ign.error && ign.status === 0
      ? `Zone 1 file(s) are gitignored: ${ign.stdout.trim().split('\n').join(', ')}`
      : `unable to verify gitignore rules (${gitReason(ign)})`);
  }

  // A failed rev-parse alone never means "unborn": the branch ref must also be cleanly confirmed missing.
  const headRes = gitUpgrade(target, ['rev-parse', '--verify', '-q', 'HEAD']);
  if (!gitFailed(headRes) && SHA1_RE.test(headRes.stdout.trim())) return { ok: true, hasHead: true, expectedParent: headRes.stdout.trim() };
  const cleanMiss = (res) => !res.error && res.status === 1 && res.stdout === '' && res.stderr === '';
  if (cleanMiss(headRes) && cleanMiss(gitUpgrade(target, ['show-ref', '--verify', '-q', branchRef]))) {
    return { ok: true, hasHead: false, expectedParent: null };
  }
  return { ok: false, error: 'unable to verify HEAD state safely; refusing --commit' };
}

// Independent proof that commitSha holds exactly the planned Zone 1 bytes, on the expected parent, with nothing else in
// it, and that the files on disk still match (hooks and concurrent Git processes can alter any of these).
function commitMatchesPlan(target, realTarget, preCommit, plans, commitSha) {
  const { hasHead, expectedParent } = preCommit;
  const allowed = new Set(plans.map((p) => p.rel));
  // Full parent list, so an unexpected extra (merge) parent is caught too.
  const parents = gitUpgrade(target, ['rev-list', '--parents', '-n', '1', commitSha]);
  if (gitFailed(parents) || parents.stdout.trim() !== (hasHead ? `${commitSha} ${expectedParent}` : commitSha)) return false;

  const changed = hasHead
    ? gitUpgrade(target, ['diff', ...EXACT_PATHS, expectedParent, commitSha])
    : gitUpgrade(target, ['diff-tree', '--no-commit-id', '-r', '--root', ...EXACT_PATHS, commitSha]);
  if (gitFailed(changed) || nulTokens(changed.stdout).some((p) => !allowed.has(p))) return false;

  return plans.every(({ rel, dest, content }) => {
    const blob = gitUpgradeRaw(target, ['cat-file', 'blob', `${commitSha}:${rel}`]);
    if (gitFailed(blob) || !blob.stdout.equals(content)) return false;
    try {
      return checkAncestorDirs(target, rel, realTarget) === null && readNoFollow(dest, null)?.equals(content) === true;
    } catch {
      return false; // e.g. swapped for a symlink: a mismatch, reported together with the commit SHA
    }
  });
}

// Stages and commits ONLY the files just written. Returns { committed, commitSha } or { error }. On failure only our own
// paths are unstaged; paths staged by another process, the working tree, and the branch are never rolled back.
function commitWrittenFiles(target, realTarget, preCommit, plans) {
  const rels = plans.map((p) => p.rel);
  const names = rels.join(', ');
  const unstageWritten = () => {
    const res = gitUpgrade(target, preCommit.hasHead
      ? ['--literal-pathspecs', 'reset', '-q', '--', ...rels]
      : ['--literal-pathspecs', 'rm', '--cached', '-f', '-q', '--', ...rels]);
    return gitFailed(res)
      ? `unstage FAILED (${gitReason(res)}); inspect git status`
      : 'written files were unstaged; review with git diff';
  };

  const add = gitUpgrade(target, ['--literal-pathspecs', 'add', '--', ...rels]);
  if (gitFailed(add)) return { error: `Zone 1 files were written (${names}), but git add failed: ${gitReason(add)} (${unstageWritten()})` };

  const diff = gitUpgrade(target, ['diff', '--cached', ...EXACT_PATHS]);
  if (gitFailed(diff)) {
    return { error: `Zone 1 files were written (${names}), but the staged set could not be verified: ${gitReason(diff)} (${unstageWritten()})` };
  }
  const staged = nulTokens(diff.stdout);
  const unexpected = staged.filter((p) => !rels.includes(p));
  if (unexpected.length) {
    return { error: `Zone 1 files were written (${names}), but unrelated path(s) were staged concurrently: ${unexpected.join(', ')} — nothing committed; unrelated staged paths were preserved untouched (${unstageWritten()})` };
  }
  if (!staged.length) return { committed: false, commitSha: null }; // written bytes equal HEAD: never an empty commit

  const commit = gitUpgrade(target, ['commit', '-m', COMMIT_MSG]);
  if (gitFailed(commit)) return { error: `Zone 1 files were written (${names}), but git commit failed: ${gitReason(commit)} (${unstageWritten()})` };

  const head = gitUpgrade(target, ['rev-parse', 'HEAD']);
  const commitSha = !gitFailed(head) && SHA1_RE.test(head.stdout.trim()) ? head.stdout.trim() : null;
  if (!commitSha || !commitMatchesPlan(target, realTarget, preCommit, plans, commitSha)) {
    const ref = commitSha ? commitSha.slice(0, 7) : 'HEAD';
    return { error: `commit ${ref} differs from the verified Zone 1 upgrade (a pre-commit hook or concurrent edit altered committed or on-disk files) — inspect with git show ${ref} and git status` };
  }
  return { committed: true, commitSha };
}

// Atomic replace: write an exclusive sibling temp file (never following a symlink), then rename it over dest, so dest is
// never truncated in place and a crash mid-write leaves the old file intact. The temp file is removed on any error.
function writeFileAtomic(dest, content, rel) {
  const tmp = path.join(path.dirname(dest), `.${path.basename(dest)}.p000-${crypto.randomBytes(6).toString('hex')}.tmp`);
  let fd;
  let renamed = false;
  try {
    fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | O_NOFOLLOW, 0o644);
    fs.writeFileSync(fd, content);
    fs.closeSync(fd);
    fd = undefined;
    // Re-verify right before the rename: a symlink (or directory) swapped in after the pre-scan is never replaced.
    const st = lstatOrNull(dest);
    if (st?.isSymbolicLink()) throw new Error(`refusing to write through symlink: ${rel}`);
    if (st && !st.isFile()) throw new Error(`destination exists and is not a regular file: ${rel}`);
    fs.renameSync(tmp, dest);
    renamed = true;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (!renamed) fs.rmSync(tmp, { force: true });
  }
}

export function upgradeRepo(targetDir, { dryRun = false, force = false, commit = false, name } = {}) {
  const target = path.resolve(targetDir);
  const result = {
    target, status: 'error', projectName: null, fromVersion: null, toVersion: CLI_VERSION, ahead: false, files: [], warnings: [], dirty: [], error: null,
    committed: false, commitSha: null,
  };
  const failWith = (msg) => ({ ...result, error: msg });
  try {
    const st = lstatOrNull(target);
    if (st?.isSymbolicLink()) return failWith(`target is a symlink (refusing to follow): ${target}`);
    if (!st) return failWith(`target does not exist: ${target}`);
    if (!st.isDirectory()) return failWith(`target is not a directory: ${target}`);
    const realTarget = fs.realpathSync(target);
    if (realTarget === fs.realpathSync(CLI_ROOT)) {
      return { ...result, status: 'skipped-self', error: "refusing to overwrite Project 000's own source repository" };
    }
    const agentsSt = lstatOrNull(path.join(target, 'AGENTS.md'));
    if (agentsSt?.isSymbolicLink()) return failWith('refusing to follow symlink: AGENTS.md');
    if (!agentsSt?.isFile()) {
      return failWith('target is not initialized with Project 000 (missing AGENTS.md); run project000 init first');
    }
    if (!isProject000AgentsFile(path.join(target, 'AGENTS.md'))) {
      return failWith('target AGENTS.md is not a Project 000 rules file (no OS Version / Parent OS / Project 000 title marker); refusing to overwrite an unrelated project\'s AGENTS.md — run project000 init to adopt Project 000 deliberately');
    }
    const templates = readTemplates();
    const identity = extractRepoIdentity(target);
    if (name !== undefined) identity.projectName = name;
    result.projectName = identity.projectName;
    result.fromVersion = readRepoOsVersion(target);
    // Downgrade guard: a repo stamped by a NEWER CLI is never overwritten with this older CLI's templates by default.
    const isAhead = Boolean(result.fromVersion && compareSemver(result.fromVersion, CLI_VERSION) > 0);
    result.ahead = isAhead;
    if (isAhead && !force && !dryRun) {
      return failWith(`refusing to downgrade repo from v${result.fromVersion} to older CLI v${CLI_VERSION} (upgrade the CLI first, or pass --force)`);
    }

    // Dry-run never exits early on dirty files: the owner still sees the dirty note AND any custom-section WARNs.
    const dirty = dirtyZone1(target);
    result.dirty = dirty;
    // --commit preconditions hold before any write, and equally for --dry-run --commit.
    const preCommit = commit ? validateCommitPreconditions(target, realTarget) : null;
    if (preCommit && !preCommit.ok) return failWith(preCommit.error);
    if (dirty.length && !force && !dryRun) {
      return failWith(`uncommitted changes in Zone 1 file(s): ${dirty.join(', ')} (commit/stash them, or pass --force)`);
    }

    // Pre-scan every destination before writing anything.
    const plan = [];
    for (const rel of ZONE1_FILES) {
      const ancestorErr = checkAncestorDirs(target, rel, realTarget);
      if (ancestorErr) return failWith(ancestorErr);
      const dest = path.join(target, rel);
      const dst = lstatOrNull(dest);
      if (dst?.isSymbolicLink()) return failWith(`refusing to write through symlink: ${rel}`);
      if (dst && !dst.isFile()) return failWith(`destination exists and is not a regular file: ${rel}`);
      // Compare raw bytes (no decoding) so invalid UTF-8 can never normalize into a false 'up-to-date'.
      const existing = dst ? readNoFollow(dest, null) : null;
      let rendered = renderZone1Template(rel, templates[rel], identity);
      if (existing !== null) {
        // Preserve custom PROJECT-SPECIFIC blocks; malformed markers throw → whole upgrade fails with zero writes.
        const rawBlocks = extractProjectSpecificBlocks(existing.toString('utf8'), rel);
        // Real custom blocks replace the untouched default slot; a placeholder-only repo keeps exactly one slot.
        const real = rawBlocks.filter((b) => !isPlaceholderBlock(b));
        const blocks = real.length ? real : rawBlocks.slice(0, 1);
        if (blocks.length) rendered = `${stripProjectSpecificBlocks(rendered).trimEnd()}\n\n${blocks.join('\n\n')}\n`;
      }
      const content = Buffer.from(rendered, 'utf8');
      const action = existing === null ? 'create' : existing.equals(content) ? 'up-to-date' : 'update';
      if (action === 'update') {
        const headings = findUnwrappedCustomSections(existing.toString('utf8'), rendered, rel);
        if (headings.length) result.warnings.push({ rel, headings });
      }
      plan.push({ rel, dest, content, action });
    }
    result.files = plan.map(({ rel, action }) => ({ rel, action }));
    if (dryRun) return { ...result, status: 'dry-run' };
    if (result.warnings.length && !force) {
      const list = result.warnings.map((w) => `${w.rel} (${w.headings.join(', ')})`).join('; ');
      return failWith(`custom section(s) outside ${PS_OPEN} in ${list} — wrap them in ${PS_OPEN} or pass --force`);
    }

    // AGENTS.md is written LAST: its OS Revision stamp only moves once every other Zone 1 file has landed, so an
    // interrupted upgrade still reads as the old revision and is simply re-run.
    const writeOrder = [...plan.filter((p) => p.rel !== 'AGENTS.md'), ...plan.filter((p) => p.rel === 'AGENTS.md')];
    let wrote = 0;
    for (const { rel, dest, content, action } of writeOrder) {
      if (action === 'up-to-date') continue;
      // Re-check right before writing: blocks a symlink swapped in after the pre-scan.
      const ancestorErr = checkAncestorDirs(target, rel, realTarget);
      if (ancestorErr) return failWith(ancestorErr);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (!isInside(fs.realpathSync(path.dirname(dest)), realTarget)) return failWith(`destination escapes target dir: ${rel}`);
      try {
        writeFileAtomic(dest, content, rel);
      } catch (err) {
        return failWith(/^(?:refusing to write through symlink|destination exists and is not a regular file): /.test(err.message)
          ? err.message
          : `upgrade failed on ${rel}: ${err.message}`);
      }
      wrote++;
    }
    if (!wrote) return { ...result, status: 'up-to-date' };
    if (!commit) return { ...result, status: 'upgraded' };
    const { error, ...outcome } = commitWrittenFiles(target, realTarget, preCommit, writeOrder.filter((p) => p.action !== 'up-to-date'));
    return error ? failWith(error) : { ...result, status: 'upgraded', ...outcome };
  } catch (err) {
    return failWith(err.message);
  }
}

const LABEL = { update: 'UPDATE', create: 'CREATE', 'up-to-date': 'UP-TO-DATE' };

// POSIX single-quoting, so the printed command is safe to paste even for paths with spaces, quotes, or $.
const shellQuote = (s) => (s === '.' ? s : `'${s.replaceAll("'", "'\\''")}'`);

function printCommitOutcome(r, dryRun) {
  if (dryRun) {
    console.log(r.files.some((f) => f.action !== 'up-to-date')
      ? `DRY-RUN: zero files written. Apply & commit with: project000 upgrade ${shellQuote(r.target)} --commit (message: "${COMMIT_MSG}")`
      : 'DRY-RUN: already up to date — nothing would be written or committed.');
  } else if (r.committed) console.log(`Committed ${r.commitSha.slice(0, 7)}: ${COMMIT_MSG}`);
  else if (r.status === 'upgraded') console.log('No staged diff vs HEAD — nothing committed.');
  else console.log('Already up to date — nothing written or committed.');
}

function printHuman(r, dryRun, commit = false) {
  if (r.status === 'skipped-self') {
    console.log(`SKIP  ${r.target} (Project 000 source repo)`);
    return;
  }
  if (r.status === 'error') {
    console.error(`ERROR  ${r.target}: ${r.error}`);
    return;
  }
  console.log(`${dryRun ? 'DRY-RUN ' : ''}Project 000 upgrade  →  ${r.target}`);
  console.log(`Project: ${r.projectName}   OS revision: ${r.fromVersion ? `v${r.fromVersion}` : 'unknown'} → v${r.toVersion}`);
  for (const f of r.files) console.log(`  ${LABEL[f.action].padEnd(10)}  ${f.rel}`);
  for (const w of r.warnings) {
    console.log(`WARN  ${w.rel}: custom section(s) outside ${PS_OPEN} (${w.headings.join(', ')}) — wrap them in ${PS_OPEN} before upgrading (or pass --force)`);
  }
  if (dryRun && r.ahead) {
    console.log(`WARN  repo is v${r.fromVersion} (newer than CLI v${r.toVersion}) — a real upgrade will refuse to downgrade unless --force is passed`);
  }
  if (dryRun && r.dirty.length) {
    console.log(`NOTE  uncommitted changes in Zone 1 file(s): ${r.dirty.join(', ')} (a real upgrade needs commit/stash, or --force)`);
  }
  console.log('Zone 2 Project Brain & Zone 3 App Code: untouched');
  if (commit) printCommitOutcome(r, dryRun);
  else if (dryRun) console.log(`DRY-RUN: zero files written. Apply with: project000 upgrade ${r.target}`);
  else if (r.status === 'upgraded') console.log('Review with: git diff (nothing was committed automatically)');
  else console.log('Already up to date — nothing written.');
}

export function runUpgrade(argv) {
  const fail = (msg) => {
    console.error(`ERROR  ${msg}`);
    return 1;
  };
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'dry-run': { type: 'boolean' },
        force: { type: 'boolean' },
        all: { type: 'boolean' },
        commit: { type: 'boolean' },
        json: { type: 'boolean' },
        name: { type: 'string' },
      },
    });
  } catch (err) {
    return fail(err.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) return fail('upgrade takes at most one [target-dir]. See --help.');
  if (values.all && positionals.length) return fail('pass either [target-dir] or --all, not both.');
  if (values.all && values.commit) return fail('--commit cannot be combined with --all (run project000 upgrade <dir> --commit one repository at a time).');
  let name;
  if (values.name !== undefined) {
    name = values.name.trim();
    if (!name) return fail('--name must not be empty.');
    if (values.all) return fail('--name cannot be combined with --all.');
  }
  const dryRun = Boolean(values['dry-run']);
  const commit = Boolean(values.commit);
  const opts = { dryRun, force: Boolean(values.force), commit, name };

  let targets;
  if (values.all) {
    const configPath = defaultConfigPath();
    try {
      targets = readRegistry(configPath).map((p) => path.resolve(p));
    } catch (err) {
      return fail(err.message);
    }
    if (!targets.length && !values.json) {
      console.log(`No registered projects in ${configPath}. Register with: project000 register <dir...> (or: project000 register --scan ~/code)`);
      return 0;
    }
  } else {
    targets = [path.resolve(positionals[0] ?? '.')];
  }

  const results = targets.map((t) => {
    const r = upgradeRepo(t, opts);
    // An explicit single target pointing at Project 000 itself is a hard error, not a skip.
    return !values.all && r.status === 'skipped-self' ? { ...r, status: 'error' } : r;
  });
  const failed = results.some((r) => r.status === 'error');

  if (values.json) {
    console.log(JSON.stringify({ dry_run: dryRun, cli_version: CLI_VERSION, results }, null, 2));
    for (const r of results) if (r.status === 'error') console.error(`ERROR  ${r.target}: ${r.error}`);
    return failed ? 1 : 0;
  }
  results.forEach((r, i) => {
    if (i) console.log('');
    printHuman(r, dryRun, commit);
  });
  return failed ? 1 : 0;
}
