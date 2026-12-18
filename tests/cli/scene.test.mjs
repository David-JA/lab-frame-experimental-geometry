import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import Ajv from 'ajv';
import {create,read,input,path,run,schemas} from './helpers.mjs';

const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-10,JSON.stringify({x,y}));
const base=create();
test('lab rails survive CLI edits and reject support travel violations atomically',()=>{
  const source=create('lab-rails',input('lab-start',{preset:'lab'}));
  const c=read(source);assert.ok(c.assembly.lab_rails);
  c.assembly.lab_rails.panel_zero_z_mm=1900;
  const linked=path('bound.json');writeFileSync(linked,JSON.stringify(c));
  const support=(x_mm,z_mm)=>input('rail-change',{support:{id:'detector',x_mm,z_mm}});
  const target=path('rail-edit');
  run(['edit',linked,support(200,900),'--out',target]);
  const after=read(path('rail-edit/scene.json'));
  assert.deepEqual(after.assembly.lab_rails,c.assembly.lab_rails);
  assert.deepEqual(after.assembly.frames.find(f=>f.id==='D_support').mount.position_mm,[200,1380,900]);
  for(const [x,z] of [[-1,900],[1301,900],[200,899]]){
    run(['edit',linked,support(x,z),'--out',path('rejected-rail')],2);
    assert.equal(existsSync(path('rejected-rail')),false);
  }
});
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
  assert.equal(a.illumination.status,'lit');
  const s=run(['inspect',c,input('s',{transform:{from:'S',to:'LAB'}})]).summary.transform.matrix;
  [2,6,10].forEach((j,i)=>near(s[j],[0,1,0][i]));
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
test('default lab start, ray origin, unresolved light and deliberate disjoint edit',()=>{
  const cyl=read('examples/cli/cylinder.json');
  const offset={joints:{'xy.x':{unit:'mm',value:3}}};
  for(const [i,body] of [
    {...cyl,panel:{...cyl.panel,reference_mm:[0,1380,-1300]}},
    {...cyl,sample_shape:{kind:'box',size_mm:[1,10,10]}},{...cyl,...offset},
    {...cyl,support:undefined,sample_shape:{kind:'cylinder',size_mm:[.0001,.0001,.01]}}
  ].entries()){
    run(['create',input('case'+i,body),'--out',path('reject')],i===3?3:2);
    assert.ok(!existsSync(path('reject')));
  }
  const tiny=read(base);
  tiny.diffraction.sample_shape={kind:'cylinder',size_mm:[.0001,.0001,.01]};
  const {api_version,...snapshot}=tiny;
  const file=input('tiny',{...snapshot,api_version:undefined});
  const diag=run(['inspect',file,'examples/cli/query.json'],3).summary;
  assert.equal(diag.active.illumination.status,'unresolved');
  assert.equal(diag.active.source_normal_distance_mm,null);
  assert.equal(diag.transform.frame_from,'C');
  const only=input('geometry',{geometry_only:true});
  assert.equal(run(['inspect',file,only]).summary.active.illumination,null);
  run(['edit',file,only,'--out',path('geometry-copy')]);
  assert.deepEqual(read(path('geometry-copy/scene.json')),tiny);
  const cylinder=create('off-base','examples/cli/cylinder.json');
  assert.equal(run(['edit',cylinder,input('offset',offset),'--out',path('off')]).summary.geometry.active.illumination.status,'outside');
});
test('known positive rotation and unequal lattice scales',()=>{
  const crystal={id:'sample',cell:{a:2,b:4,c:3,alpha_deg:90,beta_deg:90,gamma_deg:90}};
  run(['edit',base,input('lattice',{crystal,diffraction:{reflection_model:'primitive'},
    joints:{'rotary.phi':{unit:'deg',value:90}}}),'--out',path('noncubic')]);
  for(const type of ['direct','reciprocal']){
    const query={transform:{from:'S',to:'LAB'},direction:{id:'sample',frame:'C',indices:[1,1,0],type}};
    const r=run(['inspect',path('noncubic/scene.json'),input(type,query)]).summary;
    near(r.transform.matrix[8],-1);near(r.transform.matrix[0],0);
    near(r.direction.vector[0],(type==='direct'?1:2)/Math.sqrt(5));
  }
});
