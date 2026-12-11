// Shared local project registry (~/.project000/studio-projects.json) + `project000 register`. Zero dependencies.
// Registry JSON only: never touches any repository file on disk. Imports only built-ins, runner.mjs, updates.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isSecretPath, lstatOrNull } from './runner.mjs';
import { checkOsUpdate } from './updates.mjs';

const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const SENSITIVE_DIRS = new Set(['.ssh', '.aws', '.gnupg']);
const EMPTY_HINT = 'Register with: project000 register <dir...> (or: project000 register --scan ~/code)';

export function defaultConfigPath(env = process.env) {
  return env.PROJECT000_STUDIO_CONFIG || path.join(os.homedir(), '.project000', 'studio-projects.json');
}

// `.env*` secrets (isSecretPath) plus any path that lives under ~/.ssh, ~/.aws, or ~/.gnupg style dirs.
export function isSensitivePath(p) {
  if (isSecretPath(p)) return true;
  return path
    .resolve(p)
    .split(path.sep)
    .flatMap((s) => s.split('/'))
    .some((seg) => SENSITIVE_DIRS.has(seg));
}

// Returns { realPath } for a safe project dir, or { error }. Never follows a symlinked project root.
export function validateProjectDir(dir) {
  if (typeof dir !== 'string' || !dir.trim()) return { error: 'path is required' };
  const abs = path.resolve(dir.trim());
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch {
    return { error: `path does not exist: ${abs}` };
  }
  if (st.isSymbolicLink()) return { error: `path is a symlink (refusing to follow): ${abs}` };
  if (!st.isDirectory()) return { error: `path is not a directory: ${abs}` };
  if (isSensitivePath(abs)) return { error: `refusing a protected secret path: ${abs}` };
  const realPath = fs.realpathSync(abs);
  if (isSensitivePath(realPath)) return { error: `refusing a protected secret path: ${abs}` };
  return { realPath };
}

export function readRegistry(configPath) {
  if (isSecretPath(configPath)) throw new Error(`refusing to read a protected secret file as studio registry: ${configPath}`);
  const st = lstatOrNull(configPath);
  if (!st) return [];
  if (st.isSymbolicLink() || !st.isFile()) throw new Error(`studio registry is not a regular file: ${configPath}`);
  const fd = fs.openSync(configPath, fs.constants.O_RDONLY | O_NOFOLLOW);
  let data;
  try {
    data = JSON.parse(fs.readFileSync(fd, 'utf8'));
  } catch (err) {
    throw new Error(`studio registry is not valid JSON: ${configPath} (${err.message})`);
  } finally {
    fs.closeSync(fd);
  }
  return Array.isArray(data?.projects) ? data.projects.filter((p) => typeof p === 'string') : [];
}

// Only macOS's OS-owned root symlinks /tmp → /private/tmp and /var → /private/var are allowed as registry ancestors.
function isDarwinRootSymlink(p) {
  if (process.platform !== 'darwin' || (p !== '/tmp' && p !== '/var')) return false;
  try {
    return fs.realpathSync(p) === `/private${p}`;
  } catch {
    return false;
  }
}

export function writeRegistry(configPath, paths) {
  if (isSecretPath(configPath)) throw new Error(`refusing to write a protected secret file as studio registry: ${configPath}`);
  const resolved = path.resolve(configPath);
  const dir = path.dirname(resolved);
  // EVERY existing ancestor up to the root must be a real directory (blocks writes through any symlinked ancestor).
  let cur = dir;
  while (true) {
    const curStat = lstatOrNull(cur);
    if (curStat?.isSymbolicLink() && !isDarwinRootSymlink(cur)) {
      throw new Error(`refusing to write registry through symlinked ancestor: ${cur}`);
    }
    if (curStat && !curStat.isSymbolicLink() && !curStat.isDirectory()) throw new Error(`registry ancestor is not a directory: ${cur}`);
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (lstatOrNull(dir)?.isSymbolicLink() && !isDarwinRootSymlink(dir)) {
    throw new Error(`refusing to write registry through symlinked dir: ${dir}`);
  }
  const st = lstatOrNull(resolved);
  if (st && (st.isSymbolicLink() || !st.isFile())) throw new Error(`studio registry is not a regular file: ${configPath}`);
  const fd = fs.openSync(resolved, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | O_NOFOLLOW, 0o600);
  try {
    fs.writeSync(fd, `${JSON.stringify({ projects: paths }, null, 2)}\n`);
  } finally {
    fs.closeSync(fd);
  }
}

// A real Project 000 rules file carries an OS Version stamp, a Parent OS line, or the Project 000 title.
const PROJECT000_MARKERS = [/\*\*OS Version:\*\*\s*v\d+\.\d+/m, /\*\*Parent OS:\*\*\s*Project 000\b/m, /^#\s+Project 000\b/m];
const AGENTS_MARKER_MAX_BYTES = 64 * 1024;

export function isProject000AgentsMd(text) {
  const t = String(text ?? '');
  return PROJECT000_MARKERS.some((re) => re.test(t));
}

// Reads the first 64 KiB of an AGENTS.md through an O_NOFOLLOW fd (regular files only) and checks for a Project 000 marker.
export function isProject000AgentsFile(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
    if (!fs.fstatSync(fd).isFile()) return false;
    const buf = Buffer.alloc(AGENTS_MARKER_MAX_BYTES);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return isProject000AgentsMd(buf.subarray(0, n).toString('utf8'));
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// True iff <realDir>/AGENTS.md is a real (non-symlink) regular Project 000 rules file that physically lives in realDir.
export function hasRealAgentsMd(realDir) {
  try {
    const file = path.join(realDir, 'AGENTS.md');
    const st = lstatOrNull(file);
    if (!st || st.isSymbolicLink() || !st.isFile()) return false;
    if (path.dirname(fs.realpathSync(file)) !== realDir) return false;
    return isProject000AgentsFile(file);
  } catch {
    return false;
  }
}

// Finds initialized Project 000 repos exactly 1 level inside parentDir (sorted by name). Returns { parent, projects } or { error }.
export function scanProjects(parentDir) {
  const v = validateProjectDir(parentDir);
  if (v.error) return { error: v.error };
  const entries = fs.readdirSync(v.realPath, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const projects = [];
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const child = path.join(v.realPath, e.name);
    const st = lstatOrNull(child);
    if (!st || st.isSymbolicLink() || !st.isDirectory() || isSensitivePath(child)) continue;
    const childReal = fs.realpathSync(child);
    if (isSensitivePath(childReal) || !hasRealAgentsMd(childReal)) continue;
    projects.push(childReal);
  }
  return { parent: v.realPath, projects };
}

// Comparison key for an existing registry entry: its realpath when resolvable, else its resolved path.
function entryKey(p) {
  const abs = path.resolve(p);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

// Match keys for --remove: resolved path + realpath (live non-symlink dir), or for a moved/deleted dir the
// realpath of its nearest existing ancestor joined with the missing tail (so /var → /private/var still matches).
function removeKeys(abs) {
  const keys = new Set([abs]);
  const st = lstatOrNull(abs);
  if (st) {
    if (!st.isSymbolicLink()) keys.add(fs.realpathSync(abs));
    return keys;
  }
  let anc = path.dirname(abs);
  const tail = [path.basename(abs)];
  while (!lstatOrNull(anc) && path.dirname(anc) !== anc) {
    tail.unshift(path.basename(anc));
    anc = path.dirname(anc);
  }
  try {
    keys.add(path.join(fs.realpathSync(anc), ...tail));
  } catch {
    // unresolvable ancestor: resolved path only
  }
  return keys;
}

function listStatus(p) {
  const base = { path: p, status: 'missing', repo_version: null, cli_version: null, update_available: false };
  const st = lstatOrNull(p);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) return base;
  if (!hasRealAgentsMd(fs.realpathSync(p))) return { ...base, status: 'uninitialized' };
  const u = checkOsUpdate(p);
  const status = u.updateAvailable ? 'update-available' : u.repoVersion ? 'up-to-date' : 'unknown-version';
  return { ...base, status, repo_version: u.repoVersion, cli_version: u.cliVersion, update_available: u.updateAvailable };
}

function describe(s) {
  if (s.status === 'update-available') return `v${s.repo_version} → v${s.cli_version} · update available`;
  if (s.status === 'up-to-date') return `v${s.repo_version} · up to date`;
  if (s.status === 'unknown-version') return 'unknown OS version';
  return s.status;
}

export function runRegister(argv) {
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
        scan: { type: 'string' },
        list: { type: 'boolean' },
        remove: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        json: { type: 'boolean' },
      },
    });
  } catch (err) {
    return fail(err.message);
  }
  const { values, positionals } = parsed;
  const dryRun = Boolean(values['dry-run']);
  const scanning = values.scan !== undefined;
  if (values.list && (scanning || values.remove || dryRun || positionals.length)) {
    return fail('--list cannot be combined with --scan, --remove, --dry-run, or dirs. See --help.');
  }
  if (scanning && (values.remove || positionals.length)) return fail('--scan cannot be combined with --remove or dirs. See --help.');
  if (scanning && !values.scan.trim()) return fail('--scan requires a <parent-dir>.');
  if (values.remove && !positionals.length) return fail('--remove requires at least one <dir>.');

  const configPath = defaultConfigPath();
  let existing;
  try {
    existing = readRegistry(configPath);
  } catch (err) {
    return fail(err.message);
  }
  const mode = values.list ? 'list' : scanning ? 'scan' : values.remove ? 'remove' : 'register';
  const out = { mode, config_path: configPath, dry_run: dryRun, added: [], already: [], removed: [], projects: [] };
  const emit = (lines) => {
    if (values.json) console.log(JSON.stringify(out, null, 2));
    else for (const l of lines) console.log(l);
    return 0;
  };
  const save = (paths) => {
    try {
      writeRegistry(configPath, paths);
      return null;
    } catch (err) {
      return err.message;
    }
  };

  if (mode === 'list') {
    out.projects = existing.map(listStatus);
    if (!out.projects.length) return emit([`No registered projects in ${configPath}. ${EMPTY_HINT}`]);
    return emit([`Registered projects (${out.projects.length}) · ${configPath}`, ...out.projects.map((s) => `  ${s.path}  —  ${describe(s)}`)]);
  }

  if (mode === 'remove') {
    let remaining = [...existing];
    const lines = [];
    for (const t of positionals) {
      const abs = path.resolve(t);
      const keys = removeKeys(abs);
      const hit = remaining.filter((e) => keys.has(path.resolve(e)));
      if (!hit.length) {
        lines.push(`NOT FOUND    ${abs}`);
        continue;
      }
      remaining = remaining.filter((e) => !keys.has(path.resolve(e)));
      out.removed.push(...hit);
      lines.push(`${dryRun ? 'WOULD REMOVE' : 'REMOVED     '} ${abs}`);
    }
    out.projects = remaining;
    if (!dryRun && out.removed.length) {
      const err = save(remaining);
      if (err) return fail(err);
    }
    if (dryRun) lines.push('DRY-RUN: zero registry writes.');
    return emit(lines);
  }

  // register / scan: collect candidate real paths, then merge (deduped by realpath) into the registry.
  let candidates;
  const lines = [];
  if (mode === 'scan') {
    const res = scanProjects(values.scan);
    if (res.error) return fail(res.error);
    candidates = res.projects;
    lines.push(candidates.length ? `FOUND ${candidates.length} Project 000 repo(s) in ${res.parent}` : `No Project 000 repos found in ${res.parent}`);
  } else {
    candidates = [];
    for (const d of positionals.length ? positionals : ['.']) {
      const v = validateProjectDir(d);
      if (v.error) return fail(v.error);
      if (!hasRealAgentsMd(v.realPath)) {
        const agents = path.join(v.realPath, 'AGENTS.md');
        const st = lstatOrNull(agents);
        if (st?.isFile() && !st.isSymbolicLink() && !isProject000AgentsFile(agents)) {
          return fail(`target AGENTS.md is not a Project 000 rules file (no OS Version / Parent OS / Project 000 title marker): ${v.realPath} (run project000 init to adopt Project 000 deliberately)`);
        }
        return fail(`target is not initialized with Project 000 (missing AGENTS.md): ${v.realPath} (run project000 init first)`);
      }
      candidates.push(v.realPath);
    }
  }
  const keys = new Set(existing.map(entryKey));
  const next = [...existing];
  for (const p of candidates) {
    if (keys.has(p)) {
      out.already.push(p);
      lines.push(`ALREADY    ${p}`);
      continue;
    }
    keys.add(p);
    next.push(p);
    out.added.push(p);
    lines.push(`${dryRun ? 'WOULD ADD ' : 'REGISTERED'} ${p}`);
  }
  out.projects = next;
  if (!dryRun && out.added.length) {
    const err = save(next);
    if (err) return fail(err);
  }
  if (dryRun) lines.push('DRY-RUN: zero registry writes.');
  return emit(lines);
}
