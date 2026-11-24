import { handle } from "../../../../../lib/runs";
import { batchRounds,findBatch } from "../../../../../lib/batches";
export function GET(request:Request,context:{params:Promise<{id:string}>}){return handle(async()=>{const {id}=await context.params;findBatch(id);return Response.json(batchRounds(id,new URL(request.url).searchParams.get("before")),{headers:{"Cache-Control":"no-store"}});});}
