import {McpServer} from '@modelcontextprotocol/server';
import {serveStdio,StdioServerTransport} from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import {createHash} from 'node:crypto';
import {readImportFile} from './files.mjs';
const id=z.string().regex(/^[a-f0-9]{32}$/),project=id.optional();
const shared={project_id:project,category:z.string().min(1).max(40).optional(),tags:z.array(z.string().min(1).max(30)).max(12).optional(),source_note:z.string().max(500).optional(),request_key:id.optional().describe('重试时复用同一编号；省略时根据导入内容生成稳定编号。')};
function config(){const token=process.env.PIPPALI_MCP_TOKEN,url=new URL(process.env.PIPPALI_URL||'http://localhost:3000');if(!token||token.length<32)throw Error('请先运行 node mcp/setup.mjs 初始化 MCP 连接。');if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||!['http:','https:'].includes(url.protocol)||url.protocol==='http:'&&!['localhost','127.0.0.1','[::1]','host.docker.internal'].includes(url.hostname))throw Error('PIPPALI_URL 须为本机 HTTP 或远程 HTTPS 服务根地址。');return {url,token};}
async function request(body){const {url,token}=config();let response;try{response=await fetch(new URL('/api/integrations/mcp',url),{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});}catch{throw Error('无法连接 Pippali，请检查本地网页服务是否运行；重试导入可复用相同请求编号。');}const value=await response.json().catch(()=>null);if(!response.ok)throw Error(value?.error||'Pippali 接入请求失败：'+response.status);return value;}
export function createServer(){const server=new McpServer({name:'pippali-assets',version:'0.1.0'},{instructions:'将用户授权的剧本或资源导入 Pippali AI 素材库。先列出项目并确认目标；仅导入用户指定内容。导入不会生成模型任务、批准报价或公开发布。文件路径只可在配置的允许目录内。'});
  const tool=(name,description,schema,readOnlyHint,handler)=>server.registerTool(name,{description,inputSchema:z.strictObject(schema),annotations:{readOnlyHint,destructiveHint:false,idempotentHint:true,openWorldHint:false}},async args=>{try{const result=await handler(args);return {content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result};}catch(error){return {isError:true,content:[{type:'text',text:error.message}]};}});
  tool('pippali_status','检查 Pippali 本地接入状态。',{},true,()=>request({action:'status'}));
  tool('pippali_list_projects','列出可关联的项目；剧本须使用 video 或 mixed 项目。',{},true,()=>request({action:'list_projects'}));
  tool('pippali_list_assets','搜索素材库，支持文档、图片、音频和视频；返回游标用于继续翻页。',{project_id:project,kind:z.enum(['video','audio','image','document']).optional(),search:z.string().max(120).optional(),before:z.string().regex(/^\d{1,16}:[a-f0-9]{32}$/).optional()},true,args=>request({action:'list_assets',...args}));
  tool('pippali_get_import','按导入编号查看入库结果及剧本编辑入口。',{id},true,args=>request({action:'get_import',...args}));
  const write=async body=>{if(!body.request_key)body.request_key=createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0,32);return request(body);};
  tool('pippali_import_script','导入 AI 已写好的剧本：收录为 Markdown 素材并保存为项目剧本，后续可编辑和拆分镜；不调用模型、不产生生成费用。',{...shared,project_id:id,title:z.string().min(1).max(120),content:z.string().min(1).max(80000),duration_seconds:z.number().int().min(5).max(60).describe('计划成片时长，供后续分镜使用。')},false,args=>write({action:'import_script',...args}));
  tool('pippali_import_asset','导入用户指定资源文件到素材库。file_path 和 content_base64 二选一；支持 MP4/PNG/JPEG/WAV/MP3/M4A/MD/TXT/JSON，每个媒体最多32MB、文档1MB。',{...shared,file_path:z.string().min(1).max(4096).optional(),name:z.string().min(1).max(160).optional(),content_base64:z.string().min(1).max(44739244).optional()},false,async({file_path,content_base64,name,...args})=>{if(Boolean(file_path)===Boolean(content_base64))throw Error('file_path 和 content_base64 请只提供一个。');if(file_path){const input=await readImportFile(file_path);name=name||input.name;content_base64=input.buffer.toString('base64');}if(!name)throw Error('Base64 导入须提供带扩展名的文件名。');return write({action:'import_asset',...args,name,content_base64});});
  return server;
}
config();
serveStdio(createServer,{transport:new StdioServerTransport(process.stdin,process.stdout,{maxBufferSize:64*1024*1024}),onerror:()=>console.error('Pippali MCP 协议连接异常。')});
