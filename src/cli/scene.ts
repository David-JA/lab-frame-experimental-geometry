import setup from '../../schema/setup.schema.json';
import {lab_height_config,labAssembly,example_config} from '../example';
import {load_scene,detectorSupport,withDetectorSupport,withDetectorSupportPosition,compare_states, type SceneConfig,type Vec3,type Quat,type Cell,type DiffractionSettings} from '../core';
import {cross,dot,sub,norm,direction} from '../core/math';
import {detectorPanel,projectRay,defaultDiffraction,effectiveDiffraction,DiffractionModel} from '../diffraction/model';
import {withDefaultDiffractionParameters,withSampleShape} from '../diffraction/presets';
import type {Compensation} from '../diffraction/sample-mount';
import {check,request,tuple,integer,name,obj,number,positive,size,Incomplete} from './protocol';

const {sample_shape,energy_keV,beam_size_mm,hkl_limit,reflection_model,spot_diameter_invA,intensity_model}=setup.properties.diffraction.properties;
const changes={
  joints:{type:'object',additionalProperties:obj({value:number,unit:{enum:['mm','deg']}})},
  crystal:obj({id:name,orientation_quaternion_xyzw:tuple(4),cell:setup.$defs.cell},['id']),
  support:obj({id:name,x_mm:number,z_mm:number}),
  sample_shape, diffraction:obj({energy_keV,beam_size_mm,hkl_limit,reflection_model,spot_diameter_invA,intensity_model},[])
};
const panel=obj({mode:{const:'nominal'},reference_mm:tuple(3),distance_mm:positive,
  beam_center_uv:tuple(2),pixels:tuple(2,size),pixel_size_mm:tuple(2,positive)});
export const sceneSchemas={
  create:request({preset:{enum:['lab','synthetic']},panel,...changes},['preset']),
  edit:request({...changes,geometry_only:{type:'boolean'}}),
  inspect:request({
    geometry_only:{type:'boolean'},
    transform:obj({from:name,to:name}),sample_id:name,axis_id:name,
    direction:obj({id:name,indices:tuple(3),type:{enum:['direct','reciprocal']},frame:name}),
    pixel:obj({id:name,u:integer,v:integer})
  })
};
interface Nominal {
  reference_mm:Vec3; distance_mm:number; beam_center_uv:[number,number];
  pixels:[number,number]; pixel_size_mm:[number,number];
}
export interface Changes {
  geometry_only?:boolean;
  preset?:'lab'|'synthetic'; panel?:Nominal;
  joints?:Record<string,{unit:string;value:number}>;
  crystal?:{id:string;orientation_quaternion_xyzw?:Quat;cell?:Cell};
  support?:{id:string;x_mm:number;z_mm:number};
  sample_shape?:DiffractionSettings['sample_shape']; diffraction?:Partial<DiffractionSettings>;
}
export interface Query {
  geometry_only?:boolean;
  transform?:{from:string;to:string};sample_id?:string;axis_id?:string;
  direction?:{id:string;indices:Vec3;type:'direct'|'reciprocal';frame:string};
  pixel?:{id:string;u:number;v:number};
}

// Only used on the two known, uncalibrated mechanical assemblies.
function nominal(base:SceneConfig,p:Nominal) {
  const [x,y,z]=p.reference_mm,[nu,nv]=p.pixels,[pu,pv]=p.pixel_size_mm,[u,v]=p.beam_center_uv;
  const beam=base.assembly.beam;
  check(Math.hypot(x-beam.point_mm[0],y-beam.point_mm[1])<=1e-8,'/panel/reference_mm','Reference must be on the beam');
  const d=base.devices.devices.find(d=>d.detector)!;
  d.detector={pixels:p.pixels,pixel_size_mm:p.pixel_size_mm,provenance:'synthetic'};
  const c=withDetectorSupportPosition(base,d.id,{x_mm:x,z_mm:z+p.distance_mm});
  const frame=c.assembly.frames.find(f=>f.id===c.devices.devices.find(a=>a.id===d.id)!.output_frame)!;
  frame.mount={quaternion_xyzw:[0,0,0,1],position_mm:[((nu-1)/2-u)*pu,(v-(nv-1)/2)*pv,0]};
  const actual=detectorPanel(load_scene(c),d.id),hit=projectRay(actual,beam.point_mm,beam.direction);
  check(hit&&Math.hypot(hit.u-u,hit.v-v)<1e-7&&Math.abs(actual.center[2]-z-p.distance_mm)<1e-8,
    '/panel','Panel geometry cannot reproduce the requested beam centre and distance');
  return c;
}

export function edit(old:SceneConfig|undefined,r:Changes){
  check(!(r.panel&&r.support),'/support','Set support separately after nominal construction');
  const base=old??(r.preset==='synthetic'?example_config():r.panel?withDefaultDiffractionParameters(labAssembly()):lab_height_config());
  let c=r.panel?nominal(base,r.panel):structuredClone(base);
  const compensation:Compensation[]=[];
  if(r.crystal){
    const {id,orientation_quaternion_xyzw:q,cell}=r.crystal;
    const d=c.devices.devices.find(d=>d.id===id);
    check(d?.crystal&& (q||cell),'/crystal','Expected a sample and a cell or orientation');
    if(q)c.experiment_state.samples[id].orientation_quaternion_xyzw=q;
    if(cell)d.crystal.cell=cell;
  }
  if(r.diffraction||r.sample_shape||r.panel){
    const settings=c.diffraction??defaultDiffraction(c);
    check(settings,'/diffraction','A unique sample and detector are required');
    c.diffraction={...settings,...r.diffraction};
  }
  const mount=c.assembly.sample_mount;
  if(r.sample_shape&&mount){
    const stage=c.devices.devices.find(d=>d.id===mount.z_stage_id);
    const motion=c.assembly.frames.find(f=>f.id===stage?.output_frame)?.motion;
    check(motion?.kind!=='prismatic'||!Object.hasOwn(r.joints??{},motion.joint),'/joints','Set the compensation axis separately');
  }
  for(const [id,{value,unit}] of Object.entries(r.joints??{})){
    const j=c.assembly.joints.find(j=>j.id===id);
    check(j&&j.unit===unit,'/joints/'+id,'Unknown joint or incompatible unit');
    c.experiment_state.joints[id]=value;
  }
  c=load_scene(c).save_state();
  if(r.support)c=withDetectorSupportPosition(c,r.support.id,r.support);
  if(r.sample_shape)c=withSampleShape(c,r.sample_shape,compensation);
  const geometry=inspect(c,{geometry_only:r.geometry_only});
  const a=geometry.active;
  if(r.preset==='lab'&&a){
    check(a.illumination?.status==='lit'&&(a.shape.kind==='box'?a.normal_incidence:a.beam_offset_mm<1e-8),
      '/sample_shape','Lab start requires a lit, face-on plate or a centred cylinder. Use edit for other poses.');
  }
  const added=r.support&&old&&!detectorSupport(old,r.support.id);
  const comparable=added?withDetectorSupport(old,r.support!.id):old;
  const changes=comparable?{...compare_states(comparable,c),added_support:added?r.support:undefined}:undefined;
  return {c,summary:{geometry,compensation,nominal:r.panel,changes}};
}

export function inspect(c:SceneConfig,r:Query){
  const scene=load_scene(c),p=effectiveDiffraction(c),beam=c.assembly.beam;
  function active(a:DiffractionSettings){
    const panel=detectorPanel(scene,a.detector_id);
    const support=detectorSupport(c,a.detector_id);
    // Same adaptive illumination as forward frames, without integrating reflections.
    const light=r.geometry_only?null:new DiffractionModel().compute(scene,a,{hkls:[]}).illumination;
    const center=scene.get_sample_point(a.sample_id,'center').position;
    const offset=sub(center,beam.point_mm);
    const shape=a.sample_shape;
    const m=scene.get_world_transform(a.sample_id).matrix;
    const i=shape.size_mm.indexOf(Math.min(...shape.size_mm));
    const normal=shape.kind==='box'?direction(m,[Number(i===0),Number(i===1),Number(i===2)]):null;
    return {sample_id:a.sample_id,detector_id:a.detector_id,shape,center_mm:center,
      beam_offset_mm:norm(cross(offset,beam.direction)),thin_axis_lab:normal,
      normal_incidence:normal?norm(cross(normal,beam.direction))<1e-10:null,
      panel,support_lab_mm:support?scene.get_world_position(support.device.id).position:null,
      direct:projectRay(panel,beam.point_mm,beam.direction)??null,illumination:light,
      source_normal_distance_mm:light?.centroid_lab_mm?Math.abs(dot(panel.normal,sub(panel.center,light.centroid_lab_mm))):null};
  }
  const result={devices:c.devices.devices.map(({id,type,output_frame,crystal})=>({id,type,output_frame,crystal_frame:crystal?.frame})),
    joints:c.assembly.joints.map(j=>({...j,value:c.experiment_state.joints[j.id]})),beam,
    active:p?active(p):null,missing:p?undefined:'No unique diffraction pair',
    transform:r.transform&&scene.get_frame_transform(r.transform.to,r.transform.from),
    center:r.sample_id&&scene.get_sample_point(r.sample_id,'center'),
    axis:r.axis_id&&scene.get_axis(r.axis_id),
    direction:r.direction&&scene.get_crystal_direction(r.direction.id,r.direction.indices,r.direction.type,r.direction.frame),
    pixel:r.pixel&&scene.get_detector_pixel(r.pixel.id,r.pixel.u,r.pixel.v)};
  if(result.active?.illumination?.status==='unresolved')throw new Incomplete(result);
  return result;
}
