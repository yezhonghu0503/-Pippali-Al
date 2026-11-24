import {checkOrigin,handle,RequestError} from "../../../../lib/runs";
import {planAssembly} from "../../../../lib/assemblies";
export function POST(request:Request){return handle(async()=>{checkOrigin(request);const length=Number(request.headers.get("content-length"));if(!length||length>100000)throw new RequestError("组装选择不能超过 100 KB",413);const body=await request.json();if(!body||typeof body!=="object"||Array.isArray(body))throw new RequestError("组装选择格式无效");return Response.json({plan:planAssembly(body)});});}

