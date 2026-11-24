import { Badge } from "./ui/badge";
export const statusLabels:Record<string,string>={awaiting_cost_approval:"待确认报价",queued:"排队中",running:"制作中",waiting_remote:"等待远端",awaiting_review:"待审核",approved:"已交付",failed:"处理失败",cancelled:"已取消"};
export function StudioStatus({state}:{state:string}){return <Badge variant={state==="approved"?"success":state==="failed"?"destructive":state==="awaiting_review"?"pending":"secondary"}>{statusLabels[state]||state}</Badge>;}
