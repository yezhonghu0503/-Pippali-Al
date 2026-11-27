import {handle,checkOrigin,RequestError} from '../../../../../lib/runs';
import {bindCanvasProduction} from '../../../../../lib/canvas-productions';
export function POST(request:Request,context:{params:Promise<{id:string}>}){return handle(async()=>{checkOrigin(request);const length=Number(request.headers.get('content-length'));if(!length||length>10000)throw new RequestError('产物关联请求最多 10 KB',413);return Response.json(bindCanvasProduction((await context.params).id,await request.json()));});}
