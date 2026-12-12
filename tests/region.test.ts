import { expect,it } from 'vitest';
import { diffraction_demo_config,lab_height_config } from '../src/example';
import { load_scene } from '../src/core/scene';
import { DiffractionModel } from '../src/diffraction/model';
import { localRectangle,rawWindow } from '../src/diffraction/local';
import { integrateRegion,visibleRegion,referenceArea,cellArea,type Region } from '../src/diffraction/region';

function lab(kind:'gaussian_3d'|'uniform_sphere_3d'='gaussian_3d',sigma=.02){
  const c=lab_height_config(),p=c.diffraction!,model=new DiffractionModel();
  p.intensity_model={kind,sigma_g_invA:sigma};p.spot_diameter_invA=.1;
  return {scene:load_scene(c),p,model};
}
const centered=(zoom:number)=>({x:2947.61/4288-.5/zoom,y:2083.67/4288-.5/zoom,zoom});
const grouped:Region={stride:2,rectangle:{u0:2928,v0:2064,width:48,height:48}};
const lock:Region={stride:1,rectangle:localRectangle(2947.1,2083.17)};
const at=(zoom:number)=>visibleRegion([4288,4288],centered(zoom),false) as Region;

it('aligns the viewport to whole cells, limits output memory and never groups explicit raw',()=>{
  expect(visibleRegion([4288,4288],centered(3),false)).toBeUndefined();
  expect(visibleRegion([4288,4288],centered(8),true)).toBe('limited');
  expect(visibleRegion([24000,400],centered(4),false)).toBe('limited');
  for(const raw of [false,true]){
    expect(visibleRegion([1024,512],centered(3),raw)).toMatchObject({stride:1});
    expect(visibleRegion([256,128],{x:0,y:0,zoom:1},raw)).toBeUndefined();
  }
  expect(referenceArea([4288,4288])).toBe(64);
  expect(referenceArea([1024,512])).toBe(2);
  expect(cellArea([101,105],100,104,2)).toBe(1);
  for(const zoom of [4,8,12,20]){
    const {stride,rectangle:r}=at(zoom),v=centered(zoom);
    expect(stride).toBe(zoom<=8?2:1);
    for(const [start,length,pos] of [[r.u0,r.width,v.x],[r.v0,r.height,v.y]]){
      expect(start%stride).toBe(0);expect(length%stride).toBe(0);
      expect(start).toBeLessThanOrEqual(pos*4288);
      expect(start+length).toBeGreaterThanOrEqual((pos+1/zoom)*4288);
    }
  }
});

it('resolves the LAB (200) at each zoom within one independent budget, matching the prior raw lock',()=>{
  const {model,scene,p}=lab();
  for(const region of [at(4),at(8),at(12),at(20),lock]){
    const r=integrateRegion(model,scene,p,region);
    expect(r.status,r.reason).toBe('resolved');
    expect(r.allocated).toBeLessThanOrEqual(200000);expect(r.evaluations).toBeLessThanOrEqual(2000000);
    expect(r.completed).toBe(r.allocated);expect(r.sum).toBeGreaterThan(0);
    expect(r.pixels.reduce((s,v)=>s+v,0)).toBeCloseTo(r.sum!,9);
    expect(r.reflections.some(i=>i.hkl.join()==='2,0,0')).toBe(true);
    if(region===lock){
      const old=model.compute(scene,p,{rawROI:lock.rectangle,pixelStride:1,adaptiveBinning:false,gaussianQuadrature:'plane'});
      const raw=rawWindow(old.images!.map(i=>i.tile),old.panel.pixels,lock.rectangle);
      expect(r.pixels.every((v,i)=>v===raw.data[i])).toBe(true);
      expect(r.mask!.every((v,i)=>v===raw.mask[i])).toBe(true);
    }
  }
},15000);

for(const kind of ['gaussian_3d','uniform_sphere_3d'] as const){
  it('agrees cell by cell with direct raw rings on the tilted LAB detector, including the sphere edge: '+kind,()=>{
    const {model,scene,p}=lab(kind);
    const region=kind==='gaussian_3d'?grouped:{...grouped,rectangle:{...grouped.rectangle,u0:3010}};
    const {rectangle:rect}=region;
    const direct=model.compute(scene,p,{rawROI:rect,gaussianQuadrature:'rings',maxEvaluations:20000000});
    expect(direct.integration_status).toBe('resolved');
    const ref=rawWindow(direct.images!.map(i=>i.tile),direct.panel.pixels,rect);
    const r=integrateRegion(model,scene,p,region);
    expect(r.status,r.reason).toBe('resolved');expect(r.sum).toBeGreaterThan(0);
    if(kind==='uniform_sphere_3d')expect(r.pixels.some(v=>v===0)).toBe(true);
    for(const im of r.reflections){
      const original=direct.images!.find(i=>i.hkl.join()===im.hkl.join())!;
      expect(Math.abs(im.pixel_sum-original.pixel_sum)).toBeLessThanOrEqual(.001*original.pixel_sum+1e-6*original.error_scale);
      expect(im.tail_bound).toBeLessThanOrEqual(1e-6*original.error_scale);
    }
    const scale=r.reflections.reduce((s,i)=>s+i.error_scale,0);
    for(let j=0;j<48;j+=2)for(let i=0;i<48;i+=2){
      const n=j*48+i,raw=ref.data,expected=raw[n]+raw[n+1]+raw[n+48]+raw[n+49];
      expect(Math.abs(r.pixels[j*12+i/2]-expected)).toBeLessThanOrEqual(.001*expected+1e-8*scale);
    }
  });
}

it('sums overlapping HKLs including off-view centers on odd panel edges and preserves true zeros',()=>{
  const {model,scene,p}=lab('gaussian_3d',.0004),c=diffraction_demo_config();
  c.diffraction=p;
  const cell=c.devices.devices.find(d=>d.id===p.sample_id)!.crystal!.cell;
  cell.a=cell.b=cell.c=500;p.hkl_limit=1;p.reflection_model='primitive';
  const detector=c.devices.devices.find(d=>d.id===p.detector_id)!;
  detector.detector!.pixels=[5,7];
  c.assembly.frames.find(f=>f.id===detector.output_frame)!.mount.position_mm=[0,0,0];
  const small=load_scene(c);
  const rectangle={u0:0,v0:0,width:6,height:8};
  const direct=model.compute(small,p,{rawROI:rectangle,gaussianQuadrature:'plane'});
  expect(direct.integration_status).toBe('resolved');
  expect(direct.spots.some(s=>s.u<-.5||s.v<-.5||s.u>=4.5||s.v>=6.5)).toBe(true);
  const expected=rawWindow(direct.images!.map(i=>i.tile),direct.panel.pixels,rectangle);
  const r=integrateRegion(model,small,p,{stride:2,rectangle});
  expect(r.status).toBe('resolved');expect(r.reflections.length).toBeGreaterThan(1);
  expect(r.sum).toBeGreaterThan(0);expect(r.pixels.at(-1)).toBeGreaterThan(0);
  for(let j=0;j<8;j+=2)for(let i=0;i<6;i+=2){
    const k=j*6+i,a=expected.data;
    const total=a[k]+a[k+1]+a[k+6]+a[k+7];
    expect(Math.abs(r.pixels[j*3/2+i/2]-total)).toBeLessThan(1e-6*total);
  }
  const edge=integrateRegion(model,scene,p,{stride:1,rectangle:localRectangle(0,0)});
  expect(edge.sum).toBe(0);expect(edge.mask!.reduce((s,n)=>s+n,0)).toBe(128*128);
});

it('never returns a usable map or sum on incomplete integration',()=>{
  const {model,scene,p}=lab();
  for(const budget of [{maxPixels:1,maxEvaluations:2000000},{maxPixels:200000,maxEvaluations:10}]){
    const r=integrateRegion(model,scene,p,grouped,budget);
    expect(r.status).toBe('unresolved');expect(r.sum).toBeNull();expect(r.pixels.length).toBe(0);
    expect(r.evaluations).toBeLessThanOrEqual(budget.maxEvaluations);
  }
  p.intensity_model!.sigma_g_invA=.05;
  const broad=integrateRegion(model,scene,p,at(12));
  expect(broad.status).toBe('unresolved');expect(broad.sum).toBeNull();expect(broad.evaluations).toBeLessThanOrEqual(2000000);
  const dark=scene.save_state();dark.assembly.beam.point_mm[0]+=100;
  for(const pose of [scene,load_scene(dark)])for(const field of ['u0','v0','width','height']){
    expect(()=>integrateRegion(model,pose,p,{stride:2,rectangle:{...grouped.rectangle,[field]:1}})).toThrow('aligned');
  }
});
