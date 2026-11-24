import Workbench from "./frames/workbench";
import StudioHome from "./components/studio-home";
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
 const query=await searchParams;
 return query.run||query.asset||query.project||query.mode==="frames"?<Workbench/>:<StudioHome/>;
}
