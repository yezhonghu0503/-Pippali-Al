import { checkOrigin,handle,RequestError } from "../../../../lib/runs";
import { batchDetail,cancelItems,confirmRound,retryExport,retryFailed } from "../../../../lib/batches";
type Context={params:Promise<{id:string}>};
export function GET(_request:Request,context:Context){return handle(async()=>Response.json(batchDetail((await context.params).id),{headers:{"Cache-Control":"no-store"}}));}
export function POST(request:Request,context:Context){return handle(async()=>{
 checkOrigin(request);const {id}=await context.params;const body=await request.json();if(!body||typeof body!=="object"||Array.isArray(body))throw new RequestError("批次操作无效");
 let result:object;
 if(body.action==="approve_round")result=confirmRound(id,body.round_id);
 else if(body.action==="cancel")result=cancelItems(id,body.run_ids);
 else if(body.action==="retry_failed")result=retryFailed(id,body);
 else if(body.action==="retry_export")result=retryExport(id,body.run_id);
 else throw new RequestError("批次操作无效");
 return Response.json({...result,detail:batchDetail(id)});
});}
