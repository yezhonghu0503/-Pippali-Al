const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID, createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { mkdtempSync, rmSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const key = () => randomUUID().replaceAll('-', '');
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
function wav(input, seconds = 0.5) {
  const rate = 8000, count = Math.round(rate * seconds), buffer = Buffer.alloc(44 + count * 2); buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(count * 2, 40);
  const frequency = 200 + createHash('sha256').update(input).digest()[0]; for (let n = 0; n < count; n++) buffer.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * n / rate) * 6000), 44 + n * 2); return buffer;
}

test('speech queue, immutable takes and asset publication', { timeout: 90000 }, async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'pippali-voice-test-')); const root = resolve(__dirname, '../..'); const token = 'fake-voice-secret-1234';
  let mode = 'ok', held, worker; const speech = []; let redirects = 0; let workerLog = '';
  const upstream = createServer(async (request, response) => {
    if (request.url === '/leak') { redirects++; response.end('{}'); return; }
    if (request.headers.authorization !== 'Bearer ' + token) { response.writeHead(401).end('{}'); return; }
    if (request.url === '/v1/models') { response.setHeader('Content-Type', 'application/json'); response.end('{"data":[{"id":"model-a"}]}'); return; }
    const parts = []; for await (const chunk of request) parts.push(chunk); const body = JSON.parse(Buffer.concat(parts).toString());
    if (request.url === '/v1/audio/speech') {
      speech.push({ body, id: request.headers['idempotency-key'] });
      if (mode === 'hold') { held = { response, body }; return; }
      if (mode === 'timeout') return;
      if (mode === 'auth') { response.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: token })); return; }
      if (mode === 'redirect') { response.writeHead(307, { Location: '/leak' }).end(); return; }
      if (mode === 'json') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ error: token })); return; }
      if (mode === 'invalid-wav') { response.end(Buffer.from('RIFFxxxxWAVE')); return; }
      response.setHeader('Content-Type', 'audio/wav'); response.end(wav(body.input + body.voice, mode === 'too-long' ? 121 : 0.5)); return;
    }
    const input = JSON.parse(body.messages[1].content);
    const content = input['镜头数量'] ? { title: '分镜来源', shots: [
      { number: 1, scene: '门口', duration_seconds: 15, framing: '中景', camera: '固定', visual: '小狗出门', narration: '第一句旁白', dialogue: '你好，小猫', prompt: '水彩小狗', negative_prompt: '' },
      { number: 2, scene: '归途', duration_seconds: 15, framing: '远景', camera: '跟随', visual: '小狗回家', narration: '', dialogue: '我们回家吧', prompt: '水彩归途', negative_prompt: '' },
    ] } : { title: '剧本来源', logline: '一场小冒险', scenes: [{ heading: '出门', duration_seconds: 30, visual: '小狗出门', narration: '新的开始', dialogue: '' }] };
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
  });
  await new Promise((done) => upstream.listen(0, '127.0.0.1', done)); const probe = createServer(); await new Promise((done) => probe.listen(0, '127.0.0.1', done)); const port = probe.address().port; await new Promise((done) => probe.close(done)); const base = 'http://127.0.0.1:' + port;
  const web = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: resolve(__dirname, '..'), env: { ...process.env, PIPPALI_DATA_DIR: directory, NEXT_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; web.stdout.on('data', (part) => logs += part); web.stderr.on('data', (part) => logs += part); let database;
  async function stop(child) { if (child && child.exitCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); const timer = setTimeout(() => child.kill('SIGKILL'), 5000); timer.unref(); await exited; clearTimeout(timer); } }
  async function startWorker() { worker = spawn(join(root, '.venv/bin/python'), ['-m', 'game_frames.worker'], { cwd: root, env: { ...process.env, PIPPALI_DATA_DIR: directory, PIPPALI_VOICE_TIMEOUT_SECONDS: '0.8' }, stdio: ['ignore', 'pipe', 'pipe'] }); worker.stdout.on('data', (part) => workerLog += part); worker.stderr.on('data', (part) => workerLog += part); await pause(100); }
  t.after(async () => { await stop(worker); await stop(web); upstream.closeAllConnections(); await new Promise((done) => upstream.close(done)); database?.close(); rmSync(directory, { recursive: true, force: true }); });
  async function api(path, method = 'GET', body) { const response = await fetch(base + path, { method, headers: { Origin: base, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: response.status, body: await response.json() }; }
  for (let attempt = 0; ; attempt++) { try { if ((await api('/api/connections')).status === 200) break; } catch {} if (attempt > 100 || web.exitCode !== null) throw Error(logs); await pause(50); }
  database = new DatabaseSync(join(directory, 'runs.sqlite'));
  const project = (await api('/api/projects', 'POST', { name: '配音验收项目', kind: 'video', description: '' })).body;
  const other = (await api('/api/projects', 'POST', { name: '其他项目', kind: 'video', description: '' })).body;
  let service = (await api('/api/connections', 'POST', { kind: 'api_key', name: '语音模型', base_url: 'http://127.0.0.1:' + upstream.address().port + '/v1', model: 'model-a', api_key: token })).body;
  service = (await api('/api/connections/' + service.id + '/check', 'POST')).body.connection;
  const script = (await api('/api/scripts', 'POST', { project_id: project.id, connection_id: service.id, topic: '小狗出门', duration_seconds: 30, style: '自然', audience: '', input_price_cents: 0, output_price_cents: 0, max_tokens: 2048, request_key: key() })).body.script;
  const scriptResult = (await api('/api/scripts/' + script.id + '/generate', 'POST')).body.script;
  const scriptVersion = (await api('/api/scripts/' + script.id, 'PATCH', { title: '剧本', content: scriptResult.draft_markdown, base_version_id: null, request_key: key() })).body.versions[0];
  const board = (await api('/api/storyboards', 'POST', { project_id: project.id, connection_id: service.id, source_script_id: script.id, source_version_id: scriptVersion.id, shot_count: 2, style: '水彩', input_price_cents: 0, output_price_cents: 0, max_tokens: 4096, request_key: key() })).body.storyboard;
  const boardResult = (await api('/api/storyboards/' + board.id + '/generate', 'POST')).body.storyboard;
  let sourceVersion;
  const payload = () => ({ project_id: project.id, connection_id: service.id, source_board_id: board.id, source_version_id: sourceVersion?.id || 'f'.repeat(32), voice: 'voice-a', speed: 1, price_cents_per_million_characters: 1000000, request_key: key(), lines: [{ shot_number: 1, role: 'narration', text: '你好🙂' }, { shot_number: 1, role: 'dialogue', text: '你好，小猫' }, { shot_number: 2, role: 'dialogue', text: '我们回家吧' }] });
  async function quote(patch = {}) { const result = await api('/api/voice-batches', 'POST', { ...payload(), ...patch }); assert.equal(result.status, 201); return result.body.batch; }
  async function finished(id) { for (let attempt = 0; attempt < 300; attempt++) { const batch = (await api('/api/voice-batches/' + id)).body.batch; if (!batch.jobs.some((job) => ['queued', 'generating'].includes(job.state))) return batch; if (worker?.exitCode !== null) throw Error(workerLog); await pause(30); } throw Error('Worker did not finish: ' + workerLog); }
  const privateResponse = (value) => { const text = JSON.stringify(value); assert.ok(!text.includes(token)); assert.ok(!text.includes('encrypted_config')); assert.ok(!text.includes('request_json')); };
  let batch, firstAudio, firstAsset, redo;

  await t.test('requires saved sources, explicit prices and valid unique speech lanes', async () => {
    assert.equal((await api('/api/voice-batches', 'POST', payload())).status, 404);
    sourceVersion = (await api('/api/storyboards/' + board.id, 'PATCH', { board: boardResult.result, base_version_id: null, request_key: key() })).body.versions[0];
    for (const patch of [{ voice: '' }, { voice: 'bad\nvoice' }, { speed: 0 }, { speed: 5 }, { price_cents_per_million_characters: null }, { lines: [] }, { lines: [{ shot_number: 2, role: 'narration', text: '不应生成' }] }, { lines: [{ shot_number: 1, role: 'dialogue', text: '' }] }, { lines: [payload().lines[0], payload().lines[0]] }]) assert.equal((await api('/api/voice-batches', 'POST', { ...payload(), ...patch })).status, 400);
    assert.equal((await api('/api/voice-batches', 'POST', { ...payload(), project_id: other.id })).status, 404);
    assert.equal(speech.length, 0); assert.equal(database.prepare('SELECT COUNT(*) AS n FROM voice_batches').get().n, 0);
  });
  await t.test('quotes are atomic and idempotent with character pricing and exact source snapshots', async () => {
    const body = payload(); batch = (await api('/api/voice-batches', 'POST', body)).body.batch;
    assert.equal((await api('/api/voice-batches', 'POST', body)).body.batch.id, batch.id); assert.equal((await api('/api/voice-batches', 'POST', { ...body, voice: 'voice-b' })).status, 409);
    assert.equal(batch.jobs[0].settings.characters, 3); assert.equal(batch.jobs[0].estimated_cents, 3); assert.equal(batch.jobs[0].source.version_id, sourceVersion.id); assert.equal(batch.jobs[0].source.original_text, '第一句旁白'); privateResponse(batch);
    assert.equal((await fetch(base + '/api/voices/' + batch.jobs[0].id + '/audio')).status, 404); assert.equal((await api('/api/voices/' + batch.jobs[0].id + '/publish', 'POST')).status, 409);
    assert.equal(speech.length, 0);
  });
  await t.test('expired quotes, changed connections and cancellation cannot submit speech', async () => {
    const expired = await quote(); for (const job of expired.jobs) database.prepare('UPDATE script_jobs SET created_at=? WHERE id=?').run(Date.now() - 31 * 60000, job.id); assert.equal((await api('/api/voice-batches/' + expired.id + '/confirm', 'POST')).status, 409);
    const changed = await quote(); service = (await api('/api/connections/' + service.id, 'PATCH', { enabled: false })).body; assert.equal((await api('/api/voice-batches/' + changed.id + '/confirm', 'POST')).status, 409); service = (await api('/api/connections/' + service.id, 'PATCH', { enabled: true })).body;
    const cancel = await quote(); assert.equal((await api('/api/voice-batches/' + cancel.id + '/confirm', 'POST')).status, 200); const cancelled = (await api('/api/voice-batches/' + cancel.id + '/cancel', 'POST')).body.batch; assert.ok(cancelled.jobs.every((job) => job.state === 'cancelled' && job.actual_cents === 0));
    assert.equal(speech.length, 0);
  });
  await t.test('approval queues exactly once and the worker generates playable WAV in the background', async () => {
    batch = await quote(); await api('/api/voice-batches/' + batch.id + '/confirm', 'POST'); await api('/api/voice-batches/' + batch.id + '/confirm', 'POST'); assert.equal(speech.length, 0);
    const changed = structuredClone(boardResult.result); changed.shots[0].narration = '第二版的新旁白'; await api('/api/storyboards/' + board.id, 'PATCH', { board: changed, base_version_id: sourceVersion.id, request_key: key() });
    await startWorker(); batch = await finished(batch.id); assert.ok(batch.jobs.every((job) => job.state === 'ready'), JSON.stringify(batch.jobs.map((job) => job.error))); assert.equal(speech.length, 3); assert.equal(new Set(speech.map((call) => call.id)).size, 3);
    assert.equal(speech[0].body.response_format, 'wav'); assert.equal(speech[0].body.input, '你好🙂'); assert.equal(batch.jobs[0].source.version_id, sourceVersion.id); privateResponse(batch);
    const response = await fetch(base + '/api/voices/' + batch.jobs[0].id + '/audio'); firstAudio = Buffer.from(await response.arrayBuffer()); assert.equal(firstAudio.subarray(0, 4).toString(), 'RIFF'); assert.equal(createHash('sha256').update(firstAudio).digest('hex'), batch.jobs[0].result.sha256); assert.equal(batch.jobs[0].result.duration_seconds, 0.5);
    const ranged = await fetch(base + '/api/voices/' + batch.jobs[0].id + '/audio', { headers: { Range: 'bytes=0-43' } }); assert.equal(ranged.status, 206); assert.equal((await ranged.arrayBuffer()).byteLength, 44);
    assert.equal((await api('/api/assets')).body.total, 0); await api('/api/voice-batches/' + batch.id + '/confirm', 'POST'); await pause(50); assert.equal(speech.length, 3);
  });
  await t.test('publication is repeatable and binds an asset to its immutable shot and project', async () => {
    const published = await api('/api/voices/' + batch.jobs[0].id + '/publish', 'POST'); assert.equal(published.status, 200); firstAsset = published.body.asset; assert.equal(firstAsset.kind, 'audio'); assert.equal(firstAsset.category, 'AI 配音');
    assert.equal((await api('/api/voices/' + batch.jobs[0].id + '/publish', 'POST')).body.asset.id, firstAsset.id);
    const detail = (await api('/api/assets/' + firstAsset.id)).body; assert.equal(detail.voice_usage[0].source_version_id, sourceVersion.id); assert.equal(detail.voice_usage[0].shot_number, 1); assert.equal(detail.asset.usage_count, 1); assert.equal(detail.projects[0].id, project.id);
    assert.equal((await api('/api/assets/' + firstAsset.id, 'DELETE')).status, 409); assert.equal((await api('/api/projects/' + project.id + '/links', 'DELETE', { asset_ids: [firstAsset.id] })).status, 409);
    assert.deepEqual(Buffer.from(await (await fetch(base + '/api/assets/' + firstAsset.id + '/file')).arrayBuffer()), firstAudio); assert.equal(database.prepare('SELECT COUNT(*) AS n FROM voice_asset_links').get().n, 1);
  });
  await t.test('redoing one line keeps prior audio and never regenerates other lanes', async () => {
    const count = speech.length; redo = await quote({ voice: 'voice-b', speed: 1.2, lines: [{ ...payload().lines[0], text: '修改后的旁白', parent_voice_id: batch.jobs[0].id }] });
    await api('/api/voice-batches/' + redo.id + '/confirm', 'POST'); redo = await finished(redo.id); assert.equal(redo.jobs[0].state, 'ready'); assert.equal(speech.length, count + 1); assert.equal(redo.jobs[0].settings.parent_voice_id, batch.jobs[0].id);
    assert.deepEqual(Buffer.from(await (await fetch(base + '/api/voices/' + batch.jobs[0].id + '/audio')).arrayBuffer()), firstAudio);
    assert.equal((await api('/api/voice-batches', 'POST', { ...payload(), lines: [{ ...payload().lines[0], parent_voice_id: batch.jobs[1].id }] })).status, 400);
  });
  await t.test('cancellation skips queued lanes while allowing the already submitted line to finish', async () => {
    mode = 'hold'; held = null; const pending = await quote(); const count = speech.length; await api('/api/voice-batches/' + pending.id + '/confirm', 'POST');
    for (let attempt = 0; !held; attempt++) { assert.ok(attempt < 80); await pause(5); }
    await api('/api/voice-batches/' + pending.id + '/cancel', 'POST'); mode = 'ok'; held.response.end(wav(held.body.input));
    const completed = await finished(pending.id); assert.equal(completed.jobs.filter((job) => job.state === 'ready').length, 1); assert.equal(completed.jobs.filter((job) => job.state === 'cancelled').length, 2); assert.equal(speech.length, count + 1);
  });
  await t.test('provider errors, invalid audio and timeouts preserve unknown costs without retries', async () => {
    for (const failureMode of ['auth', 'json', 'invalid-wav', 'too-long', 'redirect', 'timeout']) {
      mode = failureMode; const failed = await quote({ lines: [payload().lines[0]] }); const count = speech.length; await api('/api/voice-batches/' + failed.id + '/confirm', 'POST'); const result = await finished(failed.id);
      assert.equal(result.jobs[0].state, failureMode === 'timeout' ? 'uncertain' : 'failed', failureMode); assert.equal(result.jobs[0].actual_cents, null); assert.equal(result.jobs[0].usage_estimated_cents, null); privateResponse(result);
      await api('/api/voice-batches/' + failed.id + '/confirm', 'POST'); await pause(30); assert.equal(speech.length, count + 1); assert.equal((await api('/api/voices/' + failed.jobs[0].id + '/publish', 'POST')).status, 409);
    }
    assert.equal(redirects, 0); mode = 'ok';
  });
  await t.test('worker restart recovers durable audio and never resends an interrupted request', async () => {
    await stop(worker); const count = speech.length;
    database.prepare("UPDATE script_jobs SET state='generating' WHERE id=?").run(redo.jobs[0].id);
    const interrupted = await quote({ lines: [payload().lines[0]] }); await api('/api/voice-batches/' + interrupted.id + '/confirm', 'POST'); database.prepare("UPDATE script_jobs SET state='generating',submitted_at=? WHERE id=?").run(Date.now(), interrupted.jobs[0].id);
    await startWorker(); for (let attempt = 0; attempt < 80; attempt++) { if ((await api('/api/voices/' + interrupted.jobs[0].id)).body.voice.state === 'uncertain') break; await pause(30); }
    assert.equal((await api('/api/voices/' + interrupted.jobs[0].id)).body.voice.state, 'uncertain'); assert.equal((await api('/api/voices/' + redo.jobs[0].id)).body.voice.state, 'ready'); assert.equal(speech.length, count); assert.ok(!workerLog.includes(token));
  });
  await t.test('voice bills are separate from estimates and existing creative ledger entries', async () => {
    const bill = { actual_cents: 5, note: '模拟语音供应商账单' }; assert.equal((await api('/api/ledger/' + batch.jobs[0].id, 'POST', bill)).status, 200); assert.equal((await api('/api/ledger/' + batch.jobs[0].id, 'POST', bill)).status, 200);
    assert.equal((await api('/api/ledger/' + batch.jobs[0].id, 'POST', { ...bill, actual_cents: 6 })).status, 409);
    const ledger = (await api('/api/ledger?project=' + project.id)).body; assert.ok(ledger.voice_entries.length > 0); assert.equal(ledger.script_entries.length, 1); assert.equal(ledger.storyboard_entries.length, 1); assert.equal(ledger.totals.local_cents, 5);
    assert.equal((await api('/api/voices?project=' + other.id)).body.voices.length, 0); assert.equal((await api('/api/ledger?project=' + other.id)).body.totals.quote_count, 0);
    const cross = await fetch(base + '/api/voice-batches/' + batch.id + '/confirm', { method: 'POST', headers: { Origin: 'https://untrusted.invalid' } }); assert.equal(cross.status, 403);
    assert.equal(database.prepare('SELECT COUNT(*) AS n FROM runs').get().n, 0);
  });
});
