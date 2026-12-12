import { type Mat4, type Cell, type DiffractionSettings, type SceneConfig, type Vec3, SceneError, clone } from '../core/types';
import type { Scene } from '../core/scene';
import { add, sub, scale, dot, cross, norm, unit, point, direction, inverseRigid, lattice, inverseTranspose, mat3Vector } from '../core/math';
import { integrateReflection, previewStride, type RawRectangle, type ReflectionImage, type IntegrationOptions, type Density } from './forward';
import { samplePresetShape } from './sample-models';

export const HC_KEV_A = 12.3984198433;
export const isCubic = (c: Cell) => Math.max(Math.abs(c.a-c.b),Math.abs(c.a-c.c)) < 1e-8 && [c.alpha_deg,c.beta_deg,c.gamma_deg].every(a=>Math.abs(a-90)<1e-8);
export function defaultDiffraction(c: SceneConfig, sampleId?: string, detectorId?: string): DiffractionSettings | undefined {
  const samples=c.devices.devices.filter(d=>d.crystal),detectors=c.devices.devices.filter(d=>d.detector);
  const s=sampleId?samples.find(d=>d.id===sampleId):samples.length===1?samples[0]:undefined;
  const d=detectorId?detectors.find(d=>d.id===detectorId):detectors.length===1?detectors[0]:undefined;
  if(!s||!d)return;
  return {sample_id:s.id,detector_id:d.id,energy_keV:HC_KEV_A/0.1265,spot_diameter_invA:0.1,beam_size_mm:[0.2,0.2],sample_shape:samplePresetShape('small'),reflection_model:isCubic(s.crystal!.cell)?'fcc':'primitive',hkl_limit:8,show_hkl:true};
}
export function effectiveDiffraction(c:SceneConfig):DiffractionSettings|undefined {
  return c.diffraction??defaultDiffraction(c);
}
export function validateDiffraction(c: SceneConfig) {
  const p=c.diffraction;if(!p)return;
  const fail=(message:string)=>{throw new SceneError('INVALID_DIFFRACTION','/diffraction',message);};
  const im=p.intensity_model;
  if(im?.gray_min!==undefined&&(im.gray_max===undefined||im.gray_min>=im.gray_max))
    fail('灰度下限需要配合更大的灰度上限使用。');
  const s=c.devices.devices.find(d=>d.id===p.sample_id&&d.crystal),d=c.devices.devices.find(d=>d.id===p.detector_id&&d.detector);
  if(!s||!d)fail('衍射预览需要有效的样品和探测器 ID。');
  if(p.reflection_model==='fcc'&&!isCubic(s!.crystal!.cell))fail('FCC 预览需要立方晶胞；请先改用简单点阵，或设置立方晶格。');
  if(p.sample_shape.kind==='cylinder'&&Math.abs(p.sample_shape.size_mm[0]-p.sample_shape.size_mm[1])>1e-8)fail('圆柱照明模型的 X/Y 直径必须相等。');
  const seen=new Set<string>();
  for(const item of p.intensity_model?.weights??[]){
    const key=item.hkl.join(',');if(seen.has(key)||item.hkl.every(v=>v===0))fail('相对强度的 HKL 不能重复或为零。');seen.add(key);
  }
}
export interface Reflection { hkl: Vec3; g_lab: Vec3; d_A: number; error_invA: number; weight: number; direction_lab: Vec3; two_theta_deg: number; section_radius_invA: number }
// ReciPro's solid-sphere / excitation-only tangent-section approximation.
// See NOTICE.md: upstream uses reciprocal nm^-1 and radius; this API uses A^-1 and diameter.
export function excite(g: Vec3, wavelength_A: number, diameter_invA: number) {
  const k=1/wavelength_A,q=add(g,[0,0,k]),error=norm(q)-k,r=diameter_invA/2;
  const weight=Math.max(0,1-(error/r)**2);
  return {error_invA:error,weight,direction_lab:norm(q)>1e-12?unit(q):[0,0,1] as Vec3,section_radius_invA:Math.sqrt(Math.max(0,r*r-error*error))};
}
export function enumerateReflections(cell: Cell, limit: number, model: 'fcc'|'primitive') {
  const b=inverseTranspose(lattice(cell)),out:{hkl:Vec3;g:Vec3;d_A:number}[]=[];
  for(let h=-limit;h<=limit;h++)for(let k=-limit;k<=limit;k++)for(let l=-limit;l<=limit;l++){
    if(h===0&&k===0&&l===0)continue;
    if(model==='fcc'&&!(Math.abs(h%2)===Math.abs(k%2)&&Math.abs(k%2)===Math.abs(l%2)))continue;
    const hkl:Vec3=[h,k,l],g=mat3Vector(b,hkl);out.push({hkl,g,d_A:1/norm(g)});
  }
  return out;
}
export interface Panel { center: Vec3; x: Vec3; y: Vec3; normal: Vec3; pixels:[number,number]; pixel_size_mm:[number,number] }
export function detectorPanel(scene: Scene, id: string): Panel {
  const d=scene.save_state().devices.devices.find(d=>d.id===id&&d.detector);
  if(!d?.detector)throw new SceneError('INVALID_DIFFRACTION',id,'找不到探测器。');
  const m=scene.get_frame_transform('LAB',d.output_frame).matrix,x=direction(m,[1,0,0]),y=direction(m,[0,1,0]);
  return {center:point(m,[0,0,0]),x,y,normal:unit(cross(x,y)),...clone(d.detector)};
}
export function projectRay(panel: Panel, source: Vec3, ray: Vec3) {
  const denominator=dot(panel.normal,ray);if(Math.abs(denominator)<1e-12)return;
  const t=dot(panel.normal,sub(panel.center,source))/denominator;if(t<=0)return;
  const hit=add(source,scale(ray,t)),p=sub(hit,panel.center);
  const u=dot(p,panel.x)/panel.pixel_size_mm[0]+(panel.pixels[0]-1)/2;
  const v=(panel.pixels[1]-1)/2-dot(p,panel.y)/panel.pixel_size_mm[1];
  return {point_lab_mm:hit,u,v,on_panel:u>=-0.5&&u<panel.pixels[0]-0.5&&v>=-0.5&&v<panel.pixels[1]-0.5};
}
// For a parallel beam the direction and half sizes are constant across all rays.
// Write the interval into caller-owned scratch space to keep the inner loop allocation-free.
function clipSegment(p: Vec3, d: Vec3, half: Vec3, cylinder: boolean, radial: number, out: [number,number]) {
  let lo=-Infinity,hi=Infinity;
  // Clip the end caps first. For a box, also clip both pairs of side walls.
  for(let i=2;i>=(cylinder?2:0);i--){
    if(Math.abs(d[i])<1e-14){
      if(Math.abs(p[i])>half[i])return false;
      continue;
    }
    const a=(-half[i]-p[i])/d[i],b=(half[i]-p[i])/d[i];
    lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));
    if(hi<=lo)return false;
  }
  if(cylinder){
    const b=2*(p[0]*d[0]+p[1]*d[1]),c=p[0]**2+p[1]**2-half[0]**2;
    if(radial<1e-24){
      if(c>=0)return false;
    }else{
      const discriminant=b*b-4*radial*c;
      if(discriminant<=0)return false;
      const root=Math.sqrt(discriminant);
      lo=Math.max(lo,(-b-root)/(2*radial));hi=Math.min(hi,(-b+root)/(2*radial));
    }
  }
  if(!(hi>lo&&Number.isFinite(lo)&&Number.isFinite(hi)))return false;
  out[0]=lo;out[1]=hi;
  return true;
}

export function sampleSegment(p: Vec3, d: Vec3, shape: DiffractionSettings['sample_shape']): [number,number] | undefined {
  const interval:[number,number]=[0,0];
  return clipSegment(p,d,scale(shape.size_mm,.5),shape.kind==='cylinder',d[0]**2+d[1]**2,interval)?interval:undefined;
}

export interface Illumination { status:'lit'|'outside'|'unresolved'; volume_mm3:number; centroid_lab_mm?:Vec3; resolution:number }

function prepareIllumination(m:Mat4, center:Vec3, beam:Vec3, p:DiffractionSettings) {
  const worldCenter=point(m,center),half=scale(p.sample_shape.size_mm,.5);
  const ext=[0,1].map(i=>[0,1,2].reduce((v,j)=>v+Math.abs(m[4*i+j])*half[j],0));
  const outside=ext.some((extent,i)=>Math.abs(worldCenter[i]-beam[i])>=extent+p.beam_size_mm[i]/2);
  const inv=inverseRigid(m),dir=direction(inv,[0,0,1]),radial=dir[0]**2+dir[1]**2;
  const [width,height]=p.beam_size_mm,cylinder=p.sample_shape.kind==='cylinder',z=beam[2];
  const zx=inv[2]*z,zy=inv[6]*z,zz=inv[10]*z;

  return (resolution:number):Illumination=>{
    // Only a disjoint enclosing box proves absence. A missed thin overlap stays unresolved.
    if(outside)return {status:'outside',volume_mm3:0,resolution:0};
    const start:Vec3=[0,0,0],interval:[number,number]=[0,0];
    let length=0,mx=0,my=0,mz=0;
    for(let i=0;i<resolution;i++){
      const x=beam[0]+((i+.5)/resolution-.5)*width;
      const xx=inv[0]*x,xy=inv[4]*x,xz=inv[8]*x;
      for(let j=0;j<resolution;j++){
        const y=beam[1]+((j+.5)/resolution-.5)*height;
        // Preserve point(inv, [x,y,z]) - center evaluation order near tangencies.
        start[0]=xx+inv[1]*y+zx+inv[3]-center[0];
        start[1]=xy+inv[5]*y+zy+inv[7]-center[1];
        start[2]=xz+inv[9]*y+zz+inv[11]-center[2];
        if(!clipSegment(start,dir,half,cylinder,radial,interval))continue;
        const l=interval[1]-interval[0];
        length+=l;mx+=x*l;my+=y*l;mz+=(z+(interval[0]+interval[1])/2)*l;
      }
    }
    if(length===0)return {status:'unresolved',volume_mm3:0,resolution};
    return {status:'lit',volume_mm3:length*width*height/resolution**2,centroid_lab_mm:scale([mx,my,mz],1/length),resolution};
  };
}

export function illumination(scene: Scene, p: DiffractionSettings, resolution=32): Illumination {
  const c=scene.save_state(),sample=c.devices.devices.find(d=>d.id===p.sample_id)!;
  const m=scene.get_frame_transform('LAB',sample.output_frame).matrix;
  return prepareIllumination(m,sample.crystal!.center_s_mm,c.assembly.beam.point_mm,p)(resolution);
}

export interface Spot extends Reflection { u:number;v:number;radius_mm:number }
export interface Preview { baseStride?:number;revision:number;illumination:Illumination;spots:Spot[];excited_count:number;panel:Panel;source_normal_distance_mm?:number;direct?:{u:number;v:number;on_panel:boolean};duration_ms:number;images?:ReflectionImage[];integration_status?:'resolved'|'unresolved' }
export class DiffractionModel {
  #candidateKey='';#candidates:ReturnType<typeof enumerateReflections>=[];#lightKey='';#light?:Illumination;
  compute(scene:Scene,p:DiffractionSettings,options:IntegrationOptions&{hkls?:Vec3[]}={},preview:boolean|{groupedROI:RawRectangle}=false):Preview {
    const started=performance.now(),c=scene.save_state(),sample=c.devices.devices.find(d=>d.id===p.sample_id)!;
    const key=JSON.stringify([sample.crystal!.cell,p.hkl_limit,p.reflection_model]);
    if(key!==this.#candidateKey){this.#candidates=enumerateReflections(sample.crystal!.cell,p.hkl_limit,p.reflection_model);this.#candidateKey=key;}
    const sampleTransform=scene.get_frame_transform('LAB',sample.output_frame).matrix;
    const lightKey=JSON.stringify([sampleTransform,sample.crystal!.center_s_mm,c.assembly.beam,p.beam_size_mm,p.sample_shape]);
    if(lightKey!==this.#lightKey){
      const integrate=prepareIllumination(sampleTransform,sample.crystal!.center_s_mm,c.assembly.beam.point_mm,p);
      let light=integrate(32);
      if(light.status!=='outside'){
        const fine=integrate(64);
        const disagreement=light.volume_mm3===0?fine.volume_mm3>0:Math.abs(fine.volume_mm3-light.volume_mm3)/light.volume_mm3>0.005;
        light=disagreement||fine.status==='unresolved'?integrate(128):fine;
      }
      this.#light=light;this.#lightKey=lightKey;
    }
    const light=this.#light!,panel=detectorPanel(scene,p.detector_id),spots:Spot[]=[],source=light.centroid_lab_mm;
    const source_normal_distance_mm=source?Math.abs(dot(panel.normal,sub(panel.center,source))):undefined;
    const images:ReflectionImage[]|undefined=p.intensity_model?[]:undefined;
    let remainingPixels=options.maxPixels??200000,remainingEvaluations=options.maxEvaluations??2000000;
    let excited_count=0;const lambda=HC_KEV_A/p.energy_keV,m=scene.get_frame_transform('LAB',sample.crystal!.frame).matrix;
    const support=p.intensity_model?.kind==='gaussian_3d'?8*p.intensity_model.sigma_g_invA!:p.spot_diameter_invA/2;
    const activeEstimate=options.adaptiveBinning?this.#candidates.filter(candidate=>(!options.hkls||options.hkls.some(h=>h.every((v,i)=>v===candidate.hkl[i])))&&Math.abs(norm(add(direction(m,candidate.g),[0,0,1/lambda]))-1/lambda)<support).length:1;
    // Share interactive effort over potentially excited reflections. This only
    // changes grouping; all HKLs remain in the calculation and retain W.
    const targetPreviewCells=options.targetPreviewCells??Math.min(1024,Math.max(64,Math.floor(remainingEvaluations/(Math.max(1,activeEstimate)*80))));
    const baseStride=preview===true&&source&&p.intensity_model?.kind==='gaussian_3d'&&panel.pixels.every(n=>n===4288)
      ?previewStride(panel,source,1/lambda,p.intensity_model.sigma_g_invA!,this.#candidates.map(h=>direction(m,h.g)),Math.min(76000,remainingPixels,Math.floor(remainingEvaluations/26)))
      :undefined;
    const settings=baseStride?{...options,adaptiveBinning:false,pixelStride:baseStride}:{...options,targetPreviewCells};
    if(source)for(const candidate of this.#candidates){
      if(options.hkls&&!options.hkls.some(h=>h.every((v,i)=>v===candidate.hkl[i])))continue;
      if(p.intensity_model){
        const im=p.intensity_model,g_lab=direction(m,candidate.g),W=im.weights?.find(w=>w.hkl.every((v,i)=>v===candidate.hkl[i]))?.total_relative_intensity??1;
        const density:Density=im.kind==='gaussian_3d'?{kind:im.kind,sigma_g_invA:im.sigma_g_invA!}:{kind:im.kind,radius_g_invA:p.spot_diameter_invA/2};
        const image=integrateReflection(panel,source,g_lab,1/lambda,density,W,candidate.hkl,settings,
          {pixels:remainingPixels,evaluations:remainingEvaluations,highOrder:!!baseStride,groupedROI:typeof preview==='object'?preview.groupedROI:undefined});
        images!.push(image);
        remainingPixels-=image.tile.width*image.tile.height;remainingEvaluations-=image.evaluations;
        if(image.status==='unresolved')break;
        if(image.sphere_integral>image.tail_bound)excited_count++;
        if(image.pixel_sum===0&&image.status==='resolved')continue;
        const error=norm(add(g_lab,[0,0,1/lambda]))-1/lambda,ray=norm(add(g_lab,[0,0,1/lambda]))>0?unit(add(g_lab,[0,0,1/lambda])):[0,0,1] as Vec3;
        const hit=projectRay(panel,source,ray);if(!hit)continue;
        spots.push({hkl:candidate.hkl,g_lab,d_A:candidate.d_A,error_invA:error,weight:image.error_scale>0?image.sphere_integral/image.error_scale:0,direction_lab:ray,two_theta_deg:Math.acos(Math.max(-1,Math.min(1,ray[2])))*180/Math.PI,section_radius_invA:density.kind==='gaussian_3d'?8*density.sigma_g_invA:density.radius_g_invA,u:hit.u,v:hit.v,radius_mm:source_normal_distance_mm!*lambda*(density.kind==='gaussian_3d'?8*density.sigma_g_invA:density.radius_g_invA)});
        continue;
      }
      const g_lab=direction(m,candidate.g),e=excite(g_lab,lambda,p.spot_diameter_invA);if(e.weight<=0)continue;excited_count++;
      const hit=projectRay(panel,source,e.direction_lab);if(!hit?.on_panel)continue;
      spots.push({hkl:candidate.hkl,g_lab,d_A:candidate.d_A,...e,two_theta_deg:Math.acos(Math.max(-1,Math.min(1,e.direction_lab[2])))*180/Math.PI,u:hit.u,v:hit.v,radius_mm:source_normal_distance_mm!*lambda*e.section_radius_invA});
    }
    spots.sort((a,b)=>b.weight-a.weight||a.hkl.join(',').localeCompare(b.hkl.join(',')));
    const direct=projectRay(panel,c.assembly.beam.point_mm,c.assembly.beam.direction);
    return {baseStride,revision:scene.revision,illumination:light,spots,excited_count,panel,source_normal_distance_mm,direct,duration_ms:performance.now()-started,...(images?{images,integration_status:light.status==='unresolved'||images.some(i=>i.status==='unresolved')?'unresolved' as const:'resolved' as const}:{})};
  }
}
