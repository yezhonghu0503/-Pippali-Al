import {handle,checkOrigin,RequestError} from '../../../../../lib/runs';
import {beginCanvasProduction,listCanvasProductions} from '../../../../../lib/canvas-productions';
type Context={params:Promise<{id:string}>};
export function GET(_request:Request,context:Context){return handle(async()=>Response.json({productions:listCanvasProductions((await context.params).id)},{headers:{'Cache-Control':'no-store'}}));}
export function POST(request:Request,context:Context){return handle(async()=>{checkOrigin(request);const length=Number(request.headers.get('content-length'));if(!length||length>10000)throw new RequestError('制作入口请求最多 10 KB',413);return Response.json({production:beginCanvasProduction((await context.params).id,await request.json())},{status:201});});}
