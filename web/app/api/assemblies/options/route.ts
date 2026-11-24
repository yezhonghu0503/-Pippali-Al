import {handle} from "../../../../lib/runs";
import {assemblyOptions} from "../../../../lib/assemblies";
export function GET(request:Request){return handle(async()=>{const query=new URL(request.url).searchParams;return Response.json(assemblyOptions(query.get("project")||"",query.get("board")||"",query.get("version")||"",query.get("draft")||undefined),{headers:{"Cache-Control":"no-store"}});});}

