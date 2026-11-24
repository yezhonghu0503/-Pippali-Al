import { checkOrigin,db,handle,RequestError } from "../../../lib/runs";
import { batchSummary,createBatch,publicBatch } from "../../../lib/batches";
import { createVideoBatch } from "../../../lib/video-batches";
import { requireProject } from "../../../lib/projects";
export function GET(request:Request){return handle(async()=>{
 const query=new URL(request.url).searchParams,project=query.get("project"),cursor=query.get("before");
 if(project&&project!=="none")requireProject(project);
 if(cursor&&!/^\d{1,16}:[0-9a-f]{32}$/.test(cursor))throw new RequestError("批次页码无效");
 const clauses=["1=1"],args:(string|number)[]=[];
 if(project==="none")clauses.push("project_id IS NULL");else if(project){clauses.push("project_id=?");args.push(project);}
 if(cursor){const [time,id]=cursor.split(":");clauses.push("(created_at < ? OR (created_at = ? AND id < ?))");args.push(Number(time),Number(time),id);}
 const rows=db().prepare(`SELECT * FROM batches WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC,id DESC LIMIT 25`).all(...args),page=rows.slice(0,24),last=page.at(-1);
 return Response.json({batches:page.map(row=>({...publicBatch(row),summary:batchSummary(row.id as string)})),next_cursor:rows.length>24&&last?last.created_at+":"+last.id:null},{headers:{"Cache-Control":"no-store"}});
});}
export function POST(request:Request){return handle(async()=>{
 checkOrigin(request);const length=Number(request.headers.get("content-length"));if(!length||length>134*1024*1024)throw new RequestError("每批输入素材最多128 MB",413);
 let form:FormData;try{form=await request.formData();}catch{throw new RequestError("上传格式无效，请重新选择视频");}
 return Response.json(await (form.get("kind")==="video"?createVideoBatch(form):createBatch(form)),{status:202});
});}
