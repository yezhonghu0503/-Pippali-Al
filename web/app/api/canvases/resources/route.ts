import {handle} from '../../../../lib/runs';
import {canvasResources} from '../../../../lib/canvases';
export function GET(request:Request){return handle(async()=>Response.json(canvasResources(new URL(request.url).searchParams),{headers:{'Cache-Control':'no-store'}}));}
