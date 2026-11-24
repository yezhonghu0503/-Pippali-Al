import { checkOrigin, handle } from "../../../../../../../lib/runs";
import { requireProject } from "../../../../../../../lib/projects";
import { acceptanceData, recordReview } from "../../../../../../../lib/acceptance";
type Context={params:Promise<{id:string;deliveryId:string}>};
export function GET(request:Request,context:Context) {return handle(async()=>{const {id,deliveryId}=await context.params;requireProject(id);return Response.json(acceptanceData(id,deliveryId,new URL(request.url).searchParams.get("before")),{headers:{"Cache-Control":"no-store"}});});}
export function POST(request:Request,context:Context) {return handle(async()=>{checkOrigin(request);const {id,deliveryId}=await context.params;requireProject(id);return Response.json(recordReview(id,deliveryId,await request.json()));});}
