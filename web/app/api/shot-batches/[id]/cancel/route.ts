import {checkOrigin,handle} from "../../../../../lib/runs";
import {cancelShotBatch} from "../../../../../lib/shot-batches";
export function POST(request:Request,context:{params:Promise<{id:string}>}){return handle(async()=>{checkOrigin(request);return Response.json({batch:cancelShotBatch((await context.params).id)});});}

