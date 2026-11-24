import { db,handle } from "../../../lib/runs";
export function GET(){return handle(async()=>{
 const c=db(),groups=c.prepare("SELECT state,COUNT(*) AS count FROM runs GROUP BY state").all();
 const states=Object.fromEntries(groups.map(row=>[row.state,row.count]));
 const taskSql="SELECT r.id,r.source_name,r.state,r.workflow_kind,r.revision,r.queued_at,r.project_id,r.result,p.name AS project_name FROM runs r LEFT JOIN projects p ON p.id=r.project_id";
 const parse=(row:Record<string,unknown>)=>({...row,result:row.result?JSON.parse(row.result as string):null});
 const recent=c.prepare(taskSql+" ORDER BY r.queued_at DESC,r.id DESC LIMIT 8").all().map(parse);
 const review=c.prepare(taskSql+" WHERE r.state='awaiting_review' ORDER BY r.queued_at DESC,r.id DESC LIMIT 12").all().map(parse);
 const attention=c.prepare(taskSql+" WHERE r.state IN ('failed','awaiting_cost_approval') ORDER BY r.queued_at DESC,r.id DESC LIMIT 4").all().map(parse);
 const featured=c.prepare(taskSql+" WHERE r.revision IS NOT NULL AND r.state IN ('awaiting_review','approved') ORDER BY (r.state='awaiting_review') DESC,r.queued_at DESC,r.id DESC LIMIT 1").get();
 const projects=c.prepare(`SELECT p.id,p.name,p.kind,COUNT(r.id) AS task_count,COALESCE(SUM(r.state='approved'),0) AS approved_count FROM projects p LEFT JOIN runs r ON r.project_id=p.id GROUP BY p.id ORDER BY MAX(COALESCE(r.queued_at,p.updated_at)) DESC,p.id DESC LIMIT 3`).all();
 const recent_assets=c.prepare("SELECT id,name,kind,bytes,category FROM media_assets WHERE deleted_at IS NULL ORDER BY created_at DESC,id DESC LIMIT 2").all();
 return Response.json({states,totals:{runs:groups.reduce((sum,row)=>sum+Number(row.count),0),projects:Number(c.prepare("SELECT COUNT(*) AS n FROM projects").get()!.n),assets:Number(c.prepare("SELECT COUNT(*) AS n FROM media_assets WHERE deleted_at IS NULL").get()!.n)},recent,review,attention,recent_assets,featured:featured?parse(featured):null,projects},{headers:{"Cache-Control":"no-store"}});
});}
