import * as T from 'three';
import type { Vec3 } from '../core';
import { parts,group,bright,silver,steel,ink,type Register } from './hardware';

// ENG1 imp13 supplies the proportions. The actual opening and attachment
// points are driven by the installed panel, including tilt and pixel extent.
function pullHandle(pitch:number,standOff:number){
  const path=new T.CurvePath<T.Vector3>(),r=9;
  const v=(y:number,z:number)=>new T.Vector3(0,y,-z);
  const half=pitch/2;
  path.add(new T.LineCurve3(v(-half,0),v(-half,standOff-r)));
  path.add(new T.QuadraticBezierCurve3(v(-half,standOff-r),v(-half,standOff),v(r-half,standOff)));
  path.add(new T.LineCurve3(v(r-half,standOff),v(half-r,standOff)));
  path.add(new T.QuadraticBezierCurve3(v(half-r,standOff),v(half,standOff),v(half,standOff-r)));
  path.add(new T.LineCurve3(v(half,standOff-r),v(half,0)));
  return new T.TubeGeometry(path,40,4,12,false);
}

function slottedFoot(width:number,depth:number){
  const x=width/2,z=depth/2,c=7;
  const shape=new T.Shape();
  shape.moveTo(-x+c,-z);shape.lineTo(x-c,-z);shape.lineTo(x,-z+c);shape.lineTo(x,z-c);
  shape.lineTo(x-c,z);shape.lineTo(-x+c,z);shape.lineTo(-x,z-c);shape.lineTo(-x,-z+c);shape.closePath();
  for(const fraction of [-.36,-.12,.12,.36]){
    const slot=new T.Path(),cx=width*fraction,span=width*.084;
    slot.absarc(cx+span,z-24,5,-Math.PI/2,Math.PI/2,false);
    slot.absarc(cx-span,z-24,5,Math.PI/2,3*Math.PI/2,false);
    shape.holes.push(slot);
  }
  return new T.ExtrudeGeometry(shape,{depth:18,bevelEnabled:false,curveSegments:8}).rotateX(-Math.PI/2);
}

export function panelCradle(support:T.Group,envelope:T.Box3,bolts:T.Vector3[],zeroY:number,register:Register,brush:T.Texture){
  const {box,drum,mat,fasteners}=parts(register,brush);
  const center=envelope.getCenter(new T.Vector3()),size=envelope.getSize(new T.Vector3());
  const cradle=group(support,'panel-cradle');cradle.position.copy(center);
  const bottom=1030-zeroY-center.y,deck=bottom+18;
  const front=-size.z/2-5,rear=size.z/2+2;
  const halfX=Math.max(230,size.x/2)+8,halfY=Math.max(230,size.y/2)+10;
  const travel=halfY*2+8,top=halfY+175,span=top-deck;
  cradle.userData.raisedTop=travel+halfY;
  const width=2*halfX+64,depth=rear+74-front+66;
  register(cradle,slottedFoot(width,depth),mat(bright),[0,bottom,front-66+depth/2],'cradle-foot');
  for(const fraction of [-.36,-.12,.12,.36]){
    const x=fraction*width;
    box(cradle,'slot-bed',[width*.19,2,12],[x,bottom+14,front-42],ink);
    drum(cradle,'slot-nut',4,4,[x,bottom+17,front-42],steel);
  }

  // The tracks stop just above the active window. Only the lower ends
  // of the raised shield engage the runners, as in the open front view.
  const face=group(cradle,'panel-shield');face.position.z=front;
  const slide=group(face,'shield-slide');
  const railX=halfX+18,plateX=halfX+9.5;
  box(slide,'shield-plate',[2*plateX,2*halfY,8],[0,0,-4],silver,1.6);
  box(cradle,'guide-bridge',[width,157,12],[0,top-78.5,front+6],silver,1);
  const sill=Math.max(1,-size.y/2-deck-5);
  box(cradle,'shield-sill',[width,sill,12],[0,deck+sill/2,front+6],silver,1);
  const plateStuds:Vec3[]=[];
  for(const sign of [-1,1]){
    const railStuds:Vec3[]=[];
    const x=sign*railX;
    box(face,'shield-upright',[22,span,12],[sign*(halfX+21),deck+span/2,-6],silver,1);
    box(face,'shield-channel',[15,span-16,3],[x,deck+span/2,-13.5],ink);
    box(face,'shield-guide',[10,span-16,4],[x,deck+span/2,-17],bright,.7);
    box(face,'shield-foot',[16,68,34],[sign*(halfX+24),deck+34,-20],bright,3);
    for(let i=0;i<=8;i++)railStuds.push([x,deck+79+i*(span-100)/8,-19.3]);
    fasteners(face,railStuds,'z',2.7);
    for(const y of [-halfY+26,-halfY+108]){
      box(slide,'shield-slider',[26,36,8],[sign*(halfX+10),y,-23],steel,2);
      box(slide,'shield-tab',[14,36,14],[sign*(halfX+1),y,-15],bright,1);
      for(const dy of [-10,10])plateStuds.push([sign*(halfX+4),y+dy,-27.5]);
    }
    const handleX=sign*(plateX-30),handleY=-halfY+136;
    register(slide,pullHandle(118,38),mat(bright),[handleX,handleY,-10],'shield-grip');
    for(const dy of [-59,59]){
      const y=handleY+dy;
      box(slide,'handle-foot',[16,28,6],[handleX,y,-11],bright,2);
      plateStuds.push([handleX,y+Math.sign(dy)*9,-14.3]);
    }
    for(const y of [-halfY+11,halfY-11])for(const u of [.1,.55,.88])plateStuds.push([u*sign*plateX,y,-8.4]);
    for(let i=0;i<7;i++)plateStuds.push([sign*(plateX-12),-halfY+22+i*(halfY-22)/3,-8.4]);
  }
  fasteners(slide,plateStuds,'z',3);
  const latchX=halfX+28,latchY=halfY-40;
  register(face,pullHandle(66,31),mat(bright),[latchX,latchY,-15],'guide-latch');
  for(const dy of [-33,33])box(face,'latch-foot',[8,14,6],[latchX,latchY+dy,-15],steel,1);

  // A rear bridge over two broad cheeks leaves the central back exposed.
  // Only the four spacers reach the calibrated (possibly oblique) back.
  const holes=bolts.map(p=>p.clone().sub(center));
  const reach=Math.max(halfX+28,...holes.map(p=>Math.abs(p.x)+20));
  const gap=Math.max(0,Math.min(110,...holes.map(p=>Math.abs(p.x)-16)));
  const shoulder=Math.max(halfY-10,...holes.map(p=>p.y+20));
  box(cradle,'panel-bracket',[reach*2,top-shoulder,12],[0,(top+shoulder)/2,rear+6],silver,2);
  for(const sign of [-1,1]){
    const x=sign*(reach+gap)/2;
    box(cradle,'support-post',[reach-gap,shoulder-deck,12],[x,(shoulder+deck)/2,rear+6],silver,1.5);
    box(cradle,'rear-foot',[reach-gap,22,60],[x,deck+11,rear+42],silver,2);
    box(cradle,'rear-rib',[12,span-16,19],[sign*(reach-9),(top+deck)/2,rear+21.5],bright,1);
  }
  for(const p of holes){
    drum(cradle,'back-spacer',10,rear-p.z,[p.x,p.y,(rear+p.z)/2],silver,'z');
    drum(cradle,'back-washer',11,3,[p.x,p.y,rear+13.5],bright,'z');
    drum(cradle,'back-screw',6,5,[p.x,p.y,rear+17.5],ink,'z');
  }
  return (lowered:boolean)=>{slide.position.y=lowered?0:travel;};
}

// Printed marks on the white cover, independent of the beam hit.
export function markWindow(window:T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>,w:number,h:number){
  const colors=[0xe2e4e2,0xe9eae7,0xced2d2,0xe0e2de].flatMap(c=>new T.Color(c).toArray());
  window.geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  window.material.vertexColors=true;
  const x=w/2,y=h/2;
  const lines=new T.BufferGeometry();
  lines.setAttribute('position',new T.Float32BufferAttribute([
    -.09*x,0,0,.09*x,0,0, 0,-.09*y,0,0,.09*y,0,
    -.94*x,0,0,-.4*x,0,0, .4*x,0,0,.94*x,0,0, 0,-.94*y,0,0,-.65*y,0,
  ],3));
  const print=new T.LineSegments(lines,new T.LineBasicMaterial({color:0x707778,transparent:true,opacity:.55,toneMapped:false}));
  print.position.z=-.4;window.add(print);
}

// The black service strip is attached to the detector, not the sliding shield.
export function panelEdge(panel:T.Group,size:Vec3,center:Vec3,register:Register,brush:T.Texture){
  const [w,h,d]=size,[cx,cy,cz]=center;
  if(h<300||w<250||d<16)return;
  const {box,drum,mat}=parts(register,brush);
  const edge=group(panel,'panel-edge');edge.position.set(cx+w/2,cy,cz);
  box(edge,'service-strip',[3,h-6,d-2],[1,0,0],ink,1);
  const y=h/2;
  box(edge,'data-bezel',[3,14,14],[3,y-56,0],bright);
  box(edge,'data-socket',[3,10,11],[4,y-56,0],ink);
  for(const level of [y-24,y-90,y-119]){
    drum(edge,'panel-socket',7,8,[6,level,0],bright,'x');
    drum(edge,'socket-insert',5,3,[11,level,0],ink,'x');
  }
  for(const level of [-y+32,-y+42])drum(edge,'indicator',2,1,[3,level,0],0x55bb85,'x');
  if(h>=400)for(const level of [-78,30]){
    register(edge,pullHandle(74,25).rotateY(-Math.PI/2),mat(silver),[3,level,0],'case-handle');
    for(const offset of [-37,37])box(edge,'case-grip-foot',[8,13,12],[5,level+offset,0],silver,1);
  }
}
