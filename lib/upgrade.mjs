// `project000 upgrade` — opt-in sync of Zone 1 OS Rule files from project-template/. Zero dependencies.
// Zone 2 Project Brain + Zone 3 App Code are never touched; nothing is ever staged, committed, or pushed.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CLI_VERSION, readRepoOsVersion } from './updates.mjs';
import { defaultConfigPath } from './studio.mjs';

const CLI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE_DIR = path.join(CLI_ROOT, 'project-template');
const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
export const ZONE1_FILES = ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'PROFILE.md', '.github/pull_request_template.md'];
const TEMPLATE_OWNER_HEADING = '# David Masino — Partner Profile';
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
  const ownerName = profile.match(/^# (.+?)\s+—\s+Partner Profile/m)?.[1].trim() || null;
  return { projectName, finalApprover, ownerName };
}

function render(rel, template, { projectName, finalApprover, ownerName }) {
  let text = template;
  if (rel === 'AGENTS.md') {
    text = text.replaceAll('<Project Name>', () => projectName);
    if (finalApprover) text = text.replace(TEMPLATE_APPROVER, () => `**Final Approver:** ${finalApprover}`);
  }
  if (rel === 'PROFILE.md' && ownerName && text.startsWith(TEMPLATE_OWNER_HEADING)) {
    text = `# ${ownerName} — Partner Profile${text.slice(TEMPLATE_OWNER_HEADING.length)}`;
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
function dirtyZone1(target) {
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  const git = (args) => spawnSync('git', args, { cwd: target, encoding: 'utf8', env });
  const rp = git(['rev-parse', '--is-inside-work-tree', '--show-prefix']);
  if (rp.error || rp.status !== 0) return [];
  const prefix = rp.stdout.split('\n')[1] ?? '';
  const st = git(['status', '--porcelain', '-z', '--untracked-files=all', '--', ...ZONE1_FILES]);
  if (st.error || st.status !== 0) throw new Error(`git status failed: ${(st.stderr || st.error?.message || '').trim()}`);
  const paths = new Set(st.stdout.split('\0').filter(Boolean).map((e) => (/^.. /.test(e) ? e.slice(3) : e)));
  return ZONE1_FILES.filter((rel) => paths.has(prefix + rel));
}

export function upgradeRepo(targetDir, { dryRun = false, force = false, name } = {}) {
  const target = path.resolve(targetDir);
  const result = { target, status: 'error', projectName: null, fromVersion: null, toVersion: CLI_VERSION, files: [], error: null };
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
    const templates = readTemplates();
    const identity = extractRepoIdentity(target);
    if (name !== undefined) identity.projectName = name;
    result.projectName = identity.projectName;
    result.fromVersion = readRepoOsVersion(target);

    const dirty = dirtyZone1(target);
    if (dirty.length && !force) {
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
        const blocks = extractProjectSpecificBlocks(existing.toString('utf8'), rel);
        if (blocks.length) rendered = `${rendered.trimEnd()}\n\n${blocks.join('\n\n')}\n`;
      }
      const content = Buffer.from(rendered, 'utf8');
      const action = existing === null ? 'create' : existing.equals(content) ? 'up-to-date' : 'update';
      plan.push({ rel, dest, content, action });
    }
    result.files = plan.map(({ rel, action }) => ({ rel, action }));
    if (dryRun) return { ...result, status: 'dry-run' };

    let wrote = 0;
    for (const { rel, dest, content, action } of plan) {
      if (action === 'up-to-date') continue;
      // Re-check right before writing: blocks a symlink swapped in after the pre-scan.
      const ancestorErr = checkAncestorDirs(target, rel, realTarget);
      if (ancestorErr) return failWith(ancestorErr);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (!isInside(fs.realpathSync(path.dirname(dest)), realTarget)) return failWith(`destination escapes target dir: ${rel}`);
      let fd;
      try {
        fd = fs.openSync(dest, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | O_NOFOLLOW, 0o644);
      } catch (err) {
        return failWith(err.code === 'ELOOP' ? `refusing to write through symlink: ${rel}` : `upgrade failed on ${rel}: ${err.message}`);
      }
      try {
        fs.writeFileSync(fd, content);
      } finally {
        fs.closeSync(fd);
      }
      wrote++;
    }
    return { ...result, status: wrote ? 'upgraded' : 'up-to-date' };
  } catch (err) {
    return failWith(err.message);
  }
}

function readRegistryPaths(configPath) {
  const text = readNoFollow(configPath);
  if (text === null) return [];
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new Error(`studio registry is not valid JSON: ${configPath} (${err.message})`);
  }
  return Array.isArray(data?.projects) ? data.projects.filter((p) => typeof p === 'string') : [];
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
      targets = readRegistryPaths(configPath).map((p) => path.resolve(p));
    } catch (err) {
      return fail(err.message);
    }
    if (!targets.length && !values.json) {
      console.log(`No registered projects in ${configPath}. Register one with: project000 studio <project-dir>`);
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
