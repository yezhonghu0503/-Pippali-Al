import { createHash, randomUUID } from "node:crypto";
import { db, idPattern, RequestError, type Run } from "./runs";
import { deliveryFields, findDelivery, publicDelivery } from "./deliveries";
import type { AcceptanceData, DeliveryFeedback, DeliverySnapshot, FeedbackContextData, ReviewStatus } from "./delivery-types";
const uuid = () => randomUUID().replaceAll("-", "");
export function feedbackWithReworks(row: Record<string, unknown>): DeliveryFeedback {
  return { ...row, reworks: db().prepare(`SELECT q.id AS quote_id,q.status,q.revision,q.created_at,v.approved_at
    FROM cost_quotes q LEFT JOIN run_versions v ON v.run_id=q.run_id AND v.revision=q.revision
    WHERE q.feedback_id=? ORDER BY q.created_at DESC,q.id DESC`).all(row.id as string) } as DeliveryFeedback;
}
export function acceptanceData(projectId: string, deliveryId: string, before?: string | null): AcceptanceData {
  const row = findDelivery(projectId,deliveryId);
  if (before && (!/^\d{1,10}$/.test(before) || Number(before)<1)) throw new RequestError("验收记录页码无效");
  const rows = db().prepare(`SELECT id,delivery_id,project_id,version,status,note,created_at FROM delivery_reviews
    WHERE delivery_id=? ${before ? "AND version < ?" : ""} ORDER BY version DESC LIMIT 13`).all(deliveryId,...(before ? [Number(before)] : []));
  const page=rows.slice(0,12);
  const snapshot=JSON.parse(row.snapshot as string) as DeliverySnapshot;
  return { delivery:publicDelivery(row),items:snapshot.items.map(({run_id,revision,source_name,workflow_kind})=>({run_id,revision,source_name,workflow_kind})),
    reviews:page.map((review)=>({...review,feedback:db().prepare("SELECT * FROM delivery_feedback WHERE review_id=? ORDER BY run_id").all(review.id).map(feedbackWithReworks)})) as AcceptanceData["reviews"],
    next_cursor:rows.length>12 ? page.at(-1)!.version as number : null,
    successors:db().prepare(`SELECT ${deliveryFields} FROM project_deliveries WHERE project_id=? AND parent_delivery_id=? ORDER BY created_at DESC,id DESC`).all(projectId,deliveryId) as AcceptanceData["successors"] };
}
export function recordReview(projectId:string,deliveryId:string,value:unknown) {
  const body=value as {status:ReviewStatus;note:string;expected_version:number;request_key:string;items:{run_id:string;revision:string;note:string}[]};
  if(!body || !["pending","accepted","changes_requested"].includes(body.status) || typeof body.note!=="string" || body.note.length>2000 ||
    !Number.isSafeInteger(body.expected_version) || body.expected_version<0 || body.expected_version>1e9 || typeof body.request_key!=="string" || !idPattern.test(body.request_key) ||
    !Array.isArray(body.items) || body.items.length>48 || body.items.some(item=>!item || typeof item.run_id!=="string" || !idPattern.test(item.run_id) || typeof item.revision!=="string" || !idPattern.test(item.revision) || typeof item.note!=="string" || !item.note.trim() || item.note.length>400) ||
    new Set(body.items.map(item=>item.run_id)).size!==body.items.length || (body.status==="changes_requested" ? !body.items.length : body.items.length>0)) throw new RequestError("请选择验收结果；需要修改时，请为具体任务填写意见，每项最多400字");
  const note=body.note.trim();const items=body.items.map(({run_id,revision,note})=>({run_id,revision,note:note.trim()})).sort((a,b)=>a.run_id.localeCompare(b.run_id));
  const hash=createHash("sha256").update(JSON.stringify({status:body.status,note,items,expected_version:body.expected_version})).digest("hex");
  const connection=db();connection.exec("BEGIN IMMEDIATE");let committed=false;
  try {
    const row=findDelivery(projectId,deliveryId);
    if(row.state!=="ready") throw new RequestError("请先等待交付包生成完成",409);
    const existing=connection.prepare("SELECT id,request_hash FROM delivery_reviews WHERE delivery_id=? AND request_key=?").get(deliveryId,body.request_key);
    if(existing) {
      if(existing.request_hash!==hash) throw new RequestError("提交内容已变化，请刷新验收表单后重试",409);
      connection.exec("COMMIT");committed=true;return acceptanceData(projectId,deliveryId);
    }
    if(row.review_version!==body.expected_version) throw new RequestError("验收结果已更新，请刷新验收记录后重试",409);
    const snapshot=JSON.parse(row.snapshot as string) as DeliverySnapshot;
    for(const item of items) if(!snapshot.items.some(source=>source.run_id===item.run_id && source.revision===item.revision)) throw new RequestError("修改意见必须对应此交付中的任务和版本",409);
    const id=uuid(),now=Date.now(),version=body.expected_version+1;
    connection.prepare("INSERT INTO delivery_reviews (id,delivery_id,project_id,version,status,note,created_at,request_key,request_hash) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(id,deliveryId,projectId,version,body.status,note,now,body.request_key,hash);
    for(const item of items) {
      const source=snapshot.items.find(source=>source.run_id===item.run_id)!;
      connection.prepare("INSERT INTO delivery_feedback (id,review_id,delivery_id,project_id,run_id,revision,source_name,workflow_kind,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
        .run(uuid(),id,deliveryId,projectId,item.run_id,item.revision,source.source_name,source.workflow_kind,item.note,now);
    }
    connection.prepare("UPDATE project_deliveries SET review_state=?,review_version=?,review_updated_at=? WHERE id=?") .run(body.status,version,now,deliveryId);
    connection.exec("COMMIT");committed=true;return acceptanceData(projectId,deliveryId);
  } catch(error) {if(!committed) connection.exec("ROLLBACK");throw error;}
}
export function feedbackContext(id:string,runId?:string):FeedbackContextData {
  if(!idPattern.test(id)) throw new RequestError("反馈编号无效");
  const row=db().prepare("SELECT f.*,r.version AS review_version FROM delivery_feedback f JOIN delivery_reviews r ON r.id=f.review_id WHERE f.id=?").get(id);
  if(!row) throw new RequestError("找不到这条修改反馈",404);
  if(runId && row.run_id!==runId) throw new RequestError("修改反馈与当前任务不匹配",409);
  const delivery=findDelivery(row.project_id as string,row.delivery_id as string);
  const run=db().prepare("SELECT project_id FROM runs WHERE id=?").get(row.run_id);
  let message="";
  if(delivery.review_state!=="changes_requested" || delivery.review_version!==row.review_version) message="这条意见已被后续验收替代，可查看历史记录。";
  else if(!run || run.project_id!==row.project_id) message="任务已移出来源项目，请先调整任务归属再关联返工。";
  return {feedback:feedbackWithReworks(row),delivery:publicDelivery(delivery),can_rework:!message,message,
    reason:`交付反馈 ${String(row.delivery_id).slice(0,8)} / 版本 ${String(row.revision).slice(0,8)}：${row.note}`};
}
export function assertFeedback(value:unknown,run:Run) {
  if(value==null || value==="") return null;
  if(typeof value!=="string") throw new RequestError("修改反馈编号无效");
  const context=feedbackContext(value,run.id);
  if(!context.can_rework) throw new RequestError(context.message,409);
  return context.feedback;
}
