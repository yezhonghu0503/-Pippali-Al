import {handle,checkOrigin} from '../../../../../lib/runs';
import {restoreCanvas} from '../../../../../lib/canvases';
type Context={params:Promise<{id:string}>};
export function POST(request:Request,context:Context){return handle(async()=>{checkOrigin(request);return Response.json(restoreCanvas((await context.params).id));});}
