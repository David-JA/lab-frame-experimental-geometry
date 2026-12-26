import * as T from 'three';
import type {Device,SceneConfig} from '../../core';
import {matchesH840} from '../../h840';
import type {Linkages} from '../linkages';
import {barrelLength,headLength} from '../h840';
import type {AppearanceSource,Body} from './appearance';

export const names=['base','top','pins','barrel','head','strip'] as const;
type Part=typeof names[number];
export type Model={
  rest:number;
  split:number; // axial station separating the two ends of the stretchable strip
  geometry:Record<Part,T.BufferGeometry>;
  edges:Map<Part,T.BufferGeometry>;
};

export function h840Source(read:AppearanceSource<Model>['read']):AppearanceSource<Model>{
  return {
    read,
    select(c,bodies,links){
      const devices=targets(c,bodies,links);
      if(devices.length)return model=>prepare(model,devices);
    },
    dispose(model){
      for(const g of new Set([...Object.values(model.geometry),...model.edges.values()]))g.dispose();
    }
  };
}

type Support=SceneConfig['assembly']['supports'][number];
export function lateralSign(s:Support){
  const [x,,z]=s.base_point_mm,[u,,w]=s.moving_point_mm;
  return Math.sign(x*w-z*u);
}

export function compatible(d:Device,c:SceneConfig){
  if(!matchesH840(d,c))return false;
  const f=c.assembly.frames.find(a=>a.id===d.output_frame)!;
  const same=(xyz:number[],v:number[])=>xyz.every((x,i)=>Math.abs(x-v[i])<1e-6);
  if(f.motion.kind!=='six_dof'||f.motion.rotation_convention!=='extrinsic_xyz'||
     !same(f.mount.position_mm,[0,295.9,0])||!same(f.mount.quaternion_xyzw.slice(0,3),[0,0,0]))return false;
  if(c.devices.devices.some(other=>other.id!==d.id&&(other.output_frame===f.id||
    other.type==='hexapod'&&c.assembly.frames.some(a=>a.id===other.output_frame&&a.parent===f.parent))))return false;
  return c.assembly.supports.filter(s=>s.moving_frame===f.id).every(s=>lateralSign(s)!==0);
}

export type Target={plates:T.Mesh[];rods:{barrel:T.Mesh;head:T.Mesh;shaft:T.Mesh;sign:number}[]};

// Existing registered objects keep their materials, parents, picking and focus.
export function targets(c:SceneConfig,bodies:Body[],links:Linkages):Target[]{
  return c.devices.devices.filter(d=>compatible(d,c)).map(d=>{
    const plates=['lower-disc','upper-disc','base-connector'].map(key=>
      bodies.find(b=>b.id===d.id&&b.mesh.userData.bodyPart===key)!.mesh);
    const rods=c.assembly.supports.flatMap((s,i)=>{
      if(s.moving_frame!==d.output_frame)return [];
      const {barrel,shaft,head}=links.telescopic(i);
      return [{barrel,shaft,head,sign:lateralSign(s)}];
    });
    return {plates,rods};
  });
}

function prepare(pack:Model,devices:Target[]){
  const plates:( (on:boolean)=>void )[]=[],poses:((on:boolean)=>void)[]=[],owned:T.BufferGeometry[]=[];
  const {geometry:g,rest}=pack;
  for(const dev of devices){
    (['base','top','pins'] as const).forEach((name,i)=>{
      const mesh=dev.plates[i],line=mesh.children.find(x=>x instanceof T.LineSegments);
      if(!(line instanceof T.LineSegments))throw Error('Missing plate outline');
      const original=mesh.geometry,wire=line.geometry;
      plates.push(on=>{
        mesh.geometry=on?g[name]:original;
        line.geometry=on?pack.edges.get(name)!:wire;
      });
    });
    for(const {barrel,head,shaft,sign} of dev.rods){
      const shell=barrel.geometry,tip=head.geometry,rod=shaft.geometry;
      const strip=g.strip.clone(),position=strip.getAttribute('position') as T.BufferAttribute;
      const source=g.strip.getAttribute('position');
      owned.push(strip);
      position.setUsage(T.DynamicDrawUsage);
      // Both ends of the shaft are authored in the barrel frame. Map them
      // back into the existing length-scaled cylinder frame on each length change.
      let previous=-1;
      poses.push(on=>{
        const span=shaft.scale.y;
        const use=on&&span>=6&&Number.isFinite(span);
        barrel.geometry=use?g.barrel:shell;
        head.geometry=use?g.head:tip;
        shaft.geometry=use?strip:rod;
        for(const mesh of [barrel,shaft,head]){
          mesh.scale.x=use?sign:1;
          mesh.updateMatrixWorld(true);
        }
        if(!use||span===previous)return;
        previous=span;
        for(let j=0;j<position.count;j++){
          const y=source.getY(j);
          position.setY(j,y>pack.split?.5+(y-rest+headLength)/span:-.5+(y-barrelLength)/span);
        }
        position.needsUpdate=true;
        strip.computeBoundingBox();strip.computeBoundingSphere();
      });
    }
  }
  const pose=()=>{for(const f of poses)f(true)};
  return {
    attach(){for(const f of plates)f(true);pose()},
    pose,
    detach(){
      for(const f of plates)f(false);
      for(const f of poses)f(false);
      for(const geom of owned)geom.dispose();
    }
  };
}
