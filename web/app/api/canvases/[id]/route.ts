import {handle,checkOrigin,RequestError} from '../../../../lib/runs';
import {canvasDetail,saveCanvas,deleteCanvas} from '../../../../lib/canvases';
type Context={params:Promise<{id:string}>};
export function GET(request:Request,context:Context){return handle(async()=>Response.json(canvasDetail((await context.params).id,new URL(request.url).searchParams.get('version')),{headers:{'Cache-Control':'no-store'}}));}
export function PATCH(request:Request,context:Context){return handle(async()=>{checkOrigin(request);const length=Number(request.headers.get('content-length'));if(!length||length>600000)throw new RequestError('画板保存请求最多 600 KB',413);return Response.json(saveCanvas((await context.params).id,await request.json()));});}
export function DELETE(request:Request,context:Context){return handle(async()=>{checkOrigin(request);return Response.json(deleteCanvas((await context.params).id));});}
