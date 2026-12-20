import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

// All dimensions in mm. Build in the drawing plane, then turn CAD +Z to LAB +Y.
function plateProfile(upper:boolean){
  const [outer,cut,distance]=upper?[130,115,216.18516]:[174,161.4578,293.9656];
  const half=Math.acos((outer*outer+distance*distance-cut*cut)/(2*outer*distance));
  const span=Math.asin(outer*Math.sin(half)/cut);
  const shape=new T.Shape(),step=2*Math.PI/3;
  for(let i=0;i<3;i++){
    const angle=(upper?-1:1)*Math.PI/2+i*step;
    shape.absarc(distance*Math.cos(angle),distance*Math.sin(angle),cut,
      angle+Math.PI+span,angle+Math.PI-span,true);
    // Include the cardinal extrema explicitly so a coarser tessellation
    // still spans the nominal diameter used for framing and measurement.
    let from=angle+half;
    const end=angle+step-half;
    for(let q=Math.ceil(from/(Math.PI/2))*Math.PI/2;q<end;q+=Math.PI/2){
      shape.absarc(0,0,outer,from,q,false);
      from=q;
    }
    shape.absarc(0,0,outer,from,end,false);
  }
  const bore=(x:number,y:number,r:number)=>{
    const path=new T.Path();
    path.absarc(x,y,r,0,Math.PI*2,true);
    shape.holes.push(path);
  };
  if(upper){
    bore(0,0,40);
    for(let i=0;i<3;i++){
      const a=Math.PI/2+i*step;
      for(const r of [115,-90])bore(r*Math.cos(a),r*Math.sin(a),3.4);
      bore(-70*Math.cos(a),-70*Math.sin(a),2);
    }
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6;
      for(const [x,y] of [[50,0],[50,50]])bore(x*Math.cos(a)-y*Math.sin(a),x*Math.sin(a)+y*Math.cos(a),2.5);
    }
  }else{
    for(const side of [-1,1]){
      bore(side*150,0,5.5);
      for(const y of [-125,125])bore(side*75,y,5.5);
    }
    bore(165,0,4);
  }
  return shape;
}

// R15 blends join the R127 tray to the R100 cut-ins between the three pairs of feet.
function tray(){
  const shape=new T.Shape(),step=2*Math.PI/3;
  const a=Math.acos((167**2+112**2-115**2)/(2*167*112));
  const b=Math.asin(112*Math.sin(a)/115);
  for(let i=0;i<3;i++){
    const t=Math.PI/2+i*step,next=t+step;
    shape.absarc(167*Math.cos(t),167*Math.sin(t),100,t+Math.PI+b,t+Math.PI-b,true);
    shape.absarc(112*Math.cos(t+a),112*Math.sin(t+a),15,t-b,t+a,false);
    shape.absarc(0,0,127,t+a,t+step-a,false);
    shape.absarc(112*Math.cos(next-a),112*Math.sin(next-a),15,next-a,next+b,false);
  }
  return shape;
}

export function h840Plate(upper:boolean){
  const thickness=upper?18.2:30,bevel=1;
  // ExtrudeGeometry grows the outline and shrinks holes by bevelSize.
  const profile=plateProfile(upper);
  const pocket=tray();
  if(!upper)profile.holes.push(pocket);
  const geometry=new T.ExtrudeGeometry(profile,{depth:thickness-2*bevel,curveSegments:12,
    bevelEnabled:true,bevelSegments:1,bevelThickness:bevel,bevelSize:bevel,bevelOffset:-bevel});
  geometry.translate(0,0,bevel-thickness/2).rotateX(-Math.PI/2);
  // Extrusion UVs are in mm. Give the brushed finish the same scale on both plates.
  const uv=geometry.attributes.uv;
  for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)/70,uv.getY(i)/70);
  if(upper)return toCreasedNormals(geometry,.46);
  pocket.holes.push(new T.Path().absarc(0,0,40,0,2*Math.PI,true));
  const floor=new T.ExtrudeGeometry(pocket,{depth:20.5,bevelEnabled:false,curveSegments:12})
    .translate(0,0,-15).rotateX(-Math.PI/2);
  const p=new Parts();
  p.add(geometry,bright);
  p.add(floor,steel);
  for(let i=0;i<3;i++)for(const x of [-10,10]){
    const a=i*2*Math.PI/3;
    p.add(new RoundedBoxGeometry(9,3,26,1,1.5).translate(x,6.8,67).rotateY(a),gunmetal);
    for(const z of [50,84]){
      p.add(new T.CylinderGeometry(3,3,2,16).translate(x,6.5,z).rotateY(a),bright);
      p.add(new T.CylinderGeometry(1.5,1.5,1,6).translate(x,7.2,z).rotateY(a),ink);
    }
  }
  return toCreasedNormals(p.finish(),.46);
}

// Bake small parts into one vertex-coloured mesh per rigid section. No CAD
// assets, texture downloads or extra draw calls for individual fasteners.
class Parts {
  private pieces:T.BufferGeometry[]=[];
  add(g:T.BufferGeometry,shade:number){
    const mesh=g.index?g.toNonIndexed():g;
    const color=new T.Color(shade);
    const rgb=new T.BufferAttribute(new Float32Array(mesh.attributes.position.count*3),3);
    for(let i=0;i<rgb.count;i++)rgb.setXYZ(i,color.r,color.g,color.b);
    mesh.setAttribute('color',rgb);
    this.pieces.push(mesh);
  }
  finish(){return mergeGeometries(this.pieces);}
}

const bright=0xffffff,satin=0xd1d7dd,steel=0x8896a3,gunmetal=0x46525e,ink=0x19222d;

export function h840Port(){
  const p=new Parts();
  p.add(new RoundedBoxGeometry(94,29,10,1,1).translate(0,0,-134.5),satin);
  p.add(new RoundedBoxGeometry(91,26,1,1,.4).translate(0,0,-139.6),steel);
  p.add(new RoundedBoxGeometry(56,15,4,2,1.8).translate(0,0,-141),bright);
  p.add(new RoundedBoxGeometry(53,12,2,2,.9).translate(0,0,-142.3),ink);
  for(const side of [-1,1]){
    p.add(new T.CylinderGeometry(3.2,3.2,4,6).rotateX(Math.PI/2).translate(side*30.5,0,-141.5),bright);
    p.add(new T.CylinderGeometry(1.5,1.5,.5,12).rotateX(Math.PI/2).translate(side*30.5,0,-143.6),ink);
    for(const y of [-8,8])p.add(new T.CylinderGeometry(2,2,1,8).rotateX(Math.PI/2).translate(side*41,y,-140),gunmetal);
  }
  for(let row=-1;row<=1;row++)for(let i=-8;i<=8;i++){
    p.add(new T.CylinderGeometry(.72,.72,.6,8).rotateX(Math.PI/2).translate(i*2.85+row*.6,row*3,-143.5),satin);
  }
  return p.finish();
}

// Each y station is measured along the barrel axis from the lower face.
// Ends and collars stay rigid as the polished shaft slides into the barrel.
export const barrelLength=228,headLength=27;
export function h840End(upper:boolean){
  const p=new Parts();
  const drum=(bottom:number,top:number,r:number,shade:number,endRadius=r)=>{
    p.add(new T.CylinderGeometry(endRadius,r,top-bottom,32).translate(0,(bottom+top)/2,0),shade);
  };
  // Paired clevis ears, central block, transverse pivot and recessed pin caps.
  p.add(new RoundedBoxGeometry(15,15,17,1,2).translate(0,4,0),gunmetal);
  for(const sign of [-1,1]){
    p.add(new RoundedBoxGeometry(6,17,20,2,2.9).translate(sign*11,9,0),satin);
    for(const [r,x,h,color,n] of [[6.7,14,1,steel,24],[5.2,14.8,1,bright,24],[2.7,15.4,.5,ink,6]]){
      p.add(new T.CylinderGeometry(r,r,h,n).rotateZ(Math.PI/2).translate(sign*x,7,0),color);
    }
  }
  if(upper){
    drum(12,17,15,satin,12.25);
    drum(17,23,12.25,bright);
    drum(23,25,12.25,steel,11);
    drum(25,headLength,10,gunmetal);
  }else{
    drum(12,18,15,satin,18);
    drum(18,35,18,bright);
    drum(35,36,17.7,gunmetal);
    drum(36,109,18,satin);
    drum(109,110,17.6,gunmetal);
    drum(110,146,18,bright);
    drum(146,152,18,satin,15.5);
    drum(152,154,15.5,steel);
    drum(154,223,15.5,bright);
    drum(223,226,15.5,satin,15);
    drum(226,227,14,steel,12);
    drum(227,barrelLength,10,ink);
    for(let i=0;i<4;i++){
      const a=i*Math.PI/2;
      p.add(new T.CylinderGeometry(1.8,1.8,.8,8).rotateX(Math.PI/2).translate(0,115,18).rotateY(a),gunmetal);
    }
  }
  return p.finish();
}
