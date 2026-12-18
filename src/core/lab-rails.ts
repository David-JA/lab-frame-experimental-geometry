import { SceneError, type SceneConfig } from './types';

// Fixed LAB datum. Changing the incident beam never recalibrates a motor.
const travel=[-1000,1000] as const, lift=[-50,50] as const;
export const railLimits={
  sample_x:[0,1200], bank_x:[-650,650],
  panel_z:travel,panel_y:lift,middle_z:travel,middle_y:lift,camera_z:travel,camera_y:lift,
} as const;
export type RailAxis=keyof typeof railLimits;
export const railHome:Record<RailAxis,number>={
  sample_x:1089,bank_x:650,panel_z:0,panel_y:0,middle_z:0,middle_y:0,camera_z:0,camera_y:0,
};
export const stations={panel:650,pdf:450,camera:-465} as const;
const centerZ=1950,length=2800,seatDepth=600,seatOffset=75;
export const illustrativeBed={
  centerZ,length,seatDepth,seatOffset,
  minPanelZ:centerZ-(length-seatDepth)/2-seatOffset,
  maxPanelZ:centerZ+(length-seatDepth)/2-seatOffset,
};

function invalid(message:string):never {
  throw new SceneError('INVALID_RAIL','/assembly/lab_rails',message);
}
export function railFrames(c:SceneConfig){
  const rails=c.assembly.lab_rails;
  if(!rails)invalid('当前场景未配置实验室导轨');
  const device=(id:string)=>c.devices.devices.find(d=>d.id===id);
  const rotary=device(rails.rotary_id),support=device(rails.support_id);
  const frame=(id:string)=>c.assembly.frames.find(f=>f.id===id);
  if(rotary?.type!=='rotary'||!rotary.elevation||support?.type!=='detector_support')
    invalid('导轨需要关联升降旋转台与探测器支撑架');
  const table=frame(rotary.output_frame),bank=frame(support.output_frame);
  if(table?.motion.kind!=='revolute'||!bank)invalid('导轨安装坐标系无效');
  return {rails,rotary,table,center:table.motion.center_mm,bank,position:bank.mount.position_mm};
}

// Undo the exact endpoint construction before subtracting fractional LAB coordinates.
// For example 284.21715600000005 - (284.21715600000005 + 1000) rounds below -1000.
function panelReading(zero:number|undefined,z:number){
  if(zero===undefined)return undefined;
  for(const end of travel)if(z===zero-end)return end;
  return zero-z;
}
export function railReadings(c:SceneConfig){
  const {rails:r,center,position:[x,y,z]}=railFrames(c);
  return {
    sample_x:center[0]+railHome.sample_x,bank_x:stations.panel-x,
    panel_y:y-r.panel_zero_y_mm,panel_z:panelReading(r.panel_zero_z_mm,z),
    middle_z:r.middle_z,middle_y:r.middle_y,camera_z:r.camera_z,camera_y:r.camera_y,
  };
}
function check(axis:RailAxis,value:number){
  const [lo,hi]=railLimits[axis];
  if(!Number.isFinite(value)||value<lo||value>hi)invalid(axis+' 行程为 '+lo+' 至 '+hi+' mm');
}
export function validateRails(c:SceneConfig){
  const readings=railReadings(c);
  for(const id of Object.keys(railLimits) as RailAxis[]){
    const value=readings[id];
    if(value!==undefined)check(id,value);
  }
}

// Operate on a candidate snapshot. Scene.restore_state commits the entire edit atomically.
export function setRail(c:SceneConfig,id:RailAxis,value:number){
  check(id,value);
  const {rails,table,center,position}=railFrames(c);
  switch(id){
    case 'sample_x':{
      const x=value-railHome.sample_x;
      table.mount.position_mm[0]+=x-center[0];center[0]=x;break;
    }
    case 'bank_x':position[0]=stations.panel-value;break;
    case 'panel_y':position[1]=rails.panel_zero_y_mm+value;break;
    case 'panel_z':
      if(rails.panel_zero_z_mm===undefined)invalid('请先关联平板当前位置的纵轨读数');
      position[2]=rails.panel_zero_z_mm-value;break;
    default:rails[id]=value;
  }
}

export function linkPanelReading(c:SceneConfig,value?:number){
  const {rails,position}=railFrames(c);
  if(value===undefined){delete rails.panel_zero_z_mm;return;}
  check('panel_z',value);
  rails.panel_zero_z_mm=position[2]+value;
}
