import { Matrix4, Quaternion, Vector3 } from 'three';
import { atoms, edges, opacity, sections, type CellPose, type Family, type PlaneGroup } from './cell-geometry';
import type { Vec3 } from '../core';

export const familyInk:Record<Family,string>={
  '111':'#49e4ca','200':'#83bbff','220':'#ffae64','311':'#d0a0ff',high:'#d4dce5'
};
const svgNS='http://www.w3.org/2000/svg';
function shape(tag:string,attrs:Record<string,number|string>,text?:string){
  const node=document.createElementNS(svgNS,tag);
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,String(value));
  if(text)node.textContent=text;
  return node;
}
function segment(a:Vector3,b:Vector3,color:string,width=1){
  return shape('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:color,'stroke-width':width});
}
function arrow(root:SVGElement,origin:Vector3,vector:Vector3,color:string){
  const tip=origin.clone().add(vector);
  const angle=Math.atan2(vector.y,vector.x)*180/Math.PI;
  if(Math.hypot(vector.x,vector.y)<7){
    root.append(shape('text',{x:tip.x,y:tip.y,fill:color},vector.z>0?'⊙':'⊗'));
  }else{
    root.append(segment(origin,tip,color,2),shape('path',{d:'M0 0L-8 -3.5V3.5Z',fill:color,transform:'translate('+tip.x+' '+tip.y+') rotate('+angle+')'}));
  }
}

// Orthographic view in screen coordinates. Only rotations propagate across
// scales. The crystallographic frame is row-major, the Three view column-major.
export function projectCell(root:SVGSVGElement,pose:CellPose,eye:Quaternion,groups:PlaneGroup[],all:PlaneGroup[]){
  const crystal=new Quaternion().setFromRotationMatrix(new Matrix4().fromArray(pose.matrix).transpose());
  const rotation=eye.clone().multiply(crystal);
  const large=!!root.closest('.large');
  root.setAttribute('viewBox',large?'0 0 376 286':'0 0 376 230');
  const center=new Vector3(185,large?143:115,0);
  const rotate=(p:Vec3,q:Quaternion)=>new Vector3(...p).applyQuaternion(q).multiply(new Vector3(1,-1,1));
  const point=(p:Vec3)=>rotate([p[0]-.5,p[1]-.5,p[2]-.5],rotation).multiplyScalar(large?148:121).add(center);
  const parts:{node:SVGElement;depth:number}[]=[];
  const overlay=shape('g',{class:'cell-marks'});
  for(const [a,b] of edges){
    const start=point(a),end=point(b);
    parts.push({node:segment(start,end,'#b3c9dc',1.25),depth:(start.z+end.z)/2});
  }
  for(const atom of atoms){
    const p=point(atom);
    parts.push({node:shape('circle',{class:'cell-atom',cx:p.x,cy:p.y,r:8+p.z*.017,fill:'url(#cell-silver)'}),depth:p.z});
  }
  const anchors:Vector3[]=[];
  groups.forEach((group,index)=>{
    const rank=all.indexOf(group),color=familyInk[group.family];
    const polygons=sections(group.hkl).map(layer=>layer.map(point));
    for(const poly of polygons){
      const node=shape('polygon',{points:poly.map(p=>p.x+','+p.y).join(' '),fill:color,stroke:color,
        'stroke-width':1.25,'fill-opacity':opacity(group.gray),'data-plane':group.id});
      parts.push({node,depth:poly.reduce((sum,p)=>sum+p.z,0)/poly.length});
    }
    const y=(large?46:30)+index*(large?64:54);
    // Several planes can share a corner. Prefer distinct points along edges.
    const candidates=polygons.flatMap(poly=>poly.flatMap((a,i)=>
      [.2,.5,.8].map(t=>a.clone().lerp(poly[(i+1)%poly.length],t))));
    const score=(p:Vector3)=>p.x-Math.abs(p.y-y)*.85-
      (anchors.some(a=>Math.hypot(a.x-p.x,a.y-p.y)<21)?200:0);
    const anchor=candidates.reduce((a,b)=>score(b)>score(a)?b:a);
    anchors.push(anchor);
    const mark=shape('g',{'data-plane':group.id});
    mark.append(segment(anchor,new Vector3(332,y),color),shape('circle',{cx:anchor.x,cy:anchor.y,r:3,fill:color}),
      shape('rect',{x:328,y:y-11,width:36,height:22,rx:7,fill:'#102535',stroke:color}),
      shape('text',{x:346,y,fill:color},String(rank+1)));
    overlay.append(mark);
  });
  const axes=shape('g',{class:'cell-directions'});
  const beam=rotate(pose.beam,eye).multiplyScalar(151);
  arrow(axes,center.clone().sub(beam),beam.clone().multiplyScalar(2),'#ffbd52');
  const origin=new Vector3(55,large?230:169);
  const labels:Vector3[]=[];
  for(const [i,color] of ['#ff9288','#68ebbc','#91bbff'].entries()){
    const axis:Vec3=[0,0,0];axis[i]=1;
    const dir=rotate(axis,rotation);
    arrow(axes,origin,dir.clone().multiplyScalar(31),color);
    const label=origin.clone().addScaledVector(dir,46);
    label.x=Math.max(21,label.x);
    if(Math.hypot(label.x-origin.x,label.y-origin.y)<16)label.y-=18;
    while(labels.some(p=>Math.abs(p.x-label.x)<38&&Math.abs(p.y-label.y)<14))label.y-=15;
    labels.push(label);
    axes.append(shape('text',{x:label.x,y:label.y,fill:color},'['+axis.join('')+']'));
  }
  axes.append(shape('circle',{cx:origin.x,cy:origin.y,r:2.5,fill:'white'}));
  root.querySelector('#cell-scene')!.replaceChildren(...parts.sort((a,b)=>a.depth-b.depth).map(p=>p.node),axes,overlay);
}
