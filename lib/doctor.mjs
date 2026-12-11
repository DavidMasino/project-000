// `project000 doctor` — machine & setup readiness check. Zero dependencies (Node.js >= 22 built-ins only).
// Zero network, non-interactive. Binaries are overrideable via PROJECT000_{GIT,GH,CLAUDE,CODEX,SRT}_BIN.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolveSandbox } from './sandbox.mjs';
import { checkOsUpdate } from './updates.mjs';

const CLI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'project000.mjs');
const TIMEOUT_MS = 5000;
const NODE_MIN_MAJOR = 22;

export const FIXES = {
  node: `Install Node.js >= ${NODE_MIN_MAJOR} (https://nodejs.org or brew install node)`,
  git: 'Install Git (macOS: xcode-select --install · https://git-scm.com)',
  ghMissing: 'Install GitHub CLI (brew install gh) then run: gh auth login && gh auth setup-git',
  ghAuth: 'Run: gh auth login && gh auth setup-git',
  claude: 'Install Claude Code CLI for automated Builder runs (https://docs.anthropic.com/en/docs/claude-code)',
  codex: 'Install OpenAI Codex CLI for 1-round read-only reviews (npm i -g @openai/codex)',
  srt: 'Install Anthropic Sandbox Runtime (npm i -g @anthropic-ai/sandbox-runtime) for OS-level sandboxing',
};

function firstLine(s) {
  return String(s ?? '').trim().split('\n')[0].trim();
}

function probe(bin, args, env) {
  const r = spawnSync(bin, args, {
    encoding: 'utf8',
    env: { ...env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: TIMEOUT_MS,
    shell: false,
  });
  return { ok: !r.error && r.status === 0, version: firstLine(r.stdout) || firstLine(r.stderr), error: r.error, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

// Claude CLI sign-in expiry warning ("sign-in can end ... until YYYY-MM-DD" / "run claude auth login").
// Returns { date } (date may be null) when the warning is present, else null.
export function detectClaudeAuthExpiry(text) {
  const t = String(text ?? '');
  if (!/sign-in can end|run\s+['"`]?claude auth login/i.test(t)) return null;
  const date = t.match(/sign-in can end[\s\S]{0,120}?until\s+(\d{4}-\d{2}-\d{2})/i)?.[1] ?? null;
  return { date };
}

function isExecutableFile(p) {
  try {
    if (!fs.statSync(p).isFile()) return false;
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function missingDetail(bin, r) {
  return r.error?.code === 'ENOENT' ? `not found: ${bin}` : `not working: ${bin}${r.error ? ` (${r.error.code ?? r.error.message})` : ''}`;
}

// Only the two model slug vars are ever read for display — never any other env var.
function modelSlug(value) {
  const v = firstLine(value);
  return v || null;
}

export function runDoctorChecks({ nodeVersion = process.versions.node, env = process.env, targetDir = null } = {}) {
  const checks = [];
  const add = (id, status, required, detail, fix = null) => checks.push({ id, status, required, detail, fix: status === 'PASS' ? null : fix });

  const major = Number.parseInt(String(nodeVersion).replace(/^v/, ''), 10);
  add('node', major >= NODE_MIN_MAJOR ? 'PASS' : 'FAIL', true, `v${String(nodeVersion).replace(/^v/, '')}${major >= NODE_MIN_MAJOR ? '' : ` (need >= ${NODE_MIN_MAJOR})`}`, FIXES.node);

  const gitBin = env.PROJECT000_GIT_BIN || 'git';
  const git = probe(gitBin, ['--version'], env);
  add('git', git.ok ? 'PASS' : 'FAIL', true, git.ok ? git.version : missingDetail(gitBin, git), FIXES.git);

  const ghBin = env.PROJECT000_GH_BIN || 'gh';
  const gh = probe(ghBin, ['--version'], env);
  if (!gh.ok) {
    add('gh', 'WARN', false, missingDetail(ghBin, gh), FIXES.ghMissing);
  } else {
    const auth = probe(ghBin, ['auth', 'status'], env);
    add('gh', auth.ok ? 'PASS' : 'WARN', false, auth.ok ? `gh authenticated (${gh.version})` : `gh installed but not logged in (${gh.version})`, FIXES.ghAuth);
  }

  for (const [id, envKey] of [['claude', 'PROJECT000_CLAUDE_BIN'], ['codex', 'PROJECT000_CODEX_BIN']]) {
    const bin = env[envKey] || id;
    const r = probe(bin, ['--version'], env);
    add(id, r.ok ? 'PASS' : 'WARN', false, r.ok ? r.version || `${id} present` : missingDetail(bin, r), FIXES[id]);
    const expiry = id === 'claude' ? detectClaudeAuthExpiry(`${r.stdout}\n${r.stderr}`) : null;
    if (expiry) {
      add('claude_auth', 'WARN', false, `claude auth expires soon${expiry.date ? ` (${expiry.date})` : ''} — run 'claude auth login' before unattended queues`, 'Run: claude auth login');
    }
  }

  const srtBin = env.PROJECT000_SRT_BIN || 'srt';
  const adapter = resolveSandbox('auto', { srtBin });
  const srtPathLike = srtBin.includes('/') || srtBin.includes(path.sep);
  const srtNotExec = srtPathLike && fs.existsSync(srtBin) && !isExecutableFile(srtBin);
  const srtReady = adapter.name === 'srt' && !srtNotExec;
  const srtDetail = srtReady
    ? 'srt OS sandbox ready'
    : srtNotExec
      ? `srt binary is not an executable file: ${srtBin}`
      : `sandbox falls back to none (${adapter.fallbackReason})`;
  add('srt', srtReady ? 'PASS' : 'WARN', false, srtDetail, FIXES.srt);

  if (targetDir) {
    const r = spawnSync(process.execPath, [CLI_PATH, 'check', targetDir, '--strict'], {
      encoding: 'utf8',
      env: { ...env, GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30000,
      shell: false,
    });
    const summary = (r.stdout ?? '').split('\n').find((l) => l.startsWith('RESULT:')) || firstLine(r.stderr) || r.error?.message || 'check did not run';
    const ok = !r.error && r.status === 0;
    add('project', ok ? 'PASS' : 'WARN', false, `check --strict ${ok ? 'passed' : 'failed'}: ${summary}`, `Run: project000 check ${targetDir} --strict`);
  }

  const osUpdate = targetDir ? checkOsUpdate(targetDir) : null;

  return {
    ok: checks.every((c) => !c.required || c.status === 'PASS'),
    checks,
    env: { model_build: modelSlug(env.PROJECT000_MODEL_BUILD), model_review: modelSlug(env.PROJECT000_MODEL_REVIEW) },
    osUpdate,
  };
}

export function runDoctor(argv, { env = process.env } = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: 'boolean' } } });
  } catch (err) {
    console.error(`ERROR  ${err.message}`);
    return 1;
  }
  const { values, positionals } = parsed;
  if (positionals.length > 1) {
    console.error('ERROR  doctor takes at most one [target-dir]. See --help.');
    return 1;
  }

  let targetDir = null;
  if (positionals.length === 1) {
    targetDir = positionals[0];
    let st = null;
    try {
      st = fs.lstatSync(targetDir);
    } catch {
      // handled below
    }
    if (st?.isSymbolicLink()) {
      console.error(`ERROR  target is a symlink (refusing to follow): ${path.resolve(targetDir)}`);
      return 1;
    }
    if (!st?.isDirectory()) {
      console.error(`ERROR  target is not a directory: ${path.resolve(targetDir)}`);
      return 1;
    }
  }

  const report = runDoctorChecks({ env, targetDir });
  if (values.json) {
    console.log(JSON.stringify(report, null, 2));
    return report.ok ? 0 : 1;
  }

  const pad = Math.max(...report.checks.map((c) => c.id.length), 'model_review'.length);
  console.log('Project 000 doctor\n');
  for (const c of report.checks) console.log(`${c.status}  ${c.id.padEnd(pad)}  ${c.detail}`);
  console.log(`INFO  ${'model_build'.padEnd(pad)}  PROJECT000_MODEL_BUILD=${report.env.model_build ?? '(CLI default)'}`);
  console.log(`INFO  ${'model_review'.padEnd(pad)}  PROJECT000_MODEL_REVIEW=${report.env.model_review ?? '(CLI default)'}`);
  if (report.osUpdate?.updateAvailable) console.log(`INFO  ${'os_update'.padEnd(pad)}  ${report.osUpdate.summary}`);

  const todo = report.checks.filter((c) => c.status !== 'PASS');
  if (todo.length) {
    console.log('\nNext fixes:');
    for (const c of todo) console.log(`  - ${c.id}: ${c.fix}`);
  }
  const failed = todo.filter((c) => c.status === 'FAIL').length;
  const warns = todo.length - failed;
  const warnNote = warns ? `, ${warns} optional warning${warns === 1 ? '' : 's'}` : '';
  console.log(
    `\nRESULT: ${failed ? `NOT READY (${failed} required check(s) failed${warnNote})` : `READY (all required checks passed${warnNote})`}`,
  );
  return report.ok ? 0 : 1;
}
