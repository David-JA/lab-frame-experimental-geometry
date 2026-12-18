import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,copyFileSync,mkdirSync,writeFileSync,readdirSync,truncateSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import {resolve} from 'node:path';
import {create,read,input,path,run} from './helpers.mjs';

const base=create();
const query=read('examples/cli/axes.json');
const near=(v,x)=>assert.ok(Math.abs(v-x)<1e-9);
test('projection, evidence labels, sign, diagram and explicit unknowns',()=>{
  run(['edit',base,'examples/cli/tilted.json','--out',path('tilt')]);
  const r=run(['render',path('tilt/scene.json'),'examples/cli/axes.json','--out',path('view')]).summary;
  near(r.corresponding_CS_acute_deg[0],Math.acos((1+13*Math.cos(Math.PI/10))/14)*180/Math.PI);
  near(r.views.face.right[0],-1);
  const svg=readFileSync(path('view/axes.svg'),'utf8');
  assert.match(svg,/切边方位未知/);assert.match(svg,/ψ₀ = 17°/);
  for(const k of ['L','C','S'])for(const axis of 'xyz')assert.ok(svg.includes(k+axis));
  const noSign=input('geometry',{...query,sign:undefined,psi0_deg:undefined});
  run(['render',base,noSign,'--out',path('legacy')]);
  assert.match(readFileSync(path('legacy/axes.svg'),'utf8'),/外部转向未知/);
  run(['render',base,input('oblique',{...query,face_from_lab:[.001,0,-1]}),'--out',path('short')]);
  const short=readFileSync(path('short/axes.svg'),'utf8');
  for(const label of ['Lz 近垂直·入','束 近垂直·入','Sy 近垂直·出','Cy 近垂直·出'])assert.ok(short.includes(label),label);
  run(['render',base,input('zero',{...query,face_from_lab:[0,0,0]}),'--out',path('zero')],2);
  run(['render',base,input('bad',{...query,sign:undefined,delta_deg:1}),'--out',path('bad')],2);
  const cy=create('cyl','examples/cli/cylinder.json');
  const c=run(['render',cy,'examples/cli/cylinder-view.json','--out',path('cview')]).summary;
  near(c.q_deg,-12);near(c.psi_deg,29);near(c.R_LS[2][0],Math.sin(Math.PI/15));
  assert.match(readFileSync(path('cview/axes.svg'),'utf8'),/周向零位未知/);
});
test('PNG pixels are derived from integrated raw data, no implicit rescan',()=>{
  const dest=path('pred');
  run(['predict',base,'examples/cli/one.json','--out',dest]);
  const src=path('pred/manifest.json');
  run(['render',src,'examples/cli/detector.json','--out',path('map')]);
  const raw=readFileSync(path('pred/frame-00000.f64')),png=readFileSync(path('map/detector.png'));
  const rows=inflateSync(png.subarray(41,41+png.readUInt32BE(33)));
  let lit=0;
  for(let v=0;v<64;v++)for(let u=0;u<64;u++){
    const value=rows[65*v+1+u];
    if(value)lit++;
    assert.equal(value,Math.min(255,Math.round(255*(raw.readDoubleLE(8*(v*64+u))/200))));
  }
  assert.ok(lit>1);
  run(['export-observations',src,'examples/cli/public.json','--out',path('reject')],2);
  truncateSync(path('pred/frame-00000.f64'),64);
  run(['render',src,'examples/cli/detector.json','--out',path('truncated')],2);
});
test('public observations are a new allowlisted record, candidate works without author files',()=>{
  const name='private-seed-12345',s=read(base);
  s.assembly.description=name;
  const secret=path(name+'.json');
  writeFileSync(secret,JSON.stringify(s));
  run(['scan',secret,'examples/cli/full-poses.json','--out',path('private')]);
  const dir=path('public');
  mkdirSync(dir);
  const answer=run(['export-observations',path('private/manifest.json'),'examples/cli/public.json','--out',path('public/observations')]);
  const m=read(path('public/observations/manifest.json'));
  assert.equal(m.frames.length,3);assert.equal(m.grid.roi.u0,2760);assert.equal(m.grid.roi.height,320);
  assert.deepEqual(Object.keys(m).sort(),['api_version','command','files','frame_count','frames','grid','psi0_deg','status']);
  assert.equal(readdirSync(path('public/observations')).length,4);
  assert.doesNotMatch(JSON.stringify([m,answer]),/private|crystal|sample|pixel_sum|hkls|snapshot|report/);
  for(const f of m.frames)assert.deepEqual(readFileSync(path('public/observations/'+f.raw)),readFileSync(path('private/'+f.raw)));
  copyFileSync('build-cli/labgeo.mjs',path('public/labgeo.mjs'));
  copyFileSync('examples/cli/nominal.json',path('public/candidate.json'));
  writeFileSync(path('public/test.json'),JSON.stringify({
    api_version:1,axis:'rotary.phi',sign:1,psi0_deg:m.psi0_deg,source:'simulated',
    poses:m.frames.map(({id,psi_deg})=>({id,psi_deg})),raw_roi:m.grid.roi
  }));
  function isolated(args,code){
    const p=spawnSync(process.execPath,['--permission','--allow-fs-read='+resolve(dir),'--allow-fs-write='+resolve(dir),'labgeo.mjs',...args],
      {cwd:dir,encoding:'utf8',env:{SystemRoot:process.env.SystemRoot},timeout:60000});
    assert.equal(p.status,code,p.stderr+p.stdout.slice(0,280));
    return JSON.parse(p.stdout);
  }
  const denied=isolated(['inspect',resolve(secret)],4);
  assert.match(denied.error.message,/restricted|denied/i);
  const view=read('examples/cli/public-view.json');
  copyFileSync('examples/cli/public-view.json',path('public/view.json'));
  const png=isolated(['render','observations/manifest.json','view.json','--out','map'],0);
  assert.deepEqual(png.summary.grid,m.grid);
  assert.equal(png.summary.scale,'1 raw px per image px');
  run(['render',path('private/manifest.json'),input('known',{...view,frame_id:'private-b'}),'--out',path('reference')]);
  assert.deepEqual(readFileSync(path('public/map/detector.png')),readFileSync(path('reference/detector.png')));
  run(['export-observations',path('public/observations/manifest.json'),'examples/cli/public.json','--out',path('retry')],2);
  isolated(['create','candidate.json','--out','candidate'],0);
  const own=isolated(['scan','candidate/scene.json','test.json','--out','result'],0);
  assert.equal(own.summary.frame_count,3);
  assert.notEqual(own.summary.frames[1].pixel_sum,read(path('private/manifest.json')).frames[1].pixel_sum);
  run(['scan',base,'examples/cli/poses.json','--out',path('subset')]);
  run(['export-observations',path('subset/manifest.json'),'examples/cli/public.json','--out',path('invalid')],2);
});
