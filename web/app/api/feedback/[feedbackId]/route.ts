import { handle } from "../../../../lib/runs";
import { feedbackContext } from "../../../../lib/acceptance";
export function GET(request:Request,context:{params:Promise<{feedbackId:string}>}) {return handle(async()=>Response.json(feedbackContext((await context.params).feedbackId,new URL(request.url).searchParams.get("run")||undefined),{headers:{"Cache-Control":"no-store"}}));}
