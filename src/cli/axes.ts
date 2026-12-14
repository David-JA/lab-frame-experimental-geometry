import {load_scene,type SceneConfig,type Vec3,type Mat4} from '../core';
import {axisAngle,direction,unit,dot,cross,point} from '../core/math';
import {effectiveDiffraction} from '../diffraction/model';
import {check,request,number,name,tuple,Output,json} from './protocol';
import {positions} from './scan';
import {chineseFont} from './fonts';

const sampleLabels={
  normal_only:'仅知面法向 · 切边方位未知', unmarked:'无实物方位标记 · 机械轴为约定',
  marked:'有实物方位标记', assumed:'按装夹假设示意'
};
const crystalLabels={candidate:'候选取向',known:'给定取向',simulated:'模拟取向'};
export const axesSchema=request({
  mode:{const:'axes'},axis:name,psi0_deg:number,sign:{enum:[1,-1]},delta_deg:number,
  view_from_lab:tuple(3),face_from_lab:tuple(3),
  sample_reference:{enum:Object.keys(sampleLabels)},crystal_reference:{enum:Object.keys(crystalLabels)}
},['mode','axis','view_from_lab','face_from_lab','sample_reference','crystal_reference']);
export interface AxesRequest {
  axis:string;psi0_deg?:number;sign?:1|-1;delta_deg?:number;
  view_from_lab:Vec3;face_from_lab:Vec3;
  sample_reference:keyof typeof sampleLabels;crystal_reference:keyof typeof crystalLabels;
}
const xyz:Vec3[]=[[1,0,0],[0,1,0],[0,0,1]];
const ink='#132d43',muted='#4d6477',teal='#00776f',blue='#2356bd',copper='#b84d1b';
const fmt=(n:number)=>Math.abs(n)<.0005?'0':String(+n.toFixed(3)).replace('-','−');
const vector=(v:Vec3)=>'('+v.map(fmt).join(', ')+')';
const rotation=(m:Mat4)=>[0,4,8].map(i=>m.slice(i,i+3));
const text=(x:number,y:number,s:string,color=ink,size=17,bold=false,anchor='start')=>
  '<text x="'+x+'" y="'+y+'" fill="'+color+'" font-size="'+size+'" font-weight="'+(bold?700:400)+'" text-anchor="'+anchor+'">'+s+'</text>';
type XY=[number,number];
type Basis=ReturnType<typeof projection>;
function projection(view:Vec3){
  const eye=unit(view),right=unit(cross(Math.abs(eye[1])>.99?xyz[2]:xyz[1],eye));
  return {eye,right,up:unit(cross(eye,right))};
}
function arrow(a:XY,b:XY,color:string,width:number,dash=false){
  const [x,y]=a,[u,v]=b,angle=Math.atan2(v-y,u-x)*180/Math.PI;
  return '<path d="M'+x+' '+y+' L'+u+' '+v+'" stroke="'+color+'" stroke-width="'+width+'" '+(dash?'stroke-dasharray="7 5"':'')+'/>'+
    '<path d="M1 0 L-10 -4.7 L-10 4.7Z" fill="'+color+'" transform="translate('+u+' '+v+') rotate('+angle+')"/>';
}
function outline(size:Vec3,cylinder:boolean){
  const [a,b,h]=size.map(x=>x/2);
  const ring:XY[]=cylinder?Array.from({length:64},(_,i)=>[a*Math.cos(i*Math.PI/32),b*Math.sin(i*Math.PI/32)]):
    [[a,b],[-a,b],[-a,-b],[a,-b]];
  const upper=ring.map(([x,y]):Vec3=>[x,y,h]),lower=ring.map(([x,y]):Vec3=>[x,y,-h]);
  return [upper,lower,...ring.map((_,i)=>{
    const j=(i+1)%ring.length;
    return [upper[i],upper[j],lower[j],lower[i]];
  })];
}
interface Label {label:string;axis:Vec3;color:string;len:number;dashed?:boolean}
function panel(cx:number,b:Basis,title:string,faces:Vec3[][],labels:Label[]){
  const cy=410;
  const at=(v:Vec3,length:number,x=cx,y=cy):XY=>[x+length*dot(v,b.right),y-length*dot(v,b.up)];
  let svg=text(cx-305,178,title,ink,22,true)+text(cx-305,204,'从 LAB '+vector(b.eye)+' 看向样品中心',muted,15);
  const span=Math.max(...faces.flat().map(v=>Math.max(Math.abs(dot(v,b.up)),Math.abs(dot(v,b.right)))));
  const depth=(polygon:Vec3[])=>polygon.reduce((z,v)=>z+dot(v,b.eye),0)/polygon.length;
  for(const poly of [...faces].sort((a,c)=>depth(a)-depth(c))){
    const points=poly.map(v=>at(v,157/span).join(',')).join(' ');
    const fill=depth(poly)>0?'#e5eff5':'#d5e2ec';
    const stroke=faces.length>6&&poly.length===4?fill:'#8ba6b9';
    svg+='<polygon points="'+points+'" fill="'+fill+'" stroke="'+stroke+'" stroke-width="1.1"/>';
  }
  // Projected norms retain foreshortening. Labels move independently from arrow tips.
  const taken:XY[]=[];
  const normal:string[]=[];
  let annotations='';
  for(const {label,axis,color,len,dashed} of labels){
    const tip=at(axis,len),dx=tip[0]-cx,dy=tip[1]-cy;
    if(Math.hypot(dx,dy)<.001){
      normal.push(label+(dot(axis,b.eye)>0?' 出':' 入'));continue;
    }
    if(Math.hypot(dx,dy)>=12)svg+=arrow([cx,cy],tip,color,dashed?2.2:3.4,dashed);
    else svg+='<circle cx="'+tip[0]+'" cy="'+tip[1]+'" r="3" fill="'+color+'"/>';
    let x=tip[0]+(dx<0?-36:36),y=tip[1]+(dy<0?-12:12);
    for(let j=0;j<40;j++){
      const yy=y+(j%2?-1:1)*Math.ceil(j/2)*24;
      if(yy>225&&yy<596&&!taken.some(([a,c])=>Math.abs(x-a)<87&&Math.abs(yy-c)<23)){
        y=yy;break;
      }
    }
    taken.push([x,y]);
    annotations+='<path d="M'+tip.join(' ')+' L'+x+' '+y+'" stroke="'+color+'" stroke-opacity=".55"/>';
    annotations+='<g stroke="white" stroke-width="5" paint-order="stroke">'+text(x,y+6,label,color,16,true,'middle')+'</g>';
  }
  svg+='<circle cx="'+cx+'" cy="'+cy+'" r="5" fill="'+ink+'"/>'+annotations;
  svg+=text(cx-305,626,normal.length?'垂直纸面    '+normal.join('   '):'三维方向按同一观察基投影',muted,15);
  return svg;
}

export function drawAxes(c:SceneConfig,r:AxesRequest,dest:string){
  const p=effectiveDiffraction(c);
  check(p,'scene','Select one sample and detector');
  const cylinder=p.sample_shape.kind==='cylinder';
  check(!cylinder||r.sample_reference!=='normal_only','/sample_reference','A cylinder has no plate normal');
  const mech=c.assembly.frames.find(f=>f.motion.kind==='revolute'&&f.motion.joint===r.axis);
  check(mech&&mech.motion.kind==='revolute','/axis','Choose a revolute joint');
  check(r.delta_deg===undefined||(r.psi0_deg!==undefined&&r.sign!==undefined),'/delta_deg','Pose offset requires reference and sign');
  const scene=load_scene(c),motion=mech.motion;
  const pose=r.delta_deg===undefined?undefined:positions(c,{...r,sign:r.sign!,psi0_deg:r.psi0_deg!,source:'nominal',
    poses:[{id:'view',delta_deg:r.delta_deg}]})[0];
  if(pose)scene.set_joint_value(r.axis,pose.q_deg);
  const q=scene.save_state().experiment_state.joints[r.axis];
  const sample=c.devices.devices.find(d=>d.id===p.sample_id)!;
  const S=sample.output_frame,C=sample.crystal!.frame;
  const ls=scene.get_frame_transform('LAB',S).matrix,lc=scene.get_frame_transform('LAB',C).matrix;
  const sc=scene.get_frame_transform(S,C).matrix,parent=scene.get_frame_transform('LAB',mech.parent).matrix;
  const axis=unit(direction(parent,motion.axis)),beam=c.assembly.beam.direction;
  const plot=projection(r.view_from_lab),face=projection(r.face_from_lab);
  const sampleAxes=xyz.map(v=>direction(ls,v)),crystalAxes=xyz.map(v=>direction(lc,v));
  const latticeAxes=xyz.map(v=>scene.get_crystal_direction(sample.id,v).vector);
  const faces=outline(p.sample_shape.size_mm,cylinder).map(poly=>poly.map(v=>direction(ls,v)));
  const frameLabels=(axes:Vec3[],key:string,color:string,len:number,dashed=false):Label[]=>
    axes.map((axis,i)=>({label:key+'xyz'[i],axis,color,len,dashed}));
  const labels:Label[]=[...frameLabels(xyz,'L',muted,83,true),...frameLabels(sampleAxes,'S',teal,125,true),
    ...frameLabels(crystalAxes,'C',blue,171),
    {label:'束',axis:beam,color:copper,len:100},{label:'+q',axis,color:copper,len:149}];
  const angles=crystalAxes.map((a,i)=>axisAngle(a,sampleAxes[i]));
  const font=chineseFont(),angle=pose?'ψ = '+fmt(pose.psi_deg)+'°':r.psi0_deg===undefined?'ψ₀ 未提供':'ψ₀ = '+fmt(r.psi0_deg)+'°';
  const sign=r.sign===undefined?'外部转向未知':r.sign===1?'+ψ 与 +q 同向':'+ψ 与 +q 反向';
  const shape=cylinder?'圆柱':'平板';
  const label=sampleLabels[r.sample_reference]+(cylinder&&r.sample_reference!=='marked'?' · 周向零位未知':'');
  const faceLabel=cylinder?'指定视向':axisAngle(face.eye,sampleAxes[p.sample_shape.size_mm.indexOf(Math.min(...p.sample_shape.size_mm))])<1e-6?'面视投影':'指定视向（示意）';
  let svg='<svg xmlns="http://www.w3.org/2000/svg" xml:space="preserve" width="1440" height="918" viewBox="0 0 1440 918" font-family="'+font+', Noto Sans CJK SC, Microsoft YaHei, sans-serif">';
  svg+='<rect width="1440" height="918" fill="#fff"/><path d="M45 131 H1395 M720 160 V638 M45 654 H1395 M45 842 H1395" stroke="#cddde6"/>';
  svg+=text(48,55,shape+'装夹与晶轴方向',ink,32,true)+text(1390,54,angle+'  ·  q = '+fmt(q)+'°',blue,24,true,'end');
  svg+=text(48,100,p.sample_shape.size_mm.map(fmt).join(' × ')+' mm     |     '+crystalLabels[r.crystal_reference]+'     |     '+label,muted,19);
  svg+=panel(354,plot,'A    正交投影',faces,labels)+panel(1070,face,'B    '+faceLabel,faces,labels);
  svg+=text(48,696,'L   实验室',muted,19,true)+text(212,696,'S   机械样品系',teal,19,true)+text(397,696,'C   正交晶体系',blue,19,true)+text(602,696,'束   入射方向      +q   右手转轴     '+sign,copper,18,true);
  svg+=text(48,741,'对应轴的三维锐角',ink,18,true);
  for(let i=0;i<3;i++)svg+=text(270+i*210,741,'C'+'xyz'[i]+' / S'+'xyz'[i]+'    '+fmt(angles[i])+'°',blue,18,true);
  svg+=text(48,792,'晶向在 LAB 中的单位向量',ink,17,true);
  latticeAxes.forEach((v,i)=>svg+=text(300+i*362,792,'['+xyz[i].join('')+']   '+vector(v),ink,16));
  svg+=text(48,883,'箭长用于区分坐标系，入 / 出表示朝向纸内 / 纸外。三维夹角按方向向量计算。样品轮廓以中心对齐，仅展示取向。',muted,17)+'</svg>';
  const summary={file:'axes.svg',mode:'axes',font,reference:r,q_deg:q,psi_deg:pose?.psi_deg??r.psi0_deg,
    R_LC:rotation(lc),R_LS:rotation(ls),R_SC:rotation(sc),views:{plot,face},beam,axis,axis_point_mm:point(parent,motion.center_mm),
    crystal_axes_lab:crystalAxes,sample_axes_lab:sampleAxes,direct_100_010_001_lab:latticeAxes,corresponding_CS_acute_deg:angles};
  const out=new Output(dest);
  out.write('axes.svg',svg);
  out.write('axes.json',json(summary));
  out.finish('render',summary);
  return summary;
}
