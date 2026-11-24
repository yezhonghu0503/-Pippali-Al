import type { Asset } from "./asset-types";
import type { VersionResult } from "./versions";
export type StudioTask={id:string;source_name:string;state:string;workflow_kind:string;revision:string|null;queued_at:number;project_id:string|null;project_name:string|null;result:VersionResult|null};
export type StudioAsset=Pick<Asset,"id"|"name"|"kind"|"bytes"|"category">;
export type StudioOverview={states:Record<string,number>;totals:{runs:number;projects:number;assets:number};recent:StudioTask[];review:StudioTask[];attention?:StudioTask[];recent_assets?:StudioAsset[];featured:StudioTask|null;projects:{id:string;name:string;kind:string;task_count:number;approved_count:number}[]};
