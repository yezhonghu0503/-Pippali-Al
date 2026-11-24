import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';
import {fileURLToPath} from 'node:url';
const client=new Client({name:'pippali-connection-check',version:'0.1.0'});
try{
 await client.connect(new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('./server.mjs',import.meta.url))],env:Object.fromEntries(['PATH','PIPPALI_URL','PIPPALI_MCP_TOKEN','PIPPALI_IMPORT_ROOTS'].filter(key=>process.env[key]).map(key=>[key,process.env[key]])),stderr:'pipe'}));
 const tools=await client.listTools(),status=await client.callTool({name:'pippali_status',arguments:{}});if(status.isError)throw Error(status.content[0].text);
 const projects=await client.callTool({name:'pippali_list_projects',arguments:{}});if(projects.isError)throw Error(projects.content[0].text);
 console.log(JSON.stringify({connected:true,tools:tools.tools.map(tool=>tool.name),projects:JSON.parse(projects.content[0].text).projects.length,read_only:true},null,2));
}catch(error){console.error('Pippali MCP 检查失败：'+error.message);process.exitCode=1;}finally{await client.close();}
