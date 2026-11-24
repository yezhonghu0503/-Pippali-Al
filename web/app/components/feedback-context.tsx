"use client";
import { useEffect, useRef, useState } from "react";
import type { FeedbackContextData } from "../../lib/delivery-types";
export function ReworkFeedback({runId,quotedFeedbackId,activeId,onLoad,onApply,onDetach,disabled=false}:{runId:string;quotedFeedbackId?:string|null;activeId:string;onLoad:(data:FeedbackContextData)=>void;onApply:(data:FeedbackContextData)=>void;onDetach:()=>void;disabled?:boolean}) {
 const [id,setId]=useState("");const [data,setData]=useState<FeedbackContextData|null>(null);const [error,setError]=useState("");const callback=useRef(onLoad);callback.current=onLoad;
 useEffect(()=>{setId(new URLSearchParams(window.location.search).get("feedback")||quotedFeedbackId||"");},[runId,quotedFeedbackId]);
 useEffect(()=>{if(!id){setData(null);return;}const controller=new AbortController();setError("");fetch("/api/feedback/"+id+"?run="+runId,{signal:controller.signal,cache:"no-store"}).then(async response=>{const value=await response.json();if(!response.ok)throw new Error(value.error);return value as FeedbackContextData;}).then(value=>{if(!controller.signal.aborted){setData(value);callback.current(value);}}).catch((err:Error)=>{if(!controller.signal.aborted)setError(err.message);});return()=>controller.abort();},[id,runId]);
 if(!id)return null;
 return <section className="panel feedback-context" aria-label="交付修改反馈"><div className="panel-head"><h2>交付修改反馈</h2><span>{data&&activeId===data.feedback.id?"已关联本次返工":"来源记录"}</span></div>
  {data&&<div className="feedback-context-body"><strong>{data.delivery.name} · 版本 {data.feedback.revision.slice(0,8)}</strong><p className="delivery-notes">{data.feedback.note}</p><p className="hint">修改意见针对上述交付版本，本次返工使用工作台当前参数。</p>
   {!data.can_rework&&<p className="hint">{data.message}</p>}<div className="version-actions">{data.can_rework&&<><button type="button" className="text-button" disabled={disabled} onClick={()=>onApply(data)}>使用反馈填写返工原因</button>{activeId&&<button type="button" className="text-button" disabled={disabled} onClick={()=>{onDetach();const query=new URL(window.location.href);query.searchParams.delete("feedback");window.history.replaceState(null,"",query.pathname+query.search+query.hash);}}>不关联本次返工</button>}</>}
   <a href={"/projects/"+data.feedback.project_id+"?delivery="+data.delivery.id+"#project-deliveries"}>查看来源交付</a></div></div>}
  {error&&<p className="error" role="alert">{error}</p>}
 </section>;
}
