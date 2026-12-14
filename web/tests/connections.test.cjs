// Integration coverage against a disposable Next.js server and local fake services.
// Run after npm run build. No real credentials, providers or production data are used.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const { mkdtempSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

test('service connection management', { timeout: 60000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'pippali-connection-test-'));
  const vault = randomBytes(32);
  const legacyId = 'a'.repeat(32);
  const oldToken = 'fake-legacy-token-1234';
  let token = 'fake-api-token-5678';
  let mode = 'ok';
  let heldResponse;
  const calls = [];
  const workflow = { '1': { class_type: 'LoadImage', inputs: { image: 'reference.png' } }, '2': { class_type: 'SaveVideo', inputs: {} } };
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', vault, iv);
  cipher.setAAD(Buffer.from(legacyId));
  const encrypted = Buffer.concat([iv, cipher.update(JSON.stringify({ api_key: oldToken, workflow })), cipher.final(), cipher.getAuthTag()]).toString('base64');
  writeFileSync(join(directory, '.vault-key'), vault, { mode: 0o600 });
  const database = new DatabaseSync(join(directory, 'runs.sqlite'));
  database.exec(`CREATE TABLE connections (
    id TEXT PRIMARY KEY,name TEXT NOT NULL,base_url TEXT NOT NULL,encrypted_config TEXT NOT NULL,
    key_suffix TEXT NOT NULL,image_node TEXT NOT NULL,output_node TEXT NOT NULL,
    price_per_hour_cents INTEGER NOT NULL,expected_seconds INTEGER NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,created_at INTEGER NOT NULL)`);

  const upstream = createServer((request, response) => {
    calls.push({ path: request.url, method: request.method, authorization: request.headers.authorization });
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/comfy/system_stats') {
      response.statusCode = request.headers.authorization === 'Bearer ' + oldToken ? 200 : 401;
      response.end(JSON.stringify({ devices: [] })); return;
    }
    if (request.url === '/leak') { response.end('{}'); return; }
    if (request.headers.authorization !== 'Bearer ' + token) { response.writeHead(401).end(JSON.stringify({ error: token })); return; }
    if (mode === 'hold') { heldResponse = response; return; }
    if (mode === 'timeout') { response.writeHead(200); response.write('{'); return; }
    if (mode === 'redirect') { response.writeHead(302, { Location: '/leak' }).end(); return; }
    if (/^status-/.test(mode)) { response.writeHead(Number(mode.slice(7))).end(JSON.stringify({ error: token })); return; }
    if (mode === 'malformed') { response.end('<html>' + token + '</html>'); return; }
    if (mode === 'oversized') { response.end(JSON.stringify({ padding: 'x'.repeat(2_000_001) })); return; }
    if (mode === 'bad-models') { response.end(JSON.stringify({ data: [{ id: 123 }] })); return; }
    const chat = request.url.endsWith('/chat/completions');
    if (mode === 'empty') { if (chat) response.writeHead(404).end('{"error":"unknown model"}'); else response.end(JSON.stringify({ data: [] })); return; }
    // MiniMax-style provider: no model list, but chat works.
    if (mode === 'no-list') { if (chat) response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'pong' } }] })); else response.writeHead(404).end('{}'); return; }
    response.end(JSON.stringify({ data: [{ id: 'model-a' }, { id: 'model-b' }, { id: token }] }));
  });
  await new Promise((done) => upstream.listen(0, '127.0.0.1', done));
  const upstreamUrl = 'http://127.0.0.1:' + upstream.address().port;
  database.prepare('INSERT INTO connections VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(legacyId, '旧 ComfyUI', upstreamUrl + '/comfy', encrypted, '1234', '1', '2', 390, 120, 1, 1000);

  const portProbe = createServer();
  await new Promise((done) => portProbe.listen(0, '127.0.0.1', done));
  const port = portProbe.address().port;
  await new Promise((done) => portProbe.close(done));
  const base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: resolve(__dirname, '..'), env: { ...process.env, PIPPALI_DATA_DIR: directory, NEXT_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const capture = (chunk) => { output = (output + chunk).slice(-8000); };
  child.stdout.on('data', capture); child.stderr.on('data', capture);
  t.after(async () => {
    if (child.exitCode === null) {
      const exited = once(child, 'exit'); child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 3000); timer.unref();
      await exited; clearTimeout(timer);
    }
    upstream.closeAllConnections(); await new Promise((done) => upstream.close(done));
    database.close(); rmSync(directory, { recursive: true, force: true });
  });

  async function request(path, method = 'GET', body) {
    const response = await fetch(base + path, { method, headers: { Origin: base, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  }
  for (let attempt = 0; ; attempt++) {
    try { if ((await request('/api/connections')).status === 200) break; } catch {}
    if (attempt > 100 || child.exitCode !== null) throw new Error('Isolated server failed to start: ' + output);
    await pause(50);
  }
  const payload = () => ({ kind: 'api_key', name: ' 文本服务 ', base_url: upstreamUrl + '/v1/', model: 'model-a', api_key: token });
  let service;

  function assertPrivate(body, secret = token) {
    const text = JSON.stringify(body);
    assert.ok(!text.includes(secret), 'Response must not contain plaintext credential');
    assert.ok(!text.includes('encrypted_config'), 'Response must not contain vault ciphertext');
    assert.ok(!text.includes('workflow'), 'Response must not contain private workflow');
  }

  await t.test('legacy migration preserves encrypted ComfyUI credentials and checks', async () => {
    const list = (await request('/api/connections')).body.connections;
    assert.equal(list.length, 1); assert.equal(list[0].kind, 'comfyui'); assert.equal(list[0].model, ''); assertPrivate(list, oldToken);
    const result = await request('/api/connections/' + legacyId + '/check', 'POST');
    assert.equal(result.status, 200); assert.equal(result.body.ok, true); assertPrivate(result.body, oldToken);
    const stored = database.prepare('SELECT encrypted_config FROM connections WHERE id=?').get(legacyId).encrypted_config;
    assert.equal(stored, encrypted);
    const raw = Buffer.from(stored, 'base64'); const decipher = createDecipheriv('aes-256-gcm', vault, raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(legacyId)); decipher.setAuthTag(raw.subarray(-16));
    assert.deepEqual(JSON.parse(Buffer.concat([decipher.update(raw.subarray(12, -16)), decipher.final()]).toString()), { api_key: oldToken, workflow });
  });

  await t.test('validates credential, model, kind and destination without saving invalid rows', async () => {
    for (const patch of [{ api_key: '' }, { api_key: 'bad\nkey' }, { model: '' }, { model: 'two models' }, { kind: 'oauth2' },
      { base_url: 'http://remote.invalid/v1' }, { base_url: 'https://user:pass@example.com/v1' },
      { base_url: 'https://example.com/v1?api_key=hidden' }, { base_url: 'file:///tmp/secret' }]) {
      assert.equal((await request('/api/connections', 'POST', { ...payload(), ...patch })).status, 400);
    }
    assert.equal((await request('/api/connections', 'POST', [])).status, 400);
    assert.equal(database.prepare('SELECT COUNT(*) AS n FROM connections').get().n, 1);
    const cross = await fetch(base + '/api/connections', { method: 'POST', headers: { Origin: 'https://untrusted.invalid', 'Content-Type': 'application/json' }, body: JSON.stringify(payload()) });
    assert.equal(cross.status, 403);
  });

  await t.test('saves encrypted API configuration; reads models using GET only', async () => {
    const before = calls.length;
    const created = await request('/api/connections', 'POST', payload());
    assert.equal(created.status, 201); service = created.body; assertPrivate(service);
    assert.equal(calls.length, before); assert.equal(service.name, '文本服务'); assert.equal(service.base_url, upstreamUrl + '/v1');
    assert.equal(service.kind, 'api_key'); assert.equal(service.key_suffix, '5678'); assert.equal(service.check_status, '');
    assert.ok(!database.prepare('SELECT encrypted_config FROM connections WHERE id=?').get(service.id).encrypted_config.includes(token));
    const checked = await request('/api/connections/' + service.id + '/check', 'POST');
    assert.equal(checked.status, 200); assertPrivate(checked.body); assert.deepEqual(checked.body.models, ['model-a', 'model-b']);
    service = checked.body.connection; assert.equal(service.check_status, 'ok'); assert.ok(service.checked_at);
    assert.deepEqual(calls.at(-1), { path: '/v1/models', method: 'GET', authorization: 'Bearer ' + token });
    const list = (await request('/api/connections?kind=comfyui')).body.connections;
    assert.deepEqual(list.map((entry) => entry.id), [legacyId]);
    assert.deepEqual((await request('/api/connections?kind=api_key')).body.connections.map((entry) => entry.id), [service.id]);
    assert.equal((await request('/api/connections?kind=invalid')).status, 400);
  });

  await t.test('editing preserves blank keys, rejects stale edits and supports key rotation', async () => {
    const oldVersion = service.updated_at;
    const edited = await request('/api/connections/' + service.id, 'PATCH', { ...payload(), name: '编辑后的服务', api_key: '', updated_at: oldVersion });
    assert.equal(edited.status, 200); service = edited.body; assert.equal(service.check_status, ''); assert.equal(service.checked_at, null);
    assert.equal((await request('/api/connections/' + service.id, 'PATCH', { ...payload(), updated_at: oldVersion })).status, 409);
    assert.equal((await request('/api/connections/' + service.id + '/check', 'POST')).status, 200);
    token = 'fake-rotated-token-9012';
    const rotated = await request('/api/connections/' + service.id, 'PATCH', { ...payload(), updated_at: service.updated_at });
    assert.equal(rotated.status, 200); service = rotated.body; assert.equal(service.key_suffix, '9012'); assertPrivate(service);
    assert.equal((await request('/api/connections/' + service.id + '/check', 'POST')).status, 200);
    assert.equal(calls.at(-1).authorization, 'Bearer ' + token);
  });

  await t.test('disabled services cannot contact upstream', async () => {
    service = (await request('/api/connections/' + service.id, 'PATCH', { enabled: false })).body;
    const count = calls.length;
    assert.equal(service.enabled, 0); assert.equal((await request('/api/connections/' + service.id + '/check', 'POST')).status, 404);
    assert.equal(calls.length, count);
    service = (await request('/api/connections/' + service.id, 'PATCH', { enabled: true })).body;
    assert.equal(service.enabled, 1);
  });

  await t.test('errors, redirects, oversized responses and timeouts never disclose secrets', async () => {
    for (const failureMode of ['status-401', 'status-403', 'status-404', 'status-429', 'status-503', 'malformed', 'bad-models', 'oversized', 'redirect', 'timeout']) {
      mode = failureMode;
      const result = await request('/api/connections/' + service.id + '/check', 'POST');
      assert.equal(result.status, 502, failureMode); assertPrivate(result.body);
      assert.equal(database.prepare('SELECT check_status FROM connections WHERE id=?').get(service.id).check_status, 'error');
    }
    assert.ok(!calls.some((call) => call.path === '/leak'), 'Authentication must not follow redirects');
  });

  await t.test('a missing model is not reported as a successful check', async () => {
    mode = 'empty';
    const missing = await request('/api/connections/' + service.id + '/check', 'POST');
    assert.equal(missing.status, 422); assertPrivate(missing.body);
    mode = 'ok';
    const recovered = await request('/api/connections/' + service.id + '/check', 'POST');
    assert.equal(recovered.status, 200); service = recovered.body.connection;
  });

  await t.test('a provider without a model list is checked with one short chat request', async () => {
    mode = 'no-list'; const before = calls.length;
    const checked = await request('/api/connections/' + service.id + '/check', 'POST');
    assert.equal(checked.status, 200, JSON.stringify(checked.body)); assertPrivate(checked.body);
    assert.deepEqual(checked.body.models, [service.model]);
    assert.deepEqual(calls.slice(before).map((call) => call.method + ' ' + call.path), ['GET /v1/models', 'POST /v1/chat/completions']);
    mode = 'ok';
    const listed = await request('/api/connections/' + service.id + '/check', 'POST');
    assert.equal(listed.status, 200); assert.equal(calls.at(-1).path, '/v1/models'); service = listed.body.connection;
  });

  await t.test('a concurrent edit prevents an obsolete test from replacing current status', async () => {
    mode = 'hold'; heldResponse = undefined;
    const pending = request('/api/connections/' + service.id + '/check', 'POST');
    for (let attempt = 0; !heldResponse; attempt++) { assert.ok(attempt < 100); await pause(10); }
    const changed = await request('/api/connections/' + service.id, 'PATCH', { ...payload(), name: '最新配置', api_key: '', updated_at: service.updated_at });
    assert.equal(changed.status, 200); service = changed.body;
    heldResponse.end(JSON.stringify({ data: [{ id: 'model-a' }] }));
    assert.equal((await pending).status, 409);
    const latest = (await request('/api/connections?kind=api_key')).body.connections[0];
    assert.equal(latest.check_status, ''); assert.equal(latest.checked_at, null); mode = 'ok';
  });

  await t.test('API connections cannot be used as ComfyUI generation services; no charge or job is created', async () => {
    const runId = 'b'.repeat(32); const callsBefore = calls.length;
    database.prepare("INSERT INTO runs (id,source_name,state,action,blend,queued_at,history_imported,input_kind) VALUES (?,?,'awaiting_cost_approval','review',0,?,1,'image')")
      .run(runId, '隔离类型校验', Date.now());
    const result = await request('/api/runs/' + runId, 'POST', { action: 'review', billing_mode: 'comfyui', connection_id: service.id, start: null, end: null, blend: 0 });
    assert.equal(result.status, 400); assert.match(result.body.error, /ComfyUI/);
    assert.equal(database.prepare('SELECT COUNT(*) AS n FROM cost_quotes').get().n, 0);
    assert.equal(database.prepare('SELECT COUNT(*) AS n FROM remote_jobs').get().n, 0);
    assert.equal(calls.length, callsBefore, 'a refused run must not call the provider');
    assert.equal(readFileSync(join(directory, '.vault-key')).length, 32);
  });

  await t.test('the existing ComfyUI create, check and enable endpoints stay compatible', async () => {
    const created = await request('/api/connections', 'POST', { name: '新的 ComfyUI', base_url: upstreamUrl + '/comfy',
      api_key: oldToken, workflow, image_node: '1', output_node: '2', price_per_hour_cents: 390, expected_seconds: 120 });
    assert.equal(created.status, 201); assert.equal(created.body.kind, 'comfyui'); assertPrivate(created.body, oldToken);
    const id = created.body.id;
    assert.equal((await request('/api/connections/' + id + '/check', 'POST')).status, 200);
    assert.equal((await request('/api/connections/' + id, 'PATCH', { enabled: false })).body.enabled, 0);
    assert.equal((await request('/api/connections/' + id, 'PATCH', { enabled: true })).body.enabled, 1);
  });
});
