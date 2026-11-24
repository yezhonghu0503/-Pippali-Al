import {handle,RequestError} from "../../../../../lib/runs";
import {shotDetail,shotPath} from "../../../../../lib/shots";
import {fileResponse} from "../../../../../lib/file-response";
export function GET(request:Request,context:{params:Promise<{id:string}>}){return handle(async()=>{const job=shotDetail((await context.params).id);if(job.state!=="ready"||!job.result)throw new RequestError("镜头尚未生成完成",404);const query=new URL(request.url).searchParams;const original=query.get("original")==="1";return fileResponse(request,shotPath(job.id,!original),"video/mp4",query.get("download")==="1"?"attachment; filename*=UTF-8''"+encodeURIComponent((original?"原始-":"")+job.result.file_name).replace(/['()*]/g,char=>"%"+char.charCodeAt(0).toString(16).toUpperCase()):undefined);});}

