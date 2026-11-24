import {checkOrigin,handle,RequestError} from "../../../lib/runs";
import {createShot,listShots} from "../../../lib/shots";
export function GET(request:Request){return handle(async()=>{const query=new URL(request.url).searchParams;return Response.json({shots:listShots(query.get("project")||undefined,query.get("board")||undefined,query.get("version")||undefined)},{headers:{"Cache-Control":"no-store"}});});}
export function POST(request:Request){return handle(async()=>{checkOrigin(request);const length=Number(request.headers.get("content-length"));if(!length||length>40000)throw new RequestError("镜头需求不能超过 40 KB",413);const body=await request.json();if(!body||typeof body!=="object"||Array.isArray(body))throw new RequestError("镜头需求格式无效");return Response.json({shot:createShot(body)},{status:201});});}

