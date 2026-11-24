import {handle} from "../../../../lib/runs";
import {assemblyDetail} from "../../../../lib/assemblies";
export function GET(_request:Request,context:{params:Promise<{id:string}>}){return handle(async()=>Response.json({draft:assemblyDetail((await context.params).id)},{headers:{"Cache-Control":"no-store"}}));}

