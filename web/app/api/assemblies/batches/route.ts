import {checkOrigin,handle,RequestError} from "../../../../lib/runs";
import {createAssemblyBatch} from "../../../../lib/assembly-batches";
export function POST(request:Request){return handle(async()=>{checkOrigin(request);const length=Number(request.headers.get("content-length"));if(!length||length>10000)throw new RequestError("批次选择不能超过 10 KB",413);const body=await request.json();if(!body||typeof body!=="object"||Array.isArray(body))throw new RequestError("批次格式无效");return Response.json(await createAssemblyBatch(body),{status:202});});}
