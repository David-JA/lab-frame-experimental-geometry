// Serial, cold processes. Run after building the CLI. Never reuse an output root.
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {platform} from 'node:os';
const root=process.argv[2];
mkdirSync(root);
function call(...args){
  const now=performance.now();
  const p=spawnSync(process.execPath,['build-cli/labgeo.mjs',...args],{encoding:'utf8',timeout:120000});
  if(p.status!==0)throw Error(p.stdout+p.stderr);
  return {elapsed_ms:performance.now()-now,...JSON.parse(p.stdout)};
}
const base=join(root,'base');
call('create','examples/cli/plate.json','--out',base);
const plan=JSON.parse(readFileSync('examples/cli/poses.json'));
const result={platform:platform(),node:process.version,startup_ms:call('--version').elapsed_ms,measurements:[]};
for(const n of [1,10,100,0]){
  const poses=Array.from({length:n||1},(_,i)=>({...plan.poses[1],id:'p'+i}));
  const name=n?'roi-'+n:'board',file=join(root,name+'.json');
  writeFileSync(file,JSON.stringify({...plan,poses,raw_roi:n?plan.raw_roi:undefined}));
  const {elapsed_ms,build,summary}=call('scan',join(base,'scene.json'),file,'--out',join(root,name));
  result.measurements.push({name,build,elapsed_ms,...summary.metrics,frames:summary.frame_count});
}
console.log(JSON.stringify(result));
