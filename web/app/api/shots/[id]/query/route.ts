import {checkOrigin,handle,RequestError} from "../../../../../lib/runs";
import {queryShot} from "../../../../../lib/shots";
export function POST(request:Request,context:{params:Promise<{id:string}>}){return handle(async()=>{checkOrigin(request);const length=Number(request.headers.get("content-length"));if(length>1000)throw new RequestError("任务编号请求过长",413);const body=length?await request.json():{};return Response.json({shot:queryShot((await context.params).id,body?.remote_id)});});}

