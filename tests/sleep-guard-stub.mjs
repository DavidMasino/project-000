// Test helper (not a test file): a real, recording stand-in for /usr/bin/caffeinate, wired in via PROJECT000_CAFFEINATE_BIN.
// Every launch writes launch-<pid>.json ({ args }); SIGTERM writes launch-<pid>.term; a clean process exit writes
// launch-<pid>.exit with its exit code. Like real `caffeinate -w <pid>`, it also exits on its own (launch-<pid>.orphan)
// if the watched process disappears without stopping it, so a broken cleanup path is visible instead of leaking forever.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NODE = process.execPath;

const STUB = `const fs = require('node:fs');
const path = require('node:path');
const rec = (suffix, data) => fs.writeFileSync(path.join(__dirname, 'launch-' + process.pid + '.' + suffix), String(data));
process.on('SIGTERM', () => { rec('term', 'SIGTERM'); process.exit(0); });
process.on('exit', (code) => rec('exit', code));
const args = process.argv.slice(2);
rec('json', JSON.stringify({ args }));
const w = Number(args[args.indexOf('-w') + 1]);
setInterval(() => {
  try { process.kill(w, 0); } catch (err) { if (err.code === 'ESRCH') { rec('orphan', 'watched pid gone'); process.exit(0); } }
}, 100);
setTimeout(() => process.exit(3), 120000);
`;

export function makeSleepGuardStub(tmpDirs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p000-caffeinate-'));
  if (tmpDirs) tmpDirs.push(dir);
  const bin = path.join(dir, 'caffeinate');
  fs.writeFileSync(bin, `#!${NODE}\n${STUB}`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"commonjs"}\n');
  const read = (pid, suffix) => {
    const f = path.join(dir, `launch-${pid}.${suffix}`);
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  };
  const launches = () => fs.readdirSync(dir)
    .map((f) => f.match(/^launch-(\d+)\.json$/))
    .filter(Boolean)
    .map(([, pid]) => ({
      pid: Number(pid),
      args: JSON.parse(read(pid, 'json')).args,
      term: read(pid, 'term'),
      exit: read(pid, 'exit'),
      orphan: read(pid, 'orphan'),
    }));
  // Poll (async) until pred(launches()) holds or the deadline passes; returns the final launches either way.
  const waitFor = async (pred, ms = 5000) => {
    const end = Date.now() + ms;
    for (;;) {
      const l = launches();
      if (pred(l) || Date.now() > end) return l;
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  // Synchronous wait (for use inside withSleepGuard's synchronous fn): blocks until `n` launches have been recorded.
  const waitStartedSync = (n = 1, ms = 5000) => {
    const end = Date.now() + ms;
    const cell = new Int32Array(new SharedArrayBuffer(4));
    while (launches().length < n && Date.now() < end) Atomics.wait(cell, 0, 0, 25);
    return launches().length;
  };
  return { dir, bin, launches, waitFor, waitStartedSync };
}

// Point a fixture env (mutated in place) at the stub; it never inherits an owner's opt-out / outer-guard markers.
export function armSleepGuardStub(env, stub) {
  env.PROJECT000_CAFFEINATE_BIN = stub.bin;
  delete env.PROJECT000_NO_SLEEP_GUARD;
  delete env.PROJECT000_SLEEP_GUARD_ACTIVE;
  return env;
}

// The guard only ever runs on macOS; elsewhere every launch count is 0 by design.
export const GUARDED = process.platform === 'darwin';
