#!/usr/bin/env node
// Project 000 CLI — zero dependencies (Node.js >= 22 built-ins only).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const TEMPLATE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'project-template');
const LAYER1 = ['AGENTS.md', 'PROFILE.md', 'STATUS.md', 'TASKS.md', 'GEMINI.md', 'CLAUDE.md'];
const LAYER2 = ['SECURITY.md', 'DECISIONS.md'];
const LAYER1_MAX_LINES = 200;
const GITIGNORE_REQUIRED = ['.env', '.env.*', '.handoff/'];

const HELP = `project000 — Project 000 v2.0 CLI

Usage:
  project000 init <target-dir> --name "<Project Name>" [--dry-run] [--force]
  project000 check [target-dir]
  project000 --help

Commands:
  init    Copy project-template/ into <target-dir>, substituting <Project Name> and YYYY-MM-DD.
          Existing files are never overwritten unless --force is passed.
          --dry-run makes zero filesystem writes.
  check   Verify Project 000 v2.0 hygiene (Layer 1/2 files, Layer 1 <= ${LAYER1_MAX_LINES} lines,
          .gitignore rules, no tracked .env or .handoff/ files). Exits 0 on PASS, 1 on FAIL.`;

function fail(msg) {
  console.error(`ERROR  ${msg}`);
  return 1;
}

function listFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full));
  }
  return out.sort();
}

function init(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { name: { type: 'string' }, 'dry-run': { type: 'boolean' }, force: { type: 'boolean' } },
    });
  } catch (err) {
    return fail(err.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) return fail('init requires exactly one <target-dir>. See --help.');
  const name = (values.name ?? '').trim();
  if (!name) return fail('--name "<Project Name>" is required and must not be empty.');
  if (!fs.existsSync(TEMPLATE_DIR)) return fail(`template not found: ${TEMPLATE_DIR}`);

  const target = path.resolve(positionals[0]);
  if (fs.existsSync(target) && !fs.statSync(target).isDirectory()) {
    return fail(`target exists and is not a directory: ${target}`);
  }

  const dryRun = Boolean(values['dry-run']);
  const force = Boolean(values.force);
  const today = new Date().toISOString().slice(0, 10);
  let created = 0;
  let skipped = 0;

  try {
    for (const rel of listFiles(TEMPLATE_DIR)) {
      const dest = path.join(target, rel);
      const exists = fs.existsSync(dest);
      if (exists && !force) {
        skipped++;
        console.log(`${dryRun ? 'DRY-RUN SKIP' : 'SKIP'}  ${rel} (already exists)`);
        continue;
      }
      created++;
      const verb = exists ? 'OVERWRITE' : 'CREATE';
      if (dryRun) {
        console.log(`DRY-RUN ${verb}  ${rel}`);
        continue;
      }
      const content = fs
        .readFileSync(path.join(TEMPLATE_DIR, rel), 'utf8')
        .replaceAll('<Project Name>', () => name)
        .replaceAll('YYYY-MM-DD', () => today);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, content);
      console.log(`${verb}  ${rel}`);
    }
  } catch (err) {
    return fail(`init failed: ${err.message}`);
  }

  console.log(`\n${dryRun ? 'DRY-RUN ' : ''}Created: ${created} · Skipped: ${skipped}  →  ${target}`);
  return 0;
}

function countLines(file) {
  const text = fs.readFileSync(file, 'utf8');
  return (text.match(/\n/g) ?? []).length; // same as `wc -l`
}

function git(cwd, args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
  return res.error || res.status !== 0 ? null : res.stdout;
}

function check(argv) {
  if (argv.length > 1) return fail('check takes at most one [target-dir]. See --help.');
  const target = path.resolve(argv[0] ?? '.');
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    return fail(`target is not a directory: ${target}`);
  }

  const results = [];
  const record = (ok, label) => results.push({ ok, label });
  const has = (f) => fs.existsSync(path.join(target, f));

  const missing1 = LAYER1.filter((f) => !has(f));
  record(missing1.length === 0, `Layer 1 files present${missing1.length ? ` — missing: ${missing1.join(', ')}` : ''}`);

  const missing2 = LAYER2.filter((f) => !has(f));
  record(missing2.length === 0, `Layer 2 files present${missing2.length ? ` — missing: ${missing2.join(', ')}` : ''}`);

  const total = LAYER1.filter(has).reduce((sum, f) => sum + countLines(path.join(target, f)), 0);
  record(total <= LAYER1_MAX_LINES, `Layer 1 total lines: ${total} (limit ${LAYER1_MAX_LINES})`);

  if (has('.gitignore')) {
    const rules = new Set(fs.readFileSync(path.join(target, '.gitignore'), 'utf8').split(/\r?\n/).map((l) => l.trim()));
    const absent = GITIGNORE_REQUIRED.filter((r) => !rules.has(r));
    record(absent.length === 0, `.gitignore has ${GITIGNORE_REQUIRED.join(', ')}${absent.length ? ` — missing: ${absent.join(', ')}` : ''}`);
  } else {
    record(false, '.gitignore exists — missing file');
  }

  let gitNote = 'INFO  Not a Git repo — tracked-file checks skipped';
  if (git(target, ['rev-parse', '--is-inside-work-tree'])?.trim() === 'true') {
    const tracked = git(target, ['ls-files', '-z']);
    if (tracked === null) {
      record(false, 'git ls-files failed');
    } else {
      const files = tracked.split('\0').filter(Boolean);
      const envs = files.filter((f) => {
        const b = path.posix.basename(f);
        return (b === '.env' || b.startsWith('.env.')) && b !== '.env.example';
      });
      const handoffs = files.filter((f) => f.split('/').includes('.handoff'));
      record(envs.length === 0, `Zero tracked .env files${envs.length ? ` — found: ${envs.join(', ')}` : ''}`);
      record(handoffs.length === 0, `Zero tracked .handoff/ files${handoffs.length ? ` — found: ${handoffs.join(', ')}` : ''}`);
    }
    gitNote = null;
  }

  console.log(`Project 000 check  →  ${target}\n`);
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.label}`);
  if (gitNote) console.log(gitNote);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nRESULT: ${failed ? `FAIL (${failed} of ${results.length} checks failed)` : `PASS (${results.length} checks)`}`);
  return failed ? 1 : 0;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || ['--help', '-h', 'help'].includes(cmd) || rest.includes('--help') || rest.includes('-h')) {
    console.log(HELP);
    return 0;
  }
  if (cmd === 'init') return init(rest);
  if (cmd === 'check') return check(rest);
  return fail(`unknown command: ${cmd}. See --help.`);
}

process.exitCode = main(process.argv.slice(2));
