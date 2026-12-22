// Deterministic `project000 mcp` tests: real child-process stdio JSON-RPC 2.0, temp Git repos in os.tmpdir(),
// zero network, zero real LLM calls, zero external tool executions.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  MAX_FRAME_BYTES, MCP_PROTOCOL_VERSION, TOOL_DEFINITIONS, scrubbedOfflineGitEnv, createMcpDispatcher,
  resolveSafeRepoTarget, readSafeRepoFile,
} from '../lib/mcp.mjs';
import { isProtectedPath, buildRepoIndex, searchBm25 } from '../lib/map.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'project000.mjs');
const PLUGIN = path.join(ROOT, 'antigravity-plugin');
const NODE = process.execPath;
const CANARY = 'ZZMCPCANARY7719';

const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

function mkBase() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p000-mcp-test-')));
  tmpDirs.push(base);
  return base;
}

function gitEnv(base) {
  const gitconfig = path.join(base, 'gitconfig');
  if (!fs.existsSync(gitconfig)) fs.writeFileSync(gitconfig, '');
  // Drop EVERY inherited GIT_* variable (GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE / trace targets ...) so fixture
  // `git init/add/commit` can never be redirected into an unrelated repository.
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('GIT_')));
  return {
    ...inherited,
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
}

const AGENTS = '# Rules\n\n**OS Version:** v2.2\n**OS Revision:** 2.4.3\n';
const DEFAULT_FILES = {
  'AGENTS.md': AGENTS,
  'PROFILE.md': '# Profile\n',
  'STATUS.md': '# Status\n',
  'TASKS.md': '# Tasks\n',
  'GEMINI.md': '# Gemini\n',
  'CLAUDE.md': '# Claude\n',
  'SECURITY.md': '# Security\n',
  'DECISIONS.md': '# Decisions\n',
  '.gitignore': '.env\n.env.*\n.handoff/\n',
  'lib/core.mjs': "export function alphaCoreHelper(x) {\n  return x + 1;\n}\n",
  'lib/b.mjs': "import { alphaCoreHelper } from './core.mjs';\nexport const betaValue = alphaCoreHelper(1);\n",
  'lib/c.mjs': "import { alphaCoreHelper } from './core.mjs';\nimport { betaValue } from './b.mjs';\nexport function gammaThing() {\n  return alphaCoreHelper(betaValue);\n}\n",
};

const RUNS = [
  { run_id: 'r1', timestamp: '2026-12-01T00:00:00Z', repo: '/Users/someone/secret-path', branch: 'feat/one', verdict: 'PASS', rounds: 1, issue: CANARY },
  { run_id: 'r2', timestamp: '2026-12-02T00:00:00Z', repo: '/Users/someone/secret-path', branch: 'feat/two', verdict: 'NEEDS_HUMAN', rounds: 2, blockers: [CANARY], learning: { what: 'w', how: 'h', why: 'y', watch: 'x' } },
  { run_id: 'r3', timestamp: '2026-12-03T00:00:00Z', repo: '/Users/someone/secret-path', branch: 'feat/three', verdict: 'PASS', rounds: 1, pr_url: null },
];
const PLANS = [
  { timestamp: '2026-12-01T00:00:00Z', branch: 'feat/one', verdict: 'REVISE', blockers: ['[S1] a', '[S1] b'] },
  { timestamp: '2026-12-02T00:00:00Z', branch: 'feat/two', verdict: 'APPROVE', blockers: [], card: { core_idea: CANARY }, brief_sha256: 'ab'.repeat(32) },
];
const jsonl = (rows) => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;

function makeRepo({ files = DEFAULT_FILES, handoff = true, base = mkBase(), name = 'repo' } = {}) {
  const repo = path.join(base, name);
  fs.mkdirSync(repo, { recursive: true });
  const env = gitEnv(base);
  const g = (args) => {
    const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', env });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  g(['init', '-q', '-b', 'main']);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(repo, ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  g(['add', '-A']);
  g(['commit', '-q', '-m', 'init']);
  if (handoff) {
    fs.mkdirSync(path.join(repo, '.handoff'));
    fs.writeFileSync(path.join(repo, '.handoff', 'runs.jsonl'), jsonl(RUNS));
    fs.writeFileSync(path.join(repo, '.handoff', 'plan-reviews.jsonl'), jsonl(PLANS));
    fs.writeFileSync(path.join(repo, '.handoff', 'audits.jsonl'), `${jsonl([{ a: 1 }, { a: 2 }])}not json\n`);
  }
  return { base, repo, env };
}

// Full snapshot (paths, types, sizes, mtimes, content hashes) — including .git — to prove zero writes.
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, ent.name);
      const st = fs.lstatSync(p);
      const rel = path.relative(dir, p);
      if (ent.isDirectory()) {
        out[rel] = `dir:${st.mtimeMs}`;
        walk(p);
      } else if (ent.isFile()) {
        out[rel] = `file:${st.size}:${st.mtimeMs}:${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`;
      } else {
        out[rel] = `other:${st.mtimeMs}`;
      }
    }
  };
  walk(dir);
  return out;
}

const frame = (m) => (typeof m === 'string' ? m : JSON.stringify(m));

// Synchronous stdio session: every message is one line; returns parsed stdout lines.
function session(messages, { args = [], env = process.env, cwd = ROOT, timeout = 30000 } = {}) {
  const input = messages.map((m) => `${frame(m)}\n`).join('');
  const r = spawnSync(NODE, [CLI, 'mcp', ...args], { cwd, env, input, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.error, undefined, `spawn error: ${r.error?.message}`);
  const lines = r.stdout.split('\n').filter(Boolean);
  const parsed = lines.map((l) => JSON.parse(l)); // stdout must be strictly JSON-RPC frames
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, responses: parsed };
}

let nextId = 1000;
function callTool(name, toolArgs, opts = {}) {
  const id = nextId++;
  const msg = { jsonrpc: '2.0', id, method: 'tools/call', params: { name, ...(toolArgs === undefined ? {} : { arguments: toolArgs }) } };
  const s = session([msg], opts);
  assert.equal(s.responses.length, 1, `expected 1 response, got: ${s.stdout} / ${s.stderr}`);
  const resp = s.responses[0];
  assert.equal(resp.id, id);
  return { ...s, resp, result: resp.result };
}

function expectToolError(name, toolArgs, re, opts) {
  const r = callTool(name, toolArgs, opts);
  assert.ok(r.result, `expected a result, got ${JSON.stringify(r.resp)}`);
  assert.equal(r.result.isError, true, `expected isError for ${name}: ${JSON.stringify(r.result)}`);
  assert.match(r.result.content[0].text, re);
  assert.ok(!r.stdout.includes(CANARY), 'canary leaked');
  return r;
}

// ---------------------------------------------------------------------------------------------------------------
// Framing.
test('stdio: initialize, silent notifications/initialized, ping, tools/list (5 tools), unknown method', () => {
  const s = session([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 't', version: '0' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'ping' },
    { jsonrpc: '2.0', id: 3, method: 'tools/list' },
    { jsonrpc: '2.0', id: 4, method: 'no/such' },
    '',
    '   ',
  ]);
  assert.equal(s.status, 0);
  assert.equal(s.responses.length, 4);
  const [init, ping, list, unknown] = s.responses;
  assert.deepEqual(init, {
    jsonrpc: '2.0', id: 1,
    result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'project000', version: JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version } },
  });
  assert.deepEqual(ping, { jsonrpc: '2.0', id: 2, result: {} });
  assert.deepEqual(list.result.tools.map((t) => t.name), [
    'project000_map_overview', 'project000_map_seams', 'project000_map_search', 'project000_doctor', 'project000_status',
  ]);
  for (const t of list.result.tools) {
    assert.equal(t.inputSchema.type, 'object');
    assert.equal(t.inputSchema.additionalProperties, false);
    assert.ok(t.inputSchema.properties.target);
    assert.ok(t.inputSchema.required?.includes('target'), `unpinned tools/list requires target on ${t.name}`);
  }
  const pinnedList = createMcpDispatcher({ pinnedRoot: '/tmp/pinned', cliVersion: '9.9.9' })
    .handleMessage({ jsonrpc: '2.0', id: 9, method: 'tools/list' }).result.tools;
  for (const t of pinnedList) {
    assert.ok(!t.inputSchema.required?.includes('target'), `pinned tools/list keeps target optional on ${t.name}`);
  }
  assert.equal(unknown.error.code, -32601);
  assert.equal(unknown.id, 4);
  assert.match(s.stderr, /serving MCP/); // diagnostics on stderr only
});

test('stdio: batch arrays (mixed requests + notification + invalid entry), all-notification batch, empty batch', () => {
  const s = session([
    [
      { jsonrpc: '2.0', id: 'a', method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '1.0', id: 'bad', method: 'ping' },
      42,
      { jsonrpc: '2.0', id: 'b', method: 'tools/list' },
    ],
    [{ jsonrpc: '2.0', method: 'notifications/initialized' }],
    [],
    { jsonrpc: '2.0', id: 9, method: 'ping' },
  ]);
  assert.equal(s.responses.length, 3);
  const [batch, empty, ping] = s.responses;
  assert.ok(Array.isArray(batch));
  assert.equal(batch.length, 4);
  assert.deepEqual(batch[0], { jsonrpc: '2.0', id: 'a', result: {} });
  assert.equal(batch[1].id, 'bad');
  assert.equal(batch[1].error.code, -32600);
  assert.equal(batch[2].id, null);
  assert.equal(batch[2].error.code, -32600);
  assert.equal(batch[3].result.tools.length, 5);
  assert.deepEqual(empty.id, null);
  assert.equal(empty.error.code, -32600);
  assert.deepEqual(ping, { jsonrpc: '2.0', id: 9, result: {} });
});

test('stdio: malformed JSON → -32700, invalid envelope → -32600, CRLF lines accepted', () => {
  const s = session([
    '{"jsonrpc":"2.0","id":1,"method":',
    { jsonrpc: '2.0', id: 2, method: 7 },
    `${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' })}\r`,
  ]);
  assert.equal(s.responses.length, 3);
  assert.deepEqual(s.responses[0], { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  assert.equal(s.responses[1].error.code, -32600);
  assert.deepEqual(s.responses[2], { jsonrpc: '2.0', id: 3, result: {} });
});

test('stdio: oversized frame (> 1 MiB) → -32600 and the server recovers', () => {
  const big = `{"jsonrpc":"2.0","id":1,"method":"ping","pad":"${'x'.repeat(MAX_FRAME_BYTES)}"}`;
  const s = session([big, { jsonrpc: '2.0', id: 2, method: 'ping' }]);
  assert.equal(s.responses.length, 2);
  assert.deepEqual(s.responses[0], { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: frame exceeds 1048576 bytes' } });
  assert.deepEqual(s.responses[1], { jsonrpc: '2.0', id: 2, result: {} });
});

test('stdio: split UTF-8 frames across writes are decoded correctly', async () => {
  const child = spawn(NODE, [CLI, 'mcp'], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => {
    out += d;
  });
  const done = new Promise((resolve) => child.on('close', resolve));
  const msg = Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id: 'é🚀ü', method: 'ping' })}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })}\n`, 'utf8');
  const rocket = msg.indexOf(Buffer.from('🚀', 'utf8'));
  const pieces = [msg.subarray(0, rocket + 2), msg.subarray(rocket + 2, rocket + 3), msg.subarray(rocket + 3)];
  for (const p of pieces) {
    child.stdin.write(p);
    await new Promise((r) => setTimeout(r, 30));
  }
  child.stdin.end();
  const code = await done;
  assert.equal(code, 0);
  const lines = out.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(lines, [{ jsonrpc: '2.0', id: 'é🚀ü', result: {} }, { jsonrpc: '2.0', id: 2, result: {} }]);
});

test('CLI: mcp --help prints normal usage; unknown flags and positionals are rejected', () => {
  const help = spawnSync(NODE, [CLI, 'mcp', '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /project000 mcp \[--root <dir>\]/);
  assert.match(help.stdout, /Usage:/);
  const helpAfterRoot = spawnSync(NODE, [CLI, 'mcp', '--root', '--help'], { encoding: 'utf8', input: '' });
  assert.equal(helpAfterRoot.status, 1); // --help consumed as --root's value: never treated as a help request
  const bad = spawnSync(NODE, [CLI, 'mcp', '--bogus'], { encoding: 'utf8', input: '' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^ERROR /m);
  assert.equal(bad.stdout, '');
  const pos = spawnSync(NODE, [CLI, 'mcp', 'extra'], { encoding: 'utf8', input: '' });
  assert.equal(pos.status, 1);
  assert.match(pos.stderr, /ERROR .*positional/);
});

test('dispatcher: tools/call param errors and unknown tool → -32602; tool calls sent as notifications never run', () => {
  const d = createMcpDispatcher({ cliVersion: '9.9.9' });
  assert.equal(d.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'nope' } }).error.code, -32602);
  assert.equal(d.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: [] }).error.code, -32602);
  assert.equal(d.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: 'x' }).error.code, -32602);
  assert.equal(d.handleMessage({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'project000_doctor' } }), null);
  assert.equal(d.handleMessage({ jsonrpc: '2.0', id: { x: 1 }, method: 'ping' }).error.code, -32600);
  assert.equal(d.handleMessage({ jsonrpc: '2.0', id: 4, method: 'initialize' }).result.serverInfo.version, '9.9.9');
  assert.equal(TOOL_DEFINITIONS.length, 5);
});

// ---------------------------------------------------------------------------------------------------------------
// End-to-end tool calls.
test('tools: all 5 tools return accurate structured results with zero filesystem writes and zero external tool runs', () => {
  const { base, repo, env } = makeRepo();
  fs.writeFileSync(path.join(repo, 'lib', 'untracked.mjs'), 'export const u = 1;\n');
  // Fake gh/codex/claude/srt stubs: if executed they leave a marker — doctor must find them but never run them.
  const stubDir = path.join(base, 'stubbin');
  const marker = path.join(base, 'executed.log');
  fs.mkdirSync(stubDir);
  for (const b of ['gh', 'codex', 'claude', 'srt']) {
    fs.writeFileSync(path.join(stubDir, b), `#!/bin/sh\necho ${b} >> '${marker}'\n`, { mode: 0o755 });
  }
  const runEnv = { ...env, PATH: `${stubDir}${path.delimiter}${env.PATH}` };
  const before = snapshot(repo);
  const opts = { env: runEnv, cwd: repo };

  const ov = callTool('project000_map_overview', {}, opts).result;
  assert.equal(ov.isError, false);
  assert.deepEqual(JSON.parse(ov.content[0].text), ov.structuredContent);
  const o = ov.structuredContent;
  assert.equal(o.target, repo);
  assert.equal(o.code_files, 3);
  assert.equal(o.edge_count, 3);
  assert.equal(o.truncated, false);
  assert.deepEqual(o.top_hubs, [{ file: 'lib/core.mjs', imported_by: 2 }, { file: 'lib/b.mjs', imported_by: 1 }]);
  for (const k of ['scanned_files', 'chunk_count', 'duration_ms']) assert.equal(typeof o[k], 'number');

  const seams = callTool('project000_map_seams', { target: repo, paths: ['./lib/core.mjs', 'lib/c.mjs', 'lib/core.mjs'] }, opts).result;
  assert.equal(seams.isError, false);
  assert.deepEqual(seams.structuredContent.seams, [
    { file: 'lib/core.mjs', imports: [], imported_by: ['lib/b.mjs', 'lib/c.mjs'], exports: ['alphaCoreHelper'] },
    { file: 'lib/c.mjs', imports: ['lib/b.mjs', 'lib/core.mjs'], imported_by: [], exports: ['gammaThing'] },
  ]);
  expectToolError('project000_map_seams', { paths: ['lib/untracked.mjs'] }, /not a tracked/, opts);

  const search = callTool('project000_map_search', { query: 'gammaThing', top: 3 }, opts).result.structuredContent;
  assert.equal(search.query, 'gammaThing');
  assert.equal(search.top, 3);
  assert.ok(search.hits.length >= 1 && search.hits.length <= 3);
  assert.equal(search.hits[0].file, 'lib/c.mjs');
  assert.equal(search.hits[0].symbol, 'gammaThing');

  const doc = callTool('project000_doctor', undefined, opts).result.structuredContent;
  assert.equal(doc.offline, true);
  assert.equal(doc.target, repo);
  assert.equal(doc.ok, true, JSON.stringify(doc.checks));
  const byId = Object.fromEntries(doc.checks.map((c) => [c.id, c]));
  for (const id of ['node_version', 'bin_node', 'bin_git', 'bin_gh', 'bin_codex', 'bin_claude', 'bin_srt', 'layer1_files', 'layer2_files', 'layer1_lines', 'gitignore_rules', 'os_revision']) {
    assert.equal(byId[id]?.status, 'PASS', `${id}: ${JSON.stringify(byId[id])}`);
  }
  assert.match(byId.os_revision.detail, /2\.4\.3/);
  assert.equal(fs.existsSync(marker), false, 'doctor executed an external tool stub');

  const st = callTool('project000_status', { limit: 2 }, opts).result.structuredContent;
  assert.equal(st.target, repo);
  assert.equal(st.os_revision, '2.4.3');
  assert.deepEqual(st.recent_runs.map((r) => r.run_id), ['r3', 'r2']);
  assert.deepEqual(st.recent_runs[1].learning, { what: 'w', how: 'h', why: 'y', watch: 'x' });
  for (const r of st.recent_runs) {
    assert.equal(r.repo, undefined);
    assert.equal(r.issue, undefined);
    assert.equal(r.blockers, undefined);
  }
  assert.deepEqual(st.latest_plan_review, { timestamp: '2026-12-02T00:00:00Z', branch: 'feat/two', verdict: 'APPROVE', brief_sha256: 'ab'.repeat(32), blockers_count: 0 });
  assert.equal(st.audits_count, 2);
  const allDefault = callTool('project000_status', {}, opts).result.structuredContent;
  assert.equal(allDefault.recent_runs.length, 3);

  assert.deepEqual(snapshot(repo), before, 'repo changed during read-only MCP calls');
  assert.equal(fs.existsSync(marker), false);
});

test('tools: status on a repo without .handoff returns empty history; validation rejects bad top/limit/query', () => {
  const { repo, env } = makeRepo({ handoff: false });
  const st = callTool('project000_status', { target: repo }, { env }).result.structuredContent;
  assert.deepEqual(st.recent_runs, []);
  assert.equal(st.latest_plan_review, null);
  assert.equal(st.audits_count, 0);
  expectToolError('project000_status', { target: repo, limit: 0 }, /limit must be an integer 1\.\.50/, { env });
  expectToolError('project000_status', { target: repo, limit: 2.5 }, /limit/, { env });
  expectToolError('project000_map_search', { target: repo, query: 'x', top: 51 }, /top must be/, { env });
  expectToolError('project000_map_search', { target: repo, query: '' }, /query/, { env });
  expectToolError('project000_map_search', { target: repo, query: 'q'.repeat(1001) }, /<= 1000/, { env });
  expectToolError('project000_map_seams', { target: repo, paths: [] }, /1\.\.25/, { env });
  expectToolError('project000_map_seams', { target: repo, paths: Array(26).fill('lib/b.mjs') }, /1\.\.25/, { env });
});

// ---------------------------------------------------------------------------------------------------------------
// Security & containment.
test('security: --root pinning blocks sibling repo escape and inherited GIT_DIR/GIT_WORK_TREE overrides', () => {
  const base = mkBase();
  const a = makeRepo({ base, name: 'a' });
  const b = makeRepo({ base, name: 'b', files: { ...DEFAULT_FILES, 'lib/sibling.mjs': 'export function siblingOnlyZeta() {}\n' } });
  const opts = { env: a.env, args: ['--root', a.repo], cwd: b.repo };
  for (const tool of ['project000_map_overview', 'project000_doctor', 'project000_status']) {
    expectToolError(tool, { target: b.repo }, /outside the pinned --root/, opts);
  }
  // Default target is the pinned root even though cwd is the sibling.
  assert.equal(callTool('project000_map_overview', {}, opts).result.structuredContent.target, a.repo);

  const hijack = { ...a.env, GIT_DIR: path.join(b.repo, '.git'), GIT_WORK_TREE: b.repo, GIT_INDEX_FILE: path.join(b.repo, '.git', 'index') };
  const hijackOpts = { env: hijack, args: ['--root', a.repo], cwd: a.repo };
  const res = callTool('project000_map_search', { query: 'siblingOnlyZeta' }, hijackOpts).result;
  assert.equal(res.isError, false, JSON.stringify(res));
  assert.equal(res.structuredContent.target, a.repo);
  assert.deepEqual(res.structuredContent.hits, []);
  const own = callTool('project000_map_search', { query: 'alphaCoreHelper' }, hijackOpts).result.structuredContent;
  assert.ok(own.hits.length > 0);
  assert.ok(own.hits.every((h) => !h.file.includes('sibling')));

  const env = scrubbedOfflineGitEnv({ PATH: '/bin', GIT_DIR: 'x', GIT_WORK_TREE: 'y', GIT_CONFIG_GLOBAL: 'z', GIT_CONFIG_SYSTEM: 'z', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'k', GIT_CONFIG_VALUE_0: 'v', GIT_CONFIG_PARAMETERS: "'a=b'", GIT_ALTERNATE_OBJECT_DIRECTORIES: 'q', GIT_NAMESPACE: 'n', GIT_COMMON_DIR: 'c', GIT_OBJECT_DIRECTORY: 'o', GIT_INDEX_FILE: 'i' });
  assert.deepEqual(env, {
    PATH: '/bin', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0',
    GIT_TRACE2: '0', GIT_TRACE2_EVENT: '0', GIT_TRACE2_PERF: '0',
  });
});

test('security: inherited GIT_TRACE*/GIT_TRACE2* destinations are scrubbed (zero trace writes)', () => {
  const { base, repo, env } = makeRepo();
  const traceDir = path.join(base, 'traces');
  fs.mkdirSync(traceDir);
  const traced = {
    ...env, GIT_TRACE: path.join(traceDir, 't'), GIT_TRACE_PACKET: path.join(traceDir, 'p'), GIT_TRACE_PERFORMANCE: path.join(traceDir, 'perf'),
    GIT_TRACE2: path.join(traceDir, 't2'), GIT_TRACE2_EVENT: path.join(traceDir, 'e2'), GIT_TRACE2_PERF: path.join(traceDir, 'p2'),
  };
  const scrubbed = scrubbedOfflineGitEnv(traced);
  for (const k of ['GIT_TRACE', 'GIT_TRACE_PACKET', 'GIT_TRACE_PERFORMANCE']) assert.equal(scrubbed[k], undefined);
  for (const k of ['GIT_TRACE2', 'GIT_TRACE2_EVENT', 'GIT_TRACE2_PERF']) assert.equal(scrubbed[k], '0');
  const before = snapshot(repo);
  for (const tool of ['project000_map_overview', 'project000_doctor', 'project000_status']) {
    assert.equal(callTool(tool, {}, { env: traced, cwd: repo, args: ['--root', repo] }).result.isError, false);
  }
  assert.deepEqual(fs.readdirSync(traceDir), [], 'git wrote trace output');
  assert.deepEqual(snapshot(repo), before);
});

test('security: repository roots inside .docker / .kube credential dirs are refused (no credential search hits)', () => {
  const base = mkBase();
  for (const [name, file] of [['.docker', 'config.json'], ['.kube', 'config']]) {
    const { repo, env } = makeRepo({ base, name, files: { ...DEFAULT_FILES, [file]: `{"auth":"${CANARY}"}\n` } });
    expectToolError('project000_map_search', { target: repo, query: CANARY }, /credential directory/, { env });
    expectToolError('project000_map_overview', { target: repo }, /credential directory/, { env });
    const r = spawnSync(NODE, [CLI, 'mcp', '--root', repo], { encoding: 'utf8', env, input: '' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /credential directory/);
  }
  assert.throws(() => resolveSafeRepoTarget(path.join(base, '.kube')), /credential directory/);
});

test('security: home-directory validation fails closed when HOME cannot be resolved', () => {
  const { base, repo, env } = makeRepo();
  const file = path.join(base, 'plainfile');
  fs.writeFileSync(file, 'x');
  const badHome = path.join(file, 'home'); // ENOTDIR on realpath
  expectToolError('project000_map_overview', { target: repo }, /cannot resolve the home directory/, { env: { ...env, HOME: badHome }, cwd: base });
  const r = spawnSync(NODE, [CLI, 'mcp', '--root', repo], { encoding: 'utf8', env: { ...env, HOME: badHome }, input: '' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cannot resolve the home directory/);
});

test('security: a repository root replaced by a symlink after validation cannot redirect reads', () => {
  const base = mkBase();
  const a = makeRepo({ base, name: 'a' });
  const evil = makeRepo({ base, name: 'evil', files: { ...DEFAULT_FILES, 'AGENTS.md': `**OS Revision:** 9.9.9\n${CANARY}\n` } });
  const root = resolveSafeRepoTarget(a.repo, null, a.env);
  assert.equal(readSafeRepoFile(root, 'AGENTS.md').exists, true);
  fs.renameSync(a.repo, path.join(base, 'a-orig'));
  fs.symlinkSync(evil.repo, a.repo);
  assert.throws(() => readSafeRepoFile(root, 'AGENTS.md'), /repository root is not a real directory/);
  assert.throws(() => readSafeRepoFile(root, '.handoff/runs.jsonl'), /repository root is not a real directory/);
  // A same-path real directory with a different identity: the index's pinned rootId makes every file read skip.
  fs.renameSync(path.join(base, 'a-orig'), path.join(base, 'a-orig2'));
  const origSt = fs.lstatSync(path.join(base, 'a-orig2'));
  fs.unlinkSync(a.repo);
  fs.renameSync(evil.repo, a.repo);
  const idx = buildRepoIndex(root, { env: scrubbedOfflineGitEnv(a.env), rootId: { dev: origSt.dev, ino: origSt.ino } });
  assert.equal(idx.scanned_files, 0);
  assert.ok(!JSON.stringify(searchBm25(idx, CANARY, { top: 5 })).includes(CANARY));
});

test('security: --root startup validation rejects bad roots (exit 1, nothing on stdout)', () => {
  const { base, repo, env } = makeRepo();
  fs.mkdirSync(path.join(repo, 'sub'));
  fs.symlinkSync(repo, path.join(base, 'link'));
  for (const bad of [path.join(repo, 'sub'), path.join(base, 'link'), path.join(base, 'missing'), '', '/']) {
    const r = spawnSync(NODE, [CLI, 'mcp', '--root', bad], { encoding: 'utf8', env, input: '' });
    assert.equal(r.status, 1, `expected --root ${bad} to be rejected`);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /ERROR/);
  }
  const homeRun = spawnSync(NODE, [CLI, 'mcp', '--root', repo], { encoding: 'utf8', env: { ...env, HOME: repo }, input: '' });
  assert.equal(homeRun.status, 1);
  assert.match(homeRun.stderr, /home directory/);
});

test('security: HOME repo, symlinked target, subdirectory, sensitive path, and unknown argument keys fail closed', () => {
  const { base, repo, env } = makeRepo();
  expectToolError('project000_map_overview', { target: repo }, /home directory/, { env: { ...env, HOME: repo }, cwd: base });
  fs.symlinkSync(repo, path.join(base, 'link'));
  expectToolError('project000_doctor', { target: path.join(base, 'link') }, /symlink/, { env });
  expectToolError('project000_status', { target: path.join(repo, 'lib') }, /repository root, not a subdirectory/, { env });
  const sshRepo = makeRepo({ base, name: '.ssh/inner' }).repo;
  expectToolError('project000_map_overview', { target: sshRepo }, /protected secret path/, { env });
  const notGit = path.join(base, 'plain');
  fs.mkdirSync(notGit);
  expectToolError('project000_map_overview', { target: notGit }, /not a Git work tree/, { env });
  expectToolError('project000_map_overview', { target: 42 }, /non-empty string/, { env, cwd: repo });
  for (const tool of TOOL_DEFINITIONS.map((t) => t.name)) {
    expectToolError(tool, { target: repo, query: 'x', paths: ['lib/b.mjs'], sneaky: true }, /unknown argument/, { env });
  }
  expectToolError('project000_doctor', 'nope', /arguments must be an object/, { env, cwd: repo });
});

test('security: protected, traversal, absolute, and symlinked seam paths are refused', () => {
  const { repo, env } = makeRepo({ files: { ...DEFAULT_FILES, '.docker/readme.md': 'x\n' } });
  fs.symlinkSync('core.mjs', path.join(repo, 'lib', 'link.mjs'));
  const opts = { env, cwd: repo };
  for (const p of ['.env', 'nested/.env.local', '.docker/config.json', 'x/.kube/config', '.ssh/id_rsa', 'keys/server.pem']) {
    expectToolError('project000_map_seams', { paths: [p] }, /protected/, opts);
  }
  for (const p of ['../outside.mjs', 'lib/../../x.mjs', '..\\x.mjs']) expectToolError('project000_map_seams', { paths: [p] }, /escapes/, opts);
  expectToolError('project000_map_seams', { paths: ['/etc/passwd'] }, /repo-relative/, opts);
  expectToolError('project000_map_seams', { paths: ['lib/link.mjs'] }, /symlink/, opts);
  expectToolError('project000_map_seams', { paths: [7] }, /non-empty strings/, opts);

  assert.equal(isProtectedPath('.docker/config.json'), true);
  assert.equal(isProtectedPath('home/.kube/config'), true);
  assert.equal(isProtectedPath('.docker/Dockerfile'), false);
  assert.equal(isProtectedPath('config/config.json'), false);
  assert.equal(isProtectedPath('kube/config'), false);
});

test('security: hard-linked and FIFO AGENTS.md / runs.jsonl / plan-reviews.jsonl / audits.jsonl fail closed in doctor and status', () => {
  const cases = [
    { rel: 'AGENTS.md', tools: ['project000_doctor', 'project000_status'] },
    { rel: '.handoff/runs.jsonl', tools: ['project000_status'] },
    { rel: '.handoff/plan-reviews.jsonl', tools: ['project000_status'] },
    { rel: '.handoff/audits.jsonl', tools: ['project000_status'] },
  ];
  for (const { rel, tools } of cases) {
    // Hard link (content carries a canary that must never leak).
    {
      const { base, repo, env } = makeRepo();
      const abs = path.join(repo, ...rel.split('/'));
      fs.writeFileSync(abs, `${CANARY}\n`);
      fs.linkSync(abs, path.join(base, 'hardlink-copy'));
      for (const tool of tools) expectToolError(tool, { target: repo }, /hard-linked/, { env });
    }
    // FIFO: must be refused without ever blocking on open.
    {
      const { repo, env } = makeRepo();
      const abs = path.join(repo, ...rel.split('/'));
      fs.rmSync(abs);
      const mk = spawnSync('mkfifo', [abs]);
      if (process.platform === 'win32') continue; // no FIFOs: hard-link + unit coverage still apply
      assert.equal(mk.status, 0, `mkfifo failed: ${mk.stderr}`);
      assert.ok(fs.lstatSync(abs).isFIFO());
      for (const tool of tools) expectToolError(tool, { target: repo }, /non-regular|not a regular/, { env, timeout: 15000 });
    }
  }
  // Symlinked AGENTS.md → outside secret.
  const { base, repo, env } = makeRepo();
  fs.writeFileSync(path.join(base, 'outside.md'), `${CANARY}\n`);
  fs.rmSync(path.join(repo, 'AGENTS.md'));
  fs.symlinkSync(path.join(base, 'outside.md'), path.join(repo, 'AGENTS.md'));
  expectToolError('project000_doctor', { target: repo }, /symlinked file/, { env });
  expectToolError('project000_status', { target: repo }, /symlinked file/, { env });
});

test('readSafeRepoFile: missing → exists false; protected, traversal, oversize, and symlinked ancestors throw', () => {
  const { base, repo } = makeRepo();
  assert.deepEqual(readSafeRepoFile(repo, 'nope.md'), { exists: false, text: null });
  assert.deepEqual(readSafeRepoFile(repo, 'missing-dir/nope.md'), { exists: false, text: null });
  assert.equal(readSafeRepoFile(repo, 'AGENTS.md').text, AGENTS);
  for (const rel of ['.env', '.docker/config.json', '.kube/config', '../x', '/etc/passwd', 'a//b', './AGENTS.md', '']) {
    assert.throws(() => readSafeRepoFile(repo, rel), /refusing/);
  }
  assert.throws(() => readSafeRepoFile(repo, 'AGENTS.md', { maxBytes: 4 }), /exceeds 4 bytes/);
  fs.mkdirSync(path.join(base, 'outdir'));
  fs.writeFileSync(path.join(base, 'outdir', 'f.md'), CANARY);
  fs.symlinkSync(path.join(base, 'outdir'), path.join(repo, 'linked'));
  assert.throws(() => readSafeRepoFile(repo, 'linked/f.md'), /ancestor is a symlink/);
  assert.throws(() => resolveSafeRepoTarget(path.join(repo, 'lib'), null), /subdirectory/);
  assert.throws(() => resolveSafeRepoTarget(repo, path.join(base, 'other')), /pinned/);
  assert.equal(resolveSafeRepoTarget(repo, repo), repo);
});

// ---------------------------------------------------------------------------------------------------------------
// Plugin bundle.
test('plugin bundle: allowlisted manifest, logo copy, 3 prompts, path-free mcp_config, valid SKILL.md frontmatter', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'plugin.json'), 'utf8'));
  const allowed = new Set(['name', 'displayName', 'version', 'description', 'author', 'homepage', 'repository', 'logo', 'suggestedPrompts']);
  for (const k of Object.keys(manifest)) assert.ok(allowed.has(k), `non-allowlisted plugin.json field: ${k}`);
  assert.equal(manifest.logo, 'assets/logo.svg');
  assert.ok(Array.isArray(manifest.suggestedPrompts));
  assert.equal(manifest.suggestedPrompts.length, 3);
  assert.ok(manifest.suggestedPrompts.every((p) => typeof p === 'string' && p.trim()));
  assert.equal(manifest.version, JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);
  assert.deepEqual(fs.readFileSync(path.join(PLUGIN, 'assets', 'logo.svg')), fs.readFileSync(path.join(ROOT, 'assets', 'logo.svg')));

  const raw = fs.readFileSync(path.join(PLUGIN, 'mcp_config.json'), 'utf8');
  const cfg = JSON.parse(raw);
  assert.deepEqual(cfg.mcpServers.project000, { command: 'project000', args: ['mcp'] });
  assert.ok(!raw.includes('/Users/') && !raw.includes('/home/') && !/[A-Za-z]:\\/.test(raw), 'machine path in mcp_config.json');
  const walk = (v) => (typeof v === 'string' ? assert.ok(!path.isAbsolute(v) && !v.startsWith('~'), `absolute path: ${v}`) : v && typeof v === 'object' && Object.values(v).forEach(walk));
  walk(cfg);

  for (const f of ['plugin.json', 'mcp_config.json', 'README.md', 'skills/project000-architect/SKILL.md']) {
    assert.ok(!fs.readFileSync(path.join(PLUGIN, ...f.split('/')), 'utf8').includes('/Users/'), `user path in ${f}`);
  }

  const skill = fs.readFileSync(path.join(PLUGIN, 'skills', 'project000-architect', 'SKILL.md'), 'utf8');
  const fm = skill.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(fm, 'SKILL.md missing frontmatter');
  assert.match(fm[1], /^name: project000-architect$/m);
  assert.match(fm[1], /^description: \S/m);
  for (const t of TOOL_DEFINITIONS) assert.ok(skill.includes(t.name), `SKILL.md does not teach ${t.name}`);
  assert.match(skill, /Antigravity Architect seat ONLY/);
  assert.match(skill, /Codex/);
  assert.match(skill, /Claude/);
});

// ---------------------------------------------------------------------------------------------------------------
// Codex Round-2 S1 regressions.
test('readSafeRepoFile pinned rootId detects a directory replacement mid-request', () => {
  const a = makeRepo();
  const b = makeRepo();
  const rootA = resolveSafeRepoTarget(a.repo, null, a.env);
  const stA = fs.lstatSync(rootA);
  const rootId = { dev: stA.dev, ino: stA.ino };
  assert.equal(readSafeRepoFile(rootA, 'AGENTS.md', { rootId }).exists, true);
  // Swap directory A with directory B at the same path (different inode): must fail closed.
  const movedA = `${rootA}-moved`;
  fs.renameSync(rootA, movedA);
  fs.renameSync(b.repo, rootA);
  try {
    assert.throws(() => readSafeRepoFile(rootA, '.handoff/runs.jsonl', { rootId }), /repository root changed during the request/);
  } finally {
    fs.renameSync(rootA, b.repo);
    fs.renameSync(movedA, rootA);
  }
});

test('project000_doctor catches negated .gitignore exceptions (!.env.local) and missing .env.* without reopening files', () => {
  const { repo, env } = makeRepo();
  fs.appendFileSync(path.join(repo, '.gitignore'), '!.env.local\n');
  const dispatch = createMcpDispatcher({ pinnedRoot: resolveSafeRepoTarget(repo, null, env), env });
  const resp = dispatch.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'project000_doctor', arguments: { target: repo } } });
  assert.equal(resp.result.isError, false);
  const giCheck = resp.result.structuredContent.checks.find((c) => c.id === 'gitignore_rules');
  assert.equal(giCheck.status, 'FAIL');
  assert.match(giCheck.detail, /!\.env\.local/);
  assert.equal(resp.result.structuredContent.ok, false);

  // Missing `.env.*` even when `.env.local` is listed must FAIL (matching CLI bin/project000.mjs).
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n.env.local\n.handoff/\n');
  const missingStar = dispatch.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'project000_doctor', arguments: { target: repo } } });
  const starCheck = missingStar.result.structuredContent.checks.find((c) => c.id === 'gitignore_rules');
  assert.equal(starCheck.status, 'FAIL');
  assert.match(starCheck.detail, /\.env\.\*/);

  // `!.env.example` stays allowed when all required rules are present.
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n.env.*\n!.env.example\n.handoff/\n');
  const okExample = dispatch.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'project000_doctor', arguments: { target: repo } } });
  assert.equal(okExample.result.structuredContent.checks.find((c) => c.id === 'gitignore_rules').status, 'PASS');
});

test('MCP argument validation rejects explicit null arguments and counts Unicode code points for query length', () => {
  const { repo, env } = makeRepo();
  const dispatch = createMcpDispatcher({ pinnedRoot: resolveSafeRepoTarget(repo, null, env), env });
  const nullArgs = dispatch.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'project000_map_overview', arguments: null } });
  assert.equal(nullArgs.result.isError, true);
  assert.match(nullArgs.result.content[0].text, /arguments must be an object/);

  // 501 astral characters = 1002 UTF-16 code units, but 501 Unicode code points (<= 1000 limit → allowed).
  const okUnicode = dispatch.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'project000_map_search', arguments: { query: '🚀'.repeat(501) } } });
  assert.equal(okUnicode.result.isError, false);

  // 1001 astral characters = 1001 Unicode code points (> 1000 limit → rejected).
  const tooLong = dispatch.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'project000_map_search', arguments: { query: '🚀'.repeat(1001) } } });
  assert.equal(tooLong.result.isError, true);
  assert.match(tooLong.result.content[0].text, /<= 1000 characters/);
});
