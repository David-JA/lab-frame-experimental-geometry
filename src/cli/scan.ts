import type {SceneConfig,Vec3} from '../core';
import {add,direction,norm,unit,dot} from '../core/math';
import {computeForwardFrames} from '../diffraction/frames';
import {enumerateReflections,HC_KEV_A,projectRay,type Panel} from '../diffraction/model';
import {ReciprocalRangeError,type RawRectangle} from '../diffraction/forward';
import {check,Incomplete,json,name,number,obj,Output,request,size,tuple} from './protocol';
import {type Grid,gridBytes,rectangle,strips} from './pixels';

const poses=(angle:string)=>({type:'array',minItems:1,items:obj({id:name,[angle]:number})});
const props={
  axis:name,psi0_deg:number,sign:{enum:[1,-1]},source:{enum:['simulated','nominal','measured']},
  poses:{oneOf:[poses('psi_deg'),poses('delta_deg')]},
  hkls:{type:'array',minItems:1,uniqueItems:true,items:tuple(3,{type:'integer',minimum:-100,maximum:100})},
  raw_roi:rectangle,budget:obj({maxPixels:size,maxEvaluations:size},[])
};
const required=['axis','psi0_deg','sign','source','poses'];
export const scanSchemas={
  scan:request(props,required),
  predict:request({...props,poses:{...props.poses,type:'array',maxItems:1}},required)
};
export interface Pose {id:string;psi_deg?:number;delta_deg?:number}
export interface Plan {
  axis:string;psi0_deg:number;sign:1|-1;source:'simulated'|'nominal'|'measured';
  poses:Pose[]; hkls?:Vec3[];raw_roi?:RawRectangle;
  budget?:{maxPixels?:number;maxEvaluations?:number};
}
export function positions(c:SceneConfig,r:Plan){
  const joint=c.assembly.joints.find(j=>j.id===r.axis);
  check(joint?.unit==='deg'&&c.assembly.frames.some(f=>f.motion.kind==='revolute'&&f.motion.joint===r.axis),
    '/axis','Choose a revolute joint in degrees');
  const ids=new Set<string>(),q0_deg=c.experiment_state.joints[r.axis];
  return r.poses.map((p,index)=>{
    const path='/poses/'+index;
    check(!ids.has(p.id),path+'/id','Duplicate frame ID');
    ids.add(p.id);
    const delta_deg=p.delta_deg??(p.psi_deg!-r.psi0_deg);
    const psi_deg=p.psi_deg??(r.psi0_deg+delta_deg);
    const q_deg=q0_deg+r.sign*delta_deg;
    check([delta_deg,psi_deg,q_deg].every(Number.isFinite)&&(!joint.limits||
      (q_deg>=joint.limits[0]&&q_deg<=joint.limits[1])),path,'Angle overflow or joint outside limits');
    return {id:p.id,index,delta_deg,psi_deg,q_deg,q0_deg};
  });
}

function projection(panel:Panel,source:Vec3|undefined,g:Vec3,k:number){
  if(!source)return {reason:'no_source'};
  const v=add(g,[0,0,k]);
  if(norm(v)<1e-12)return {reason:'zero_direction'};
  const ray=unit(v);
  if(Math.abs(dot(ray,panel.normal))<1e-12)return {reason:'parallel'};
  return projectRay(panel,source,ray)??{reason:'no_forward_intersection'};
}

export function scan(command:string,c:SceneConfig,r:Plan,dest:string){
  const p=c.diffraction;
  check(p?.intensity_model,'/diffraction/intensity_model','Select an explicit 3D intensity model');
  const device=(id:string)=>c.devices.devices.find(d=>d.id===id)!;
  const {pixels,pixel_size_mm}=device(p.detector_id).detector!;
  const grid:Grid={pixels,pixel_size_mm,scope:r.raw_roi?'roi':'board',dtype:'<f8',unit:'relative',axes:'vu',
    roi:r.raw_roi??{u0:0,v0:0,width:pixels[0],height:pixels[1]}};
  const bytes=gridBytes(grid);
  const cell=device(p.sample_id).crystal!.cell;
  const k=p.energy_keV/HC_KEV_A;
  const all=enumerateReflections(cell,p.hkl_limit,p.reflection_model);
  const byIndex=new Map(all.map(a=>[a.hkl.join(),a]));
  const requested=r.hkls??all.map(a=>a.hkl);
  const poses=positions(c,r);
  const options={hkls:r.hkls,rawROI:r.raw_roi,...r.budget};
  const out=new Output(dest);
  out.write('scene.json',json(c));
  out.write('request.json',json(r));
  const frames=[],start=performance.now();
  let calculation_ms=0,write_ms=0;
  const memoryStart=process.memoryUsage().arrayBuffers;
  let peakLiveTileBytes=0;
  function step(pose:typeof poses[number]){
    const t=performance.now();
    const f=computeForwardFrames(c,[{id:pose.id,joints:{[r.axis]:pose.q_deg}}],options)[0];
    const {panel,direct,illumination,images=[],integration_status,source_normal_distance_mm}=f.result;
    const indexed=new Map(images.map(i=>[i.hkl.join(),i]));
    peakLiveTileBytes=Math.max(peakLiveTileBytes,images.reduce((n,i)=>n+i.tile.data.byteLength,0));
    const diagnostics=requested.map(hkl=>{
      const key=hkl.join(),candidate=byIndex.get(key),image=indexed.get(key);
      if(!candidate)return {hkl,status:'not_enumerated'};
      const g=direction(f.crystal_to_lab,candidate.g);
      const center=projection(panel,illumination.centroid_lab_mm,g,k);
      if(!image)return {hkl,center,status:illumination.status==='outside'?'outside':'not_computed'};
      const {tile,...detail}=image;
      const status=image.status==='unresolved'?'unresolved':image.pixel_sum===0?'zero':'signal';
      if(status==='unresolved')return {...detail,center,status,pixel_sum:null,
        received_fraction_estimate:null,estimated_quadrature_error:null,
        tail_bound:image.density.kind==='uniform_sphere_3d'||image.cutoff_sigma!==null?image.tail_bound:null};
      return {...detail,center,status};
    });
    const detail={...pose,illumination,integration_status,source_normal_distance_mm,panel,direct,
      crystal_to_lab:f.crystal_to_lab,algorithm:f.algorithm,convention:f.convention,
      integration_options:f.integration_options,reflections:diagnostics};
    if(illumination.status==='unresolved'||integration_status!=='resolved'||diagnostics.some(d=>d.status==='not_computed')){
      throw new Incomplete(detail,pose.id);
    }
    const pixel_sum=images.reduce((n,i)=>n+i.pixel_sum,0);
    const encoded=json({...detail,pixel_sum});
    const stem='frame-'+String(pose.index).padStart(5,'0');
    const raw=stem+'.f64',report=stem+'.json';
    const computed=performance.now();
    out.chunks(raw,strips(grid.roi,images.map(i=>i.tile)),bytes);
    out.write(report,encoded);
    calculation_ms+=computed-t;
    write_ms+=performance.now()-computed;
    return {...pose,raw,report,bytes,status:'complete',illumination:illumination.status,
      pixel_sum,signal_count:images.filter(i=>i.pixel_sum>0).length};
  }
  for(const pose of poses){
    try { frames.push(step(pose)); }
    catch(e){
      if(!(e instanceof Incomplete||e instanceof ReciprocalRangeError))throw e;
      const diagnostics=e instanceof Incomplete?e.details:{
        ...pose,integration_status:'unresolved',reason:e.message,hkl:e.hkl,
        reflections:requested.map(hkl=>{
          const candidate=byIndex.get(hkl.join());
          const status=!candidate?'not_enumerated':candidate.hkl.join()===e.hkl.join()?'unresolved':
            all.indexOf(candidate)>all.indexOf(byIndex.get(e.hkl.join())!)?'not_computed':'unavailable';
          return {hkl,status,pixel_sum:null};
        })
      };
      throw new Incomplete({completed:poses.slice(0,pose.index).map(p=>p.id),failed:pose.id,
        not_computed:poses.slice(pose.index+1).map(p=>p.id),diagnostics},pose.id);
    }
  }
  const metrics={calculation_ms,write_ms,total_ms:performance.now()-start,peak_live_tile_bytes:peakLiveTileBytes,
    initial_array_bytes:memoryStart,max_rss_kib:process.resourceUsage().maxRSS,raw_bytes:bytes*frames.length};
  const summary={grid,axis:r.axis,sign:r.sign,psi0_deg:r.psi0_deg,source:r.source,
    selection:r.hkls?'subset':'all',frame_count:poses.length,frames,metrics};
  out.finish(command,summary);
  return summary;
}
