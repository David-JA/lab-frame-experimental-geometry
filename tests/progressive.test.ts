import { expect,it } from 'vitest';
import { lab_height_config } from '../src/example';
import { load_scene } from '../src/core/scene';
import { DiffractionModel } from '../src/diffraction/model';
import { downsample } from '../src/diffraction/forward';
import { progressivePreview,type Detail } from '../src/diffraction/progressive';

function lab(sigma=.02,phi=0){
  const c=lab_height_config(),p=c.diffraction!,model=new DiffractionModel();
  p.intensity_model={kind:'gaussian_3d',sigma_g_invA:sigma};
  c.experiment_state.joints['rotary.phi']=phi;
  const scene=load_scene(c);
  return {scene,p,model,run:(detail:Detail,budget?:{maxPixels:number;maxEvaluations:number})=>progressivePreview(model,scene,p,detail,budget)};
}
const sum=(a:Float64Array)=>a.reduce((s,v)=>s+v,0);
const peak=(a:Float64Array)=>a.reduce((s,v)=>Math.max(s,v),0);

it('resolves the LAB (200) peak, asymmetric neighbors and mixed grid against direct integration',()=>{
  const {scene,p,model,run}=lab();
  // Independent raw-pixel cone/ring integrator across the peak and its shoulders.
  const raw=model.compute(scene,p,{rawROI:{u0:2928,v0:2064,width:48,height:48},gaussianQuadrature:'rings'});
  expect(raw.integration_status).toBe('resolved');
  const roi=raw.images!.find(i=>i.hkl.join()==='2,0,0')!;
  expect(roi.tile.data.length).toBe(48*48);
  for(const detail of ['still','expanded'] as const){
    const {preview:r,raster:z}=run(detail),step=detail==='still'?8:4,n=4288/step;
    expect(r.integration_status).toBe('resolved');expect(r.baseStride).toBe(16);
    expect(z.grid).toEqual([n,n]);expect(z.refined).toBeGreaterThan(0);expect(z.limited).toBe(false);
    const ref=model.compute(scene,p,{pixelStride:step,gaussianQuadrature:'plane',maxPixels:1000000,maxEvaluations:25000000});
    expect(ref.integration_status).toBe('resolved');
    const direct=downsample(ref.images!.map(i=>i.tile),[4288,4288],[n,n]);
    const l1=z.pixels.reduce((s,v,i)=>s+Math.abs(v-direct[i]),0)/sum(direct);
    expect(l1).toBeLessThan(.001);
    expect(Math.abs(peak(z.pixels)/peak(direct)-1)).toBeLessThan(.001);
    for(let y=0;y<48;y+=step)for(let x=0;x<48;x+=step){
      let expected=0;
      for(let j=y;j<y+step;j++)for(let i=x;i<x+step;i++)expected+=roi.tile.data[j*48+i];
      expect(Math.abs(z.pixels[(2064+y)/step*n+(2928+x)/step]-expected)).toBeLessThanOrEqual(1e-3*expected+1e-8*roi.error_scale);
    }
    const parent=run('motion').raster.pixels;
    // At every coarse/fine boundary, regroup the final raster into original parents.
    const width=16/step;
    let worst=0;
    for(let y=0;y<268;y++)for(let x=0;x<268;x++){
      let after=0;
      for(let j=0;j<width;j++)for(let i=0;i<width;i++)after+=z.pixels[(width*y+j)*n+width*x+i];
      worst=Math.max(worst,Math.abs(after-4*parent[2*y*536+2*x]));
    }
    expect(worst).toBeLessThan(1e-7);
    for(const im of r.images){
      const a=ref.images!.find(i=>i.hkl.join()===im.hkl.join())!;
      expect(Math.abs(im.pixel_sum-a.pixel_sum)).toBeLessThanOrEqual(1e-3*a.pixel_sum+1e-6*a.error_scale);
      expect(im.tail_bound).toBeLessThanOrEqual(1e-6*im.error_scale);
    }
    expect(Math.abs(sum(z.pixels)-r.images.reduce((s,i)=>s+i.pixel_sum,0))).toBeLessThan(1e-9);
    console.log({detail,l1,worst,peak:peak(z.pixels)});
  }
},30000);

it('counts overlapping reflections separately when measuring label peaks',()=>{
  const {scene,model}=lab(),c=scene.save_state(),p=c.diffraction!;
  p.reflection_model='primitive';p.hkl_limit=1;
  const cell=c.devices.devices.find(d=>d.id===p.sample_id)!.crystal!.cell;
  cell.a=cell.b=cell.c=1000;
  const r=progressivePreview(model,load_scene(c),p,'still');
  expect(r.preview.integration_status).toBe('resolved');
  expect(r.raster.refined).toBeGreaterThan(0);
  expect(peak(r.raster.pixels)).toBeGreaterThan(2*Math.max(...r.raster.peaks));
  for(const h of ['1,0,0','0,1,0']){
    const i=r.preview.images.findIndex(im=>im.hkl.join()===h);
    const ref=model.compute(load_scene(c),p,{hkls:[r.preview.images[i].hkl],pixelStride:8,gaussianQuadrature:'plane'});
    expect(ref.integration_status).toBe('resolved');
    expect(r.raster.peaks[i]).toBeCloseTo(peak(ref.images![0].tile.data),7);
  }
});

it('charges the same frame for all levels, preserves completed parents and flags incomplete bases',()=>{
  const {run}=lab();
  const base=run('motion').raster;
  const partial=run('expanded',{maxPixels:base.cells+16,maxEvaluations:2000000});
  expect(partial.preview.integration_status).toBe('resolved');
  expect(partial.raster.refined).toBe(1);expect(partial.raster.limited).toBe(true);
  expect(partial.raster.cells).toBe(base.cells+16);
  expect(sum(partial.raster.pixels)).toBeCloseTo(sum(base.pixels),7);
  const none=run('expanded',{maxPixels:base.cells,maxEvaluations:2000000});
  expect(none.raster.grid).toEqual([536,536]);expect(none.raster.limited).toBe(true);
  expect(none.raster.refined).toBe(0);
  const fail=run('still',{maxPixels:200000,maxEvaluations:12});
  expect(fail.preview.integration_status).toBe('unresolved');
  expect(fail.raster.evaluations).toBeLessThanOrEqual(12);expect(fail.raster.refined).toBe(0);
});
it('keeps rotated, narrow and broad frames within budget even when the detail target cannot be met',()=>{
  for(const [width,angle] of [[.02,5],[.001,0],[.03,0],[.05,0]]){
    const {preview:r,raster:z}=lab(width,angle).run('expanded');
    expect(r.integration_status).toBe('resolved');
    expect(z.cells).toBeLessThanOrEqual(200000);expect(z.evaluations).toBeLessThanOrEqual(2000000);
    expect(sum(z.pixels)).toBeCloseTo(r.images.reduce((s,i)=>s+i.pixel_sum,0),7);
    if(width>=.03)expect(z.limited).toBe(true);
  }
},15000);

it.runIf(process.env.PROGRESSIVE_BENCHMARK)('compares complete warm previews including label statistics',()=>{
  for(const [sigma,phi] of [[.02,0],[.02,5],[.01,0],[.03,0],[.05,0]]){
    const {scene,p,model,run}=lab(sigma,phi);
    const methods=['original','motion','still','expanded'] as const;
    const times=methods.map(()=>[] as number[]);
    for(let round=-1;round<5;round++)for(let j=0;j<4;j++){
      const i=round%2?3-j:j,detail=methods[i],start=performance.now();
      let cells=0,evals=0,refined=0,limited=false;
      let status,pixels;
      if(detail==='original'){
        const r=model.compute(scene,p,{adaptiveBinning:true,gaussianQuadrature:'plane'});
        status=r.integration_status;
        const peaks:number[]=[];
        pixels=downsample(r.images!.map(im=>im.tile),r.panel.pixels,[536,536],(_,v)=>peaks.push(v));
        for(const im of r.images!){cells+=im.tile.data.length;evals+=im.evaluations;}
      }else{
        const {preview,raster:z}=run(detail);status=preview.integration_status;
        ({pixels,cells,evaluations:evals,refined,limited}=z);
      }
      const elapsed=performance.now()-start;
      if(round>=0)times[i].push(elapsed);
      if(round===4)console.log(JSON.stringify({sigma,phi,detail,status,cells,evals,refined,limited,bytes:pixels.byteLength,ms:+times[i].sort((a,b)=>a-b)[2].toFixed(2)}));
    }
  }
},90000);
