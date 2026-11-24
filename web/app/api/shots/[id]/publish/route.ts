import {checkOrigin,handle} from "../../../../../lib/runs";
import {publishShot} from "../../../../../lib/shots";
export function POST(request:Request,context:{params:Promise<{id:string}>}){return handle(async()=>{checkOrigin(request);const result=await publishShot((await context.params).id);return Response.json(result);});}

