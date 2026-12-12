// `project000 upgrade` — opt-in sync of Zone 1 OS Rule files from project-template/. Zero dependencies.
// Zone 2 Project Brain + Zone 3 App Code are never touched; nothing is ever staged, committed, or pushed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CLI_VERSION, readRepoOsVersion, compareSemver } from './updates.mjs';
import { defaultConfigPath, readRegistry, isProject000AgentsFile } from './registry.mjs';

const CLI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE_DIR = path.join(CLI_ROOT, 'project-template');
const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
export const ZONE1_FILES = ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'PROFILE.md', '.github/pull_request_template.md'];
const TEMPLATE_OWNER_HEADING = '# <Owner Name> — Partner Profile';
const TEMPLATE_APPROVER = '**Final Approver:** Human Owner.';

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err;
  }
}

function isInside(child, parent) {
  return child === parent || child.startsWith(parent + path.sep);
}

// Reads a regular file without following symlinks; returns null if missing. Throws on symlink / non-file.
function readNoFollow(file, encoding = 'utf8') {
  const st = lstatOrNull(file);
  if (!st) return null;
  if (st.isSymbolicLink()) throw new Error(`refusing to follow symlink: ${file}`);
  if (!st.isFile()) throw new Error(`not a regular file: ${file}`);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error(`not a regular file: ${file}`);
    return fs.readFileSync(fd, encoding);
  } finally {
    fs.closeSync(fd);
  }
}

function safeRead(file) {
  try {
    return readNoFollow(file);
  } catch {
    return null;
  }
}

// Same pattern as bin/project000.mjs: every ancestor of rel must be a real directory inside realTarget.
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
    if (st && !isInside(fs.realpathSync(cur), realTarget)) return `destination escapes target dir: ${rel}`;
  }
  return null;
}

export function extractRepoIdentity(targetDir) {
  const agents = safeRead(path.join(targetDir, 'AGENTS.md')) ?? '';
  const profile = safeRead(path.join(targetDir, 'PROFILE.md')) ?? '';
  const heading = agents.match(/^# (.+)$/m)?.[1].replace(/\s+—\s+Operating Rules\s*$/, '').trim();
  const projectName = heading && heading !== '<Project Name>' ? heading : path.basename(path.resolve(targetDir));
  const finalApprover = agents.match(/^\*\*Final Approver:\*\*[ \t]*(.*)$/m)?.[1].trim() || null;
  const rawOwner = profile.match(/^# (.+?)\s+—\s+Partner Profile/m)?.[1].trim() || null;
  const ownerName = rawOwner && rawOwner !== '<Owner Name>' ? rawOwner : null;
  return { projectName, finalApprover, ownerName };
}

function render(rel, template, { projectName, finalApprover, ownerName }) {
  let text = template;
  if (rel === 'AGENTS.md') {
    text = text.replaceAll('<Project Name>', () => projectName);
    if (finalApprover) text = text.replace(TEMPLATE_APPROVER, () => `**Final Approver:** ${finalApprover}`);
  }
  if (rel === 'PROFILE.md' && text.startsWith(TEMPLATE_OWNER_HEADING)) {
    text = `# ${ownerName || 'Human Owner'} — Partner Profile${text.slice(TEMPLATE_OWNER_HEADING.length)}`;
  }
  return text;
}

const PS_OPEN = '<!-- PROJECT-SPECIFIC -->';
const PS_CLOSE = '<!-- /PROJECT-SPECIFIC -->';

// Returns custom `<!-- PROJECT-SPECIFIC -->` blocks verbatim. Markers count only on their own line, so inline
// mentions (e.g. in backticks) are ignored. Throws on unclosed, nested, or stray markers (fail closed).
export function extractProjectSpecificBlocks(text, rel = 'file') {
  const lines = text.split('\n');
  const blocks = [];
  let start = -1;
  lines.forEach((line, i) => {
    const t = line.trim();
    if (t === PS_OPEN) {
      if (start !== -1) throw new Error(`${rel}: nested ${PS_OPEN} on line ${i + 1} (line ${start + 1} is still open)`);
      start = i;
    } else if (t === PS_CLOSE) {
      if (start === -1) throw new Error(`${rel}: stray ${PS_CLOSE} on line ${i + 1} without an opening marker`);
      blocks.push(lines.slice(start, i + 1).join('\n').trim());
      start = -1;
    }
  });
  if (start !== -1) throw new Error(`${rel}: unclosed ${PS_OPEN} on line ${start + 1}`);
  return blocks;
}

// Removes whole-line PROJECT-SPECIFIC blocks (plus the blank lines just before each), keeping one trailing newline.
export function stripProjectSpecificBlocks(text) {
  const out = [];
  let inBlock = false;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!inBlock && t === PS_OPEN) {
      inBlock = true;
      while (out.length && out[out.length - 1].trim() === '') out.pop();
    } else if (inBlock && t === PS_CLOSE) {
      inBlock = false;
    } else if (!inBlock) {
      out.push(line);
    }
  }
  const joined = out.join('\n');
  return /\n\s*$/.test(text) ? `${joined.trimEnd()}\n` : joined;
}

const DEFAULT_PLACEHOLDER_LINE = '<!-- Repo-specific rules go here — project000 upgrade always preserves this block -->';

// True ONLY for the untouched default placeholder slot stamped by `project-template/AGENTS.md`.
function isPlaceholderBlock(block) {
  const inner = block
    .split('\n')
    .slice(1, -1)
    .map((l) => l.trim())
    .filter(Boolean);
  return inner.length === 1 && inner[0] === DEFAULT_PLACEHOLDER_LINE;
}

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

function readTemplates() {
  const out = {};
  for (const rel of ZONE1_FILES) {
    const segs = path.dirname(rel) === '.' ? [] : path.dirname(rel).split('/');
    for (let i = 1; i <= segs.length; i++) {
      if (lstatOrNull(path.join(TEMPLATE_DIR, ...segs.slice(0, i)))?.isSymbolicLink()) {
        throw new Error(`template path is a symlink: project-template/${segs.slice(0, i).join('/')}`);
      }
    }
    const text = (() => {
      try {
        return readNoFollow(path.join(TEMPLATE_DIR, rel));
      } catch {
        return null;
      }
    })();
    if (text === null) throw new Error(`template file missing or not a regular file: project-template/${rel}`);
    out[rel] = text;
  }
  return out;
}

// Returns the dirty Zone 1 files (modified, staged, or untracked) when target is inside a Git work tree.
// Fail-closed: only a genuine "not a git repository" (with no .git entry in the target) counts as "nothing to check";
// a missing git binary, a corrupt repo, or any other Git error throws instead of being read as a clean Zone 1.
function dirtyZone1(target) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  const git = (args) => spawnSync('git', args, { cwd: target, encoding: 'utf8', env });
  const rp = git(['rev-parse', '--is-inside-work-tree', '--show-prefix']);
  if (rp.error || rp.status !== 0) {
    if (/not a git repository/i.test(rp.stderr) && !lstatOrNull(path.join(target, '.git'))) return [];
    throw new Error(`git rev-parse failed (refusing to assume clean Zone 1): ${(rp.stderr || rp.error?.message || '').trim()}`);
  }
  const prefix = rp.stdout.split('\n')[1] ?? '';
  const st = git(['status', '--porcelain', '-z', '--untracked-files=all', '--', ...ZONE1_FILES]);
  if (st.error || st.status !== 0) throw new Error(`git status failed: ${(st.stderr || st.error?.message || '').trim()}`);
  const paths = new Set(st.stdout.split('\0').filter(Boolean).map((e) => (/^.. /.test(e) ? e.slice(3) : e)));
  return ZONE1_FILES.filter((rel) => paths.has(prefix + rel));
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

export function upgradeRepo(targetDir, { dryRun = false, force = false, name } = {}) {
  const target = path.resolve(targetDir);
  const result = {
    target, status: 'error', projectName: null, fromVersion: null, toVersion: CLI_VERSION, ahead: false, files: [], warnings: [], dirty: [], error: null,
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
      let rendered = render(rel, templates[rel], identity);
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
    return { ...result, status: wrote ? 'upgraded' : 'up-to-date' };
  } catch (err) {
    return failWith(err.message);
  }
}

const LABEL = { update: 'UPDATE', create: 'CREATE', 'up-to-date': 'UP-TO-DATE' };

function printHuman(r, dryRun) {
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
  if (dryRun) console.log(`DRY-RUN: zero files written. Apply with: project000 upgrade ${r.target}`);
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
  let name;
  if (values.name !== undefined) {
    name = values.name.trim();
    if (!name) return fail('--name must not be empty.');
    if (values.all) return fail('--name cannot be combined with --all.');
  }
  const dryRun = Boolean(values['dry-run']);
  const opts = { dryRun, force: Boolean(values.force), name };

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
    printHuman(r, dryRun);
  });
  return failed ? 1 : 0;
}
