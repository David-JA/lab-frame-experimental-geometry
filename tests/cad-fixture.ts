import * as T from 'three';
import {load_scene,type SceneConfig} from '../src/core';
import {withPreviewModel} from '../src/diffraction/presets';
import {lab_height_config} from '../src/example';
import {Linkages} from '../src/viewer/linkages';

export const config=()=>withPreviewModel(lab_height_config());
export const h=(c:SceneConfig)=>c.devices.devices.find(d=>d.id==='hexapod')!;
export const frame=(c:SceneConfig,id:string)=>c.assembly.frames.find(f=>f.id===id)!;

export function two(){
  const c=config();
  const bottom=structuredClone(frame(c,'H0')),top=structuredClone(frame(c,'H1'));
  bottom.id='base2';bottom.mount.position_mm[0]+=500;
  top.id='tip2';top.parent=bottom.id;
  if(top.motion.kind!=='six_dof')throw Error('fixture');
  top.motion.joints.forEach((name,i)=>{
    const id='other.'+i;
    c.assembly.joints.push({...c.assembly.joints.find(j=>j.id===name)!,id});
    c.experiment_state.joints[id]=i===1?10:0;
  });
  top.motion.joints=['other.0','other.1','other.2','other.3','other.4','other.5'];
  c.assembly.frames.push(bottom,top);
  c.devices.devices.push({...structuredClone(h(c)),id:'hex2',output_frame:top.id});
  const original=c.assembly.supports;
  c.assembly.supports=original.flatMap((s,i)=>[s,{...original[5-i],base_frame:bottom.id,moving_frame:top.id}]);
  return c;
}

export function rig(c:SceneConfig){
  const scene=load_scene(c),links=new Linkages();
  links.build(c,new T.Texture());
  links.pose(scene,c);
  const bodies=c.devices.devices.filter(d=>d.type==='hexapod').flatMap(d=>
    ['lower-disc','upper-disc','base-connector'].map(bodyPart=>{
      const mesh=new T.Mesh(new T.BoxGeometry());
      mesh.userData.bodyPart=bodyPart;mesh.add(new T.LineSegments());
      return {id:d.id,mesh};
    }));
  return {scene,links,bodies};
}
