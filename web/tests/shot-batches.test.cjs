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

test('group quotes, sequential generation and immutable child results',{timeout:120000},async t=>{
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

  service=(await api('/api/connections/'+service.id+'/check','POST')).body.connection;
  version=(await api('/api/storyboards/'+board.id,'PATCH',{board:boardResult.result,base_version_id:null,request_key:key()})).body.versions[0];
  const groupBody=()=>({project_id:project.id,connection_id:service.id,source_board_id:board.id,source_version_id:version.id,ratio:'16:9',resolution:'720p',price_cents_per_million_tokens:350,request_key:key(),items:[{shot_number:1,prompt:'镜头一修改画面',negative_prompt:'多余肢体',duration_seconds:4,estimated_tokens:100000},{shot_number:2,prompt:'镜头二回家画面',negative_prompt:'',duration_seconds:4,estimated_tokens:200000}]});
  async function group(patch={}){const response=await api('/api/shot-batches','POST',{...groupBody(),...patch});assert.equal(response.status,201,JSON.stringify(response.body));return response.body.batch;}
  async function finishGroup(id){for(let attempt=0;attempt<300;attempt++){const value=(await api('/api/shot-batches/'+id)).body.batch;if(value.jobs.every(job=>!['queued','generating','waiting_remote','downloading'].includes(job.state)))return value;await pause(30);}throw Error(workerLog);}
  async function waitRemote(id){for(let attempt=0;attempt<150;attempt++){const value=(await api('/api/shots/'+id)).body.shot;if(value.remote_id)return value;await pause(20);}throw Error(workerLog);}
  await t.test('all-or-nothing quotes, valid selections, source snapshots and repeated submissions',async()=>{
    const count=database.prepare('SELECT COUNT(*) AS n FROM script_jobs').get().n;
    for(const patch of [{items:[]},{items:[groupBody().items[0],groupBody().items[0]]},{items:[groupBody().items[0],{...groupBody().items[1],duration_seconds:99}]},{project_id:other.id},{price_cents_per_million_tokens:null}]){assert.ok((await api('/api/shot-batches','POST',{...groupBody(),...patch})).status>=400);assert.equal(database.prepare('SELECT COUNT(*) AS n FROM script_jobs').get().n,count);assert.equal(database.prepare('SELECT COUNT(*) AS n FROM shot_batches').get().n,0);}
    const body=groupBody(),value=(await api('/api/shot-batches','POST',body)).body.batch;assert.equal(value.jobs.length,2);assert.equal(value.estimated_cents,105);assert.equal(value.jobs[0].estimated_cents,35);assert.equal(value.jobs[1].estimated_cents,70);assert.equal((await api('/api/shot-batches','POST',body)).body.batch.id,value.id);assert.equal((await api('/api/shot-batches','POST',{...body,resolution:'480p'})).status,409);assert.equal(value.jobs[0].batch_id,value.id);assert.equal(value.jobs[0].source.version_id,version.id);privateResponse(value);assert.equal(creates.length,0);
  });
  await t.test('approval rolls back every child and standalone approval cannot bypass the group',async()=>{
    const value=await group();assert.equal((await api('/api/shots/'+value.jobs[0].id+'/confirm','POST')).status,409);assert.equal((await api('/api/shots/'+value.jobs[0].id+'/cancel','POST')).status,409);
    database.prepare('UPDATE script_jobs SET connection_version=0 WHERE id=?').run(value.jobs[1].id);assert.equal((await api('/api/shot-batches/'+value.id+'/confirm','POST')).status,409);assert.ok((await api('/api/shot-batches/'+value.id)).body.batch.jobs.every(job=>job.state==='quoted'&&job.approved_at===null));assert.equal(database.prepare('SELECT COUNT(*) AS n FROM shot_remote_tasks').get().n,0);
    const cancelled=(await api('/api/shot-batches/'+value.id+'/cancel','POST')).body.batch;assert.ok(cancelled.jobs.every(job=>job.state==='cancelled'&&job.actual_cents===0));assert.equal((await api('/api/shot-batches/'+value.id+'/confirm','POST')).status,409);
    const expired=await group();database.prepare('UPDATE script_jobs SET created_at=? WHERE id=?').run(Date.now()-31*60000,expired.jobs[1].id);assert.equal((await api('/api/shot-batches/'+expired.id+'/confirm','POST')).status,409);assert.equal((await api('/api/shots/'+expired.jobs[0].id)).body.shot.state,'quoted');assert.equal(creates.length,0);
  });
  let completed;
  await t.test('each group submits in storyboard order and never runs two provider tasks together',async()=>{
    mode='hold';const value=await group(),count=creates.length;await api('/api/shot-batches/'+value.id+'/confirm','POST');await api('/api/shot-batches/'+value.id+'/confirm','POST');assert.equal(creates.length,count);
    const newer=structuredClone(boardResult.result);newer.shots[0].prompt='后来修改的分镜';await api('/api/storyboards/'+board.id,'PATCH',{board:newer,base_version_id:version.id,request_key:key()});
    await startWorker();const first=await waitRemote(value.jobs[0].id);await pause(900);assert.equal(creates.length,count+1);assert.match(creates.at(-1).body.content[0].text,/镜头一/);assert.equal((await api('/api/shots/'+value.jobs[1].id)).body.shot.state,'queued');mode='ok';tasks.get(first.remote_id).hold=false;completed=await finishGroup(value.id);assert.ok(completed.jobs.every(job=>job.state==='ready'),JSON.stringify(completed.jobs));assert.equal(creates.length,count+2);assert.match(creates.at(-1).body.content[0].text,/镜头二/);assert.equal(completed.jobs[0].source.version_id,version.id);await api('/api/shot-batches/'+value.id+'/confirm','POST');await pause(50);assert.equal(creates.length,count+2);
  });
  await t.test('ambiguous results pause later submissions until the original task is recovered',async()=>{
    mode='invalid-video';const value=await group(),count=creates.length;await api('/api/shot-batches/'+value.id+'/confirm','POST');const first=await finished(value.jobs[0].id);assert.equal(first.state,'uncertain');await pause(700);assert.equal(creates.length,count+1);assert.equal((await api('/api/shots/'+value.jobs[1].id)).body.shot.state,'queued');tasks.get(first.remote_id).mode='ok';mode='ok';await api('/api/shots/'+first.id+'/query','POST',{});assert.ok((await finishGroup(value.id)).jobs.every(job=>job.state==='ready'));assert.equal(creates.length,count+2);
  });
  await t.test('group cancellation skips queued mirrors but preserves the already submitted task',async()=>{
    mode='hold';const value=await group(),count=creates.length;await api('/api/shot-batches/'+value.id+'/confirm','POST');const first=await waitRemote(value.jobs[0].id);const cancelled=(await api('/api/shot-batches/'+value.id+'/cancel','POST')).body.batch;assert.equal(cancelled.jobs[1].state,'cancelled');assert.equal(cancelled.jobs[1].actual_cents,0);tasks.get(first.remote_id).hold=false;mode='ok';const done=await finishGroup(value.id);assert.equal(done.jobs[0].state,'ready');assert.equal(done.jobs[1].state,'cancelled');assert.equal(creates.length,count+1);await api('/api/shot-batches/'+value.id+'/confirm','POST');assert.equal(creates.length,count+1);
  });
  await t.test('restart resumes the same remote task before submitting the next mirror',async()=>{
    mode='hold';const value=await group(),count=creates.length;await api('/api/shot-batches/'+value.id+'/confirm','POST');const first=await waitRemote(value.jobs[0].id);await stop(worker);await startWorker();await pause(700);assert.equal(creates.length,count+1);tasks.get(first.remote_id).hold=false;mode='ok';assert.ok((await finishGroup(value.id)).jobs.every(job=>job.state==='ready'));assert.equal(creates.length,count+2);assert.equal(new Set(creates.map(call=>call.requestId)).size,creates.length);
  });
  await t.test('individual publication, redo, invoices and batch history preserve group lineage',async()=>{
    const original=completed.jobs[0],published=(await api('/api/shots/'+original.id+'/publish','POST')).body;assert.equal(published.asset.kind,'video');assert.equal((await api('/api/shot-batches/'+completed.id)).body.batch.jobs[0].published_asset_id,published.asset.id);
    const redo=await quote({prompt:'重做这一镜',parent_shot_id:original.id});assert.equal(redo.batch_id,null);await api('/api/shots/'+redo.id+'/confirm','POST');assert.equal((await finished(redo.id)).state,'ready');assert.equal((await api('/api/shot-batches/'+completed.id)).body.batch.jobs[0].id,original.id);
    assert.equal((await api('/api/ledger/'+original.id,'POST',{actual_cents:7,note:'模拟批次镜头账单'})).status,200);const ledger=(await api('/api/ledger?project='+project.id)).body;assert.equal(ledger.totals.quote_count,database.prepare('SELECT COUNT(*) AS n FROM script_jobs WHERE project_id=?').get(project.id).n);assert.equal(ledger.shot_entries.find(job=>job.id===original.id).actual_cents,7);assert.equal((await api('/api/shot-batches?project='+other.id)).body.batches.length,0);privateResponse((await api('/api/shot-batches?project='+project.id)).body);assert.equal((await fetch(base+'/api/shot-batches/'+completed.id+'/confirm',{method:'POST',headers:{Origin:'https://untrusted.invalid'}})).status,403);
  });
});
