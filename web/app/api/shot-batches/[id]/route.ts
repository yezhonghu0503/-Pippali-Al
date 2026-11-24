import {handle} from "../../../../lib/runs";
import {shotBatchDetail} from "../../../../lib/shot-batches";
export function GET(_request:Request,context:{params:Promise<{id:string}>}){return handle(async()=>Response.json({batch:shotBatchDetail((await context.params).id)},{headers:{"Cache-Control":"no-store"}}));}

