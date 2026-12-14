import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {create,read,input,path,run} from './helpers.mjs';

const base=create(),plan=read('examples/cli/poses.json');
function scan(id,body,scene=base,cmd='scan',code=0){
  return run([cmd,scene,input(id,body),'--out',path(id)],code).summary;
}
function array(id,i=0){
  const buf=readFileSync(path(id+'/frame-'+String(i).padStart(5,'0')+'.f64'));
  return Array.from({length:buf.length/8},(_,j)=>buf.readDoubleLE(8*j));
}
const snapshot=(name,s)=>{const p=path(name+'.json');writeFileSync(p,JSON.stringify(s));return p;};
const sum=a=>a.reduce((x,y)=>x+y,0);

test('positions are relative to the input q0, including reverse readouts and repetitions',()=>{
  const s=read(base);
  s.experiment_state.joints[plan.axis]=12;
  const scene=snapshot('shift',s);
  const rev={...plan,sign:-1,poses:[{id:'a',psi_deg:19},{id:'b',psi_deg:16},{id:'c',psi_deg:19}]};
  const a=scan('reverse',rev,scene);
  assert.deepEqual(a.frames.map(f=>f.q_deg),[10,13,10]);
  const b=scan('absolute',{...rev,psi0_deg:28,poses:rev.poses.map(p=>({...p,psi_deg:p.psi_deg+11}))},scene);
  assert.deepEqual(a.frames.map(f=>f.q_deg),b.frames.map(f=>f.q_deg));
  const signal=scan('original',plan),shifted=scan('shifted',{...plan,psi0_deg:28});
  assert.equal(signal.frames[1].psi_deg+11,shifted.frames[1].psi_deg);
  assert.deepEqual(array('original',1),array('shifted',1));
  assert.ok(sum(array('original',1))>sum(array('original',0)));
  assert.ok(sum(array('original',1))>sum(array('original',2)));
});

test('failure is not an empty image, even after a complete frame',()=>{
  const poses=[{id:'zero',delta_deg:0},...plan.poses];
  const bad=scan('exhausted',{...plan,poses,hkls:[[2,0,0],[4,0,0]],budget:{maxPixels:1}},base,'scan',3);
  assert.deepEqual(bad.completed,['zero']);assert.deepEqual(bad.not_computed,['b','c']);
  assert.deepEqual(bad.diagnostics.reflections.map(h=>h.status),['unresolved','not_computed']);
  assert.ok(!existsSync(path('exhausted/manifest.json'))&&!existsSync(path('exhausted/frame-00001.f64')));
  const zero=scan('zero',{...plan,poses:poses.slice(0,1),hkls:[[2,0,0],[1,0,0]]},base,'predict');
  const [hit,forbidden]=read(path('zero/'+zero.frames[0].report)).reflections;
  assert.equal(hit.status,'zero');assert.equal(hit.center.on_panel,true);
  assert.ok(Math.abs(hit.center.u-2947.1081)<.001);assert.equal(forbidden.status,'not_enumerated');
  const missing=read(base);delete missing.diffraction.intensity_model;
  scan('missing',plan,snapshot('unset',missing),'scan',2);
  for(const [i,change] of [{sign:0},{poses:[]},{poses:[poses[0],poses[0]]},
    {poses:[poses[0],{id:'x',psi_deg:10}]},{raw_roi:{...plan.raw_roi,u0:4280}}].entries()){
    scan('invalid'+i,{...plan,...change},base,'scan',2);
    assert.ok(!existsSync(path('invalid'+i)));
  }
});
test('finite failure envelope for pixel integration and reciprocal overflow',()=>{
  const one=read('examples/cli/one.json');
  const limit=scan('tail-budget',{...one,budget:{maxPixels:1}},base,'predict',3).diagnostics.reflections[0];
  assert.ok(Math.abs(limit.tail_bound-1.2630690939663723e-11)<1e-19);
  assert.equal(limit.received_fraction_estimate,null);
  for(const maxEvaluations of [1,12]){
    const folder='limit'+maxEvaluations;
    const err=run(['predict',base,input(folder,{...one,budget:{maxEvaluations}}),'--out',path(folder)],3);
    const h=err.summary.diagnostics.reflections[0];
    assert.equal(err.error.frame_id,'b');assert.match(h.reason,/budget/);
    assert.equal(h.estimated_quadrature_error,null);assert.equal(h.received_fraction_estimate,null);
    assert.ok(!existsSync(path(folder+'/manifest.json'))&&!existsSync(path(folder+'/frame-00000.f64')));
  }
  const s=read(base);s.diffraction.intensity_model.sigma_g_invA=1e-115;
  const error=scan('overflow',{...one,hkls:[[2,0,0],[4,0,0]]},snapshot('tiny',s),'predict',3);
  assert.deepEqual(error.diagnostics.reflections.map(x=>x.status),['unresolved','not_computed']);
});
test('illumination and ROI diagnostics, axis and angle validation precede output',()=>{
  const one=read('examples/cli/one.json'),s=read(base);
  s.diffraction.sample_shape={kind:'cylinder',size_mm:[.0001,.0001,.01]};
  scan('missed',{...one,hkls:[[1,0,0]],poses:[{id:'z',delta_deg:0}]},snapshot('unresolved',s),'predict',3);
  s.experiment_state.joints['xy.x']=3;
  const empty=scan('outside',one,snapshot('unlit',s));
  assert.equal(empty.frames[0].illumination,'outside');assert.ok(array('outside').every(x=>x===0));
  scan('wrong-axis',{...plan,axis:'xy.x'},base,'scan',2);
  const bounded=read(base);
  bounded.assembly.joints.find(j=>j.id===plan.axis).limits=[0,2];
  scan('limited',plan,snapshot('bounded',bounded),'scan',2);
  assert.ok(!existsSync(path('limited')));
  scan('off-peak',{...one,raw_roi:{width:64,height:10,u0:3,v0:4}});
  const hit=read(path('off-peak/frame-00000.json')).reflections[0];
  assert.ok(hit.center.on_panel&&hit.pixel_sum===0);
});
test('private numeric exports agree with independent A1 board integrals and A3 overlap',()=>{
  const dir='docs/validation/issue3-forward/';
  const {A1,A3}=read(dir+'validation.json'),ref=read(dir+'independent-reference.json').cases.A1;
  for(const [i,a] of A1.entries()){
    const id='A1-'+i,poses=a.representatives.map((f,j)=>({id:'p'+j,psi_deg:f.psi_deg}));
    scan(id,{...plan,psi0_deg:a.snapshot.experiment_state.joints[plan.axis],poses},snapshot('f'+i,a.snapshot));
    for(const [j,f] of a.representatives.entries()){
      const e=ref.find(e=>e.kind===a.kind&&e.offset_deg===f.offset_deg);
      assert.ok(Math.abs(sum(array(id,j))-e.board_reference)<=1e-3*e.board_reference+1e-6*e.peak_scale);
    }
  }
  const {width,height,u0,v0,combined}=A3.raw;
  scan('both',{...plan,poses:[{id:'overlap',delta_deg:0}],hkls:[[2,0,0],[2,0,2]],
    raw_roi:{width,height,u0,v0}},snapshot('overlap',A3.snapshot),'predict');
  array('both').forEach((value,i)=>assert.ok(Math.abs(value-combined[i])<=1e-12*Math.max(1,value)));
});
test('predict board and scan ROI agree on each pixel',()=>{
  const body={...plan,poses:[plan.poses[1]]};
  const roi=scan('roi',body);
  const board=scan('board',{...body,raw_roi:undefined},base,'predict');
  const {width,u0,v0}=roi.grid.roi;
  const b=readFileSync(path('board/'+board.frames[0].raw));
  array('roi').forEach((value,j)=>{
    const idx=(v0+Math.floor(j/width))*4288+u0+j%width;
    assert.equal(value,b.readDoubleLE(idx*8));
  });
});
