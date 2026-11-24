import {checkOrigin,handle,RequestError} from "../../../lib/runs";
import {createShotBatch,listShotBatches} from "../../../lib/shot-batches";
export function GET(request:Request){return handle(async()=>Response.json({batches:listShotBatches(new URL(request.url).searchParams.get("project")||undefined)},{headers:{"Cache-Control":"no-store"}}));}
export function POST(request:Request){return handle(async()=>{checkOrigin(request);const size=Number(request.headers.get("content-length"));if(!size||size>512000)throw new RequestError("整组镜头需求不能超过 512 KB",413);const body=await request.json();if(!body||typeof body!=="object"||Array.isArray(body))throw new RequestError("镜头需求格式无效");return Response.json({batch:createShotBatch(body)},{status:201});});}

