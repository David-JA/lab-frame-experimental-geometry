import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Device, SceneConfig, Vec3 } from '../core';
import { illustrativeBed,railFrames,railHome,stations } from '../core/lab-rails';
import { surfaceMaterial,type Finish } from './appearance';

type Register=(parent:T.Group|string,geometry:T.BufferGeometry,material:T.MeshStandardMaterial,
  position:Vec3,part:string)=>T.Mesh;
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

const silver=0xb9c5ce, bright=0xdce3e6,steel=0x667886,ink=0x202c37,blue=0x214668,navy=0x162f4a,gold=0xffb63c;
function group(parent:T.Group,name:string){
  const g=new T.Group();g.name=name;parent.add(g);return g;
}
function parts(register:Register,brush:T.Texture){
  const mat=(color:number,finish:Finish=color===blue||color===navy||color===gold?'coated':color===ink?'graphite':'alloy')=>{
    const result=surfaceMaterial(finish,color,brush);
    if(finish==='coated')result.color.setHex(color);
    return result;
  };
  const box=(g:T.Group,name:string,size:Vec3,at:Vec3,color:number,radius=0)=>
    register(g,radius?new RoundedBoxGeometry(...size,1,radius):new T.BoxGeometry(...size),mat(color),at,name);
  const drum=(g:T.Group,name:string,r:number,h:number,at:Vec3,color:number,along:'x'|'y'|'z'='y')=>{
    const geo=new T.CylinderGeometry(r,r,h,along==='y'?48:20);
    if(along==='x')geo.rotateZ(Math.PI/2);
    if(along==='z')geo.rotateX(Math.PI/2);
    return register(g,geo,mat(color),at,name);
  };
  return {box,drum};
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

// The shield runs vertically on the support, independent of the calibrated panel tilt.
// The projected envelope contains both the full housing and the outer pixel edges.
function panelCradle(support:T.Group,envelope:T.Box3,bolts:T.Vector3[],zeroY:number,register:Register,brush:T.Texture){
  const {box,drum}=parts(register,brush);
  const center=envelope.getCenter(new T.Vector3()),size=envelope.getSize(new T.Vector3());
  const cradle=group(support,'panel-cradle');cradle.position.copy(center);
  const bottom=1030-zeroY-center.y,deck=bottom+18;
  // Set the downstream faces of the guides and shutter 5 mm upstream of
  // the nearest point on the installed panel (including its calibrated tilt).
  const clearance=5,halfThickness=5;
  const front=-size.z/2-clearance-halfThickness,rear=size.z/2+2;
  const halfX=size.x/2+8,halfY=size.y/2+10,travel=halfY*2+18;
  const top=travel+halfY+16,span=top-deck;
  const depth=rear+114-front+79;
  box(cradle,'cradle-foot',[2*halfX+40,18,depth],[0,bottom+9,front-79+depth/2],steel,4);
  // Front leg of the U. Fixed guide channels sit outside the aperture.
  const face=group(cradle,'panel-shield');face.position.z=front;
  const slide=group(face,'shield-slide');
  box(slide,'shield-plate',[2*halfX+8,2*halfY,2*halfThickness],[0,0,0],silver,3);
  for(const sign of [-1,1]){
    const x=sign*(halfX+10);
    box(face,'shield-upright',[16,span,26],[sign*(halfX+12),(deck+top)/2,-8],steel,2);
    box(face,'shield-channel',[5,span,4],[sign*(halfX+1.5),(deck+top)/2,-7],ink);
    box(face,'shield-guide',[18,span,5],[x,(deck+top)/2,-23.5],bright,1);
    box(face,'shield-foot',[35,52,72],[sign*(halfX+2),deck+26,-31],silver,3);
    for(const y of [deck+72,-halfY,halfY,top-28]){
      drum(face,'guide-bolt',4,4,[x,y,-28],ink,'z');
    }
    box(slide,'shield-batten',[2*halfX-8,18,6],[0,sign*(halfY-12),-8],steel,2);
    for(const side of [-1,1]){
      const bx=side*(halfX-14),by=sign*(halfY-12);
      box(slide,'shield-slider',[20,38,10],[bx,sign*(halfY-21),-10],ink,2);
      drum(slide,'slider-bolt',4,4,[bx,by,-17],bright,'z');
    }
  }
  box(face,'guide-bridge',[2*halfX+40,18,32],[0,top+9,-11],steel,2);
  box(face,'shield-sill',[2*halfX-32,36,18],[0,deck+18,-4],silver);
  box(slide,'shield-grip',[104,16,16],[0,-halfY+32,-13],ink,3);
  box(slide,'shield-marker',[52,7,2],[0,-halfY+32,-22],gold);
  // Rear leg. Standoffs terminate at the four mounting points on the panel back.
  const holes=bolts.map(p=>p.clone().sub(center));
  const reachX=Math.max(90,...holes.map(p=>Math.abs(p.x)))+22;
  const reachY=Math.max(76,...holes.map(p=>Math.abs(p.y)))+22;
  box(cradle,'panel-bracket',[2*reachX,2*reachY,16],[0,0,rear+8],steel,4);
  for(const p of holes){
    drum(cradle,'back-spacer',10,rear-p.z,[p.x,p.y,(rear+p.z)/2],silver,'z');
    drum(cradle,'back-washer',13,4,[p.x,p.y,rear+18],bright,'z');
    drum(cradle,'back-screw',7,7,[p.x,p.y,rear+23.5],ink,'z');
  }
  for(const side of [-1,1]){
    const x=side*reachX*.5;
    box(cradle,'support-post',[42,reachY-deck,54],[x,(reachY+deck)/2,rear+43],silver,3);
    box(cradle,'rear-rib',[18,reachY-deck,5],[x,(reachY+deck)/2,rear+72.5],steel);
    box(cradle,'rear-foot',[70,34,94],[x,deck+17,rear+56],silver,3);
  }
  return (lowered:boolean)=>{slide.position.y=lowered?0:travel;};
}

export function detectorPlatform(lab:T.Group,support:T.Group,envelope:T.Box3,bolts:T.Vector3[],zeroY:number,register:Register,brush:T.Texture):PoseRails{
  const {box,drum}=parts(register,brush);
  const fixed=group(lab,'bank-bed'),bank=group(lab,'bank-carriage');
  const midZ=illustrativeBed.centerZ,pitch=(stations.panel-stations.camera)/2;
  fixed.position.set(railHome.bank_x-pitch,0,midZ);
  // Two transverse rails support the whole travelling rack.
  for(const sign of [-1,1]){
    const z=sign*918;
    box(fixed,'bank-rail',[3257,116,246],[0,99,z],navy,7);
    box(fixed,'bank-guide',[3240,26,86],[0,170,z],steel);
    for(const x of [-1480,-500,500,1480])box(fixed,'rail-foot',[214,41,312],[x,20.5,z],ink);
    box(bank,'bank-shoe',[1795,55,205],[0,210.5,z],steel);
    box(bank,'cross-member',[1795,99,115],[0,287.5,sign*1240],navy);
  }
  for(const x of [-850,-275,275,850])box(fixed,'tie',[106,86,1700],[x,93,0],blue);
  const seat=(key:string,x:number)=>{
    const {length,seatDepth:depth,seatOffset:z}=illustrativeBed;
    for(const sign of [-1,1]){
      box(bank,key+'-rail',[105,105,length],[x+sign*190,290.5,0],blue,4);
      box(bank,key+'-guide',[45,24,length],[x+sign*190,355,0],silver);
    }
    drum(bank,key+'-screw',13,length-100,[x,318,0],steel,'z');
    box(bank,key+'-end',[78,68,82],[x,312,55-length/2],steel,4);
    box(bank,key+'-motor',[112,98,142],[x,318,length/2],ink,6);
    const sled=group(bank,key+'-sled');sled.position.x=x;
    box(sled,key+'-carriage',[540,42,depth],[0,388,z],steel,5);
    box(sled,key+'-base',[508,320,depth-34],[0,569,z],silver,8);
    box(sled,key+'-inset',[195,15,5],[0,672,z-depth/2+15],steel);
    box(sled,key+'-badge',[82,21,7],[0,672,z-depth/2+13],navy);
    box(sled,key+'-seam',[512,16,depth-30],[0,723,z],steel);
    box(sled,key+'-collar',[506,106,depth-40],[0,784,z],silver,4);
    const top=group(sled,key+'-lift');
    box(top,key+'-sleeve',[465,150,depth-80],[0,849,z],steel,6);
    box(top,key+'-upper',[508,80,depth-34],[0,964,z],silver,5);
    box(top,key+'-cap',[540,26,depth],[0,1017,z],bright,3);
    return {sled,top};
  };
  const panel=seat('panel',pitch),middle=seat('middle',0),camera=seat('camera',-pitch);
  box(middle.top,'vacant-pad',[292,12,260],[0,1036,75],steel);
  for(const x of [-127,127])box(middle.top,'locator',[18,14,208],[x,1049,75],bright);
  drum(camera.top,'camera-turntable',185,48,[0,1054,75],steel);
  drum(camera.top,'camera-ring',179,24,[0,1090,75],bright);
  box(camera.top,'camera-column',[88,585,78],[0,1394.5,189],silver,5);
  box(camera.top,'camera-slide',[27,560,9],[0,1396,149],steel);
  box(camera.top,'camera-head',[235,204,211],[0,1380,51],ink,11);
  for(const side of [-1,1])box(camera.top,'camera-drive',[44,89,112],[side*131,1366,29],ink,5);
  box(camera.top,'camera-cover',[186,140,195],[0,1550,57],bright,7);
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
