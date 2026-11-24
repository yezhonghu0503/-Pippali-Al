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

test('single-shot generation, durable retrieval and project publication',{timeout:120000},async t=>{
  const directory=mkdtempSync(join(tmpdir(),'pippali-shot-test-')),root=resolve(__dirname,'../..'),token='fake-shot-secret-1234',newToken='fake-rotated-secret-5678';
  const videos=['#4769ce','#ce7947'].map((color,index)=>{const path=join(directory,'fixture-'+index+'.mp4');execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','color=c='+color+':s=320x180:r=24','-t','4','-an','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart',path]);return readFileSync(path);});
  let mode='ok',worker,database,workerLog='',redirects=0,mediaAuth=0;const creates=[],queries=[],tasks=new Map();let providerBase;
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

  await t.test('Ark connections test read-only task listing and stay separate from text services',async()=>{
    const checked=await api('/api/connections/'+service.id+'/check','POST');assert.equal(checked.status,200);service=checked.body.connection;assert.deepEqual(checked.body.models,[]);assert.equal(creates.length,0);assert.equal(queries.length,0);privateResponse(checked);
    assert.equal((await api('/api/connections?kind=ark_video')).body.connections.length,1);assert.equal((await api('/api/connections?kind=api_key')).body.connections.length,1);
    assert.equal((await api('/api/connections/'+service.id,'PATCH',{...service,kind:'api_key',api_key:''})).status,400);
  });
  await t.test('requires saved sources, a valid shot, explicit token prices and supported settings',async()=>{
    assert.equal((await api('/api/shots','POST',payload())).status,404);
    version=(await api('/api/storyboards/'+board.id,'PATCH',{board:boardResult.result,base_version_id:null,request_key:key()})).body.versions[0];
    for(const patch of [{shot_number:0},{shot_number:3},{duration_seconds:3},{duration_seconds:13},{ratio:'4:3'},{resolution:'4k'},{estimated_tokens:0},{price_cents_per_million_tokens:null},{price_cents_per_million_tokens:-1},{prompt:''},{connection_id:textService.id}])assert.equal((await api('/api/shots','POST',{...payload(),...patch})).status,400,JSON.stringify(patch));
    assert.equal((await api('/api/shots','POST',{...payload(),project_id:other.id})).status,404);assert.equal(creates.length,0);
  });
  await t.test('quotes snapshot exact versions, deduplicate requests and do not submit generation',async()=>{
    const body=payload();first=(await api('/api/shots','POST',body)).body.shot;assert.equal(first.estimated_cents,35);assert.equal((await api('/api/shots','POST',body)).body.shot.id,first.id);
    assert.equal((await api('/api/shots','POST',{...body,prompt:'changed'})).status,409);assert.equal(first.source.version_id,version.id);assert.match(first.source.shot.prompt,/第一版/);privateResponse(first);
    assert.equal((await fetch(base+'/api/shots/'+first.id+'/video')).status,404);assert.equal((await api('/api/shots/'+first.id+'/publish','POST')).status,409);assert.equal(creates.length,0);
    const revised=structuredClone(boardResult.result);revised.shots[0].prompt='第二版不同画面';await api('/api/storyboards/'+board.id,'PATCH',{board:revised,base_version_id:version.id,request_key:key()});assert.match((await api('/api/shots/'+first.id)).body.shot.source.shot.prompt,/第一版/);
  });
  await t.test('expired quotes, changed services and cancelled jobs cannot submit',async()=>{
    const expired=await quote();database.prepare('UPDATE script_jobs SET created_at=? WHERE id=?').run(Date.now()-31*60000,expired.id);assert.equal((await api('/api/shots/'+expired.id+'/confirm','POST')).status,409);
    const changed=await quote();await api('/api/connections/'+service.id,'PATCH',{enabled:false});assert.equal((await api('/api/shots/'+changed.id+'/confirm','POST')).status,409);service=(await api('/api/connections/'+service.id,'PATCH',{enabled:true})).body;
    const cancelled=await quote();await api('/api/shots/'+cancelled.id+'/confirm','POST');assert.equal((await api('/api/shots/'+cancelled.id+'/cancel','POST')).body.shot.state,'cancelled');assert.equal((await api('/api/shots/'+cancelled.id)).body.shot.actual_cents,0);
    assert.equal(creates.length,0);first=await quote();
  });
  await t.test('approval submits exactly once and returns original plus a playable local MP4',async()=>{
    await api('/api/shots/'+first.id+'/confirm','POST');await api('/api/shots/'+first.id+'/confirm','POST');assert.equal(creates.length,0);await startWorker();first=await finished(first.id);assert.equal(first.state,'ready',first.error);assert.equal(creates.length,1);assert.equal(creates[0].requestId,first.id);assert.match(creates[0].body.content[0].text,/避免出现/);assert.equal(creates[0].body.duration,4);
    assert.equal(first.completion_tokens,12345);assert.equal(first.usage_estimated_cents,5);assert.equal(first.actual_cents,null);assert.equal(first.result.duration_seconds,4);assert.equal(first.result.width,320);privateResponse(first);
    const original=Buffer.from(await(await fetch(base+'/api/shots/'+first.id+'/video?original=1')).arrayBuffer());assert.deepEqual(original,videos[0]);assert.equal(createHash('sha256').update(original).digest('hex'),first.result.sha256);
    const preview=await fetch(base+'/api/shots/'+first.id+'/video',{headers:{Range:'bytes=0-63'}});assert.equal(preview.status,206);assert.equal((await preview.arrayBuffer()).byteLength,64);assert.equal(mediaAuth,0);assert.equal((await api('/api/assets')).body.total,0);
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_name,pix_fmt','-of','json',join(directory,'shots',first.id+'.preview.mp4')],{encoding:'utf8'}));assert.equal(probe.streams[0].codec_name,'h264');assert.equal(probe.streams[0].pix_fmt,'yuv420p');
    await api('/api/shots/'+first.id+'/confirm','POST');await pause(100);assert.equal(creates.length,1);
  });
  await t.test('publication binds the source mirror and protects project references',async()=>{
    firstAsset=(await api('/api/shots/'+first.id+'/publish','POST')).body.asset;assert.equal(firstAsset.kind,'video');assert.equal(firstAsset.category,'AI 镜头');assert.equal((await api('/api/shots/'+first.id+'/publish','POST')).body.asset.id,firstAsset.id);
    const detail=(await api('/api/assets/'+firstAsset.id)).body;assert.equal(detail.shot_usage[0].source_version_id,version.id);assert.equal(detail.shot_usage[0].shot_number,1);assert.equal(detail.asset.usage_count,1);assert.equal(detail.projects[0].id,project.id);
    assert.equal((await api('/api/assets/'+firstAsset.id,'DELETE')).status,409);assert.equal((await api('/api/projects/'+project.id+'/links','DELETE',{asset_ids:[firstAsset.id]})).status,409);
  });
  await t.test('single-shot redo preserves the original result and cannot use another shot as parent',async()=>{
    redo=await quote({prompt:'重做小狗出门的画面',parent_shot_id:first.id});await api('/api/shots/'+redo.id+'/confirm','POST');redo=await finished(redo.id);assert.equal(redo.state,'ready',redo.error);assert.equal(creates.length,2);assert.equal(redo.settings.parent_shot_id,first.id);assert.notEqual(redo.result.sha256,first.result.sha256);
    assert.deepEqual(Buffer.from(await(await fetch(base+'/api/shots/'+first.id+'/video?original=1')).arrayBuffer()),videos[0]);assert.equal((await api('/api/shots','POST',{...payload(),shot_number:2,parent_shot_id:first.id})).status,400);assert.equal((await api('/api/assets/'+firstAsset.id)).status,200);
  });
  await t.test('submitted tasks remain retrievable after key changes and connection disablement',async()=>{
    mode='hold';const pending=await quote();await api('/api/shots/'+pending.id+'/confirm','POST');let remote;
    for(let attempt=0;;attempt++){remote=(await api('/api/shots/'+pending.id)).body.shot.remote_id;if(remote)break;assert.ok(attempt<100);await pause(20);}
    service=(await api('/api/connections/'+service.id,'PATCH',{kind:'ark_video',name:service.name,base_url:service.base_url,model:service.model,api_key:newToken,updated_at:service.updated_at})).body;await api('/api/connections/'+service.id,'PATCH',{enabled:false});tasks.get(remote).hold=false;
    const result=await finished(pending.id);assert.equal(result.state,'ready',result.error);assert.equal(queries.filter(query=>query.id===remote).at(-1).authorization,'Bearer '+token);assert.equal((await api('/api/shots/'+pending.id+'/cancel','POST')).body.shot.state,'ready');
    service=(await api('/api/connections/'+service.id,'PATCH',{enabled:true})).body;service=(await api('/api/connections/'+service.id+'/check','POST')).body.connection;mode='ok';
  });
  await t.test('rejected and ambiguous submissions never retry or reveal provider error bodies',async()=>{
    for(const failureMode of ['auth-post','bad-id','redirect-post','timeout-post']){mode=failureMode;const failed=await quote(),count=creates.length;await api('/api/shots/'+failed.id+'/confirm','POST');const result=await finished(failed.id);assert.equal(result.state,failureMode==='auth-post'?'failed':'uncertain',failureMode+': '+result.error);assert.equal(result.actual_cents,null);assert.equal(result.usage_estimated_cents,null);privateResponse(result);await api('/api/shots/'+failed.id+'/confirm','POST');await pause(60);assert.equal(creates.length,count+1);}
    assert.equal(redirects,0);mode='ok';
  });
  await t.test('invalid media, private URLs, redirects and query mismatches preserve the original remote task',async()=>{
    for(const failureMode of ['invalid-video','private-url','cross-http','redirect-media','too-large','query-auth','mismatch','remote-failed','no-usage','bad-usage']){mode=failureMode;const failed=await quote(),count=creates.length;await api('/api/shots/'+failed.id+'/confirm','POST');const result=await finished(failed.id);assert.equal(result.state,['no-usage','bad-usage'].includes(failureMode)?'ready':failureMode==='remote-failed'?'failed':'uncertain',failureMode+': '+result.error);assert.ok(result.remote_id);assert.equal(result.actual_cents,null);if(['no-usage','bad-usage','query-auth','mismatch'].includes(failureMode))assert.equal(result.usage_estimated_cents,null);privateResponse(result);assert.equal(creates.length,count+1);}
    assert.equal(redirects,0);assert.equal(mediaAuth,0);mode='ok';
  });
  await t.test('safe query and download recovery reuses a remote ID without submitting again',async()=>{
    mode='invalid-video';const bad=await quote();await api('/api/shots/'+bad.id+'/confirm','POST');const failed=await finished(bad.id),count=creates.length;tasks.get(failed.remote_id).mode='ok';
    assert.equal((await api('/api/shots/'+bad.id+'/query','POST',{remote_id:'another-id'})).status,409);assert.equal((await api('/api/shots/'+bad.id+'/query','POST',{})).status,200);assert.equal((await finished(bad.id)).state,'ready');assert.equal(creates.length,count);mode='ok';
  });
  await t.test('restart recovers completed receipts, preserves queued jobs and marks unknown submissions',async()=>{
    await stop(worker);const count=creates.length;
    database.prepare("UPDATE script_jobs SET state='downloading',result_json=NULL WHERE id=?").run(redo.id);
    const interrupted=await quote();await api('/api/shots/'+interrupted.id+'/confirm','POST');database.prepare("UPDATE script_jobs SET state='generating',submitted_at=? WHERE id=?").run(Date.now(),interrupted.id);
    const pending=await quote();await api('/api/shots/'+pending.id+'/confirm','POST');const snapshot=database.prepare('SELECT request_hash,request_json FROM script_jobs WHERE id=?').get(pending.id);const remote='cgt-recovered-'+key();tasks.set(remote,{mode:'ok',body:JSON.parse(snapshot.request_json)});mkdirSync(join(directory,'shots'),{recursive:true});writeFileSync(join(directory,'shots',pending.id+'.remote.json'),JSON.stringify({request_hash:snapshot.request_hash,remote_id:remote}));database.prepare("UPDATE script_jobs SET state='generating',submitted_at=? WHERE id=?").run(Date.now(),pending.id);
    const queued=await quote();await api('/api/shots/'+queued.id+'/confirm','POST');await startWorker();assert.equal((await finished(interrupted.id)).state,'uncertain');assert.equal((await finished(redo.id)).state,'ready');assert.equal((await finished(pending.id)).state,'ready');assert.equal((await finished(queued.id)).state,'ready');assert.equal(creates.length,count+1);
    const lostRemote='cgt-manual-'+key();tasks.set(lostRemote,{mode:'ok',body:JSON.parse(database.prepare('SELECT request_json FROM script_jobs WHERE id=?').get(interrupted.id).request_json)});assert.equal((await api('/api/shots/'+interrupted.id+'/query','POST',{remote_id:remote})).status,409);assert.equal((await api('/api/shots/'+interrupted.id+'/query','POST',{remote_id:lostRemote})).status,200);assert.equal((await finished(interrupted.id)).state,'ready');assert.equal(creates.length,count+1);assert.ok(!workerLog.includes(token));assert.ok(!workerLog.includes(newToken));
  });
  await t.test('usage estimates, invoice reconciliation and other project ledgers stay separate',async()=>{
    const bill={actual_cents:9,note:'本机模拟视频账单'};assert.equal((await api('/api/ledger/'+first.id,'POST',bill)).status,200);assert.equal((await api('/api/ledger/'+first.id,'POST',bill)).status,200);assert.equal((await api('/api/ledger/'+first.id,'POST',{...bill,actual_cents:10})).status,409);
    const ledger=(await api('/api/ledger?project='+project.id)).body;assert.ok(ledger.shot_entries.length>0);assert.equal(ledger.voice_entries.length,0);assert.equal(ledger.script_entries.length,1);assert.equal(ledger.storyboard_entries.length,1);assert.equal(ledger.totals.local_cents,9);assert.equal((await api('/api/shots?project='+other.id)).body.shots.length,0);assert.equal((await api('/api/ledger?project='+other.id)).body.totals.quote_count,0);
    assert.equal((await api('/api/scripts/'+first.id)).status,404);assert.equal((await api('/api/storyboards/'+first.id)).status,404);assert.equal((await api('/api/voices/'+first.id)).status,404);
    assert.equal((await fetch(base+'/api/shots/'+first.id+'/confirm',{method:'POST',headers:{Origin:'https://untrusted.invalid'}})).status,403);assert.equal(database.prepare('SELECT COUNT(*) AS n FROM runs').get().n,0);
  });
});
