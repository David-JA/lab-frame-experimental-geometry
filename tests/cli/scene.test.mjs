import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import Ajv from 'ajv';
import {create,read,input,path,run,schemas} from './helpers.mjs';

const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-10,JSON.stringify({x,y}));
const base=create();
test('envelope, saved scene, hand-computed axes, nominal detector and CLI query',()=>{
  run(['--version']);run(['--help']);
  const r=run(['inspect',base,'examples/cli/query.json']).summary;
  assert.equal(r.active.normal_incidence,true);
  assert.equal(r.active.illumination.status,'lit');
  r.active.thin_axis_lab.forEach((x,i)=>near(x,[0,0,-1][i]));
  near(r.active.center_mm[1],1380);
  assert.deepEqual(r.axis.direction,[0,1,0]);
  assert.equal(r.transform.frame_from,'C');
  near(r.transform.matrix[6],1);
  const c=create('cyl','examples/cli/cylinder.json');
  const a=run(['inspect',c]).summary.active;
  near(a.beam_offset_mm,0);near(a.center_mm[1],1380);
  near(a.direct.u,52.5);near(a.direct.v,37.5);near(a.panel.center[0],-.3);near(a.panel.center[1],1379.6);
  near(a.source_normal_distance_mm,1250);assert.deepEqual(a.panel.normal,[0,0,1]);
  assert.equal(read(path('cyl/manifest.json')).nominal.distance_mm,1200);
});
test('edit orientation without moving the sample, compensator limits and legacy roundtrip',()=>{
  const edit=(id,change,src=base)=>run(['edit',src,input(id,change),'--out',path(id)]).summary;
  const rot=edit('rot',{crystal:{id:'sample',orientation_quaternion_xyzw:[0,0,Math.SQRT1_2,Math.SQRT1_2]}});
  near(rot.changes.sample_delta.sample.crystal_rotation_delta_deg,90);
  assert.deepEqual(rot.changes.device_delta.sample.translation_delta_lab_mm,[0,0,0]);
  const moved=edit('large',{sample_shape:{kind:'box',size_mm:[10,1,400]}});
  assert.ok(moved.compensation.some(s=>s.limited));assert.ok(moved.geometry.active.beam_offset_mm>1);
  const old=create('old',input('legacy',{preset:'synthetic'}));
  edit('copy',{},old);
  assert.deepEqual(read(old),read(path('copy/scene.json')));assert.ok(!read(old).diffraction);
  const support=edit('support',{support:{id:'detector',x_mm:10,z_mm:900}},old);
  assert.equal(support.geometry.active.support_lab_mm[2],900);
});
test('check requests against published schemas, preserve inputs and outputs',()=>{
  const valid=new Ajv().compile(schemas.requests.edit);
  const before=readFileSync(base,'utf8');
  for(const [i,req] of [{extra:1},{api_version:2},{joints:{oops:{unit:'mm',value:0}}},
    {joints:{'xy.x':{value:2,unit:'deg'}}},{joints:{'z_stage.z':{value:300,unit:'mm'}}},
    {joints:{'z_stage.z':{value:100,unit:'mm'}},sample_shape:{kind:'box',size_mm:[5,1,5]}}].entries()){
    const f=input('bad'+i,req);
    if(i<2)assert.ok(!valid(read(f)));
    run(['edit',base,f,'--out',path('unused')],2);
    assert.equal(existsSync(path('unused')),false);
  }
  run(['create','examples/cli/plate.json','--out',path('base')],2);
  run(['create','examples/cli/plate.json','--out',path('foo')+'/../illegal'],2);
  assert.equal(readFileSync(base,'utf8'),before);
});
