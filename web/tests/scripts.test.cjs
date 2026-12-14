const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const key = () => randomUUID().replaceAll('-', '');
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

test('AI script creation, approval, project versions and accounting', { timeout: 60000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'pippali-script-test-'));
  const token = 'fake-script-test-secret-1234';
  let mode = 'ok'; let held; const calls = []; let leakedRedirects = 0;
  function completion(body) {
    const duration = JSON.parse(body.messages[1].content)['时长秒'];
    const content = { title: '第一次取快递', logline: '一只小狗克服胆怯，完成一次小冒险。', scenes: [
      { heading: '门口', duration_seconds: duration / 2, visual: mode === 'echo-secret' ? token : '小狗看着门外。', narration: '今天，它决定自己出门。', dialogue: '我可以试试。' },
      { heading: '归途', duration_seconds: mode === 'bad-duration' ? 60 : duration / 2, visual: '小狗带着快递回家。', narration: '勇气，就是迈出第一步。', dialogue: '' },
    ] };
    return { choices: [{ finish_reason: mode === 'truncated' ? 'length' : 'stop', message: { content: mode === 'bad-script' ? 'not a script JSON' : JSON.stringify(content) } }],
      ...(mode === 'no-usage' ? {} : { usage: { prompt_tokens: mode === 'bad-usage' ? -1 : 1000, completion_tokens: 1000 } }) };
  }
  const upstream = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/leak') { leakedRedirects++; response.end('{}'); return; }
    if (request.headers.authorization !== 'Bearer ' + token) { response.writeHead(401).end('{}'); return; }
    if (request.url === '/v1/models') { response.end('{"data":[{"id":"model-a"}]}'); return; }
    const parts = []; for await (const part of request) parts.push(part);
    const body = JSON.parse(Buffer.concat(parts).toString());
    calls.push({ path: request.url, method: request.method, body, idempotency: request.headers['idempotency-key'] });
    if (mode === 'hold') { held = { response, body }; return; }
    if (mode === 'timeout') return;
    if (mode === 'redirect') { response.writeHead(307, { Location: '/leak' }).end(); return; }
    if (mode === 'auth') { response.writeHead(401).end(JSON.stringify({ error: token })); return; }
    if (mode === 'bad-json') { response.end('unparsed provider error: ' + token); return; }
    if (body.tools) { response.end(JSON.stringify({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '<think>先读画板</think>先看看画板。' + (mode === 'echo-secret' ? token : ''), reasoning_content: '用户要做短片，先读画板。' + (mode === 'echo-secret' ? token : ''), tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'canvas_read', arguments: '{}' } }] } }], usage: { prompt_tokens: 2000, completion_tokens: 100 } })); return; }
    response.end(JSON.stringify(completion(body)));
  });
  await new Promise((done) => upstream.listen(0, '127.0.0.1', done));
  const upstreamUrl = 'http://127.0.0.1:' + upstream.address().port;
  const probe = createServer(); await new Promise((done) => probe.listen(0, '127.0.0.1', done));
  const port = probe.address().port; await new Promise((done) => probe.close(done)); const base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: resolve(__dirname, '..'), env: { ...process.env, PIPPALI_DATA_DIR: directory, NEXT_TELEMETRY_DISABLED: '1', PIPPALI_SCRIPT_TIMEOUT_MS: '400' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = ''; child.stdout.on('data', (chunk) => output = (output + chunk).slice(-8000)); child.stderr.on('data', (chunk) => output = (output + chunk).slice(-8000));
  let database;
  t.after(async () => {
    if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); const timer = setTimeout(() => child.kill('SIGKILL'), 3000); timer.unref(); await exited; clearTimeout(timer); }
    upstream.closeAllConnections(); await new Promise((done) => upstream.close(done)); database?.close(); rmSync(directory, { recursive: true, force: true });
  });
  async function request(path, method = 'GET', body) {
    const response = await fetch(base + path, { method, headers: { Origin: base, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  }
  for (let attempt = 0; ; attempt++) {
    try { if ((await request('/api/connections')).status === 200) break; } catch {}
    if (attempt > 100 || child.exitCode !== null) throw Error('Isolated app startup failed: ' + output); await pause(50);
  }
  database = new DatabaseSync(join(directory, 'runs.sqlite'));
  const project = (await request('/api/projects', 'POST', { name: '剧本验收项目', kind: 'video', description: '隔离数据' })).body;
  const other = (await request('/api/projects', 'POST', { name: '其他项目', kind: 'video', description: '' })).body;
  const frames = (await request('/api/projects', 'POST', { name: '游戏项目', kind: 'game_frames', description: '' })).body;
  let service = (await request('/api/connections', 'POST', { kind: 'api_key', name: '测试模型', base_url: upstreamUrl + '/v1', model: 'model-a', api_key: token })).body;
  const payload = () => ({ project_id: project.id, connection_id: service.id, topic: '胆小的小狗第一次取快递', duration_seconds: 30, style: '温暖、轻喜剧', audience: '亲子观众', input_price_cents: 1000, output_price_cents: 5000, max_tokens: 2048, request_key: key() });
  async function quote(patch = {}) { const result = await request('/api/scripts', 'POST', { ...payload(), ...patch }); assert.equal(result.status, 201); return result.body.script; }
  async function generate(job) { return request('/api/scripts/' + job.id + '/generate', 'POST'); }
  const privateResponse = (value) => { const text = JSON.stringify(value); assert.ok(!text.includes(token)); assert.ok(!text.includes('request_json')); assert.ok(!text.includes('encrypted_config')); };
  let approved; let firstVersion; let secondVersion;

  await t.test('requires an approved service, valid project, explicit rates and bounded inputs', async () => {
    assert.equal((await request('/api/scripts', 'POST', payload())).status, 400);
    service = (await request('/api/connections/' + service.id + '/check', 'POST')).body.connection;
    for (const patch of [{ project_id: '' }, { project_id: frames.id }, { connection_id: 'f'.repeat(32) }, { topic: '' }, { topic: 'x'.repeat(2001) }, { duration_seconds: 61 }, { max_tokens: 1 }, { input_price_cents: null }, { output_price_cents: -1 }]) {
      assert.equal((await request('/api/scripts', 'POST', { ...payload(), ...patch })).status, 400);
    }
    assert.equal((await request('/api/scripts', 'POST', [])).status, 400);
    assert.equal(database.prepare('SELECT COUNT(*) AS n FROM script_jobs').get().n, 0);
    assert.equal(calls.length, 0);
  });

  await t.test('quotes are idempotent, immutable and never contact the generation endpoint', async () => {
    const body = payload(); const first = await request('/api/scripts', 'POST', body); assert.equal(first.status, 201); approved = first.body.script;
    const duplicate = await request('/api/scripts', 'POST', body); assert.equal(duplicate.body.script.id, approved.id);
    assert.equal((await request('/api/scripts', 'POST', { ...body, topic: '另一选题' })).status, 409);
    assert.equal(calls.length, 0); assert.equal(approved.state, 'quoted'); assert.equal(approved.approved_at, null); privateResponse(approved);
    assert.equal(approved.estimated_cents, Math.ceil((approved.input_budget * 1000 + 2048 * 5000) / 1e6));
    assert.equal((await request('/api/scripts/' + approved.id, 'PATCH', { title: '提前保存', content: '正文', base_version_id: null, request_key: key() })).status, 409);
    assert.equal((await fetch(base + '/api/scripts/' + approved.id + '/download')).status, 404);
    assert.equal((await request('/api/ledger/' + approved.id, 'POST', { actual_cents: 1, note: '提前记账' })).status, 409);
  });

  await t.test('connection changes and quote expiry require a new quote', async () => {
    const stale = await quote();
    service = (await request('/api/connections/' + service.id, 'PATCH', { name: '新的模型名', base_url: upstreamUrl + '/v1', model: 'model-a', api_key: '', updated_at: service.updated_at })).body;
    assert.equal((await generate(stale)).status, 409); assert.equal(calls.length, 0);
    service = (await request('/api/connections/' + service.id + '/check', 'POST')).body.connection;
    const expired = await quote(); database.prepare('UPDATE script_jobs SET created_at=? WHERE id=?').run(Date.now() - 31 * 60000, expired.id);
    assert.equal((await generate(expired)).body.script.state, 'expired'); assert.equal(calls.length, 0);
    approved = await quote();
    assert.equal((await request('/api/projects/' + project.id, 'PATCH', { name: project.name, description: '', kind: 'game_frames' })).status, 409);
  });

  await t.test('concurrent confirmation submits exactly once and records structured output and usage', async () => {
    mode = 'hold'; held = undefined; const pending = generate(approved);
    for (let attempt = 0; !held; attempt++) { assert.ok(attempt < 50); await pause(5); }
    const duplicate = await generate(approved); assert.equal(duplicate.body.script.state, 'generating'); assert.equal(calls.length, 1);
    assert.equal((await request('/api/scripts/' + approved.id)).body.script.state, 'generating');
    assert.equal(calls[0].path, '/v1/chat/completions'); assert.equal(calls[0].method, 'POST'); assert.equal(calls[0].idempotency, approved.id);
    assert.equal(calls[0].body.max_tokens, 2048); assert.equal(calls[0].body.stream, false);
    mode = 'ok'; held.response.end(JSON.stringify(completion(held.body)));
    const result = await pending; assert.equal(result.status, 200); approved = result.body.script; privateResponse(result.body);
    assert.equal(approved.state, 'ready'); assert.equal(approved.result.scenes.length, 2); assert.match(approved.draft_markdown, /画面：/);
    assert.equal(approved.usage_estimated_cents, 6); assert.equal(approved.actual_cents, null); assert.ok(approved.approved_at);
    assert.equal((await generate(approved)).body.script.state, 'ready'); assert.equal(calls.length, 1);
  });

  await t.test('saving creates project versions, deduplicates retries and preserves original and historical content', async () => {
    const body = { title: '第一版标题', content: approved.draft_markdown + '\n\n导演修改', base_version_id: null, request_key: key() };
    const saved = await request('/api/scripts/' + approved.id, 'PATCH', body); assert.equal(saved.status, 200); firstVersion = saved.body.versions[0];
    assert.equal(firstVersion.parent_version_id, null); assert.equal((await request('/api/scripts/' + approved.id, 'PATCH', body)).body.versions.length, 1);
    assert.equal((await request('/api/scripts/' + approved.id, 'PATCH', { ...body, content: '不同正文' })).status, 409);
    const changed = await request('/api/scripts/' + approved.id, 'PATCH', { title: '第二版标题', content: firstVersion.content + '\n新结尾', base_version_id: firstVersion.id, request_key: key() });
    assert.equal(changed.status, 200); secondVersion = changed.body.versions[0]; assert.equal(secondVersion.parent_version_id, firstVersion.id);
    assert.equal(changed.body.versions[1].content, firstVersion.content); assert.equal(changed.body.script.draft_markdown, approved.draft_markdown);
    assert.equal((await request('/api/scripts/' + approved.id, 'PATCH', { ...body, request_key: key() })).status, 409);
    assert.equal(await (await fetch(base + '/api/scripts/' + approved.id + '/download?version=' + firstVersion.id)).text(), firstVersion.content);
    assert.equal(await (await fetch(base + '/api/scripts/' + approved.id + '/download')).text(), secondVersion.content);
    const listed = (await request('/api/scripts?project=' + project.id)).body.scripts.find((entry) => entry.id === approved.id);
    assert.equal(listed.title, '第二版标题'); assert.equal(listed.current_version_id, secondVersion.id);
    assert.equal((await request('/api/scripts?project=' + other.id)).body.scripts.length, 0);
  });

  await t.test('project ledger separates estimates from reconciled bills', async () => {
    const ledger = (await request('/api/ledger?project=' + project.id)).body;
    assert.equal(ledger.totals.service_estimated_cents, 6); assert.equal(ledger.totals.local_cents, 0); assert.equal(ledger.totals.unsettled_count, 1);
    assert.ok(ledger.script_entries.some((entry) => entry.id === approved.id));
    const bill = { actual_cents: 42, note: '测试供应商账单编号 DEMO' };
    assert.equal((await request('/api/ledger/' + approved.id, 'POST', bill)).status, 200);
    assert.equal((await request('/api/ledger/' + approved.id, 'POST', bill)).status, 200);
    assert.equal((await request('/api/ledger/' + approved.id, 'POST', { ...bill, actual_cents: 43 })).status, 409);
    assert.equal((await request('/api/ledger?project=' + project.id)).body.totals.local_cents, 42);
    assert.equal((await request('/api/ledger?project=' + other.id)).body.totals.local_cents, 0);
  });

  await t.test('malformed output, provider errors, redirects and timeouts are never retried', async () => {
    for (const failureMode of ['bad-script', 'bad-duration', 'truncated', 'auth', 'bad-json', 'redirect', 'timeout']) {
      const job = await quote(); mode = failureMode; const count = calls.length;
      const result = await generate(job); assert.equal(result.status, 200); privateResponse(result.body);
      assert.equal(result.body.script.state, ['timeout', 'redirect'].includes(failureMode) ? 'uncertain' : 'failed', failureMode);
      assert.equal(result.body.script.current_version_id, null);
      if (['bad-script', 'bad-duration', 'truncated'].includes(failureMode)) assert.equal(result.body.script.usage_estimated_cents, 6);
      else assert.equal(result.body.script.usage_estimated_cents, null);
      await generate(job); assert.equal(calls.length, count + 1, 'No retry after ' + failureMode);
    }
    assert.equal(leakedRedirects, 0); mode = 'ok';
  });

  await t.test('missing or invalid usage remains unknown; echoed credentials are removed', async () => {
    for (const responseMode of ['no-usage', 'bad-usage', 'echo-secret']) {
      const job = await quote(); mode = responseMode;
      const result = await generate(job); assert.equal(result.body.script.state, 'ready'); privateResponse(result.body);
      if (responseMode !== 'echo-secret') assert.equal(result.body.script.usage_estimated_cents, null);
      else assert.match(result.body.script.draft_markdown, /密钥已隐藏/);
    }
    mode = 'ok';
  });

  await t.test('interrupted in-flight jobs recover as uncertain and cannot resubmit', async () => {
    const job = await quote(); database.prepare("UPDATE script_jobs SET state='generating',approved_at=? WHERE id=?").run(Date.now() - 130000, job.id);
    const count = calls.length;
    assert.equal((await request('/api/scripts/' + job.id)).body.script.state, 'uncertain');
    assert.equal((await generate(job)).body.script.state, 'uncertain'); assert.equal(calls.length, count);
    assert.equal(database.prepare('SELECT COUNT(*) AS n FROM cost_quotes').get().n, 0);
    assert.equal(database.prepare('SELECT COUNT(*) AS n FROM runs').get().n, 0);
    const crossOrigin = await fetch(base + '/api/scripts/' + job.id + '/generate', { method: 'POST', headers: { Origin: 'https://untrusted.invalid' } });
    assert.equal(crossOrigin.status, 403);
  });
  await t.test('canvas script cards generate in one click, priced from the connection', async () => {
    mode = 'ok';
    service = (await request('/api/connections/' + service.id, 'PATCH', { name: service.name, base_url: upstreamUrl + '/v1', model: 'model-a', api_key: '', input_price_cents: 1000, output_price_cents: 5000, updated_at: service.updated_at })).body;
    assert.equal(service.input_price_cents, 1000); assert.equal(service.output_price_cents, 5000);
    service = (await request('/api/connections/' + service.id + '/check', 'POST')).body.connection;
    const board = (await request('/api/canvases', 'POST', { project_id: project.id, title: '画板剧本', request_key: key() })).body.canvas;
    const before = calls.length;
    const result = await request('/api/canvases/' + board.id + '/generate', 'POST', { connection_id: service.id, prompt: '胆小的小狗第一次取快递', context: '便签：要温暖', current: '', duration_seconds: 20, request_key: key() });
    assert.equal(result.status, 200, JSON.stringify(result.body)); assert.equal(result.body.state, 'ready');
    assert.match(result.body.text, /第一次取快递/); assert.ok(result.body.cents > 0); privateResponse(result.body);
    assert.equal(calls.length, before + 1); assert.equal(JSON.parse(calls.at(-1).body.messages[1].content)['时长秒'], 20);
    assert.match(JSON.parse(calls.at(-1).body.messages[1].content)['选题'], /要温暖/);
    const empty = await request('/api/canvases/' + board.id + '/generate', 'POST', { connection_id: service.id, prompt: '', context: '', current: '', request_key: key() });
    assert.equal(empty.status, 400); assert.equal(calls.length, before + 1);
    assert.equal((await request('/api/canvases/' + key() + '/generate', 'POST', { connection_id: service.id, prompt: 'x', request_key: key() })).status, 404);
  });
  await t.test('board agent turns proxy tool calls without exposing the key', async () => {
    mode = 'ok';
    const tools = [{ type: 'function', function: { name: 'canvas_read', description: '读画板', parameters: { type: 'object', properties: {} } } }];
    const before = calls.length;
    const turn = await request('/api/agent', 'POST', { connection_id: service.id, messages: [{ role: 'system', content: '你是画板助手' }, { role: 'user', content: '做个短片' }], tools });
    assert.equal(turn.status, 200, JSON.stringify(turn.body)); privateResponse(turn.body);
    assert.equal(turn.body.message.tool_calls[0].function.name, 'canvas_read');
    assert.equal(turn.body.cents, (2000 * 1000 + 100 * 5000) / 1_000_000);
    assert.equal(calls.length, before + 1); assert.equal(calls.at(-1).body.tool_choice, 'auto'); assert.equal(calls.at(-1).body.tools[0].function.name, 'canvas_read');
    const followUp = await request('/api/agent', 'POST', { connection_id: service.id, tools, messages: [{ role: 'user', content: '做个短片' }, turn.body.message, { role: 'tool', tool_call_id: 'call_1', content: '{"cards":[]}' }] });
    assert.equal(followUp.status, 200, JSON.stringify(followUp.body));
    assert.equal(turn.body.message.reasoning_content, '用户要做短片，先读画板。');
    assert.equal(calls.at(-1).body.messages[1].reasoning_content, '用户要做短片，先读画板。', 'thinking goes back to the model');
    assert.equal((await request('/api/agent', 'POST', { connection_id: service.id, tools, messages: [{ role: 'user', content: 'x', reasoning_content: 'y' }] })).status, 400);
    mode = 'echo-secret';
    const echoed = await request('/api/agent', 'POST', { connection_id: service.id, tools, messages: [{ role: 'user', content: 'x' }] });
    assert.equal(echoed.status, 200); privateResponse(echoed.body); assert.match(echoed.body.message.content, /密钥已隐藏/); assert.match(echoed.body.message.reasoning_content, /密钥已隐藏/);
    mode = 'ok';
    assert.equal((await request('/api/agent', 'POST', { connection_id: service.id, tools, messages: [] })).status, 400);
    assert.equal((await request('/api/agent', 'POST', { connection_id: service.id, tools: [{ type: 'function', function: { name: 'Bad Name', description: '', parameters: {} } }], messages: [{ role: 'user', content: 'x' }] })).status, 400);
    assert.equal((await request('/api/agent', 'POST', { connection_id: key(), tools, messages: [{ role: 'user', content: 'x' }] })).status, 400);
    const crossOrigin = await fetch(base + '/api/agent', { method: 'POST', headers: { Origin: 'https://untrusted.invalid', 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(crossOrigin.status, 403);
  });
});
