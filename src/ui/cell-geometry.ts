import type { Scene, SceneConfig, DiffractionSettings, Vec3 } from '../core';
import { add, cross, dot, scale, sub, unit } from '../core/math';
import { isCubic } from '../diffraction/model';
import { displayGray, HKL_LABEL_MIN_GRAY } from './diffraction-visibility';
import type { GrayRange } from './contrast';

export function cellPose(scene:Scene,c:SceneConfig,p?:DiffractionSettings){
  const crystal=c.devices.devices.find(d=>d.id===p?.sample_id)?.crystal;
  if(!crystal||p?.reflection_model!=='fcc'||!isCubic(crystal.cell))return;
  return {
    target:JSON.stringify([p.sample_id,p.detector_id]),a:crystal.cell.a,
    matrix:scene.get_frame_transform('LAB',crystal.frame).matrix,
    beam:unit(c.assembly.beam.direction)
  };
}
export type CellPose=NonNullable<ReturnType<typeof cellPose>>;
export const lowFamilies=['111','200','220','311'] as const;
export type Family=typeof lowFamilies[number]|'high';

// Apply cubic permutations and sign changes only to the filter key. Keep
// diffraction orders and individual signed peaks intact for labels and tracking.
export function familyOf(hkl:Vec3):Family{
  const sorted=hkl.map(Math.abs).sort((a,b)=>b-a);
  return lowFamilies.find(id=>sorted.every((v,i)=>v===Number(id[i])))??'high';
}
export type PlaneGroup={id:string;hkl:Vec3;family:Family;keys:string[];gray:number};
export const indices=(key:string)=>key.split(',').map(Number) as Vec3;
export function planeId(key:string){
  const hkl=indices(key);
  const first=hkl.find(x=>x!==0)??0;
  return first<0?scale(hkl,-1).join(','):key;
}
export function brightPlanes(peaks:Map<string,number>,range:GrayRange,threshold=0){
  const groups=new Map<string,PlaneGroup>();
  for(const [key,peak] of peaks){
    const gray=displayGray(peak,range.upper,threshold,range.lower);
    if(gray<HKL_LABEL_MIN_GRAY)continue;
    const id=planeId(key);
    let g=groups.get(id);
    if(!g){
      const hkl=indices(id);
      g={id,hkl,family:familyOf(hkl),keys:[],gray:0};
      groups.set(id,g);
    }
    g.keys.push(key);g.gray=Math.max(g.gray,gray);
  }
  return [...groups.values()].sort((a,b)=>b.gray-a.gray||a.id.localeCompare(b.id));
}
export const opacity=(gray:number)=>.075+.30*gray/255;
export const corners:Vec3[]=Array.from({length:8},(_,i)=>[i&1,(i>>1)&1,i>>2]);
export const edges=corners.flatMap((p,i)=>[1,2,4].filter(bit=>!(i&bit)).map(bit=>[p,corners[i|bit]]));
export const atoms=[...corners,...[0,1,2].flatMap(i=>[0,1].map(v=>{
  const p:Vec3=[.5,.5,.5];p[i]=v;return p;
}))];

// Integer level sets in fractional coordinates. Strict bounds exclude the outer
// faces and tangent points. A vertex shared by several edges is included once.
export function sections(hkl:Vec3){
  const values=corners.map(v=>dot(v,hkl));
  const normal=unit(hkl);
  const u=unit(cross(normal,Math.abs(normal[0])<.8?[1,0,0]:[0,1,0])),v=cross(normal,u);
  const layers:Vec3[][]=[];
  for(let n=Math.min(...values)+1;n<Math.max(...values);n++){
    const points=corners.filter((_,i)=>values[i]===n);
    for(const [a,b] of edges){
      const da=dot(a,hkl)-n,db=dot(b,hkl)-n;
      if(da*db<0)points.push(add(a,scale(sub(b,a),da/(da-db))));
    }
    const center=scale(points.reduce(add),1/points.length);
    const angle=(p:Vec3)=>Math.atan2(dot(sub(p,center),v),dot(sub(p,center),u));
    layers.push(points.sort((a,b)=>angle(a)-angle(b)));
  }
  return layers;
}
