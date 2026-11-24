import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';
const root=fileURLToPath(new URL('../../',import.meta.url)),key=()=>randomUUID().replaceAll('-',''),pause=ms=>new Promise(done=>setTimeout(done,ms));
test('MCP protocol, external script workflow and atomic resource imports',{timeout:120000},async t=>{
 const directory=mkdtempSync(join(tmpdir(),'pippali-mcp-')),inbox=join(directory,'inbox'),outside=join(directory,'outside');mkdirSync(inbox);mkdirSync(outside);
 const token='test-mcp-token-'+key(),probe=createServer();await new Promise(done=>probe.listen(0,'127.0.0.1',done));const port=probe.address().port;await new Promise(done=>probe.close(done));const base='http://127.0.0.1:'+port;
 const web=spawn(process.execPath,[join(root,'web/node_modules/next/dist/bin/next'),'start','--hostname','127.0.0.1','--port',String(port)],{cwd:join(root,'web'),env:{...process.env,PIPPALI_DATA_DIR:directory,PIPPALI_MCP_TOKEN:token},stdio:['ignore','pipe','pipe']});let logs='';web.stdout.on('data',chunk=>logs+=chunk);web.stderr.on('data',chunk=>logs+=chunk);let database,client;
 async function stop(child){if(child.exitCode===null){const closed=once(child,'exit');child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),3000);await closed;clearTimeout(timer);}}
 t.after(async()=>{await client?.close();await stop(web);database?.close();rmSync(directory,{recursive:true,force:true});});
 const api=async(path,method='GET',body)=>{const response=await fetch(base+path,{method,headers:{Origin:base,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,body:await response.json()};};
 for(let attempt=0;;attempt++){try{if((await api('/api/projects')).status===200)break;}catch{}if(attempt>150||web.exitCode!==null)throw Error(logs);await pause(50);}
 database=new DatabaseSync(join(directory,'runs.sqlite'));database.exec('PRAGMA busy_timeout=5000');
 const project=(await api('/api/projects','POST',{name:'MCP 验收',kind:'video',description:''})).body,other=(await api('/api/projects','POST',{name:'游戏项目',kind:'game_frames',description:''})).body;
 const transport=new StdioClientTransport({command:process.execPath,args:[join(root,'mcp/server.mjs')],cwd:root,env:{...process.env,PIPPALI_URL:base,PIPPALI_MCP_TOKEN:token,PIPPALI_IMPORT_ROOTS:inbox},stderr:'pipe',maxBufferSize:64*1024*1024});let stderr='';transport.stderr?.on('data',chunk=>stderr+=chunk);
 client=new Client({name:'pippali-tests',version:'1.0.0'});await client.connect(transport);
 const call=async(name,args={})=>{const value=await client.callTool({name,arguments:args});return {...value,value:JSON.parse(value.content[0].text.startsWith('{')?value.content[0].text:'null')};};
 const bridge=async(body,authorization='Bearer '+token,origin)=>{const response=await fetch(base+'/api/integrations/mcp',{method:'POST',headers:{'Content-Type':'application/json',Authorization:authorization,...(origin?{Origin:origin}:{})},body:JSON.stringify(body)});return {status:response.status,body:await response.json()};};
 const counts=()=>Object.fromEntries(['media_assets','script_jobs','script_versions','external_imports','project_assets','runs','cost_quotes'].map(table=>[table,database.prepare('SELECT COUNT(*) AS n FROM '+table).get().n]));
 let imported;
 await t.test('official SDK discovers all six tools and rejects unauthenticated or cross-site bridge access',async()=>{
  const list=await client.listTools();assert.equal(list.tools.length,6);assert.equal(list.tools.find(tool=>tool.name==='pippali_import_script').annotations.idempotentHint,true);assert.equal((await call('pippali_status')).value.name,'Pippali AI');assert.equal((await call('pippali_list_projects')).value.projects.length,2);
  for(const authorization of ['', 'Bearer wrong','Bearer '+'é'.repeat(token.length)])assert.equal((await bridge({action:'status'},authorization)).status,401);
  assert.equal((await bridge({action:'status'},undefined,'https://untrusted.example')).status,403);assert.equal((await bridge({action:'generate_video'})).status,400);
 });
 await t.test('script import creates a document, project script and immutable saved version without any generation quote',async()=>{
  const args={project_id:project.id,title:'星星回家',content:'# 星星回家\n\n## 门口\n小狗走进亮着灯的家。\n旁白：回家真好。',duration_seconds:8,source_note:'用户在 AI 对话中写好的剧本',tags:['AI 剧本']};
  const result=await call('pippali_import_script',args);assert.ok(!result.isError,JSON.stringify(result));imported=result.value;assert.equal(imported.asset.kind,'document');assert.equal(imported.project_id,project.id);assert.equal((await call('pippali_import_script',args)).value.id,imported.id);assert.equal((await call('pippali_get_import',{id:imported.id})).value.script_id,imported.script_id);
  const detail=(await api('/api/scripts/'+imported.script_id)).body;assert.equal(detail.script.origin,'external');assert.equal(detail.script.state,'ready');assert.equal(detail.script.approved_at,null);assert.equal(detail.versions[0].content,args.content);assert.equal((await api('/api/ledger?project='+project.id)).body.totals.quote_count,0);
  assert.equal((await call('pippali_list_assets',{project_id:project.id,kind:'document'})).value.assets.length,1);assert.equal((await call('pippali_list_assets',{project_id:other.id})).value.assets.length,0);assert.match(await(await fetch(base+'/api/assets/'+imported.asset_id+'/file')).text(),/回家真好/);assert.equal(counts().runs,0);assert.equal(counts().cost_quotes,0);
 });
 await t.test('editing imported scripts keeps original asset and version, and links remain visible from asset detail',async()=>{
  const detail=(await api('/api/scripts/'+imported.script_id)).body;const saved=await api('/api/scripts/'+imported.script_id,'PATCH',{title:'修订剧本',content:'手动修订后的剧本正文',base_version_id:detail.script.current_version_id,request_key:key()});assert.equal(saved.status,200,JSON.stringify(saved));assert.equal(saved.body.versions.length,2);assert.ok(saved.body.versions.some(version=>version.id===imported.version_id));assert.match(await(await fetch(base+'/api/assets/'+imported.asset_id+'/file')).text(),/回家真好/);const asset=(await api('/api/assets/'+imported.asset_id)).body;assert.equal(asset.imports[0].script_id,imported.script_id);assert.equal((await api('/api/assets/'+imported.asset_id,'DELETE')).status,409);
 });
 await t.test('allowed files and inline media deduplicate while preserving existing metadata',async()=>{
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1kAAAAASUVORK5CYII=','base64'),file=join(inbox,'scene.png');writeFileSync(file,png);
  const result=await call('pippali_import_asset',{file_path:file,project_id:project.id,category:'分镜图'});assert.ok(!result.isError,JSON.stringify(result));const duplicate=await call('pippali_import_asset',{name:'another.png',content_base64:png.toString('base64'),category:'其他分类'});assert.equal(duplicate.value.asset_id,result.value.asset_id);assert.equal(duplicate.value.asset.category,'分镜图');assert.equal((await call('pippali_import_asset',{file_path:file,project_id:project.id,category:'分镜图'})).value.id,result.value.id);
  for(const [name,buffer]of [['line.wav',Buffer.from('RIFF1234WAVEtest')],['shot.mp4',Buffer.from('0000ftypmp42fixture')],['notes.json',Buffer.from('{"scene":1}')]])assert.ok(!(await call('pippali_import_asset',{name,content_base64:buffer.toString('base64'),project_id:project.id})).isError,name);
 });
 await t.test('path traversal, symlink escapes, malformed documents and invalid project scripts do not write data',async()=>{
  const before=counts(),privateFile=join(outside,'secret.txt');writeFileSync(privateFile,'private');symlinkSync(privateFile,join(inbox,'escape.txt'));
  for(const args of [{file_path:privateFile},{file_path:join(inbox,'../outside/secret.txt')},{file_path:join(inbox,'escape.txt')},{name:'../escape.md',content_base64:Buffer.from('text').toString('base64')},{name:'broken.json',content_base64:Buffer.from('{').toString('base64')},{name:'binary.txt',content_base64:Buffer.from([0xff,0xfe]).toString('base64')},{name:'bad.md',content_base64:'a==='},{file_path:privateFile,content_base64:'YQ=='}])assert.equal((await call('pippali_import_asset',args)).isError,true,JSON.stringify(args));
  assert.equal((await call('pippali_import_script',{project_id:other.id,title:'wrong',content:'text',duration_seconds:8})).isError,true);assert.equal((await bridge({action:'import_script',project_id:project.id,title:'empty',content:' ',duration_seconds:8,request_key:key()})).status,400);assert.deepEqual(counts(),before);
 });
 await t.test('concurrent imports are idempotent and request-key conflicts cannot silently replace prior content',async()=>{
  const args={project_id:project.id,title:'并发导入',content:'并发时只保存一份剧本',duration_seconds:10,request_key:key()};const responses=await Promise.all([call('pippali_import_script',args),call('pippali_import_script',args)]);assert.equal(responses[0].value.id,responses[1].value.id);assert.equal((await call('pippali_import_script',{...args,content:'不同内容'})).isError,true);
 });
 await t.test('late database failure rolls back scripts, assets, project links and staged files',async()=>{
  const before=counts(),files=readdirSync(join(directory,'assets')).sort();database.exec("CREATE TRIGGER fail_import BEFORE INSERT ON external_imports WHEN NEW.name='回滚测试.md' BEGIN SELECT RAISE(ABORT,'test rollback'); END");try{assert.equal((await call('pippali_import_script',{project_id:project.id,title:'回滚测试',content:'唯一的回滚正文',duration_seconds:9})).isError,true);assert.deepEqual(counts(),before);assert.deepEqual(readdirSync(join(directory,'assets')).sort(),files);assert.equal(readdirSync(directory).filter(name=>name.startsWith('.external-import-')).length,0);}finally{database.exec('DROP TRIGGER fail_import');}
 });
 await t.test('larger stdio messages work, text limits are enforced and paginated asset reads remain complete',async()=>{
  const content=Buffer.alloc(1024*1024,'x');const result=await call('pippali_import_asset',{name:'large.txt',content_base64:content.toString('base64')});assert.ok(!result.isError,JSON.stringify(result));assert.equal((await call('pippali_import_asset',{name:'too-large.txt',content_base64:Buffer.alloc(1024*1024+1,'x').toString('base64')})).isError,true);
  for(let i=0;i<26;i++)await call('pippali_import_asset',{name:'page-'+i+'.txt',content_base64:Buffer.from('pagination '+i).toString('base64')});const first=(await call('pippali_list_assets',{search:'page-'})).value;assert.equal(first.assets.length,24);const second=(await call('pippali_list_assets',{search:'page-',before:first.next_cursor})).value;assert.equal(second.assets.length,2);assert.equal(new Set([...first.assets,...second.assets].map(asset=>asset.id)).size,26);assert.equal(counts().runs,0);assert.equal(counts().cost_quotes,0);assert.ok(!stderr.includes(token));
 });
 if(process.env.PIPPALI_PLAYWRIGHT_MODULE)await t.test('browser opens imported assets, script versions and storyboard continuation without quotes',async()=>{
  const {chromium}=await import(process.env.PIPPALI_PLAYWRIGHT_MODULE);const output=process.env.PIPPALI_QA_OUTPUT;mkdirSync(output,{recursive:true});const browser=await chromium.launch({executablePath:process.env.PIPPALI_CHROME_PATH,headless:true,args:['--disable-background-networking','--disable-gpu']});try{
   const page=await browser.newPage({viewport:{width:1440,height:1050}}),errors=[];page.on('pageerror',error=>errors.push(error.message));await page.goto(base+imported.asset_url);await page.getByRole('link',{name:'编辑导入剧本 / 拆分镜',exact:true}).waitFor();assert.equal(await page.locator('.asset-preview audio').count(),0);await page.screenshot({path:join(output,'asset-desktop.png'),fullPage:true});
   await page.getByRole('link',{name:'编辑导入剧本 / 拆分镜',exact:true}).click();await page.getByRole('region',{name:'剧本编辑',exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('#script-content')?.value.includes('回家真好'));assert.equal(await page.getByRole('region',{name:'剧本生成报价',exact:true}).count(),0);assert.equal(await page.getByLabel('剧本标题',{exact:true}).inputValue(),'星星回家');await page.screenshot({path:join(output,'script-desktop.png'),fullPage:true});
   const download=await fetch(base+'/api/scripts/'+imported.script_id+'/download?version='+imported.version_id);assert.equal(download.status,200);assert.match(await download.text(),/回家真好/);await page.getByRole('link',{name:'拆解此版本',exact:true}).click();await page.getByRole('heading',{name:'AI 分镜',exact:true}).waitFor();assert.equal(new URL(page.url()).searchParams.get('version'),imported.version_id);assert.equal(counts().cost_quotes,0);await page.screenshot({path:join(output,'storyboard-continuation.png'),fullPage:true});
   for(const width of [390,320]){await page.setViewportSize({width,height:950});await page.goto(base+imported.asset_url);await page.getByRole('link',{name:'编辑导入剧本 / 拆分镜',exact:true}).waitFor();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'asset overflow '+width);await page.screenshot({path:join(output,'asset-'+width+'.png')});await page.getByRole('link',{name:'编辑导入剧本 / 拆分镜',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#script-content')?.value.includes('回家真好'));assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'script overflow '+width);await page.screenshot({path:join(output,'script-'+width+'.png')});}
   assert.deepEqual(errors,[]);writeFileSync(join(output,'browser-result.json'),JSON.stringify({passed:true,isolated:true,checks:['document-asset-kind','provenance-link','no-audio-player-for-text','exact-imported-version','script-download','no-fake-generation-quote','storyboard-continuation','responsive-390-320','no-browser-errors']},null,2));
  }finally{await browser.close();}
 });

});
