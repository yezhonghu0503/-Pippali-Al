const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID, createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const key = () => randomUUID().replaceAll('-', '');
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

test('version-bound storyboard creation and project delivery', { timeout: 60000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'pippali-board-test-'));
  const token = 'fake-storyboard-token-1234'; let mode = 'ok'; let held; const calls = []; let redirects = 0;
  function answer(body) {
    const input = JSON.parse(body.messages[1].content); let content;
    if (input['镜头数量']) {
      const count = mode === 'bad-count' ? input['镜头数量'] + 1 : input['镜头数量'];
      content = { title: '小狗取快递 · 分镜', shots: Array.from({ length: count }, (_, index) => ({
        number: mode === 'bad-order' ? index + 2 : index + 1, scene: '场景 ' + (index + 1), duration_seconds: mode === 'bad-duration' ? 1 : input['目标时长秒'] / count,
        framing: '中景', camera: '固定镜头', visual: mode === 'echo-secret' ? token : '小狗走向快递站', narration: '今天它迈出了第一步', dialogue: '', prompt: '水彩风格，小狗走向门外，柔和晨光，清晰构图', negative_prompt: '避免穿模',
      })) };
    } else content = { title: '第一次取快递', logline: '一只小狗鼓起勇气出门。', scenes: [{ heading: '出门', duration_seconds: input['时长秒'], visual: '小狗走向门口', narration: '今天是新的开始', dialogue: '' }] };
    return { choices: [{ finish_reason: mode === 'truncated' ? 'length' : 'stop', message: { content: mode === 'bad-script' ? 'invalid JSON' : JSON.stringify(content) } }],
      ...(mode === 'no-usage' ? {} : { usage: { prompt_tokens: 1000, completion_tokens: 1000 } }) };
  }
  const upstream = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/leak') { redirects++; response.end('{}'); return; }
    if (request.headers.authorization !== 'Bearer ' + token) { response.writeHead(401).end('{}'); return; }
    if (request.url === '/v1/models') { response.end('{"data":[{"id":"model-a"}]}'); return; }
    const parts = []; for await (const part of request) parts.push(part); const body = JSON.parse(Buffer.concat(parts).toString());
    calls.push({ body, method: request.method, path: request.url, idempotency: request.headers['idempotency-key'] });
    if (mode === 'hold') { held = { body, response }; return; }
    if (mode === 'timeout') return;
    if (mode === 'auth') { response.writeHead(401).end(JSON.stringify({ error: token })); return; }
    if (mode === 'redirect') { response.writeHead(307, { Location: '/leak' }).end(); return; }
    response.end(JSON.stringify(answer(body)));
  });
  await new Promise((done) => upstream.listen(0, '127.0.0.1', done));
  const probe = createServer(); await new Promise((done) => probe.listen(0, '127.0.0.1', done)); const port = probe.address().port; await new Promise((done) => probe.close(done));
  const base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd: resolve(__dirname, '..'), env: { ...process.env, PIPPALI_DATA_DIR: directory, PIPPALI_SCRIPT_TIMEOUT_MS: '400', NEXT_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = ''; child.stdout.on('data', (part) => logs = (logs + part).slice(-8000)); child.stderr.on('data', (part) => logs = (logs + part).slice(-8000)); let database;
  t.after(async () => {
    if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); const timer = setTimeout(() => child.kill('SIGKILL'), 3000); timer.unref(); await exited; clearTimeout(timer); }
    upstream.closeAllConnections(); await new Promise((done) => upstream.close(done)); database?.close(); rmSync(directory, { recursive: true, force: true });
  });
  async function api(path, method = 'GET', body) {
    const response = await fetch(base + path, { method, headers: { Origin: base, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json() };
  }
  for (let attempt = 0; ; attempt++) { try { if ((await api('/api/connections')).status === 200) break; } catch {} if (attempt > 100 || child.exitCode !== null) throw Error(logs); await pause(50); }
  database = new DatabaseSync(join(directory, 'runs.sqlite'));
  const project = (await api('/api/projects', 'POST', { name: '分镜验收项目', kind: 'video', description: '' })).body;
  const other = (await api('/api/projects', 'POST', { name: '其他项目', kind: 'video', description: '' })).body;
  let service = (await api('/api/connections', 'POST', { kind: 'api_key', name: '分镜模型', base_url: 'http://127.0.0.1:' + upstream.address().port + '/v1', model: 'model-a', api_key: token })).body;
  service = (await api('/api/connections/' + service.id + '/check', 'POST')).body.connection;
  const scriptQuote = (await api('/api/scripts', 'POST', { project_id: project.id, connection_id: service.id, topic: '小狗取快递', duration_seconds: 30, style: '温暖', audience: '', input_price_cents: 1000, output_price_cents: 5000, max_tokens: 2048, request_key: key() })).body.script;
  const source = (await api('/api/scripts/' + scriptQuote.id + '/generate', 'POST')).body.script;
  let sourceV1; let sourceV2; let board; let boardV1; let boardV2;
  const body = () => ({ project_id: project.id, connection_id: service.id, source_script_id: source.id, source_version_id: sourceV1?.id || 'f'.repeat(32), shot_count: 6, style: '水彩，暖色自然光，保持角色统一', input_price_cents: 1000, output_price_cents: 5000, max_tokens: 4096, request_key: key() });
  async function quote(patch = {}) { const result = await api('/api/storyboards', 'POST', { ...body(), ...patch }); assert.equal(result.status, 201); return result.body.storyboard; }
  const generate = (job) => api('/api/storyboards/' + job.id + '/generate', 'POST');
  function privateResponse(value) { const text = JSON.stringify(value); assert.ok(!text.includes(token)); assert.ok(!text.includes('request_json')); assert.ok(!text.includes('encrypted_config')); }

  await t.test('requires an explicit saved source version and valid project, shot count and pricing', async () => {
    assert.equal((await api('/api/storyboards', 'POST', body())).status, 404);
    sourceV1 = (await api('/api/scripts/' + source.id, 'PATCH', { title: '剧本第一版', content: '原版台词：小狗出门取快递，和门口的小猫相遇。', base_version_id: null, request_key: key() })).body.versions[0];
    for (const patch of [{ project_id: other.id }, { source_version_id: '' }, { source_script_id: '' }, { shot_count: 0 }, { shot_count: 25 }, { style: '' }, { input_price_cents: null }, { output_price_cents: -1 }, { max_tokens: 8193 }]) {
      assert.equal((await api('/api/storyboards', 'POST', { ...body(), ...patch })).status, 400);
    }
    assert.equal((await api('/api/storyboards', 'POST', { ...body(), source_version_id: 'e'.repeat(32) })).status, 404);
    assert.equal(calls.length, 1); assert.equal(database.prepare("SELECT COUNT(*) AS n FROM script_jobs WHERE kind='storyboard'").get().n, 0);
  });

  await t.test('quotes bind the exact source snapshot and deduplicate submissions without generating', async () => {
    const payload = body(); board = (await api('/api/storyboards', 'POST', payload)).body.storyboard;
    assert.equal((await api('/api/storyboards', 'POST', payload)).body.storyboard.id, board.id);
    assert.equal((await api('/api/storyboards', 'POST', { ...payload, shot_count: 5 })).status, 409);
    assert.equal(board.kind, 'storyboard'); assert.equal(board.source.version_id, sourceV1.id); assert.equal(board.source.content, sourceV1.content); privateResponse(board);
    assert.equal(board.source.sha256, createHash('sha256').update(JSON.stringify({ title: sourceV1.title, content: sourceV1.content })).digest('hex'));
    sourceV2 = (await api('/api/scripts/' + source.id, 'PATCH', { title: '剧本第二版', content: '新版台词：结尾增加一个新角色。', base_version_id: sourceV1.id, request_key: key() })).body.versions[0];
    assert.equal((await api('/api/storyboards/' + board.id)).body.storyboard.source.content, sourceV1.content); assert.equal(calls.length, 1);
    assert.equal((await fetch(base + '/api/storyboards/' + board.id + '/download')).status, 404);
  });

  await t.test('approval submits once and uses the selected old version rather than the latest script', async () => {
    mode = 'hold'; held = undefined; const pending = generate(board);
    for (let attempt = 0; !held; attempt++) { assert.ok(attempt < 60); await pause(5); }
    assert.equal((await generate(board)).body.storyboard.state, 'generating'); assert.equal(calls.length, 2);
    const sent = JSON.parse(held.body.messages[1].content); assert.equal(sent['剧本']['正文'], sourceV1.content); assert.equal(sent['镜头数量'], 6); assert.equal(sent['目标时长秒'], 30);
    assert.equal(calls.at(-1).idempotency, board.id); mode = 'ok'; held.response.end(JSON.stringify(answer(held.body)));
    board = (await pending).body.storyboard; assert.equal(board.state, 'ready'); assert.equal(board.result.shots.length, 6); assert.equal(board.usage_estimated_cents, 6); assert.equal(board.actual_cents, null); privateResponse(board);
    await generate(board); assert.equal(calls.length, 2);
  });

  await t.test('script and storyboard endpoints and lists cannot be mixed', async () => {
    assert.equal((await api('/api/scripts/' + board.id)).status, 404); assert.equal((await api('/api/storyboards/' + source.id)).status, 404);
    assert.equal((await api('/api/scripts/' + board.id + '/generate', 'POST')).status, 404);
    assert.equal((await api('/api/storyboards/' + source.id + '/generate', 'POST')).status, 404);
    assert.equal((await api('/api/storyboards', 'POST', { ...body(), source_script_id: board.id, source_version_id: sourceV1.id })).status, 404);
    assert.ok((await api('/api/scripts?project=' + project.id)).body.scripts.every((entry) => entry.kind === 'script'));
    assert.ok((await api('/api/storyboards?project=' + project.id)).body.storyboards.every((entry) => entry.kind === 'storyboard'));
    assert.equal((await api('/api/storyboards?project=' + other.id)).body.storyboards.length, 0); assert.equal(calls.length, 2);
  });

  await t.test('editable shots save immutable versions and validate sequence, duration and required prompts', async () => {
    const content = structuredClone(board.result); content.title = '导演调整 · 第一版'; content.shots[0].prompt = '=HYPERLINK("https://example.invalid","公式测试")';
    const payload = { board: content, base_version_id: null, request_key: key() };
    const saved = await api('/api/storyboards/' + board.id, 'PATCH', payload); assert.equal(saved.status, 200); boardV1 = saved.body.versions[0];
    assert.equal((await api('/api/storyboards/' + board.id, 'PATCH', payload)).body.versions.length, 1);
    assert.equal((await api('/api/storyboards/' + board.id, 'PATCH', { ...payload, board: { ...content, title: '不同内容' } })).status, 409);
    const invalid = structuredClone(content); invalid.shots[0].duration_seconds = 1;
    assert.equal((await api('/api/storyboards/' + board.id, 'PATCH', { board: invalid, base_version_id: boardV1.id, request_key: key() })).status, 400);
    invalid.shots[0].duration_seconds = 5; invalid.shots[0].prompt = '';
    assert.equal((await api('/api/storyboards/' + board.id, 'PATCH', { board: invalid, base_version_id: boardV1.id, request_key: key() })).status, 400);
    const revised = structuredClone(content); [revised.shots[0], revised.shots[1]] = [revised.shots[1], revised.shots[0]]; revised.shots = revised.shots.map((shot, index) => ({ ...shot, number: index + 1 })); revised.title = '导演调整 · 第二版';
    const next = await api('/api/storyboards/' + board.id, 'PATCH', { board: revised, base_version_id: boardV1.id, request_key: key() }); assert.equal(next.status, 200); boardV2 = next.body.versions[0];
    assert.equal(boardV2.parent_version_id, boardV1.id); assert.equal(next.body.versions[1].content, boardV1.content); assert.deepEqual(next.body.storyboard.result, board.result);
    assert.equal((await api('/api/storyboards/' + board.id, 'PATCH', { ...payload, request_key: key() })).status, 409);
  });

  await t.test('JSON and CSV exports preserve source lineage and protect spreadsheet cells', async () => {
    const response = await fetch(base + '/api/storyboards/' + board.id + '/download?version=' + boardV1.id); const exported = await response.json();
    assert.equal(exported.version_id, boardV1.id); assert.equal(exported.source.version_id, sourceV1.id); assert.equal(exported.title, '导演调整 · 第一版'); assert.equal(exported.shots[0].number, 1);
    assert.ok(!('content' in exported.source)); privateResponse(exported); assert.ok(!JSON.stringify(exported).includes('input_price_cents'));
    const csv = await fetch(base + '/api/storyboards/' + board.id + '/download?format=csv&version=' + boardV1.id); const bytes = Buffer.from(await csv.arrayBuffer());
    assert.equal(bytes.subarray(0, 3).toString('hex'), 'efbbbf'); assert.match(bytes.toString('utf8'), /'=HYPERLINK/); assert.match(bytes.toString('utf8'), /""https:\/\/example.invalid""/);
    assert.equal((await fetch(base + '/api/storyboards/' + board.id + '/download?format=exe')).status, 400);
    assert.equal((await fetch(base + '/api/storyboards/' + board.id + '/download?version=' + sourceV1.id)).status, 404);
    assert.equal((await api('/api/storyboards?project=' + project.id)).body.storyboards[0].title, '导演调整 · 第二版');
  });

  await t.test('project ledger includes both workflows once and reconciles storyboard bills', async () => {
    const ledger = (await api('/api/ledger?project=' + project.id)).body; assert.equal(ledger.totals.service_estimated_cents, 12); assert.equal(ledger.totals.local_cents, 0);
    assert.deepEqual(ledger.script_entries.map((entry) => entry.id), [source.id]); assert.deepEqual(ledger.storyboard_entries.map((entry) => entry.id), [board.id]);
    const bill = { actual_cents: 25, note: '模拟分镜账单' }; assert.equal((await api('/api/ledger/' + board.id, 'POST', bill)).status, 200); assert.equal((await api('/api/ledger/' + board.id, 'POST', bill)).status, 200);
    assert.equal((await api('/api/ledger/' + board.id, 'POST', { ...bill, actual_cents: 26 })).status, 409);
    assert.equal((await api('/api/ledger?project=' + project.id)).body.totals.local_cents, 25); assert.equal((await api('/api/ledger?project=' + other.id)).body.totals.quote_count, 0);
  });

  await t.test('invalid model output, provider errors and timeouts are not retried or treated as free', async () => {
    for (const failureMode of ['bad-count', 'bad-duration', 'bad-order', 'truncated', 'bad-script', 'auth', 'redirect', 'timeout']) {
      const job = await quote(); mode = failureMode; const count = calls.length; const result = await generate(job); privateResponse(result.body);
      assert.equal(result.body.storyboard.state, ['redirect', 'timeout'].includes(failureMode) ? 'uncertain' : 'failed', failureMode); assert.equal(result.body.storyboard.actual_cents, null);
      if (!['auth', 'redirect', 'timeout'].includes(failureMode)) assert.equal(result.body.storyboard.usage_estimated_cents, 6); else assert.equal(result.body.storyboard.usage_estimated_cents, null);
      await generate(job); assert.equal(calls.length, count + 1);
    }
    assert.equal(redirects, 0); mode = 'ok';
  });

  await t.test('unknown usage stays unknown and echoed secrets are removed', async () => {
    for (const responseMode of ['no-usage', 'echo-secret']) { const job = await quote(); mode = responseMode; const result = await generate(job); assert.equal(result.body.storyboard.state, 'ready'); privateResponse(result.body); if (responseMode === 'no-usage') assert.equal(result.body.storyboard.usage_estimated_cents, null); }
    mode = 'ok';
  });

  await t.test('changed services, expired approvals and interrupted runs do not resubmit', async () => {
    const changed = await quote(); service = (await api('/api/connections/' + service.id, 'PATCH', { enabled: false })).body;
    const count = calls.length; assert.equal((await generate(changed)).status, 409); assert.equal(calls.length, count);
    service = (await api('/api/connections/' + service.id, 'PATCH', { enabled: true })).body;
    const expired = await quote(); database.prepare('UPDATE script_jobs SET created_at=? WHERE id=?').run(Date.now() - 31 * 60000, expired.id); assert.equal((await generate(expired)).body.storyboard.state, 'expired');
    const interrupted = await quote(); database.prepare("UPDATE script_jobs SET state='generating',approved_at=? WHERE id=?").run(Date.now() - 130000, interrupted.id);
    assert.equal((await generate(interrupted)).body.storyboard.state, 'uncertain'); assert.equal(calls.length, count);
    const cross = await fetch(base + '/api/storyboards/' + interrupted.id + '/generate', { method: 'POST', headers: { Origin: 'https://untrusted.invalid' } }); assert.equal(cross.status, 403);
  });
});
