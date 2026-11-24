import {open,realpath} from 'node:fs/promises';
import {resolve,relative,isAbsolute,delimiter,basename,sep} from 'node:path';
export async function readImportFile(filePath,roots=process.env.PIPPALI_IMPORT_ROOTS||''){
  if(!roots)throw Error('未设置文件导入目录。请设置 PIPPALI_IMPORT_ROOTS，或直接传入文本 / Base64 内容。');
  const file=await realpath(resolve(filePath)),allowed=await Promise.all(roots.split(delimiter).filter(Boolean).map(root=>realpath(resolve(root))));
  if(!allowed.some(root=>{const path=relative(root,file);return path!==''&&!path.startsWith('..'+sep)&&path!=='..'&&!isAbsolute(path)&&!path.startsWith('../')&&!path.startsWith('..\\');}))throw Error('文件不在允许的导入目录中。');
  const handle=await open(file,'r');try{const info=await handle.stat();if(!info.isFile()||info.size<1||info.size>32*1024*1024)throw Error('请选择 32 MB 以内的普通文件。');
    // Bind the open descriptor back to the authorized real path; do not follow a changed symlink.
    const current=await realpath(filePath),currentInfo=await import('node:fs/promises').then(fs=>fs.stat(current));if(current!==file||currentInfo.dev!==info.dev||currentInfo.ino!==info.ino)throw Error('文件已变化，请重试。');
    const buffer=Buffer.alloc(info.size+1);let size=0;while(size<buffer.length){const read=await handle.read(buffer,size,buffer.length-size,null);if(!read.bytesRead)break;size+=read.bytesRead;}if(size!==info.size)throw Error('文件大小已变化，请重试。');return {name:basename(file),buffer:buffer.subarray(0,size)};
  }finally{await handle.close();}
}
