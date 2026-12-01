import { SceneError, type SceneConfig } from './types';

export function setRotaryElevation(c:SceneConfig,id:string,riseMm:number):void {
  const device=c.devices.devices.find(d=>d.id===id),frame=c.assembly.frames.find(f=>f.id===device?.output_frame);
  if(!device?.elevation||frame?.motion.kind!=='revolute')throw new SceneError('INVALID_DEVICE',id,'Expected an elevating rotary base');
  const y=device.elevation.base_mount_y_mm+riseMm,delta=y-frame.mount.position_mm[1];
  if(delta===0)return;
  frame.mount.position_mm[1]=y;
  frame.motion.center_mm[1]+=delta;
  const visual=device.visual,offset=visual.offset_mm??[0,0,0];
  visual.size_mm[1]+=delta;
  visual.offset_mm=[offset[0],offset[1]-delta/2,offset[2]];
}
