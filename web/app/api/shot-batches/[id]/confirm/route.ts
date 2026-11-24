import {checkOrigin,handle} from "../../../../../lib/runs";
import {confirmShotBatch} from "../../../../../lib/shot-batches";
export function POST(request:Request,context:{params:Promise<{id:string}>}){return handle(async()=>{checkOrigin(request);return Response.json({batch:confirmShotBatch((await context.params).id)});});}

