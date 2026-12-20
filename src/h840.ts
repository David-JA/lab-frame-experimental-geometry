import type { Device, SceneConfig, Vec3 } from './core';

type Supports=SceneConfig['assembly']['supports'];

// H-840.x2x STEP, solids 24, 40, 56, 72, 88, 104. Intersect each barrel
// axis with the facing plates at CAD Z=-271.8 and 0. Map (X,Y,Z) to
// (X,Z,-Y) and place the two origins at the respective disc midplanes.
export function h840Supports(base_frame:string,moving_frame:string):Supports{
  return [
    [-21.095,147.748,-69.925,64.260],
    [21.095,147.748,69.925,64.260],
    [138.501,-55.606,90.613,28.427],
    [117.406,-92.143,20.688,-92.687],
    [-117.406,-92.143,-20.688,-92.687],
    [-138.501,-55.606,-90.613,28.427],
  ].map(([x,z,u,w])=>({base_frame,moving_frame,base_point_mm:[x,15,z],moving_point_mm:[u,-9.1,w]}));
}

// Keep the generic model for snapshots with different plates or anchors.
// Matching uses only the existing geometry fields, independent of names and pose.
export function matchesH840(device:Device,c:SceneConfig){
  const v=device.visual;
  const same=(a:Vec3|undefined,b:Vec3)=>a?.every((n,i)=>Math.abs(n-b[i])<1e-6);
  if(device.type!=='hexapod'||v.shape!=='cylinder'||!same(v.size_mm,[348,30,348])||
    !same(v.upper_disc_size_mm,[260,18.2,260])||(v.offset_mm&&!same(v.offset_mm,[0,0,0])))return false;
  const base=c.assembly.frames.find(f=>f.id===device.output_frame)!.parent;
  const rods=c.assembly.supports.filter(s=>s.moving_frame===device.output_frame);
  const reference=h840Supports(base,device.output_frame);
  return rods.length===reference.length&&reference.every(r=>rods.some(s=>s.base_frame===base&&
    same(s.base_point_mm,r.base_point_mm)&&same(s.moving_point_mm,r.moving_point_mm)));
}
