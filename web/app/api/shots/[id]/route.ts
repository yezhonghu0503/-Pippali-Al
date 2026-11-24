import {handle} from "../../../../lib/runs";
import {shotDetail} from "../../../../lib/shots";
export function GET(_request:Request,context:{params:Promise<{id:string}>}){return handle(async()=>Response.json({shot:shotDetail((await context.params).id)},{headers:{"Cache-Control":"no-store"}}));}

