import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {create,read,input,path,run} from './helpers.mjs';

const plate=create(),plan=read('examples/cli/poses.json'),axes=read('examples/cli/axes.json');
const scan=(folder,scene,req)=>run(['scan',scene,input(folder,req),'--out',path(folder)]).summary;
const near=(a,b,tol=1e-9)=>assert.ok(Math.abs(a-b)<tol,a+' vs '+b);

test('reference panel, cylinder and plate share the same peak; the public preset is not a blind calibration',()=>{
  const args=read('examples/cli/plate.json');
  const cyl=create('reference-cyl',input('cylinder',{...args,sample_shape:read('examples/cli/cylinder.json').sample_shape}));
  for(const [id,scene] of [['p',plate],['c',cyl]]){
    const frames=scan(id,scene,{...plan,poses:[...plan.poses,{id:'miss',delta_deg:0}]}).frames;
    assert.ok(frames[1].pixel_sum>frames[0].pixel_sum&&frames[1].pixel_sum>frames[2].pixel_sum);
    const {center}=read(path(id+'/'+frames[1].report)).reflections[0];
    near(center.u,2948.8,.05);near(center.v,2083.2,.05);
    assert.equal(frames[3].pixel_sum,0);
    near(read(path(id+'/'+frames[3].report)).reflections[0].center.u,2947.1,.05);
  }
  // A solver with just the documented lab preset can recover the reference geometry.
  const known=create('known',input('preset',{preset:'lab'}));
  const a=run(['inspect',known]).summary.active;
  assert.deepEqual(a.panel,run(['inspect',plate]).summary.active.panel);
  near(a.direct.u,2042.28);near(a.direct.v,2083.17);
  const conflicting=input('conflict',{sample_shape:args.sample_shape,joints:{'z_stage.z':{value:0,unit:'mm'}}});
  assert.equal(run(['edit',plate,conflicting,'--out',path('rejected')],2).error.path,'/joints');
});

test('moving the readout origin preserves projections; reversing the sign reverses physical motion',()=>{
  const draw=(id,options)=>run(['render',plate,input(id,{...axes,delta_deg:2.02,...options}),'--out',path(id)]).summary;
  const a=draw('plus',{}),b=draw('shift',{psi0_deg:28}),c=draw('minus',{sign:-1});
  near(b.psi_deg-a.psi_deg,11);
  for(const key of ['R_LC','R_LS','R_SC','views','axis','crystal_axes_lab'])assert.deepEqual(a[key],b[key]);
  const s=Math.sin(2.02*Math.PI/180);
  near(a.R_LS[2][0],-s);near(c.R_LS[2][0],s);
  const reverse=scan('reverse',plate,{...plan,sign:-1});
  near(reverse.frames[1].q_deg,-2.02);
  assert.equal(reverse.frames[1].pixel_sum,0);
});

test('a missing global origin prevents using public pixels',()=>{
  scan('private',plate,read('examples/cli/full-poses.json'));
  run(['export-observations',path('private/manifest.json'),'examples/cli/public.json','--out',path('exposed')]);
  const manifest=path('exposed/manifest.json'),m=read(manifest);
  delete m.grid.roi.u0;
  writeFileSync(manifest,JSON.stringify(m));
  const failure=run(['render',manifest,'examples/cli/public-view.json','--out',path('cut')],2);
  assert.match(failure.error.path,/u0/);
  assert.ok(!existsSync(path('cut')));
});

test('interrupting a real child scan never publishes partial pixels as a completed scan',async()=>{
  const poses=Array.from({length:200},(_,i)=>({id:'f'+i,delta_deg:2.02}));
  const request=input('many',{...plan,poses});
  const p=spawn(process.execPath,['build-cli/labgeo.mjs','scan',plate,request,'--out',path('interrupted')],
    {stdio:'ignore',timeout:20000});
  const finished=new Promise((resolve,reject)=>{p.once('error',reject);p.once('exit',resolve);});
  const start=Date.now(),raw=path('interrupted/frame-00000.f64');
  while(!existsSync(path('interrupted/frame-00001.f64'))&&p.exitCode===null&&Date.now()-start<15000)await wait(15);
  p.kill();
  await finished;
  assert.equal(readFileSync(raw).length,64*64*8);
  const manifest=path('interrupted/manifest.json');
  assert.ok(!existsSync(manifest));
  run(['render',manifest,'examples/cli/detector.json','--out',path('no-render')],4);
});
