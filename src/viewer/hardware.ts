import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Vec3 } from '../core';
import { surfaceMaterial,type Finish } from './appearance';

export type Register=(parent:T.Group|string,geometry:T.BufferGeometry,material:T.MeshStandardMaterial,
  position:Vec3,part:string)=>T.Mesh;

export const silver=0xb9c5ce, bright=0xdce3e6,steel=0x667886,ink=0x202c37,blue=0x214668,navy=0x162f4a,gold=0xffb63c;
export function group(parent:T.Group,name:string){
  const g=new T.Group();g.name=name;parent.add(g);return g;
}
export function parts(register:Register,brush:T.Texture){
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
  // Repeated fasteners on the same rigid surface share one draw call.
  const fasteners=(g:T.Group,at:Vec3[],along:'z'|'y'|'x'='z',radius=3.5)=>{
    const batch=(r:number,h:number,n:number,color:number,offset:number)=>{
      const geo=new T.CylinderGeometry(r,r,h,n);
      if(along==='z')geo.rotateX(Math.PI/2);
      if(along==='x')geo.rotateZ(Math.PI/2);
      const copies=at.map(([x,y,z])=>geo.clone().translate(x,y,z));
      register(g,mergeGeometries(copies),mat(color),along==='z'?[0,0,-offset]:along==='y'?[0,offset,0]:[offset,0,0],'socket-heads');
    };
    batch(radius,1.4,12,steel,0);batch(radius*.54,.5,6,ink,.75);
  };
  return {box,drum,mat,fasteners};
}
