import * as T from 'three';
import type { Device, SceneConfig } from '../core';
import { illustrativeBed,railFrames,railHome,stations } from '../core/lab-rails';
import { parts,group,silver,bright,steel,ink,blue,navy,gold,type Register } from './hardware';
import { panelCradle } from './panel-cradle';

export type PoseRails=(state:ReturnType<typeof railFrames>)=>void;

// Keep all moving coordinates out of the construction key. Retain offsets which
// change the actual housing or a fixed panel shim, including custom installations.
export function railStructure(c:SceneConfig){
  const {table,bank,rotary,rails}=railFrames(c);
  const frames=c.assembly.frames.map(f=>{
    if(f===bank)return {...f,mount:{...f.mount,position_mm:null}};
    if(f===table)return {...f,mount:{...f.mount,position_mm:null},motion:{...f.motion,center_mm:null}};
    return f;
  });
  const devices=c.devices.devices.map(d=>d!==rotary?d:{
    ...d,visual:{...d.visual,size_mm:[d.visual.size_mm[0],d.visual.size_mm[2]],offset_mm:null},
  });
  return [devices,{...c.assembly,frames,lab_rails:[rails.rotary_id,rails.support_id,rails.panel_zero_y_mm]}];
}

export function samplePlatform(lab:T.Group,rotating:T.Group,d:Device,register:Register,brush:T.Texture):PoseRails{
  const {box,drum}=parts(register,brush);
  const bed=group(lab,'sample-bed'),sled=group(bed,'sample-sled'),lift=group(sled,'sample-lift');
  const [w,,depth]=d.visual.size_mm;
  // Heights below are in the 670 mm reference envelope. The travel telescopes inside the casing.
  box(bed,'sample-rail',[1920,62,610],[0,31,0],silver,6);
  for(const sign of [-1,1]){
    box(bed,'guide-channel',[1890,8,60],[0,66,sign*223],ink);
    box(bed,'sample-guide',[1880,26,30],[0,83,sign*223],steel);
    box(bed,'edge-trim',[1920,12,22],[0,68,sign*289],bright);
    for(const x of [-866,-554,-242,70,382,694,860]){
      box(bed,'caution',[61,3,25],[x,75.5,sign*289],gold);
      box(bed,'caution-end',[21,3,25],[x+41,75.5,sign*289],ink);
    }
    box(sled,'runner',[390,24,68],[0,108,sign*223],steel);
  }
  drum(bed,'lead-screw',13,1830,[0,82,0],steel,'x');
  box(bed,'screw-end',[44,62,80],[918,80,0],steel,3);
  box(bed,'drive-coupling',[54,67,105],[-921,74,0],steel,5);
  box(bed,'travel-motor',[115,87,90],[-1005,76,0],ink,6);
  box(sled,'carriage',[595,38,556],[0,139,0],silver,5);
  box(sled,'lower-casing',[484,205,435],[0,260.5,0],silver,9);
  box(sled,'seam',[487,10,438],[0,360,0],steel);
  box(sled,'lift-collar',[472,26,430],[0,378,0],bright,4);
  // Sleeve overlaps the stationary casing even at +100.
  box(lift,'telescoping',[428,170,386],[0,368,0],steel,5);
  box(lift,'upper-casing',[494,96,448],[0,501,0],silver,6);
  box(lift,'lift-cap',[524,24,469],[0,561,0],bright);
  box(lift,'drive',[140,73,82],[144,495,-260],ink,5);
  box(lift,'drive-flange',[49,83,92],[71,495,-260],steel);
  drum(lift,'rotary-base',218,37,[0,591.5,0],steel);
  drum(lift,'bearing',210,12,[0,616,0],ink);
  const top=group(rotating,'sample-platter');
  drum(top,'turntable',200,24,[0,-36,0],silver);
  box(top,'body',[w,24,depth],[0,-12,0],bright,3);
  return ({rotary,table,center})=>{
    const {size_mm:size,offset_mm:offset=[0,0,0]}=rotary.visual;
    const rise=table.mount.position_mm[1]-rotary.elevation!.base_mount_y_mm;
    const topY=offset[1]+size[1]/2;
    const h=Math.max(1,size[1]-rise)/670;
    top.position.set(offset[0],topY,offset[2]);top.scale.y=h;
    bed.position.set(-489,table.mount.position_mm[1]+topY-size[1],center[2]);bed.scale.y=h;
    sled.position.x=center[0]+489;lift.position.y=rise/h;
  };
}

export function detectorPlatform(lab:T.Group,support:T.Group,envelope:T.Box3,bolts:T.Vector3[],zeroY:number,register:Register,brush:T.Texture):PoseRails{
  const {box,drum,fasteners}=parts(register,brush);
  const fixed=group(lab,'bank-bed'),bank=group(lab,'bank-carriage');
  const midZ=illustrativeBed.centerZ,pitch=(stations.panel-stations.camera)/2;
  fixed.position.set(railHome.bank_x-pitch,0,midZ);
  // Two transverse rails support the whole travelling rack.
  for(const sign of [-1,1]){
    const z=sign*918;
    box(fixed,'bank-rail',[3257,116,246],[0,99,z],navy,7);
    // Stack the two profiles flush with the shoe at Y=183. Overlapping
    // near-coplanar faces flicker at overview distances.
    box(fixed,'bank-guide',[3240,21,86],[0,167.5,z],steel);
    box(fixed,'bank-track',[3240,5,38],[0,180.5,z],bright);
    for(const x of [-1480,-500,500,1480])box(fixed,'rail-foot',[214,41,312],[x,20.5,z],ink);
    box(bank,'bank-shoe',[1795,55,205],[0,210.5,z],steel);
    box(bank,'cross-member',[1795,99,115],[0,287.5,sign*1240],navy);
  }
  for(const x of [-850,-275,275,850])box(fixed,'tie',[106,86,1700],[x,93,0],blue);
  const seat=(key:string,x:number)=>{
    const {length,seatDepth:depth,seatOffset:z}=illustrativeBed;
    for(const sign of [-1,1]){
      box(bank,key+'-rail',[105,105,length],[x+sign*190,290.5,0],blue,4);
      box(bank,key+'-guide',[45,19,length],[x+sign*190,352.5,0],silver);
      box(bank,key+'-running-strip',[21,5,length],[x+sign*190,364.5,0],steel);
      box(bank,key+'-flange',[18,18,length],[x+sign*228,351,0],navy);
    }
    drum(bank,key+'-screw',13,length-100,[x,318,0],steel,'z');
    box(bank,key+'-end',[78,68,82],[x,312,55-length/2],steel,4);
    box(bank,key+'-motor',[112,98,142],[x,318,length/2],ink,6);
    const sled=group(bank,key+'-sled');sled.position.x=x;
    box(sled,key+'-carriage',[540,42,depth],[0,388,z],steel,5);
    box(sled,key+'-base',[508,320,depth-34],[0,569,z],silver,8);
    const front=z-depth/2+17;
    box(sled,key+'-joint',[2,295,1],[0,568,front],steel);
    box(sled,key+'-seam',[512,9,depth-30],[0,727,z],bright);
    fasteners(sled,[-132,-78,81,134].flatMap(y=>[-13,13].map(x=>[x,569+y,front] as [number,number,number])));
    box(sled,key+'-collar',[506,106,depth-40],[0,784,z],silver,4);
    const top=group(sled,key+'-lift');
    box(top,key+'-sleeve',[465,150,depth-80],[0,849,z],steel,6);
    box(top,key+'-upper',[508,80,depth-34],[0,964,z],silver,5);
    box(top,key+'-cap',[540,26,depth],[0,1017,z],bright,3);
    if(key==='panel'){
      for(let i=-7;i<=7;i++){
        box(top,'deck-groove',[7,2,218],[i*34,1029.3,240],ink,1);
      }
      for(const x of [-239,239])box(top,'deck-trim',[8,2,depth-28],[x,1029.3,z],steel);
    }
    return {sled,top};
  };
  const panel=seat('panel',pitch),middle=seat('middle',0),camera=seat('camera',-pitch);
  box(middle.top,'vacant-pad',[292,12,260],[0,1036,75],steel);
  for(const x of [-127,127])box(middle.top,'locator',[18,14,208],[x,1049,75],bright);
  drum(camera.top,'camera-turntable',185,48,[0,1054,75],steel);
  drum(camera.top,'camera-ring',179,24,[0,1090,75],bright);
  for(let i=0;i<8;i++){
    const angle=i*Math.PI/4;
    const tab=box(camera.top,'camera-radial-clamp',[40,31,14],[180*Math.sin(angle),1065,75+180*Math.cos(angle)],ink,2);
    tab.rotation.y=angle;
  }
  fasteners(camera.top,Array.from({length:12},(_,i)=>[149*Math.sin(i*Math.PI/6),1102,75+149*Math.cos(i*Math.PI/6)]),'y',5);
  box(camera.top,'camera-column',[88,585,78],[0,1394.5,189],silver,5);
  box(camera.top,'camera-slide',[27,560,9],[0,1396,149],steel);
  box(camera.top,'camera-head',[235,204,211],[0,1380,51],ink,11);
  for(const side of [-1,1])box(camera.top,'camera-drive',[44,89,112],[side*131,1366,29],ink,5);
  box(camera.top,'camera-cover',[186,140,195],[0,1550,57],bright,7);
  box(camera.top,'camera-shelf',[274,8,245],[0,1482,60],ink,2);
  box(camera.top,'camera-port',[58,56,19],[0,1536,-50],ink,2);
  for(const x of [-32,32])box(camera.top,'camera-flute',[5,568,4],[x,1394,149],ink);
  fasteners(camera.top,[[-77,1504,-41],[77,1504,-41],[-77,1604,-41],[77,1604,-41]]);
  drum(camera.top,'camera-lens',69,46,[0,1380,-72],steel,'z');
  drum(camera.top,'camera-aperture',51,17,[0,1380,-103],ink,'z');
  const shield=panelCradle(support,envelope,bolts,zeroY,register,brush);
  return ({rails:r,position:[x,y,z]})=>{
    bank.position.set(x-pitch,0,midZ);
    panel.sled.position.z=z-midZ;panel.top.position.y=y-r.panel_zero_y_mm;
    middle.sled.position.z=-r.middle_z;middle.top.position.y=r.middle_y;
    camera.sled.position.z=-r.camera_z;camera.top.position.y=r.camera_y;
    shield(r.panel_shield==='lowered');
  };
}
