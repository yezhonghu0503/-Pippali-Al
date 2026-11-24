import {checkOrigin,handle,RequestError} from "../../../lib/runs";
import {saveAssembly,listAssemblies} from "../../../lib/assemblies";
export function GET(request:Request){return handle(async()=>Response.json({drafts:listAssemblies(new URL(request.url).searchParams.get("project")||undefined,new URL(request.url).searchParams.get("standalone")==="1")},{headers:{"Cache-Control":"no-store"}}));}
export function POST(request:Request){return handle(async()=>{checkOrigin(request);const length=Number(request.headers.get("content-length"));if(!length||length>600000)throw new RequestError("组装草稿不能超过 600 KB",413);const body=await request.json();if(!body||typeof body!=="object"||Array.isArray(body))throw new RequestError("草稿格式无效");return Response.json({draft:saveAssembly(body)},{status:201});});}

