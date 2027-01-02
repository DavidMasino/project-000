// Mission Studio v3.0 built assets: allowlisted static serving, strict CSP page, and checks on the committed build.
// Deterministic: ephemeral 127.0.0.1:0 servers, temp folders, zero network, every server closed in after().
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createStudioServer, renderStudioAppHtml, MAX_ASSET_BYTES, STUDIO_ASSET_MAP, STUDIO_CSP } from '../lib/studio.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILT_DIR = path.join(ROOT, 'lib', 'studio-assets');
const UI_DIR = path.join(ROOT, 'studio-ui');
const EXPECTED_TYPES = {
  'app.js': 'text/javascript; charset=utf-8',
  'vendor.js': 'text/javascript; charset=utf-8',
  'theme-init.js': 'text/javascript; charset=utf-8',
  'app.css': 'text/css; charset=utf-8',
  'favicon.svg': 'image/svg+xml; charset=utf-8',
};
const NAMES = Object.keys(EXPECTED_TYPES);

// Real path: macOS temp folders sit behind the /var symlink, which the server rightly refuses.
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'p000-assets-')));
const servers = [];
after(async () => {
  for (const s of servers) await s.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const builtText = (name) => fs.readFileSync(path.join(BUILT_DIR, name), 'utf8');
let dirCount = 0;
function tempAssets(files = { 'app.js': 'ok();\n' }) {
  const dir = path.join(TMP, `assets-${++dirCount}`);
  fs.mkdirSync(dir);
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), body);
  return dir;
}

// In-memory socket pair for sandboxes that forbid listen(); the real HTTP server still parses real requests.
function memSocketPair() {
  const peers = new Map();
  const mk = () => new Duplex({
    read() {},
    write(chunk, _enc, cb) {
      peers.get(this).push(chunk);
      cb();
    },
    final(cb) {
      peers.get(this).push(null);
      cb();
    },
  });
  const [a, b] = [mk(), mk()];
  peers.set(a, b).set(b, a);
  for (const s of [a, b]) {
    Object.assign(s, { remoteAddress: '127.0.0.1', remotePort: 0, encrypted: false });
    for (const fn of ['setTimeout', 'setNoDelay', 'setKeepAlive', 'ref', 'unref']) s[fn] = () => s;
  }
  return [a, b];
}

async function startStudio(opts = {}) {
  const studio = createStudioServer({ port: 0, configPath: path.join(TMP, 'studio-projects.json'), ...opts });
  servers.push(studio);
  let port = 4310;
  let transport = {};
  try {
    port = await studio.start();
  } catch (err) {
    if (err.code !== 'EPERM' && err.code !== 'EACCES') throw err;
    transport = {
      createConnection: () => {
        const [client, srv] = memSocketPair();
        studio.server.emit('connection', srv);
        return client;
      },
    };
  }
  // http.request sends the path exactly as written, so traversal attempts reach the server unresolved.
  return (method, p, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers, ...transport }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

function assertNotFound(res, label) {
  assert.equal(res.status, 404, label);
  assert.deepEqual(JSON.parse(res.body.toString('utf8')), { error: 'not found' }, label);
}

test('every built asset is served byte-for-byte with its exact type and safety headers', async () => {
  const call = await startStudio();
  for (const name of NAMES) {
    const res = await call('GET', `/assets/${name}`);
    assert.equal(res.status, 200, name);
    assert.equal(res.headers['content-type'], EXPECTED_TYPES[name], name);
    assert.equal(res.headers['x-content-type-options'], 'nosniff', name);
    assert.equal(res.headers['cache-control'], 'no-store', name);
    assert.equal(res.headers['content-security-policy'], name === 'favicon.svg' ? "default-src 'none'; sandbox" : undefined, name);
    assert.ok(res.body.equals(fs.readFileSync(path.join(BUILT_DIR, name))), name);
  }
  assert.equal((await call('GET', '/assets/app.js?v=1')).status, 200);
});

test('unknown names, traversal, encoding, sub-paths, and non-GET methods are all 404', async () => {
  const call = await startStudio();
  for (const p of [
    '/assets/', '/assets/nope.js', '/assets/APP.JS', '/assets/__proto__', '/assets/constructor', '/assets/hasOwnProperty',
    '/assets/../package.json', '/assets/%2e%2e%2fpackage.json', '/assets/%2e%2e/package.json', '/assets/sub/app.js',
    '/assets/sub/../app.js', '/assets/./app.js', '/assets//app.js', '/assets/app%2ejs', '/assets/app.js/', '/assets/app.js%00',
    '/assets/..\\app.js', '/x/../assets/app.js',
    // These normalize to the home page, the favicon, or an API route, none of which may answer for /assets/.
    '/assets/..', '/assets/../', '/assets/%2e%2e/', '/assets/..?v=1', '/assets/../favicon.ico', '/assets/%2e%2e/favicon.ico',
    '/assets/../api/projects',
  ]) assertNotFound(await call('GET', p), p);
  assertNotFound(await call('POST', '/assets/app.js', { 'X-Project000-Studio': '1' }), 'authorized POST');
  assert.equal((await call('POST', '/assets/app.js')).status, 403, 'POST without the Studio header');
  assert.equal((await call('GET', '/assets/app.js', { Host: 'evil.example' })).status, 403, 'foreign Host');
});

test('GET / serves the built app page under the strict CSP', async () => {
  const call = await startStudio();
  const res = await call('GET', '/');
  assert.equal(res.status, 200);
  assert.equal(res.body.toString('utf8'), renderStudioAppHtml());
  assert.equal(res.headers['content-security-policy'], STUDIO_CSP);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
});

test('a missing or symlinked assets folder is refused', async () => {
  const real = tempAssets();
  assert.equal((await (await startStudio({ assetsDir: real }))('GET', '/assets/app.js')).status, 200, 'control: the real folder works');
  const link = path.join(TMP, 'linked-assets');
  fs.symlinkSync(real, link, 'dir');
  assertNotFound(await (await startStudio({ assetsDir: link }))('GET', '/assets/app.js'), 'symlinked folder');
  const parentLink = path.join(TMP, 'linked-parent');
  fs.symlinkSync(TMP, parentLink, 'dir');
  assertNotFound(await (await startStudio({ assetsDir: path.join(parentLink, path.basename(real)) }))('GET', '/assets/app.js'), 'symlinked parent');
  assertNotFound(await (await startStudio({ assetsDir: path.join(TMP, 'absent') }))('GET', '/assets/app.js'), 'missing folder');
});

test('symlinked, hard-linked, oversized, and non-regular asset files are refused', async () => {
  const outside = path.join(TMP, 'outside.js');
  fs.writeFileSync(outside, 'secret();\n');
  const dir = tempAssets({ 'favicon.svg': Buffer.alloc(MAX_ASSET_BYTES, 0x20), 'app.css': Buffer.alloc(MAX_ASSET_BYTES + 1, 0x20) });
  fs.symlinkSync(outside, path.join(dir, 'app.js'));
  fs.linkSync(outside, path.join(dir, 'vendor.js'));
  fs.mkdirSync(path.join(dir, 'theme-init.js'));
  const call = await startStudio({ assetsDir: dir });
  assertNotFound(await call('GET', '/assets/app.js'), 'symlink');
  assertNotFound(await call('GET', '/assets/vendor.js'), 'hard link');
  assertNotFound(await call('GET', '/assets/theme-init.js'), 'directory');
  assertNotFound(await call('GET', '/assets/app.css'), 'one byte over the cap');
  const atCap = await call('GET', '/assets/favicon.svg');
  assert.equal(atCap.status, 200, 'exactly at the cap');
  assert.equal(atCap.body.length, MAX_ASSET_BYTES);

  if (process.platform !== 'win32') {
    const fifoDir = tempAssets({ 'app.css': 'body{}' });
    execFileSync('mkfifo', [path.join(fifoDir, 'app.js')]);
    const fifoCall = await startStudio({ assetsDir: fifoDir });
    const started = Date.now();
    assertNotFound(await fifoCall('GET', '/assets/app.js'), 'FIFO');
    assert.ok(Date.now() - started < 2000, 'a FIFO must never block the server');
    assert.equal((await fifoCall('GET', '/assets/app.css')).status, 200, 'the server still answers');
  }
});

test('STUDIO_CSP and STUDIO_ASSET_MAP are exact and immutable', () => {
  assert.equal(STUDIO_CSP, "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  assert.equal(Object.getPrototypeOf(STUDIO_ASSET_MAP), null);
  assert.ok(Object.isFrozen(STUDIO_ASSET_MAP));
  assert.deepEqual(Object.fromEntries(Object.entries(STUDIO_ASSET_MAP).map(([n, a]) => [n, a.contentType])), EXPECTED_TYPES);
  assert.deepEqual(Object.keys(STUDIO_ASSET_MAP).filter((n) => STUDIO_ASSET_MAP[n].sandbox), ['favicon.svg']);
});

test('renderStudioAppHtml satisfies STUDIO_CSP: only allowlisted files, nothing inline', () => {
  const html = renderStudioAppHtml();
  assert.ok(html.startsWith('<!doctype html>\n<html lang="en">'));
  for (const tag of [
    '<meta charset="utf-8">', '<title>Mission Studio</title>', '<link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">',
    '<script src="/assets/theme-init.js"></script>', '<link rel="stylesheet" href="/assets/app.css">', '<div id="app"></div>',
    '<script type="module" src="/assets/app.js"></script>',
  ]) assert.ok(html.includes(tag), tag);
  assert.ok(html.indexOf('theme-init.js') < html.indexOf('app.css'), 'the theme is set before styles load');
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)|<style|\sstyle=|\son[a-z]+=/i);
  for (const [, url] of html.matchAll(/(?:src|href)="([^"]*)"/g)) assert.ok(NAMES.includes(url.replace(/^\/assets\//, '')), url);
});

test('the committed build holds exactly the allowlisted files and no external URLs', () => {
  assert.deepEqual(fs.readdirSync(BUILT_DIR).sort(), NAMES.slice().sort());
  const namespaces = /http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xhtml|1998\/Math\/MathML)(?=["'`])/g;
  for (const name of NAMES) assert.doesNotMatch(builtText(name).replace(namespaces, ''), /https?:\/\//i, name);
  for (const name of ['app.js', 'vendor.js']) {
    for (const [, spec] of builtText(name).matchAll(/^(?:import|export)\b[^;]*?from\s*["']([^"']+)["']/gm)) {
      assert.ok(NAMES.includes(spec.replace(/^\.\//, '')), `${name} imports ${spec}`);
    }
  }
});

test('vendor.js opens with the full Preact MIT notice', () => {
  const vendor = builtText('vendor.js');
  const notice = vendor.slice(0, vendor.indexOf('*/'));
  assert.ok(vendor.startsWith('/*!'));
  for (const line of [
    'The MIT License (MIT)', 'Copyright (c) 2015-present Jason Miller', 'Permission is hereby granted, free of charge',
    'The above copyright notice and this permission notice shall be included in all', 'THE SOFTWARE IS PROVIDED "AS IS"',
  ]) assert.ok(notice.includes(line), line);
});

test('favicon.svg is the frameless Mission Orbit, and the old boxed mark is gone from the styles', () => {
  const svg = builtText('favicon.svg');
  assert.equal(svg, fs.readFileSync(path.join(UI_DIR, 'public', 'favicon.svg'), 'utf8'), 'the build matches its source');
  assert.match(svg, /^<svg [^>]*viewBox="0 0 100 100"/);
  assert.match(svg, /<circle cx="50" cy="50" r="16\.2" fill="url\(#ms_core\)"\/>/);
  assert.deepEqual([...svg.matchAll(/<g transform="rotate\((\d+) 50 50\)">/g)].map((m) => m[1]), ['0', '120', '240']);
  const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual([...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]).sort(), ids, 'every gradient exists and is used once');
  assert.doesNotMatch(svg, /<rect|#111214|M32 0C54 0/, 'no boxed squircle');
  assert.doesNotMatch(builtText('app.css'), /flagship-(?:tile|ring)/);
});

test('theme-init.js is a classic script that applies saved choices and survives blocked storage', () => {
  const code = builtText('theme-init.js');
  assert.doesNotMatch(code, /\b(?:import|export)\b/);
  const run = ({ saved = {}, dark = false, blocked = false } = {}) => {
    const dataset = {};
    const context = {
      document: { documentElement: { dataset } },
      matchMedia: () => ({ matches: dark }),
      localStorage: {
        getItem: (k) => {
          if (blocked) throw new Error('SecurityError');
          return Object.hasOwn(saved, k) ? saved[k] : null;
        },
      },
    };
    vm.runInNewContext(code, context);
    return dataset;
  };
  const defaults = { theme: 'light', dev: 'false', rail: 'open', insp: 'closed' };
  assert.deepEqual(run(), defaults);
  assert.deepEqual(run({ dark: true }), { ...defaults, theme: 'dark' });
  assert.deepEqual(run({ dark: true, blocked: true }), { ...defaults, theme: 'dark' });
  assert.deepEqual(run({ dark: true, saved: { 'p000-theme': 'light', 'p000-dev': 'true', 'p000-rail': 'closed', 'p000-insp': 'open' } }), {
    theme: 'light', dev: 'true', rail: 'closed', insp: 'open',
  });
  assert.deepEqual(run({ saved: { 'p000-theme': 'neon', 'p000-dev': '1', 'p000-rail': '', 'p000-insp': 'x' } }), defaults);
});

test('UI source never writes raw HTML, and colors stay hex / rgb / rgba', () => {
  const files = fs.readdirSync(path.join(UI_DIR, 'src'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile());
  assert.ok(files.length >= 5);
  for (const e of files) {
    const text = fs.readFileSync(path.join(e.parentPath, e.name), 'utf8');
    assert.doesNotMatch(text, /innerHTML|dangerouslySetInnerHTML|outerHTML|insertAdjacentHTML|document\.write/, e.name);
    assert.doesNotMatch(text, /\b(?:oklch|oklab|hsla?|lab|lch)\(/i, e.name);
  }
});

test('the UI source typechecks', () => {
  const config = path.join(UI_DIR, 'tsconfig.json');
  const options = JSON.parse(fs.readFileSync(config, 'utf8')).compilerOptions;
  assert.equal(options.strict, true);
  assert.equal(options.jsxImportSource, 'preact');
  // The compiler is a studio-ui dev tool: a plain checkout has none, and the studio-ui-build CI job typechecks instead.
  const tsc = path.join(UI_DIR, 'node_modules', 'typescript', 'bin', 'tsc');
  if (!fs.existsSync(tsc)) return;
  try {
    execFileSync(process.execPath, [tsc, '--noEmit', '-p', config], { cwd: ROOT, encoding: 'utf8' });
  } catch (err) {
    assert.fail(`tsc failed:\n${err.stdout || err.message}`);
  }
});
