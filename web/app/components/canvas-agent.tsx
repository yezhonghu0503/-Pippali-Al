"use client";
import {useEffect,useImperativeHandle,useRef,useState,type Ref} from 'react';
import {Bot,LoaderCircle,X,Undo2,Sparkles,CircleAlert,Check,Wrench,Plug,ArrowUpRight} from 'lucide-react';
import {AppSelect} from './form-controls';
import {Button} from './ui/button';
import type {ServiceConnection} from '../../lib/connection-types';

// The board agent: a chat on the right of the canvas. The model runs on the server (/api/agent);
// board tools run here so every change lands in the live graph and stays undoable.
export type AgentToolResult=Record<string,unknown>;
export type AgentTools={
 read:()=>AgentToolResult;
 create:(args:Record<string,unknown>)=>AgentToolResult;
 update:(args:Record<string,unknown>)=>AgentToolResult;
 connect:(args:Record<string,unknown>)=>AgentToolResult;
 remove:(args:Record<string,unknown>)=>AgentToolResult;
 generate:(id:string)=>Promise<AgentToolResult>;
 describe:(id:string)=>{label:string;price:string}|null;
 focus:(id:string)=>void;
 snapshot:()=>unknown;
 restore:(snapshot:unknown)=>void;
 selection:()=>string[];
};
export type AgentHandle={send:(text:string)=>void};

type ApiMessage={role:'system'|'user'|'assistant'|'tool';content:string|null;reasoning_content?:string;tool_calls?:{id:string;type:'function';function:{name:string;arguments:string}}[];tool_call_id?:string};
type Entry={id:number;kind:'user'|'assistant'|'step'|'error';text:string;card?:string};
type Pending={id:string;label:string;price:string;resolve:(ok:boolean)=>void};

const kinds=['note','script','storyboard','image','audio','video','assembly','review'];
const specs=[
 {type:'function',function:{name:'canvas_read',description:'读取当前画板：所有卡片（编号、类型、名称、内容、生成要求、上游卡片）和连线。动手前先调用它。',parameters:{type:'object',properties:{}}}},
 {type:'function',function:{name:'card_create',description:'新建一张卡片。可以用 from 指定上游卡片，新卡会放在它右侧并自动连线。返回新卡编号。',parameters:{type:'object',properties:{kind:{type:'string',enum:kinds,description:'note 便签 / script 剧本 / storyboard 分镜 / image 图片 / audio 声音 / video 视频 / assembly 组装 / review 审阅'},label:{type:'string',description:'卡片名称，100 字以内'},content:{type:'string',description:'卡片正文。剧本卡就是剧本内容，便签就是笔记'},prompt:{type:'string',description:'留给卡片生成按钮的要求，可选'},from:{type:'string',description:'上游卡片编号，可选'}},required:['kind']}}},
 {type:'function',function:{name:'card_update',description:'修改卡片的名称、正文或生成要求。只传需要改的字段。',parameters:{type:'object',properties:{id:{type:'string'},label:{type:'string'},content:{type:'string'},prompt:{type:'string'}},required:['id']}}},
 {type:'function',function:{name:'card_connect',description:'把 from 卡片的输出连到 to 卡片的输入。类型要相容，比如便签/剧本 → 分镜，分镜 → 图片/视频。',parameters:{type:'object',properties:{from:{type:'string'},to:{type:'string'}},required:['from','to']}}},
 {type:'function',function:{name:'card_delete',description:'删除一张卡片和它的连线。',parameters:{type:'object',properties:{id:{type:'string'}},required:['id']}}},
 {type:'function',function:{name:'card_generate',description:'让卡片用它的 AI 能力生成内容（目前只有剧本卡支持）。会产生费用，系统会先请用户确认。生成依据是卡片的要求、现有正文和上游卡片。',parameters:{type:'object',properties:{id:{type:'string'}},required:['id']}}},
];
const system=`你是 Pippali 创作画板里的 Agent，帮小型 AI 工作室和个人创作者在画板上搭建创作流程（视频、游戏等）。
你通过工具直接操作画板：读画板、建卡、改卡、连线、删卡、触发卡片生成。
规则：
- 动手前先 canvas_read 看清现状；用户提到“这张”“选中的”时，指的是消息里给出的选中卡片。
- 卡片类型：note 便签、script 剧本、storyboard 分镜、image 图片、audio 声音、video 视频、assembly 组装、review 审阅。上游连到下游，内容沿连线传递。
- 写进卡片的内容用中文，具体、可直接使用；不要编造已经生成了图片或视频。
- card_generate 会花钱，只在用户要求生成、或这一步明显需要时调用；用户拒绝就不要重试。
- 目前只有剧本卡能直接生成；其他卡片先把要求写清楚，告诉用户这类生成还在接入中。
- 回复简短，说清楚做了什么、下一步建议是什么。`;

const stepLabel=(name:string,args:Record<string,unknown>,result:AgentToolResult)=>{
 if(result.error)return '没有完成：'+String(result.error);
 switch(name){
  case 'canvas_read':return '查看了画板';
  case 'card_create':return '新建了'+String(result.kind_label||'卡片')+'「'+String(args.label||result.label||'')+'」';
  case 'card_update':return '修改了「'+String(result.label||args.id)+'」';
  case 'card_connect':return '连线：'+String(result.from_label||args.from)+' → '+String(result.to_label||args.to);
  case 'card_delete':return '删除了「'+String(result.label||args.id)+'」';
  case 'card_generate':return result.skipped?'你跳过了「'+String(result.label||'')+'」的生成':'生成了「'+String(result.label||'')+'」'+(result.cents!=null?' · 约 ¥'+(Number(result.cents)/100).toFixed(2):'');
  default:return name;
 }};

const examples=['按这个便签做一条 30 秒短片，先出剧本','把选中的卡片整理成一条从剧本到视频的流程'];

export function CanvasAgent({open,models,tools,disabled,onClose,onBusy,handle}:{open:boolean;models:ServiceConnection[];tools:AgentTools;disabled:boolean;onClose:()=>void;onBusy:(busy:boolean)=>void;handle:Ref<AgentHandle>}){
 const [model,setModel]=useState(''),[entries,setEntries]=useState<Entry[]>([]),[running,setRunning]=useState(false),[pending,setPending]=useState<Pending|null>(null),[cost,setCost]=useState<number|null>(null),[runStart,setRunStart]=useState<unknown>(null);
 const history=useRef<ApiMessage[]>([]),toolsRef=useRef(tools),counter=useRef(0),list=useRef<HTMLDivElement>(null),stop=useRef(false);
 toolsRef.current=tools;
 useEffect(()=>{setModel(old=>old&&models.some(item=>item.id===old)?old:localStorage.getItem('pippali-agent-model')&&models.some(item=>item.id===localStorage.getItem('pippali-agent-model'))?localStorage.getItem('pippali-agent-model')!:models[0]?.id||'');},[models]);
 useEffect(()=>{list.current?.scrollTo({top:list.current.scrollHeight});},[entries,pending]);
 useEffect(()=>{onBusy(running);},[running,onBusy]);
 const push=(entry:Omit<Entry,'id'>)=>setEntries(old=>[...old,{...entry,id:++counter.current}]);
 function confirm(id:string){const info=toolsRef.current.describe(id);if(!info)return Promise.resolve(false);return new Promise<boolean>(resolve=>setPending({id,label:info.label,price:info.price,resolve:ok=>{setPending(null);resolve(ok);}}));}
 async function exec(name:string,args:Record<string,unknown>):Promise<AgentToolResult>{const t=toolsRef.current;
  switch(name){
   case 'canvas_read':return t.read();
   case 'card_create':return t.create(args);
   case 'card_update':return t.update(args);
   case 'card_connect':return t.connect(args);
   case 'card_delete':return t.remove(args);
   case 'card_generate':{const id=String(args.id||'');const info=t.describe(id);if(!info)return {error:'找不到这张卡片，或它还不能直接生成'};t.focus(id);if(!(await confirm(id)))return {skipped:true,label:info.label,note:'用户没有同意这次生成'};const result=await t.generate(id);if(typeof result.cents==='number')setCost(old=>(old||0)+Number(result.cents));return {...result,label:info.label};}
   default:return {error:'没有这个工具：'+name};
  }}
 async function run(text:string){
  if(running||disabled)return;
  if(!model){push({kind:'error',text:'还没有可用的文本模型。请先在「服务连接」里接入一个支持工具调用的模型。'});return;}
  localStorage.setItem('pippali-agent-model',model);
  const picked=toolsRef.current.selection();
  if(!history.current.length)history.current=[{role:'system',content:system}];
  history.current=[...history.current,{role:'user',content:text+(picked.length?'\n\n（我当前选中的卡片：'+picked.join('、')+'）':'')}];
  push({kind:'user',text});setRunning(true);stop.current=false;setRunStart(toolsRef.current.snapshot());
  try{
   for(let turn=0;turn<12&&!stop.current;turn++){
    const response=await fetch('/api/agent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({connection_id:model,messages:history.current.slice(-80),tools:specs})});
    const value=await response.json().catch(()=>({error:'服务没有返回有效内容'}));
    if(!response.ok)throw Error(value.error||'Agent 请求失败');
    if(value.cents!=null)setCost(old=>(old||0)+value.cents);
    const message=value.message as ApiMessage;history.current=[...history.current,message];
    // Show the answer only; thinking stays in the history the model gets back.
    const shown=message.content?.replace(/<think>[\s\S]*?(<\/think>|$)/g,'').trim();if(shown)push({kind:'assistant',text:shown});
    if(!message.tool_calls?.length)break;
    for(const call of message.tool_calls){let args:Record<string,unknown>={},result:AgentToolResult;
     try{args=JSON.parse(call.function.arguments||'{}');result=await exec(call.function.name,args);}catch{result={error:'工具参数不是有效的 JSON'};}
     const card=typeof result.id==='string'?result.id:typeof args.id==='string'?args.id:undefined;
     push({kind:result.error?'error':'step',text:stepLabel(call.function.name,args,result),card});
     history.current=[...history.current,{role:'tool',tool_call_id:call.id,content:JSON.stringify(result).slice(0,20000)}];
    }
    if(turn===11)push({kind:'error',text:'这次操作步骤太多，先停在这里。你可以接着说下一步。'});
   }
  }catch(failure){push({kind:'error',text:(failure as Error).message});}
  finally{setRunning(false);setPending(null);}
 }
 useImperativeHandle(handle,()=>({send:text=>void run(text)}));
 function reset(){if(running)return;history.current=[];setEntries([]);setCost(null);setRunStart(null);}
 if(!open)return null;
 return <aside className="canvas-agent" aria-label="画板 Agent">
  <header className="canvas-agent-head"><span className="canvas-agent-mark"><Bot aria-hidden="true"/></span><strong>Agent</strong>{models.length>0&&<AppSelect aria-label="Agent 使用的模型" className="canvas-agent-model" value={model} disabled={running} onChange={event=>setModel(event.target.value)}>{models.map(item=><option key={item.id} value={item.id}>{item.name+' · '+item.model}</option>)}</AppSelect>}<button type="button" className="canvas-agent-icon" aria-label="收起 Agent" onClick={onClose}><X aria-hidden="true"/></button></header>
  <div className="canvas-agent-list" ref={list} aria-live="polite">
   {!entries.length&&(models.length?<div className="canvas-agent-empty"><Sparkles aria-hidden="true"/><p>告诉我想做什么，我直接在画板上建卡、写内容、连线。</p><ul aria-label="试试这样说">{examples.map(text=><li key={text}><button type="button" disabled={disabled} onClick={()=>void run(text)}>{text}</button></li>)}</ul></div>
    :<div className="canvas-agent-setup"><span className="canvas-agent-mark"><Plug aria-hidden="true"/></span><strong>先接入一个文本模型</strong><p>Agent 要靠文本模型来理解你的要求、操作画板。在「服务连接」里添加一个 OpenAI 兼容的接口（如 DeepSeek、通义千问、GPT），点「测试」通过即可。</p><p className="canvas-agent-setup-note">模型需要支持工具调用（function calling）。接好回到这里会自动出现，不用刷新。</p><a className="canvas-agent-setup-link" href="/connections" target="_blank" rel="noreferrer">去接入文本模型<ArrowUpRight aria-hidden="true"/></a></div>)}
   {entries.map(entry=>entry.kind==='user'?<p key={entry.id} className="canvas-agent-user">{entry.text}</p>:entry.kind==='assistant'?<p key={entry.id} className="canvas-agent-reply">{entry.text}</p>:<button type="button" key={entry.id} className="canvas-agent-step" data-error={entry.kind==='error'} disabled={!entry.card} onClick={()=>entry.card&&toolsRef.current.focus(entry.card)}>{entry.kind==='error'?<CircleAlert aria-hidden="true"/>:<Wrench aria-hidden="true"/>}<span>{entry.text}</span></button>)}
   {pending&&<div className="canvas-agent-confirm" role="alertdialog" aria-label="确认生成"><p>要生成「{pending.label}」吗？</p><small>{pending.price}</small><div><Button size="sm" onClick={()=>pending.resolve(true)}><Check data-icon="inline-start"/>确认生成</Button><Button size="sm" variant="ghost" onClick={()=>pending.resolve(false)}>跳过</Button></div></div>}
   {running&&!pending&&<p className="canvas-agent-thinking"><LoaderCircle className="animate-spin" aria-hidden="true"/>正在处理…</p>}
  </div>
  <footer className="canvas-agent-foot"><span>{cost!=null?'本次对话约 ¥'+(cost/100).toFixed(2):entries.length?'模型未设单价，费用未计':''}</span>{running?<Button size="sm" variant="ghost" onClick={()=>{stop.current=true;pending?.resolve(false);}}>停止</Button>:<>{runStart!=null&&<Button size="sm" variant="ghost" onClick={()=>{toolsRef.current.restore(runStart);setRunStart(null);push({kind:'step',text:'已撤销上一次对话的画板改动'});}}><Undo2 data-icon="inline-start"/>撤销上次改动</Button>}{entries.length>0&&<Button size="sm" variant="ghost" onClick={reset}>新对话</Button>}</>}</footer>
 </aside>;
}
