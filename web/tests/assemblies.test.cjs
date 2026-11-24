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

test('automatic assembly planning, snapshots and complete local delivery',{timeout:180000},async t=>{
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
  await t.test('only published matching source versions are offered, with edited spoken text',async()=>{
    const options=await api('/api/assemblies/options?project='+project.id+'&board='+board.id+'&version='+version.id);assert.equal(options.status,200);assert.equal(options.body.shots[0].videos[0].id,shots[0].id);assert.equal(options.body.shots[0].narration[0].settings.text,'今天，小狗勇敢出门。');privateResponse(options.body);
    const revised=structuredClone(boardResult.result);revised.shots[0].prompt='后来修改的分镜';const newer=(await api('/api/storyboards/'+board.id,'PATCH',{board:revised,base_version_id:version.id,request_key:key()})).body.versions[0];assert.ok((await api('/api/assemblies/options?project='+project.id+'&board='+board.id+'&version='+newer.id)).body.shots.every(shot=>shot.videos.length===0));
    assert.equal((await api('/api/assemblies/options?project='+other.id+'&board='+board.id+'&version='+version.id)).status,404);
  });
  await t.test('planning aligns video, voices and captions without creating a run or model call',async()=>{
    const response=await api('/api/assemblies/plan','POST',assemblyBody());assert.equal(response.status,200,JSON.stringify(response.body));plan=response.body.plan;assert.equal(plan.total_seconds,8);assert.equal(plan.timeline.shots.length,2);assert.ok(plan.timeline.shots.every(shot=>shot.keep_audio===false));assert.equal(plan.timeline.audio[0].start,0);assert.equal(plan.timeline.audio[1].start,4);assert.equal(plan.timeline.subtitles[0].zh,'今天，小狗勇敢出门。');assert.equal(plan.timeline.subtitles[1].zh,'回家啦！');assert.equal(plan.timeline.subtitles[1].start,4);assert.equal(database.prepare('SELECT COUNT(*) AS n FROM runs').get().n,0);assert.equal(creates.length,initialCalls);assert.equal(speechCalls,initialSpeech);privateResponse(plan);
    assert.equal((await api('/api/assemblies/plan','POST',{...assemblyBody(),captions:false})).body.plan.timeline.subtitles.length,0);
  });
  await t.test('invalid sources and voice overflow are rejected before saving anything',async()=>{
    for(const selections of [[],[null,null],[assemblyBody().selections[0],assemblyBody().selections[0]],[{...assemblyBody().selections[0],shot_job_id:shots[1].id}],[{...assemblyBody().selections[0],duration_seconds:9}],[{...assemblyBody().selections[0],narration_voice_id:voices.jobs[1].id}]])assert.ok((await api('/api/assemblies/plan','POST',{...assemblyBody(),selections})).status>=400);
    const voice=database.prepare('SELECT result_json FROM script_jobs WHERE id=?').get(voices.jobs[0].id);const modified=JSON.parse(voice.result_json);modified.duration_seconds=5;database.prepare('UPDATE script_jobs SET result_json=? WHERE id=?').run(JSON.stringify(modified),voices.jobs[0].id);assert.match((await api('/api/assemblies/plan','POST',assemblyBody())).body.error,/超过镜头/);database.prepare('UPDATE script_jobs SET result_json=? WHERE id=?').run(voice.result_json,voices.jobs[0].id);
    assert.equal(database.prepare('SELECT COUNT(*) AS n FROM assembly_drafts').get().n,0);assert.equal(database.prepare('SELECT COUNT(*) AS n FROM runs').get().n,0);
  });
  await t.test('reordering and trimming move linked voices and subtitles with their source shots',async()=>{
    const {pathToFileURL}=require('node:url'),{realignAssemblyTimeline,assemblyClipPositions}=await import(pathToFileURL(join(root,'web/lib/assembly-timeline.ts')).href);const reordered=realignAssemblyTimeline(plan.timeline,{...plan.timeline,shots:[...plan.timeline.shots].reverse()});assert.equal(reordered.audio[0].start,4);assert.equal(reordered.audio[1].start,0);assert.equal(reordered.subtitles[0].start,4);assert.equal(reordered.subtitles[1].start,0);
    const fractional=assemblyClipPositions({version:1,shots:Array.from({length:24},(_,index)=>({file:'test-'+index,in:0,out:(index===23?37:61)/24,source_shot_number:index+1})),audio:[],subtitles:[]});assert.ok(Math.abs(fractional[23].start+fractional[23].duration-60)<1e-9);
    const shortened=realignAssemblyTimeline(plan.timeline,{...plan.timeline,shots:plan.timeline.shots.map((shot,index)=>index?shot:{...shot,out:3})});assert.equal(shortened.audio[1].start,3);assert.equal(shortened.subtitles[1].start,3);
    const body={...assemblyBody(),timeline:reordered,request_key:key()};const saved=await api('/api/assemblies','POST',body);assert.equal(saved.status,201,JSON.stringify(saved.body));assert.equal(saved.body.draft.timeline.shots[0].source_shot_number,2);
  });
  await t.test('draft saves are immutable, idempotent and keep explicit historical sources',async()=>{
    const body={...assemblyBody(),timeline:plan.timeline,request_key:key()};draft=(await api('/api/assemblies','POST',body)).body.draft;assert.ok(draft.id);assert.equal((await api('/api/assemblies','POST',body)).body.draft.id,draft.id);assert.equal((await api('/api/assemblies','POST',{...body,title:'changed'})).status,409);
    const adjusted=structuredClone(plan.timeline);adjusted.audio[0].gain_db=-4;adjusted.subtitles[0].zh='手动修改字幕';const child=(await api('/api/assemblies','POST',{...assemblyBody(),timeline:adjusted,parent_draft_id:draft.id,request_key:key()})).body.draft;assert.equal(child.parent_draft_id,draft.id);assert.equal((await api('/api/assemblies/'+draft.id)).body.draft.timeline.audio[0].gain_db,0);assert.equal(child.source.version_id,version.id);assert.equal(child.timeline.subtitles[0].zh,'手动修改字幕');assert.equal((await api('/api/assemblies?project='+other.id)).body.drafts.length,0);privateResponse(child);
  });
  await t.test('timeline edits cannot leak audio or captions past the source shot',async()=>{
    for(const altered of [(()=>{const timeline=structuredClone(plan.timeline);timeline.audio[0].start=3.8;return timeline;})(),(()=>{const timeline=structuredClone(plan.timeline);timeline.subtitles[0].end=5;return timeline;})(),(()=>{const timeline=structuredClone(plan.timeline);timeline.shots[0].out=8;return timeline;})(),(()=>{const timeline=structuredClone(plan.timeline);timeline.shots.pop();return timeline;})()])assert.equal((await api('/api/assemblies','POST',{...assemblyBody(),timeline:altered,request_key:key()})).status,400);
  });
  await t.test('concurrent create-run calls create one zero-price quote with immutable input copies',async()=>{
    const results=await Promise.all([api('/api/assemblies/'+draft.id+'/create-run','POST'),api('/api/assemblies/'+draft.id+'/create-run','POST'),api('/api/assemblies/'+draft.id+'/create-run','POST')]);assert.ok(results.every(result=>result.status===200),JSON.stringify(results));assert.equal(new Set(results.map(result=>result.body.run.id)).size,1);run=results[0].body.run;assert.equal(run.state,'awaiting_cost_approval');assert.equal(run.quote.estimated_cents,0);assert.equal(run.quote.mode,'local');assert.equal(run.assembly.id,draft.id);assert.equal(database.prepare('SELECT COUNT(*) AS n FROM runs').get().n,1);assert.equal(database.prepare('SELECT COUNT(*) AS n FROM cost_quotes').get().n,1);assert.equal((await api('/api/assemblies/'+draft.id)).body.draft.run_id,run.id);assert.equal(creates.length,initialCalls);assert.equal(speechCalls,initialSpeech);
    const manifest=JSON.parse(readFileSync(join(directory,run.id,'media','manifest.json')));assert.equal(manifest.files.length,4);assert.equal(new Set(manifest.files.map(file=>file.name)).size,4);assert.ok(readFileSync(join(directory,run.id,'assembly-source.json'),'utf8').includes(version.id));
  });
  await t.test('local rendering produces synchronized 1080p media and requires human export approval',{timeout:90000},async()=>{
    await api('/api/runs/'+run.id,'POST',{action:'approve_cost',quote_id:run.quote.id});for(let attempt=0;attempt<800;attempt++){run=(await api('/api/runs/'+run.id)).body;if(run.state==='awaiting_review'||run.state==='failed')break;await pause(100);}assert.equal(run.state,'awaiting_review',run.error+'\n'+workerLog);assert.equal(run.result.duration,8);assert.equal(run.result.clip_count,2);assert.equal(run.result.subtitle_count,2);
    assert.equal((await fetch(base+'/api/runs/'+run.id+'/movie?revision='+run.revision)).status,404);const ranged=await fetch(base+'/api/runs/'+run.id+'/preview?revision='+run.revision,{headers:{Range:'bytes=0-63'}});assert.equal(ranged.status,206);
    const preview=join(directory,run.id,'reviews',run.revision),metadata=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type,width,height','-of','json',join(preview,'preview.mp4')],{encoding:'utf8'}));assert.equal(metadata.streams.find(stream=>stream.codec_type==='video').width,1920);assert.equal(metadata.streams.find(stream=>stream.codec_type==='video').height,1080);assert.ok(metadata.streams.some(stream=>stream.codec_type==='audio'));const srt=readFileSync(join(preview,'subtitles.srt'),'utf8');assert.match(srt,/00:00:04,000/);assert.match(srt,/回家啦/);
    const rms=JSON.parse(execFileSync(join(root,'.venv/bin/python'),['-c','import json,wave,numpy as np,sys; w=wave.open(sys.argv[1]); rate=w.getframerate(); data=np.frombuffer(w.readframes(w.getnframes()),dtype="<i2").reshape(-1,w.getnchannels()); print(json.dumps([float(np.mean(data[int(a*rate):int(b*rate)].astype(float)**2)) for a,b in [(0.1,0.4),(1,2),(4.1,4.4),(5,6)]]))',join(preview,'mix.wav')],{encoding:'utf8'}));assert.ok(rms[0]>100&&rms[2]>100);assert.equal(rms[1],0);assert.equal(rms[3],0);
    await api('/api/runs/'+run.id,'POST',{action:'approve',revision:run.revision});for(let attempt=0;attempt<200;attempt++){run=(await api('/api/runs/'+run.id)).body;if(run.state==='approved'||run.state==='failed')break;await pause(50);}assert.equal(run.state,'approved',run.error);const bundle=await fetch(base+'/api/runs/'+run.id+'/download?revision='+run.revision);assert.equal(bundle.status,200);const zip=join(directory,'assembly-delivery.zip');writeFileSync(zip,Buffer.from(await bundle.arrayBuffer()));const names=execFileSync('unzip',['-Z1',zip],{encoding:'utf8'});for(const name of ['final.mp4','timeline.json','subtitles.srt','mix.wav','assembly-source.json'])assert.ok(names.includes(name));assert.equal((await api('/api/ledger?run='+run.id)).body.totals.local_cents,0);assert.equal(creates.length,initialCalls);assert.equal(speechCalls,initialSpeech);
  });
});
