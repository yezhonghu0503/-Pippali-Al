"use client";
import { AppSelect } from "@/app/components/form-controls";
import { useEffect, useRef, useState } from "react";
import type { AcceptanceData, ProjectDelivery, ReviewStatus } from "../../lib/delivery-types";
export const reviewLabels:Record<ReviewStatus,string>={pending:"待验收",accepted:"已通过",changes_requested:"需要修改"};
const quoteLabels:Record<string,string>={pending:"待费用确认",approved:"已确认运行",completed:"已生成",failed:"处理失败",superseded:"报价已作废",cancelled:"已取消"};
async function api<T>(url:string,init?:RequestInit):Promise<T>{const response=await fetch(url,{...init,cache:"no-store"});const data=await response.json();if(!response.ok)throw new Error(data.error||"验收操作失败");return data;}
export function DeliveryAcceptance({delivery,path,onUpdated,onRevise}:{delivery:ProjectDelivery;path:string;onUpdated:(value:ProjectDelivery)=>void;onRevise:(value:ProjectDelivery)=>void}) {
 const [open,setOpen]=useState(false);const [data,setData]=useState<AcceptanceData|null>(null);const [status,setStatus]=useState<ReviewStatus>(delivery.review_state);
 const [note,setNote]=useState("");const [comments,setComments]=useState<Record<string,string>>({});const [busy,setBusy]=useState(false);const [loading,setLoading]=useState(false);const [error,setError]=useState("");const [message,setMessage]=useState("");const [reload,setReload]=useState(0);
 const onUpdatedRef=useRef(onUpdated);onUpdatedRef.current=onUpdated;
 const submission=useRef<{key:string;signature:string;content:string;savedVersion?:number}|null>(null);
 function load(value:AcceptanceData){setData(value);setStatus(value.delivery.review_state);const latest=value.reviews.find(review=>review.version===value.delivery.review_version);setNote(latest?.note||"");setComments(Object.fromEntries((latest?.feedback||[]).map(item=>[item.run_id,item.note])));onUpdatedRef.current(value.delivery);}
 useEffect(()=>{if(!open)return;const controller=new AbortController();setLoading(true);setError("");api<AcceptanceData>(path+"/acceptance",{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)load(value);}).catch((err:Error)=>{if(!controller.signal.aborted)setError(err.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[open,path,reload]);
 async function submit(){if(!data)return;setBusy(true);setError("");setMessage("");try{
  const items=status==="changes_requested"?data.items.filter(item=>(comments[item.run_id]||"").trim()).map(item=>({run_id:item.run_id,revision:item.revision,note:comments[item.run_id].trim()})).sort((a,b)=>a.run_id.localeCompare(b.run_id)):[];
  const content=JSON.stringify({status,note:note.trim(),items});if(submission.current?.content===content&&submission.current.savedVersion===data.delivery.review_version){setMessage("这次验收结果已保存。");return;}
  const values={status,note:note.trim(),items,expected_version:data.delivery.review_version};const signature=JSON.stringify(values);
  if(!submission.current||submission.current.signature!==signature)submission.current={signature,content,key:crypto.randomUUID().replaceAll("-","")};
  const next=await api<AcceptanceData>(path+"/acceptance",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...values,request_key:submission.current.key})});submission.current.savedVersion=next.delivery.review_version;load(next);setMessage("验收结果和修改反馈已保存。");
 }catch(err){setError((err as Error).message);}finally{setBusy(false);}}
 async function more(){if(!data?.next_cursor)return;setLoading(true);setError("");try{const next=await api<AcceptanceData>(path+"/acceptance?before="+data.next_cursor);setData(old=>old?{...old,reviews:[...old.reviews,...next.reviews],next_cursor:next.next_cursor}:next);}catch(err){setError((err as Error).message);}finally{setLoading(false);}}
 return <details className="delivery-acceptance" open={open} onToggle={e=>setOpen(e.currentTarget.open)}><summary>验收与修改反馈 · {reviewLabels[delivery.review_state]}</summary>
  {data&&<div><fieldset disabled={busy||loading} className="acceptance-form"><label>验收结果<AppSelect aria-label={"交付验收结果 "+delivery.id} value={status} onChange={e=>{setStatus(e.target.value as ReviewStatus);setMessage("");}}><option value="pending">待验收</option><option value="accepted">已通过</option><option value="changes_requested">需要修改</option></AppSelect></label>
   <label>验收说明<textarea aria-label={"验收说明 "+delivery.id} maxLength={2000} rows={2} value={note} onChange={e=>setNote(e.target.value)} /></label>
   {status==="changes_requested"&&<><p className="hint">为至少一个需要修改的任务填写意见，反馈将关联此交付中的版本。</p>{data.items.map(item=><label className="acceptance-comment" key={item.run_id}>{item.source_name}<small>交付版本 {item.revision.slice(0,8)}</small><textarea aria-label={"修改意见 "+item.run_id} maxLength={400} rows={2} value={comments[item.run_id]||""} onChange={e=>setComments(old=>({...old,[item.run_id]:e.target.value}))} placeholder="说明要修改的内容，最多400字" /></label>)}</>}
   <div className="version-actions"><button className="text-button" type="button" disabled={busy||(status==="changes_requested"&&!Object.values(comments).some(value=>value.trim()))} onClick={submit}>保存验收结果</button><button className="text-button" type="button" disabled={busy} onClick={()=>{submission.current=null;setReload(value=>value+1);setMessage("");}}>刷新验收记录</button></div>
  </fieldset>
  {message&&<p role="status">{message}</p>}
  <div className="acceptance-history"><h4>验收历史</h4>{!data.reviews.length&&<p>尚未记录验收结果。</p>}{data.reviews.map(review=><article key={review.id}>
   <strong>{reviewLabels[review.status]}</strong><p>{new Date(review.created_at).toLocaleString("zh-CN")} · 第 {review.version} 次记录</p><p className="delivery-notes">{review.note||"未填写补充说明"}</p>
   {review.feedback.map(feedback=><div className="acceptance-feedback" key={feedback.id}><strong>{feedback.source_name} · {feedback.revision.slice(0,8)}</strong><p className="delivery-notes">{feedback.note}</p>
    {review.version===data.delivery.review_version&&data.delivery.review_state==="changes_requested"&&<a href={(feedback.workflow_kind==="video"?"/video":"/")+"?run="+feedback.run_id+"&feedback="+feedback.id}>带入返工工作台</a>}
    {feedback.reworks.length>0&&<ul className="feedback-reworks">{feedback.reworks.map(work=><li key={work.quote_id}>{new Date(work.created_at).toLocaleString("zh-CN")} · {quoteLabels[work.status]||work.status}{work.revision&&<> · <a href={(feedback.workflow_kind==="video"?"/video":"/")+"?run="+feedback.run_id+"&version="+work.revision}>返工版本 {work.revision.slice(0,8)} · {work.approved_at?"已审核":"待审核"}</a></>}</li>)}</ul>}
   </div>)}
  </article>)}{data.next_cursor&&<button className="text-button" type="button" disabled={loading} onClick={more}>加载更多验收历史</button>}</div>
  {data.delivery.review_state==="changes_requested"&&<button type="button" className="text-button" disabled={busy} onClick={()=>onRevise(data.delivery)}>基于此交付准备修订版</button>}
  {data.successors.length>0&&<div className="delivery-successors"><h4>后续交付</h4>{data.successors.map(item=><a key={item.id} href={"/projects/"+item.project_id+"?delivery="+item.id+"#project-deliveries"}>{item.name} · {item.state==="ready"?reviewLabels[item.review_state]:"打包中或失败"}</a>)}</div>}
 </div>}{loading&&<p role="status">正在载入验收记录…</p>}{error&&<p className="error" role="alert">{error}</p>}</details>;
}
