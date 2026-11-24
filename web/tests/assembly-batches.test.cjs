const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {spawn,execFileSync}=require('node:child_process');
const {once}=require('node:events');
const {randomUUID,createHash}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const key=()=>randomUUID().replaceAll('-','');
const pause=ms=>new Promise(done=>setTimeout(done,ms));

test('batch assembly snapshots, atomic creation and isolated local delivery',{timeout:180000},async t=>{
  const directory=mkdtempSync(join(tmpdir(),'pippali-shot-test-')),root=resolve(__dirname,'../..'),token='fake-shot-secret-1234',newToken='fake-rotated-secret-5678';
  const videos=['#4769ce','#ce7947'].map((color,index)=>{const path=join(directory,'fixture-'+index+'.mp4');execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=c='+color+':s=320x180:r=24','-t','4','-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',path]);return readFileSync(path);});
  const voicePath=join(directory,'fixture.wav');execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=16000','-t','0.5','-c:a','pcm_s16le',voicePath]);const voiceFixture=readFileSync(voicePath);
  let mode='ok',worker,database,workerLog='',redirects=0,mediaAuth=0,speechCalls=0;const creates=[],queries=[],tasks=new Map();let providerBase;
  const upstream=createServer(async(request,response)=>{
    if(request.url==='/leak'){redirects++;response.end('{}');return;}
    if(request.url.startsWith('/media/')){
      if(request.headers.authorization)mediaAuth++;
      const task=tasks.get(request.url.split('/').at(-1).replace('.mp4',''));
      if(!task){response.writeHead(404).end();return;}
      if(task.mode==='redirect-media'){response.writeHead(302,{Location:'/leak'}).end();return;}
      if(task.mode==='too-large'){response.writeHead(200,{'Content-Length':String(32*1024*1024+1)}).end();return;}
      response.setHeader('Content-Type','video/mp4');response.end(task.mode==='invalid-video'?Buffer.from('0000ftypbad-video'):videos[task.body.content[0].text.includes('重做')?1:0]);return;
    }
    if(!['Bearer '+token,'Bearer '+newToken].includes(request.headers.authorization)){response.writeHead(401).end('{}');return;}
    if(request.url==='/v3/contents/generations/tasks?page_size=1'){response.setHeader('Content-Type','application/json');response.end(JSON.stringify({total:0,items:[]}));return;}
    if(request.url==='/v1/models'){response.setHeader('Content-Type','application/json');response.end('{"data":[{"id":"model-a"}]}');return;}
    if(request.url.startsWith('/v3/contents/generations/tasks/')&&request.method==='GET'){
      const id=request.url.split('/').at(-1),task=tasks.get(id);queries.push({id,authorization:request.headers.authorization});
      if(!task){response.writeHead(404).end('{}');return;}
      if(task.mode==='query-auth'){response.writeHead(401).end(JSON.stringify({error:token}));return;}
      if(task.mode==='query-transient'&&!task.transient){task.transient=true;response.writeHead(503).end('{}');return;}
      const status=task.hold?'running':task.mode==='remote-failed'?'failed':'succeeded';
      const content={video_url:task.mode==='private-url'?'https://127.0.0.1/leak':task.mode==='cross-http'?'http://127.0.0.1:1/leak':providerBase+'/media/'+id+'.mp4'};
      response.setHeader('Content-Type','application/json');response.end(JSON.stringify({id:task.mode==='mismatch'?'wrong-id':id,status,model:'video-model',content,...(task.mode==='no-usage'?{}:{usage:{completion_tokens:task.mode==='bad-usage'?-1:12345}})}));return;
    }
    const parts=[];for await(const part of request)parts.push(part);const body=JSON.parse(Buffer.concat(parts).toString());
    if(request.url==='/v1/audio/speech'){speechCalls++;response.setHeader('Content-Type','audio/wav');response.end(voiceFixture);return;}
    if(request.url==='/v3/contents/generations/tasks'){
      creates.push({body,requestId:request.headers['idempotency-key'],authorization:request.headers.authorization});
      if(mode==='auth-post'){response.writeHead(401).end(JSON.stringify({error:token}));return;}
      if(mode==='redirect-post'){response.writeHead(307,{Location:'/leak'}).end();return;}
      const id='cgt-'+key();tasks.set(id,{body,mode,hold:mode==='hold'});
      if(mode==='timeout-post')return;
      response.setHeader('Content-Type','application/json');response.end(JSON.stringify({id:mode==='bad-id'?token:id}));return;
    }
    const input=JSON.parse(body.messages[1].content),content=input['镜头数量']?{title:'小狗出门 · 分镜',shots:[{number:1,scene:'门口',duration_seconds:15,framing:'中景',camera:'推进',visual:'小狗走出门口',narration:'今天是新的一天',dialogue:'',prompt:'第一版画面：水彩小狗走出门口',negative_prompt:'多余肢体'},{number:2,scene:'归途',duration_seconds:15,framing:'远景',camera:'跟随',visual:'小狗回家',narration:'',dialogue:'回家吧',prompt:'水彩小狗回家',negative_prompt:''}]}:{title:'小狗出门',logline:'鼓起勇气的小冒险',scenes:[{heading:'门口',duration_seconds:30,visual:'小狗出门',narration:'新的开始',dialogue:''}]};
    response.setHeader('Content-Type','application/json');response.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(content)}}],usage:{prompt_tokens:10,completion_tokens:10}}));
  });
  await new Promise(done=>upstream.listen(0,'127.0.0.1',done));providerBase='http://127.0.0.1:'+upstream.address().port;
  const probe=createServer();await new Promise(done=>probe.listen(0,'127.0.0.1',done));const port=probe.address().port;await new Promise(done=>probe.close(done));const base='http://127.0.0.1:'+port;
  const web=spawn(process.execPath,[require.resolve('next/dist/bin/next'),'start','--hostname','127.0.0.1','--port',String(port)],{cwd:resolve(__dirname,'..'),env:{...process.env,PIPPALI_DATA_DIR:directory,NEXT_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','pipe']});let logs='';web.stdout.on('data',part=>logs+=part);web.stderr.on('data',part=>logs+=part);
  async function stop(child){if(child&&child.exitCode===null){const exited=once(child,'exit');child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),4000);timer.unref();await exited;clearTimeout(timer);}}
  async function startWorker(){worker=spawn(join(root,'.venv/bin/python'),['-m','game_frames.worker'],{cwd:root,env:{...process.env,PIPPALI_DATA_DIR:directory,PIPPALI_SHOT_REQUEST_TIMEOUT_SECONDS:'0.6',PIPPALI_SHOT_POLL_SECONDS:'0.05'},stdio:['ignore','pipe','pipe']});worker.stdout.on('data',part=>workerLog+=part);worker.stderr.on('data',part=>workerLog+=part);await pause(50);}
  t.after(async()=>{await stop(worker);await stop(web);upstream.closeAllConnections();await new Promise(done=>upstream.close(done));database?.close();rmSync(directory,{recursive:true,force:true});});
  async function api(path,method='GET',body){const response=await fetch(base+path,{method,headers:{Origin:base,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:response.status,body:await response.json()};}
  for(let attempt=0;;attempt++){try{if((await api('/api/connections')).status===200)break;}catch{}if(attempt>100||web.exitCode!==null)throw Error(logs);await pause(50);}
  database=new DatabaseSync(join(directory,'runs.sqlite'));database.exec('PRAGMA busy_timeout=5000');
  const project=(await api('/api/projects','POST',{name:'镜头验收',kind:'video',description:''})).body,other=(await api('/api/projects','POST',{name:'其他项目',kind:'video',description:''})).body;
  const textService=(await api('/api/connections','POST',{kind:'api_key',name:'文本服务',base_url:providerBase+'/v1',model:'model-a',api_key:token})).body;await api('/api/connections/'+textService.id+'/check','POST');
  let service=(await api('/api/connections','POST',{kind:'ark_video',name:'视频服务',base_url:providerBase+'/v3',model:'video-model',api_key:token})).body;
  const script=(await api('/api/scripts','POST',{project_id:project.id,connection_id:textService.id,topic:'小狗出门',duration_seconds:30,style:'水彩',audience:'',input_price_cents:0,output_price_cents:0,max_tokens:2048,request_key:key()})).body.script;
  const scriptResult=(await api('/api/scripts/'+script.id+'/generate','POST')).body.script;
  const scriptVersion=(await api('/api/scripts/'+script.id,'PATCH',{title:'剧本',content:scriptResult.draft_markdown,base_version_id:null,request_key:key()})).body.versions[0];
  const board=(await api('/api/storyboards','POST',{project_id:project.id,connection_id:textService.id,source_script_id:script.id,source_version_id:scriptVersion.id,shot_count:2,style:'水彩',input_price_cents:0,output_price_cents:0,max_tokens:4096,request_key:key()})).body.storyboard;
  const boardResult=(await api('/api/storyboards/'+board.id+'/generate','POST')).body.storyboard;let version,first,firstAsset,redo;
  const payload=()=>({project_id:project.id,connection_id:service.id,source_board_id:board.id,source_version_id:version?.id||'f'.repeat(32),shot_number:1,prompt:'第一版画面：水彩小狗出门',negative_prompt:'不要多余肢体',duration_seconds:4,ratio:'16:9',resolution:'720p',estimated_tokens:100000,price_cents_per_million_tokens:350,request_key:key()});
  async function quote(patch={}){const value=await api('/api/shots','POST',{...payload(),...patch});assert.equal(value.status,201,JSON.stringify(value.body));return value.body.shot;}
  async function finished(id){for(let attempt=0;attempt<350;attempt++){const job=(await api('/api/shots/'+id)).body.shot;if(!['queued','generating','waiting_remote','downloading'].includes(job.state))return job;if(worker?.exitCode!==null)throw Error(workerLog);await pause(30);}throw Error('Worker did not finish: '+workerLog);}
  function privateResponse(value){const serialized=JSON.stringify(value);for(const secret of [token,newToken,'encrypted_config','request_json','video_url'])assert.ok(!serialized.includes(secret),secret);}

  service=(await api('/api/connections/'+service.id+'/check','POST')).body.connection;
  version=(await api('/api/storyboards/'+board.id,'PATCH',{board:boardResult.result,base_version_id:null,request_key:key()})).body.versions[0];
  const shots=[await quote(),await quote({shot_number:2,prompt:'重做第二镜，用不同颜色验证镜头顺序'})];
  for(const shot of shots)await api('/api/shots/'+shot.id+'/confirm','POST');
  const voices=(await api('/api/voice-batches','POST',{project_id:project.id,connection_id:textService.id,source_board_id:board.id,source_version_id:version.id,voice:'voice-a',speed:1,price_cents_per_million_characters:0,request_key:key(),lines:[{shot_number:1,role:'narration',text:'今天，小狗勇敢出门。'},{shot_number:2,role:'dialogue',text:'回家啦！'}]})).body.batch;await api('/api/voice-batches/'+voices.id+'/confirm','POST');
  await startWorker();for(const shot of shots){assert.equal((await finished(shot.id)).state,'ready');assert.equal((await api('/api/shots/'+shot.id+'/publish','POST')).status,200);}for(const voice of voices.jobs){assert.equal((await api('/api/voices/'+voice.id)).body.voice.state,'ready');assert.equal((await api('/api/voices/'+voice.id+'/publish','POST')).status,200);}
  const assemblyBody=()=>({project_id:project.id,source_board_id:board.id,source_version_id:version.id,title:'自动组装验收短片',captions:true,selections:[{shot_number:1,shot_job_id:shots[0].id,narration_voice_id:voices.jobs[0].id,dialogue_voice_id:null,duration_seconds:4},{shot_number:2,shot_job_id:shots[1].id,narration_voice_id:null,dialogue_voice_id:voices.jobs[1].id,duration_seconds:4}]});
  let plan,draft,run;const initialCalls=creates.length,initialSpeech=speechCalls;
  await stop(worker);worker=undefined;
  const save=async(title,patch={})=>{const result=await api('/api/assemblies','POST',{...assemblyBody(),title,request_key:key(),...patch});assert.equal(result.status,201,JSON.stringify(result.body));return result.body.draft;};
  const firstDraft=await save('批量短片 A'),shorter=structuredClone(firstDraft.timeline);shorter.shots[1].out=2;const secondDraft=await save('批量短片 B',{timeline:shorter});
  const batchBody=()=>({project_id:project.id,name:'每周故事批次',draft_ids:[firstDraft.id,secondDraft.id],request_key:key()});
  const counts=()=>Object.fromEntries(['runs','batches','assembly_drafts','batch_items','batch_rounds','cost_quotes'].map(table=>[table,database.prepare('SELECT COUNT(*) AS n FROM '+table).get().n]));
  let batch,items,requestBody=batchBody();
  await t.test('selection validation and unavailable inputs leave the entire batch untouched',async()=>{
    const before=counts();for(const patch of [{draft_ids:[]},{draft_ids:[firstDraft.id,firstDraft.id]},{project_id:other.id},{draft_ids:[firstDraft.id,'f'.repeat(32)]},{draft_ids:Array(25).fill(firstDraft.id)},{name:'\n'}])assert.ok((await api('/api/assemblies/batches','POST',{...batchBody(),...patch})).status>=400);assert.deepEqual(counts(),before);
    const asset=firstDraft.assets[0];database.prepare('UPDATE media_assets SET deleted_at=? WHERE id=?').run(Date.now(),asset.asset_id);const failed=await api('/api/assemblies/batches','POST',batchBody());assert.ok(failed.status>=400);assert.deepEqual(counts(),before);database.prepare('UPDATE media_assets SET deleted_at=NULL WHERE id=?').run(asset.asset_id);
    const stored=database.prepare('SELECT extension FROM media_assets WHERE id=?').get(asset.asset_id);stored.storage_path=join(directory,'assets',asset.asset_id+'.'+stored.extension);
    // A metadata match alone must never accept changed on-disk bytes.
    const original=readFileSync(stored.storage_path);writeFileSync(stored.storage_path,Buffer.from('tampered'));assert.equal((await api('/api/assemblies/batches','POST',batchBody())).status,409);writeFileSync(stored.storage_path,original);assert.deepEqual(counts(),before);
  });
  await t.test('a late transaction failure rolls back all rows and moved task folders',async()=>{
    const before=counts(),folders=require('node:fs').readdirSync(directory).sort();database.exec("CREATE TRIGGER fail_second BEFORE INSERT ON runs WHEN NEW.source_name='批量短片 B' BEGIN SELECT RAISE(ABORT,'test rollback'); END");
    try{assert.ok((await api('/api/assemblies/batches','POST',batchBody())).status>=400);assert.deepEqual(counts(),before);assert.deepEqual(require('node:fs').readdirSync(directory).sort(),folders);}finally{database.exec('DROP TRIGGER fail_second');}
  });
  await t.test('concurrent submissions create one zero-cost batch with independent immutable copies',async()=>{
    const responses=await Promise.all([api('/api/assemblies/batches','POST',requestBody),api('/api/assemblies/batches','POST',requestBody)]);assert.ok(responses.every(value=>value.status===202),JSON.stringify(responses));assert.equal(responses[0].body.id,responses[1].body.id);batch=(await api('/api/batches/'+responses[0].body.id)).body;items=batch.items;assert.equal(batch.batch.assembly_count,2);assert.equal(items.length,2);assert.equal(batch.rounds[0].pending,2);assert.equal(batch.rounds[0].estimated_cents,0);
    for(const [index,item]of items.entries()){assert.equal(item.state,'awaiting_cost_approval');assert.equal(item.quote.approved_at,null);assert.equal(item.quote.mode,'local');const child=(await api('/api/assemblies/'+item.assembly.id)).body.draft;assert.equal(child.parent_draft_id,[firstDraft.id,secondDraft.id][index]);assert.equal(child.run_id,item.id);assert.deepEqual(child.timeline,[firstDraft,secondDraft][index].timeline);const provenance=JSON.parse(readFileSync(join(directory,item.id,'assembly-source.json')));assert.equal(provenance.batch_id,batch.batch.id);assert.equal(provenance.draft_id,child.id);privateResponse(item);}
    for(const draft of [firstDraft,secondDraft])assert.equal((await api('/api/assemblies/'+draft.id)).body.draft.run_id,null);
    assert.equal((await api('/api/assemblies?project='+project.id+'&standalone=1')).body.drafts.length,2);assert.equal((await api('/api/assemblies/batches','POST',{...requestBody,name:'changed'})).status,409);assert.equal(creates.length,initialCalls);assert.equal(speechCalls,initialSpeech);
  });
  await t.test('original edits and individually created tasks cannot alter a submitted batch',async()=>{
    const edited=structuredClone(firstDraft.timeline);edited.subtitles[0].zh='另存之后的字幕';await save('后来的草稿',{timeline:edited,parent_draft_id:firstDraft.id});assert.equal((await api('/api/batches/'+batch.batch.id)).body.items[0].flow_snapshot.params.timeline.subtitles[0].zh,firstDraft.timeline.subtitles[0].zh);
    const single=(await api('/api/assemblies/'+firstDraft.id+'/create-run','POST')).body.run;assert.notEqual(single.id,items[0].id);assert.equal(single.batch,null);assert.equal((await api('/api/assemblies/batches','POST',requestBody)).body.id,batch.batch.id);
  });
  await t.test('unified approval is idempotent and a failed film does not block the next',async()=>{
    const firstMedia=join(directory,items[0].id,'media','asset_0.mp4');const original=readFileSync(firstMedia);writeFileSync(firstMedia,Buffer.from('broken test input'));
    const approved=await api('/api/batches/'+batch.batch.id,'POST',{action:'approve_round',round_id:batch.rounds[0].id});assert.equal(approved.body.confirmed,2);assert.equal((await api('/api/batches/'+batch.batch.id,'POST',{action:'approve_round',round_id:batch.rounds[0].id})).body.confirmed,0);
    await startWorker();for(let attempt=0;attempt<800;attempt++){batch=(await api('/api/batches/'+batch.batch.id)).body;if(batch.items[0].state==='failed'&&batch.items[1].state==='awaiting_review')break;await pause(100);}assert.equal(batch.items[0].state,'failed',workerLog);assert.equal(batch.items[1].state,'awaiting_review',workerLog);assert.equal(batch.summary.generated,1);assert.equal(batch.summary.failed,1);writeFileSync(firstMedia,original);items=batch.items;
    const quotes=database.prepare('SELECT q.* FROM cost_quotes q JOIN batch_items i ON i.run_id=q.run_id WHERE i.batch_id=?').all(batch.batch.id);assert.ok(quotes[0].finished_at<=quotes[1].started_at||quotes[1].finished_at<=quotes[0].started_at,'single worker renders sequentially');
  });
  await t.test('retry creates a new pending quote for only the failed film',async()=>{
    const success=(await api('/api/runs/'+items[1].id)).body,oldQuote=items[0].quote_id;
    const retried=await api('/api/batches/'+batch.batch.id,'POST',{action:'retry_failed',items:[{run_id:items[0].id,quote_id:oldQuote,timeline:items[0].flow_snapshot.params.timeline}],reason:'修复测试输入后重试',request_key:key()});assert.equal(retried.status,200,JSON.stringify(retried.body));assert.equal(retried.body.detail.items[0].state,'awaiting_cost_approval');assert.equal(retried.body.detail.items[1].quote_id,success.quote_id);assert.equal(retried.body.detail.items[1].revision,success.revision);assert.notEqual(retried.body.detail.items[0].quote_id,oldQuote);
    await api('/api/batches/'+batch.batch.id,'POST',{action:'approve_round',round_id:retried.body.round_id});for(let attempt=0;attempt<800;attempt++){const result=(await api('/api/runs/'+items[0].id)).body;if(result.state==='awaiting_review')break;if(result.state==='failed')throw Error(result.error);await pause(100);}assert.equal((await api('/api/runs/'+items[0].id)).body.state,'awaiting_review');assert.equal((await api('/api/runs/'+items[1].id)).body.revision,success.revision);
  });
  await t.test('each film needs independent human approval and exports its own source snapshot',async()=>{
    const first=(await api('/api/runs/'+items[0].id)).body,second=(await api('/api/runs/'+items[1].id)).body;
    assert.equal((await fetch(base+'/api/runs/'+second.id+'/movie?revision='+second.revision)).status,404);
    await api('/api/runs/'+first.id,'POST',{action:'approve',revision:first.revision});let result;for(let attempt=0;attempt<200;attempt++){result=(await api('/api/runs/'+first.id)).body;if(result.state==='approved')break;await pause(50);}assert.equal(result.state,'approved',result.error);assert.equal((await api('/api/runs/'+second.id)).body.state,'awaiting_review');
    const zip=join(directory,'batch-film.zip');writeFileSync(zip,Buffer.from(await(await fetch(base+'/api/runs/'+first.id+'/download?revision='+first.revision)).arrayBuffer()));const provenance=JSON.parse(execFileSync('unzip',['-p',zip,'assembly-source.json'],{encoding:'utf8'}));assert.equal(provenance.batch_id,batch.batch.id);assert.equal(provenance.parent_draft_id,firstDraft.id);assert.equal(provenance.draft_id,items[0].assembly.id);assert.equal(creates.length,initialCalls);assert.equal(speechCalls,initialSpeech);
  });
  await t.test('unstarted cancellation is isolated, approval skips cancelled films and refresh restores history',async()=>{
    const created=await api('/api/assemblies/batches','POST',{...batchBody(),name:'取消验收'}),detail=(await api('/api/batches/'+created.body.id)).body;const cancelled=await api('/api/batches/'+created.body.id,'POST',{action:'cancel',run_ids:[detail.items[0].id]});assert.equal(cancelled.body.cancelled,1);assert.equal(cancelled.body.detail.items[1].state,'awaiting_cost_approval');assert.equal((await api('/api/batches/'+created.body.id,'POST',{action:'approve_round',round_id:detail.rounds[0].id})).body.confirmed,1);
    const restored=(await api('/api/batches/'+batch.batch.id)).body;assert.equal(restored.items[0].state,'approved');assert.equal(restored.items[1].state,'awaiting_review');assert.equal(restored.rounds.length,2);assert.equal(restored.items[0].quote.estimated_cents,0);assert.ok((await api('/api/batches?project='+project.id)).body.batches.some(item=>item.id===batch.batch.id&&item.assembly_count===2));
  });
});
