import { load_scene } from '../core/scene';
import type { DiffractionSettings, IntensityModel, SceneConfig, Vec3 } from '../core/types';
import { clone } from '../core/types';
import { add, sub, dot, cross, direction, point, inverseRigid, multiply, translation, fromQuat, toQuat, scale, unit } from '../core/math';
import { defaultDiffraction, detectorPanel, effectiveDiffraction } from './model';
import { detectorSupport, withDetectorSupport } from '../core/detector-support';
import { adjustSampleMount } from './sample-mount';

// Display examples for the initial LAB pose, not measured peak widths.
// Gray limits are fixed across frames. A 536² display cell covers 8×8 raw pixels.
export const previewPresets={
  gaussian_3d:{sigma:.02,gray:.12},
  uniform_sphere_3d:{diameter:.1,gray:.05},
};
export function previewIntensity(kind:IntensityModel['kind']):IntensityModel {
  return {kind,sigma_g_invA:previewPresets.gaussian_3d.sigma,gray_max:previewPresets[kind].gray};
}

/** Web preview defaults only. Keep imported snapshots and numeric API inputs intact. */
export function withPreviewModel(config:SceneConfig):SceneConfig {
  const settings=effectiveDiffraction(config);
  if(!settings||settings.intensity_model)return config;
  return {...config,diffraction:{...settings,intensity_model:previewIntensity('gaussian_3d')}};
}

// April 2026 adopted calibration. PONI values are mm / radians here.
export const APRIL_PONI={distance:1283.9050444983084,p1:209.47423774212873,p2:202.32982511592143,r1:-0.0015173812091801163,r2:-0.0008623972603749447,r3:6.542928647768065e-7};
function product(a:number[][],b:number[][]){return a.map(r=>b[0].map((_,j)=>r.reduce((s,v,k)=>s+v*b[k][j],0)));}
export function aprilPanelPose(anchor:Vec3) {
  const {r1,r2,r3,p1,p2,distance}=APRIL_PONI,c1=Math.cos(r1),s1=Math.sin(r1),c2=Math.cos(r2),s2=Math.sin(r2),c3=Math.cos(r3),s3=Math.sin(r3);
  const r=product(product([[c3,-s3,0],[s3,c3,0],[0,0,1]],[[c2,0,-s2],[0,1,0],[s2,0,c2]]),[[1,0,0],[0,c1,s1],[0,-s1,c1]]);
  // pyFAI slow/fast/beam with orientation=2 -> project LAB; raw row is flipped once.
  const basis=[r[1],r[0].map(v=>-v),r[2]],d1=214.4-p1,d2=214.4-p2;
  const center=add(anchor,basis.map(row=>row[0]*d1+row[1]*d2+row[2]*distance) as Vec3);
  const x=basis.map(row=>row[1]) as Vec3,y=basis.map(row=>-row[0]) as Vec3,n=unit(cross(x,y));
  return [x[0],y[0],n[0],center[0],x[1],y[1],n[1],center[1],x[2],y[2],n[2],center[2],0,0,0,1];
}
function setDetectorWorld(c:SceneConfig,id:string,world:number[]):SceneConfig {
  const d=c.devices.devices.find(d=>d.id===id)!;let f=c.assembly.frames.find(f=>f.id===d.output_frame);
  if(!f||f.motion.kind!=='fixed')throw new Error('探测器需要独立的固定安装 frame，不能覆盖 LAB 或晶体 frame。');
  // Calibration belongs to one panel; other devices and children keep their existing mount.
  if(c.devices.devices.some(other=>other.id!==id&&other.output_frame===f!.id)||c.assembly.frames.some(child=>child.parent===f!.id)||c.assembly.supports.some(s=>s.base_frame===f!.id||s.moving_frame===f!.id)){
    const ids=new Set(['LAB',...c.assembly.frames.map(frame=>frame.id),...c.devices.devices.flatMap(device=>device.crystal?[device.crystal.frame]:[])]);
    const base=id+'_calibrated_panel';let frameId=base;for(let i=2;ids.has(frameId);i++)frameId=base+'_'+i;
    f={id:frameId,parent:f.parent,mount:clone(f.mount),motion:{kind:'fixed'}};c.assembly.frames.push(f);d.output_frame=frameId;
  }
  const scene=load_scene(c),parent=scene.get_frame_transform('LAB',f.parent).matrix,local=multiply(inverseRigid(parent),world);
  f.mount={position_mm:point(local,[0,0,0]),quaternion_xyzw:toQuat(local)};return c;
}
function defaultPreset(input:SceneConfig,sampleId?:string,detectorId?:string):SceneConfig {
  const c=clone(input),p=defaultDiffraction(c,sampleId??c.diffraction?.sample_id,detectorId??c.diffraction?.detector_id);
  if(!p)throw new Error('请先选择一个样品和探测器。');
  const sample=c.devices.devices.find(d=>d.id===p.sample_id)!;
  sample.crystal!.cell={a:3.59033485,b:3.59033485,c:3.59033485,alpha_deg:90,beta_deg:90,gamma_deg:90};
  c.diffraction=defaultDiffraction(c,p.sample_id,p.detector_id)!;
  if(input.diffraction?.intensity_model)c.diffraction.intensity_model=previewIntensity(input.diffraction.intensity_model.kind);
  if(c.diffraction.intensity_model?.kind==='uniform_sphere_3d')c.diffraction.spot_diameter_invA=previewPresets.uniform_sphere_3d.diameter;
  return c;
}
export function withDefaultDiffractionParameters(input:SceneConfig,sampleId?:string,detectorId?:string):SceneConfig {
  const c=defaultPreset(input,sampleId,detectorId);
  adjustSampleMount(c,effectiveDiffraction(input));
  return load_scene(c).save_state();
}
export function withSampleShape(input:SceneConfig,shape:DiffractionSettings['sample_shape']):SceneConfig {
  const c=clone(input),previous=effectiveDiffraction(input),settings=effectiveDiffraction(c);
  if(!settings)throw new Error('请先选择一个样品和探测器。');
  c.diffraction={...settings,sample_shape:clone(shape)};
  adjustSampleMount(c,previous);
  return load_scene(c).save_state();
}
export function withAprilParameters(input:SceneConfig,sampleId?:string,detectorId?:string):SceneConfig {
  const c=defaultPreset(input,sampleId,detectorId),p=c.diffraction!;
  if(input.diffraction){
    p.show_hkl=input.diffraction.show_hkl;p.hkl_limit=input.diffraction.hkl_limit;p.reflection_model=input.diffraction.reflection_model;p.spot_diameter_invA=input.diffraction.spot_diameter_invA;
    p.sample_shape=clone(input.diffraction.sample_shape);
  }
  if(input.diffraction?.intensity_model)p.intensity_model=clone(input.diffraction.intensity_model);
  adjustSampleMount(c,effectiveDiffraction(input));
  const detector=c.devices.devices.find(d=>d.id===p.detector_id)!;
  detector.detector={pixels:[4288,4288],pixel_size_mm:[0.1,0.1],provenance:'source_statement'};
  const hadSupport=!!detectorSupport(c,p.detector_id),mounted=withDetectorSupport(c,p.detector_id),support=detectorSupport(mounted,p.detector_id)!;
  const local=aprilPanelPose(c.assembly.beam.point_mm);
  if(!hadSupport)support.frame.mount.position_mm=[c.assembly.beam.point_mm[0],c.assembly.beam.point_mm[1],local[11]];
  local[3]-=c.assembly.beam.point_mm[0];local[7]-=c.assembly.beam.point_mm[1];local[11]=0;
  const world=multiply(translation(support.frame.mount.position_mm),local);
  return load_scene(setDetectorWorld(mounted,p.detector_id,world)).save_state();
}
export function detectorNormalDistance(input:SceneConfig,id:string):number {
  const panel=detectorPanel(load_scene(input),id);return dot(sub(panel.center,input.assembly.beam.point_mm),panel.normal);
}
