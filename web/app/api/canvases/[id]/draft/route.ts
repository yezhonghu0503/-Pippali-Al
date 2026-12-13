import {handle,checkOrigin,RequestError} from '../../../../../lib/runs';
import {saveCanvasDraft} from '../../../../../lib/canvases';
type Context={params:Promise<{id:string}>};
export function PUT(request:Request,context:Context){return handle(async()=>{checkOrigin(request);const length=Number(request.headers.get('content-length'));if(!length||length>600000)throw new RequestError('画板草稿最多 600 KB',413);return Response.json(saveCanvasDraft((await context.params).id,await request.json()));});}
