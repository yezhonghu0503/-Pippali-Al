import {db,idPattern,RequestError} from './runs';
import {referenceKey,type CanvasGraph,type CanvasReference} from './canvas-graph';
export type CanvasProductionAction='storyboard'|'voice'|'shot';
export function productionId(value:unknown){if(typeof value!=='string'||!idPattern.test(value))throw new RequestError('画板制作入口编号无效');return value;}
export function productionHashPart(value:unknown){return value==null?{}:{canvas_production_id:productionId(value)};}
export function productionRow(value:unknown){const row=db().prepare('SELECT * FROM canvas_productions WHERE id=?').get(productionId(value));if(!row)throw new RequestError('找不到画板制作记录，请从画板重新进入',404);return row;}
export function currentProductionSource(row:Record<string,unknown>){
 const canvas=db().prepare('SELECT c.project_id,v.graph FROM canvases c JOIN canvas_versions v ON v.id=c.current_version_id WHERE c.id=?').get(row.canvas_id as string);
 if(!canvas||canvas.project_id!==row.project_id)throw new RequestError('画板项目已变化，请重新进入制作',409);
 const graph=JSON.parse(canvas.graph as string) as CanvasGraph,node=graph.nodes.find(node=>node.id===row.node_id),snapshot=JSON.parse(row.source_snapshot as string) as {reference:CanvasReference};
 if(!node?.data.reference||referenceKey(node.data.reference)!==referenceKey(snapshot.reference))throw new RequestError('画板来源节点已删除或已切换版本；原制作记录保留，请从当前节点重新进入',409);
 return snapshot.reference;
}
// Called inside the existing quote transaction; it never creates or approves a generation request.
export function linkCanvasProduction(value:unknown,projectId:string,kind:string,source:CanvasReference|null,jobId:string){
 if(value==null)return;const row=productionRow(value);
 if(row.project_id!==projectId||row.action!==kind||!source||referenceKey(JSON.parse(row.source_snapshot as string).reference)!==referenceKey(source))throw new RequestError('项目或来源版本与画板制作入口不匹配，请返回画板重新进入',409);
 currentProductionSource(row);const connection=db();if(!connection.isTransaction)throw Error('Canvas job links require an active transaction');
 const old=connection.prepare('SELECT production_id FROM canvas_production_jobs WHERE job_id=?').get(jobId);if(old&&old.production_id!==row.id)throw new RequestError('此制作记录已属于另一画板入口',409);
 if(!old&&Number(connection.prepare('SELECT COUNT(*) AS n FROM canvas_production_jobs WHERE production_id=?').get(row.id as string)!.n)>=100)throw new RequestError('此入口已记录 100 次制作，请返回画板重新进入',409);
 connection.prepare('INSERT OR IGNORE INTO canvas_production_jobs (production_id,job_id) VALUES (?,?)').run(row.id as string,jobId);
}
