import {expect,it} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync,truncateSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {scan} from '../src/cli/scan';
import {openFrames} from '../src/cli/frames';
import {lab_height_config} from '../src/example';

it('stops on missing completion, swapped frames, bad ROI, missing ID, traversal or short files',()=>{
  mkdirSync('artifacts',{recursive:true});
  const out=join(mkdtempSync('artifacts/check-'),'scan'),file=join(out,'manifest.json');
  expect(()=>openFrames(file)).toThrow();
  const c=lab_height_config();
  c.diffraction!.intensity_model={kind:'gaussian_3d',sigma_g_invA:.0004};
  scan('scan',c,JSON.parse(readFileSync('examples/cli/poses.json','utf8')),out);
  expect(openFrames(file).frames).toHaveLength(3);
  const m=JSON.parse(readFileSync(file,'utf8'));
  for(const bad of [{frames:[m.frames[1],m.frames[0],m.frames[2]]},{frames:m.frames.slice(1)},
    {grid:{...m.grid,roi:{...m.grid.roi,u0:undefined}}},{grid:{...m.grid,roi:{...m.grid.roi,v0:0}}},
    {files:[{path:'../outside',bytes:4}]},{frames:[{...m.frames[0],id:''},...m.frames.slice(1)]}]){
    writeFileSync(file,JSON.stringify({...m,...bad}));
    expect(()=>openFrames(file)).toThrow();
  }
  writeFileSync(file,JSON.stringify(m));
  truncateSync(join(out,m.frames[0].raw),7);
  expect(()=>openFrames(file)).toThrow(/truncated/);
});
