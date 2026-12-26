// Release preflight. Inspect committed blobs, including intermediate commits,
// separately from the actual Pages and CLI directories. No model required.
import {execFileSync} from 'node:child_process';
import {readdirSync,readFileSync} from 'node:fs';
import {join,basename} from 'node:path';

const [root,base]=process.argv.slice(2);
const local=/^(run|output\/playwright|artifacts|tools\/cad)\//i;
const privateFile=/\.(?:step|stp|brep|iges|igs|glb|gltf|stl|obj|gz|zip|bundle)$|^(?:geometry-(?:pilot|cad)\.html|h-?840[-.].*\.(?:bin|png|webp|jpe?g)|h840-local\.ts|cad-local\.test\.ts)$/i;
const allowed=/^(?:index\.html|[^/]+\.(?:js|mjs|css))$/i;
function checkName(file,source){
  const name=basename(file);
  if(local.test(file)||privateFile.test(name)||(!source&&!allowed.test(name)))
    throw Error('Unexpected file in public release: '+file);
}
function checkBytes(file,data){
  // Check signatures too, so renaming a raw STEP, mesh or gzip does not hide it.
  const header=data.toString('latin1',0,32);
  if(header.startsWith('\x1f\x8b')||header.startsWith('glTF')||header.startsWith('PK\x03\x04')||
    /^\s*ISO-10303-21;/.test(header)||
    /local[-]h840|h840[-]detail|H840\.local\.1|occt[-]import-js|H840[_]WEB_ASSET|cad[:]pack|data:application\/(?:gzip|octet-stream);base64,H4sI/i.test(data.toString('latin1')))
    throw Error('Private CAD content in '+file);
}

if(root==='--source'){
  const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trimEnd();
  const head=git('rev-parse','HEAD');
  let commits=[head];
  if(base){
    const start=git('rev-parse','--verify','--end-of-options',base+'^{commit}');
    git('merge-base','--is-ancestor',start,head);
    commits=git('rev-list','--reverse',start+'..'+head).split('\n').filter(Boolean);
    if(!commits.length)commits=[head];
  }
  const seen=new Set();
  for(const commit of commits){
    const tree=git('ls-tree','-r','-z',commit);
    const files=new Map();
    for(const row of tree.split('\0')){
      if(!row)continue;
      const tab=row.indexOf('\t'),file=row.slice(tab+1);
      const [mode,,id]=row.slice(0,tab).split(' ');
      if(!/^100(644|755)$/.test(mode))throw Error('Unexpected link: '+file);
      checkName(file,true);
      if(!seen.has(id))files.set(id,file);
    }
    if(!files.size)continue;
    const bytes=execFileSync('git',['cat-file','--batch'],{
      input:[...files.keys()].join('\n')+'\n',maxBuffer:64*1024*1024
    });
    let pos=0;
    for(const [id,file] of files){
      const end=bytes.indexOf(10,pos);
      const [oid,type,n]=bytes.toString('ascii',pos,end).split(' ');
      if(oid!==id||type!=='blob'||!Number.isInteger(+n))throw Error('Missing blob '+file);
      checkBytes(commit.slice(0,10)+':'+file,bytes.subarray(end+1,end+1+Number(n)));
      seen.add(id);pos=end+2+Number(n);
    }
  }
  console.log('Checked public source through '+head+': '+commits.length+' trees, '+seen.size+' blobs');
}else{
  if(!root||base)throw Error('Expected an output directory or --source [base]');
  for(const file of readdirSync(root,{recursive:true,withFileTypes:true})){
    if(file.isDirectory())continue;
    const path=join(file.parentPath,file.name);
    if(!file.isFile())throw Error('Unexpected link: '+path);
    checkName(file.name,false);
    checkBytes(path,readFileSync(path));
  }
  console.log('Checked public output: '+root);
}
