export type CanvasKind='note'|'script'|'storyboard'|'image'|'audio'|'video'|'assembly'|'review';
export type CanvasReference={kind:'asset'|'script'|'storyboard'|'assembly';id:string;version_id?:string};
export type CanvasNode={id:string;kind:CanvasKind;position:{x:number;y:number};data:{label:string;note:string;reference:CanvasReference|null;prompt?:string;duration?:number;model?:string}};
export type CanvasEdge={id:string;source:string;target:string;sourceHandle:string;targetHandle:string};
export type CanvasGraph={nodes:CanvasNode[];edges:CanvasEdge[];viewport:{x:number;y:number;zoom:number}};
export type CanvasResource={reference:CanvasReference;title:string;summary:string;href:string;preview_url?:string;media_kind?:string};
type Port={id:string;label:string;types:string[]};
export const canvasModules:Record<CanvasKind,{label:string;description:string;output:string|null;inputs:Port[]}>= {
 note:{label:'创作便签',description:'记下灵感、提示词与制作要求',output:'text',inputs:[]},
 script:{label:'剧本',description:'直接写剧本，或让 AI 生成',output:'text',inputs:[{id:'context',label:'参考',types:['text']}]},
 storyboard:{label:'分镜',description:'串起故事与逐镜画面',output:'board',inputs:[{id:'text',label:'剧本',types:['text']}]},
 image:{label:'图片',description:'放入参考图、角色与构图',output:'image',inputs:[{id:'context',label:'创作依据',types:['text','board','image']}]},
 audio:{label:'声音',description:'关联旁白、对白与音乐',output:'audio',inputs:[{id:'context',label:'台词 / 分镜',types:['text','board']}]},
 video:{label:'视频镜头',description:'关联已收录的视频素材',output:'video',inputs:[{id:'context',label:'画面依据',types:['image','board']}]},
 assembly:{label:'组装成片',description:'整理画面、声音与字幕关系',output:'timeline',inputs:[{id:'video',label:'画面',types:['video']},{id:'audio',label:'声音',types:['audio']},{id:'text',label:'字幕依据',types:['text','board']}]},
 review:{label:'审阅备注',description:'收集成片与上游资源的审阅意见',output:null,inputs:[{id:'review',label:'待查看内容',types:['text','board','image','audio','video','timeline']}]},
};
export const canvasTypeLabels:Record<string,string>={text:'文字',board:'分镜',image:'图片',audio:'声音',video:'视频',timeline:'成片时间线'};
const identifier=/^[a-f0-9]{32}$/;
export const referenceKey=(ref:CanvasReference)=>ref.kind+':'+ref.id+':'+(ref.version_id||'');
export function connectionError(graph:CanvasGraph,edge:Omit<CanvasEdge,'id'>):string|null{
 const source=graph.nodes.find(node=>node.id===edge.source),target=graph.nodes.find(node=>node.id===edge.target);
 if(!source||!target||source.id===target.id)return '不能连接自身或不存在的节点';
 const output=canvasModules[source.kind].output,input=canvasModules[target.kind].inputs.find(port=>port.id===edge.targetHandle);
 if(edge.sourceHandle!=='output'||!output||!input?.types.includes(output))return '端口类型不匹配，请选择能接收此内容的输入端口';
 if(graph.edges.some(item=>item.source===edge.source&&item.target===edge.target&&item.sourceHandle===edge.sourceHandle&&item.targetHandle===edge.targetHandle))return '这条连线已经存在';
 const visited=new Set<string>(),queue=[edge.target];while(queue.length){const id=queue.pop()!;if(id===edge.source)return '连线会形成循环，请保持从上游到下游';if(visited.has(id))continue;visited.add(id);queue.push(...graph.edges.filter(item=>item.source===id).map(item=>item.target));}return null;
}
export function validateCanvasGraph(value:unknown):CanvasGraph{
 const fail=(message:string):never=>{throw Error(message);};
 if(!value||typeof value!=='object'||Array.isArray(value))return fail('画板格式无效');const raw=value as CanvasGraph;
 if(!Array.isArray(raw.nodes)||raw.nodes.length>80||!Array.isArray(raw.edges)||raw.edges.length>160)return fail('每个画板最多 80 个节点、160 条连线');
 const ids=new Set<string>();const nodes=raw.nodes.map(node=>{
  if(!node||typeof node.id!=='string'||!identifier.test(node.id)||ids.has(node.id)||!Object.hasOwn(canvasModules,node.kind))return fail('节点类型或编号无效 / 重复');ids.add(node.id);
  if(!node.position||!Number.isFinite(node.position.x)||!Number.isFinite(node.position.y)||Math.abs(node.position.x)>50000||Math.abs(node.position.y)>50000)return fail('节点位置超出画板范围');
  const data=node.data;if(!data||typeof data.label!=='string'||!data.label.trim()||data.label.length>100||/[\x00-\x1f]/.test(data.label)||typeof data.note!=='string'||data.note.length>12000)return fail('节点名称最多 100 字，内容最多 12000 字');
  if(data.prompt!=null&&(typeof data.prompt!=='string'||data.prompt.length>1000)||data.duration!=null&&(!Number.isSafeInteger(data.duration)||data.duration<5||data.duration>60)||data.model!=null&&(typeof data.model!=='string'||!identifier.test(data.model)))return fail('卡片的生成设置无效');
  let ref:CanvasReference|null=null;if(data.reference!=null){const item=data.reference;if(!item||!['asset','script','storyboard','assembly'].includes(item.kind)||typeof item.id!=='string'||!identifier.test(item.id)||item.version_id!=null&&(typeof item.version_id!=='string'||!identifier.test(item.version_id)))return fail('节点资源编号无效');
   const expected=['image','audio','video'].includes(node.kind)?'asset':node.kind;
   if(item.kind!==expected||['script','storyboard'].includes(item.kind)&&!item.version_id||!['script','storyboard'].includes(item.kind)&&item.version_id!=null)return fail('节点资源类型或保存版本不匹配');ref={kind:item.kind,id:item.id,...(item.version_id?{version_id:item.version_id}:{})};
  }
  return {id:node.id,kind:node.kind,position:{x:node.position.x,y:node.position.y},data:{label:data.label.trim(),note:data.note,reference:ref,...(data.prompt?{prompt:data.prompt}:{}),...(data.duration!=null?{duration:data.duration}:{}),...(data.model?{model:data.model}:{})}};
 });
 const graph:CanvasGraph={nodes,edges:[],viewport:{x:0,y:0,zoom:1}},edgeIds=new Set<string>();
 for(const edge of raw.edges){if(!edge||typeof edge.id!=='string'||!identifier.test(edge.id)||edgeIds.has(edge.id))return fail('连线编号无效 / 重复');edgeIds.add(edge.id);const error=connectionError(graph,edge);if(error)return fail(error);graph.edges.push({id:edge.id,source:edge.source,target:edge.target,sourceHandle:edge.sourceHandle,targetHandle:edge.targetHandle});}
 const v=raw.viewport;if(!v||![v.x,v.y,v.zoom].every(Number.isFinite)||Math.abs(v.x)>100000||Math.abs(v.y)>100000||v.zoom<0.2||v.zoom>2)return fail('画板缩放或视图位置无效');graph.viewport={x:v.x,y:v.y,zoom:v.zoom};if(JSON.stringify(graph).length>160000)return fail('画板内容过多，请拆分为多份画板');return graph;
}
export const emptyCanvas=():CanvasGraph=>({nodes:[],edges:[],viewport:{x:0,y:0,zoom:1}});
