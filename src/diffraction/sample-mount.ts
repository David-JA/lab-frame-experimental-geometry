import { load_scene } from '../core/scene';
import { add, direction, dot, scale } from '../core/math';
import { setRotaryElevation } from '../core/rotary-elevation';
import type { Device, DiffractionSettings, SceneConfig, Vec3 } from '../core/types';

const localZ:Vec3=[0,0,1];
const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));

function bottomInSample(sample:Device,p?:DiffractionSettings):number {
  return p?.sample_id===sample.id
    ?sample.crystal!.center_s_mm[2]-p.sample_shape.size_mm[2]/2
    :(sample.visual.offset_mm?.[2]??0)-sample.visual.size_mm[2]/2;
}

/** Change the actual mount and preserve the previous center as far as the declared travel allows. */
export interface Compensation { axis:string; requested_mm:number; applied_mm:number; limited:boolean }
export function adjustSampleMount(c:SceneConfig,previous?:DiffractionSettings,report?:Compensation[]):void {
  const mount=c.assembly.sample_mount,current=c.diffraction;
  if(!mount||!current)return;
  const scene=load_scene(c),frames=c.assembly.frames,devices=c.devices.devices;
  const sample=c.devices.devices.find(d=>d.id===mount.sample_id)!;
  const delta=bottomInSample(sample,previous)-bottomInSample(sample,current);
  if(delta===0)return;

  const installed=frames.find(f=>f.id===sample.output_frame)!;
  const sampleShift=scale(direction(scene.get_local_transform(installed.id),localZ),delta);
  installed.mount.position_mm=add(installed.mount.position_mm,sampleShift);
  // Changing the preview object can also change which shape renders here. Leave the shared stages in place.
  if(previous?.sample_id!==sample.id||current.sample_id!==sample.id)return;

  const shiftLab=direction(scene.get_frame_transform('LAB',installed.parent).matrix,sampleShift);
  const zDevice=devices.find(d=>d.id===mount.z_stage_id)!;
  const zFrame=frames.find(f=>f.id===zDevice.output_frame)!;
  if(zFrame.motion.kind!=='prismatic')return;
  const zAxisLab=direction(scene.get_frame_transform('LAB',zFrame.parent).matrix,localZ);
  const joint=zFrame.motion.joint,oldZ=c.experiment_state.joints[joint];
  const bounds=c.assembly.joints.find(j=>j.id===joint)?.limits;
  const requestedZ=oldZ-dot(shiftLab,zAxisLab);
  const newZ=bounds?clamp(requestedZ,...bounds):requestedZ;
  c.experiment_state.joints[joint]=newZ;
  report?.push({axis:joint,requested_mm:requestedZ,applied_mm:newZ,limited:newZ!==requestedZ});

  const remainingY=shiftLab[1]+(newZ-oldZ)*zAxisLab[1];
  if(Math.abs(remainingY)<1e-9)return;
  const rotary=devices.find(d=>d.id===mount.rotary_id)!;
  const rotaryFrame=frames.find(f=>f.id===rotary.output_frame)!;
  const {base_mount_y_mm,travel_mm}=rotary.elevation!;
  const oldRise=rotaryFrame.mount.position_mm[1]-base_mount_y_mm;
  const requested=oldRise-remainingY, applied=clamp(requested,0,travel_mm);
  setRotaryElevation(c,rotary.id,applied);
  report?.push({axis:rotary.id+'.elevation',requested_mm:requested,applied_mm:applied,limited:requested!==applied});
}
