import {handle} from '../../../../lib/runs';
import {canvasProductionDetail} from '../../../../lib/canvas-productions';
export function GET(_request:Request,context:{params:Promise<{id:string}>}){return handle(async()=>Response.json({production:canvasProductionDetail((await context.params).id)},{headers:{'Cache-Control':'no-store'}}));}
