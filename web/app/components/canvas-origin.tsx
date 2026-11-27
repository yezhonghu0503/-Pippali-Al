"use client";
import {useEffect,useState} from 'react';
import {ArrowLeft,Waypoints} from 'lucide-react';
import type {canvasProductionDetail} from '../../lib/canvas-productions';
import type {CanvasProductionAction} from '../../lib/canvas-production-links';
import {scriptApi} from './script-workbench';
import {Alert,AlertTitle,AlertDescription} from './ui/alert';
import {Button} from './ui/button';
type Production=ReturnType<typeof canvasProductionDetail>;
export function canvasOriginPayload(){const id=typeof window==='undefined'?null:new URLSearchParams(window.location.search).get('canvas_production');return id?{canvas_production_id:id}:{};}
export function canvasWorkbenchAddress(path:string){const id=canvasOriginPayload().canvas_production_id;if(!id)return path;const url=new URL(path,window.location.origin);url.searchParams.set('canvas_production',id);return url.pathname+url.search;}
export function CanvasOriginNotice({action,jobIds=[]}:{action:CanvasProductionAction;jobIds?:string[]}){
 const [production,setProduction]=useState<Production|null>(null),[error,setError]=useState('');const ids=jobIds.join(',');
 useEffect(()=>{const id=canvasOriginPayload().canvas_production_id;if(!id)return;const controller=new AbortController();scriptApi<{production:Production}>('/api/canvas-productions/'+encodeURIComponent(id),{signal:controller.signal}).then(value=>{if(controller.signal.aborted)return;if(value.production.action!==action)throw Error('此画板入口属于另一种制作，请返回画板重新进入。');setProduction(value.production);setError('');}).catch((failure:Error)=>{if(!controller.signal.aborted)setError(failure.message);});return()=>controller.abort();},[action,ids]);
 if(error)return <Alert variant="destructive" className="script-feedback"><Waypoints aria-hidden="true"/><AlertTitle>画板来源需要重新确认</AlertTitle><AlertDescription>{error}</AlertDescription><Button asChild variant="outline"><a href="/canvas">回到创作画板</a></Button></Alert>;
 if(!production)return null;const unrelated=jobIds.some(id=>!production.jobs.some(job=>job.id===id));
 return <Alert className="canvas-origin-notice"><Waypoints aria-hidden="true"/><AlertTitle>从画板继续 · {production.label}</AlertTitle><AlertDescription><p>来源：{production.source.title} · 已锁定保存版本</p><p>{!production.source_current?'画板的来源节点已变化，原制作仍保留；请回画板重新选择来源。':unrelated?'当前查看的记录不属于这次画板入口。返回画板时，只展示本入口创建的制作。':'保存分镜版本，或将配音 / 视频收录到素材库后，回画板选择具体产物。费用仍需在本页确认。'}</p></AlertDescription><Button asChild variant="outline"><a href={production.return_href}><ArrowLeft data-icon="inline-start"/>返回画板查看产物</a></Button></Alert>;
}
