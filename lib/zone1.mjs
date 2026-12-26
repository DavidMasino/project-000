// Shared Zone 1 OS Rule helpers: template rendering + read-only, offline template-drift detection.
// Leaf module: Node built-ins only, zero local imports, so any lib module can import it without a cycle.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE_DIR = path.join(CLI_ROOT, 'project-template');
const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
export const ZONE1_FILES = ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md', 'PROFILE.md', '.github/pull_request_template.md'];
const TEMPLATE_OWNER_HEADING = '# <Owner Name> — Partner Profile';
const TEMPLATE_APPROVER = '**Final Approver:** Human Owner.';

export function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err;
  }
}

export function isInside(child, parent) {
  return child === parent || child.startsWith(parent + path.sep);
}

// Reads a regular file without following symlinks; returns null if missing. Throws on symlink / non-file.
export function readNoFollow(file, encoding = 'utf8') {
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

export function safeRead(file) {
  try {
    return readNoFollow(file);
  } catch {
    return null;
  }
}

// Same pattern as bin/project000.mjs: every ancestor of rel must be a real directory inside realTarget.
export function checkAncestorDirs(target, rel, realTarget) {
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

export function renderZone1Template(rel, template, { projectName, finalApprover, ownerName }) {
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

export const PS_OPEN = '<!-- PROJECT-SPECIFIC -->';
export const PS_CLOSE = '<!-- /PROJECT-SPECIFIC -->';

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
export function isPlaceholderBlock(block) {
  const inner = block
    .split('\n')
    .slice(1, -1)
    .map((l) => l.trim())
    .filter(Boolean);
  return inner.length === 1 && inner[0] === DEFAULT_PLACEHOLDER_LINE;
}

// Reads every Zone 1 template. Throws if project-template/ (or anything beneath it) is missing, symlinked, or outside
// the CLI root.
export function readTemplates() {
  const rootSt = lstatOrNull(TEMPLATE_DIR);
  if (!rootSt) throw new Error('template directory missing: project-template');
  if (rootSt.isSymbolicLink()) throw new Error('template path is a symlink: project-template');
  if (!rootSt.isDirectory()) throw new Error('template path is not a directory: project-template');
  const realTemplateDir = fs.realpathSync(TEMPLATE_DIR);
  if (!isInside(realTemplateDir, fs.realpathSync(CLI_ROOT))) throw new Error('template path escapes the CLI root: project-template');
  const out = {};
  for (const rel of ZONE1_FILES) {
    const segs = path.dirname(rel) === '.' ? [] : path.dirname(rel).split('/');
    for (let i = 1; i <= segs.length; i++) {
      const dir = path.join(TEMPLATE_DIR, ...segs.slice(0, i));
      const label = `project-template/${segs.slice(0, i).join('/')}`;
      const st = lstatOrNull(dir);
      if (st?.isSymbolicLink()) throw new Error(`template path is a symlink: ${label}`);
      if (st && !st.isDirectory()) throw new Error(`template path is not a directory: ${label}`);
      if (st && !isInside(fs.realpathSync(dir), realTemplateDir)) throw new Error(`template path escapes project-template: ${label}`);
    }
    const text = safeRead(path.join(TEMPLATE_DIR, rel));
    if (text === null) throw new Error(`template file missing or not a regular file: project-template/${rel}`);
    out[rel] = text;
  }
  return out;
}

// Same markers and 64 KiB boundary as isProject000AgentsFile in lib/registry.mjs (repeated to keep this module a leaf).
const PROJECT000_MARKERS = [/\*\*OS Version:\*\*\s*v\d+\.\d+/m, /\*\*Parent OS:\*\*\s*Project 000\b/m, /^#\s+Project 000\b/m];
const AGENTS_MARKER_MAX_BYTES = 64 * 1024;

// True when a "2.6" / "2.6.0" revision is strictly newer than the installed CLI's package.json version.
function isAheadOfCli(revision) {
  const cliVersion = String(JSON.parse(readNoFollow(path.join(CLI_ROOT, 'package.json'))).version).trim();
  const [maj, min, pat = 0] = revision.split('.').map(Number);
  const [cliMaj, cliMin, cliPat = 0] = cliVersion.split('.').map(Number);
  return (maj - cliMaj || min - cliMin || pat - cliPat) > 0;
}

// One safe POSIX shell literal: spaces, quotes, and metacharacters stay inert when the command is pasted.
const shellQuote = (s) => `'${s.replace(/'/g, "'\\''")}'`;

// Read-only + offline: which Zone 1 files would `project000 upgrade` change right now? Same byte comparison as
// upgradeRepo. Never throws: anything unsafe, unreadable, or not applicable reports "not drifted".
export function checkZone1TemplateDrift(targetDir, { ahead = false } = {}) {
  const none = () => ({ drifted: false, files: [], summary: null });
  try {
    if (typeof targetDir !== 'string' || !targetDir || /[\x00-\x1f\x7f]/.test(targetDir)) return none();
    const target = path.resolve(targetDir);
    if (!lstatOrNull(target)?.isDirectory()) return none(); // lstat: a symlinked dir is not a directory
    const realTarget = fs.realpathSync(target);
    if (realTarget === fs.realpathSync(CLI_ROOT)) return none(); // Project 000's own source repo

    const agentsBuf = readNoFollow(path.join(target, 'AGENTS.md'), null);
    if (agentsBuf === null) return none();
    const head = agentsBuf.subarray(0, AGENTS_MARKER_MAX_BYTES).toString('utf8');
    if (!PROJECT000_MARKERS.some((re) => re.test(head))) return none();
    // The revision is read from the WHOLE file, like upgradeRepo's downgrade guard.
    const revision = agentsBuf.toString('utf8').match(/^\*\*OS Revision:\*\*\s*v?(\d+\.\d+(?:\.\d+)?)\b/m)?.[1];
    if (ahead || (revision && isAheadOfCli(revision))) return none();

    const templates = readTemplates();
    const identity = extractRepoIdentity(target);
    const files = [];
    for (const rel of ZONE1_FILES) {
      if (checkAncestorDirs(target, rel, realTarget)) return none();
      const existing = readNoFollow(path.join(target, rel), null); // null if missing; throws on symlink / non-file
      let rendered = renderZone1Template(rel, templates[rel], identity);
      if (existing !== null) {
        // Must stay identical to the block-preservation rule in upgradeRepo (lib/upgrade.mjs).
        const rawBlocks = extractProjectSpecificBlocks(existing.toString('utf8'), rel);
        const real = rawBlocks.filter((b) => !isPlaceholderBlock(b));
        const blocks = real.length ? real : rawBlocks.slice(0, 1);
        if (blocks.length) rendered = `${stripProjectSpecificBlocks(rendered).trimEnd()}\n\n${blocks.join('\n\n')}\n`;
      }
      if (existing === null || !existing.equals(Buffer.from(rendered, 'utf8'))) files.push(rel);
    }
    if (!files.length) return none();
    const upgradeTarget = target === path.resolve('.') ? '.' : shellQuote(target);
    return { drifted: true, files, summary: `OS rule templates updated (${files.join(', ')}) — run: project000 upgrade ${upgradeTarget}` };
  } catch {
    return none();
  }
}
