import * as THREE from 'three';
import type { Scene, SceneConfig, Vec3 } from '../core';
import { point } from '../core/math';
import { surfaceMaterial } from './appearance';
import { actuator } from './machining';

const up=new THREE.Vector3(0,1,0);

// A strut stretches between two points on different frames. Neither endpoint
// can be inferred from a single device mesh or a decorative joint.
class Link {
  private start=new THREE.Vector3();
  private end=new THREE.Vector3();
  private delta=new THREE.Vector3();
  constructor(readonly mesh:THREE.Mesh){}
  place(a:Vec3,b:Vec3){
    this.start.fromArray(a);this.end.fromArray(b);
    const axis=this.delta.subVectors(this.end,this.start);
    this.mesh.position.lerpVectors(this.start,this.end,.5);
    this.mesh.scale.y=axis.length();
    if(this.mesh.scale.y>1e-12)this.mesh.quaternion.setFromUnitVectors(up,axis.normalize());
    this.mesh.updateMatrixWorld(true);
  }
  endpointError(){
    const matrix=this.mesh.matrixWorld;
    return Math.max(
      this.delta.set(0,-.5,0).applyMatrix4(matrix).distanceTo(this.start),
      this.delta.set(0,.5,0).applyMatrix4(matrix).distanceTo(this.end),
    );
  }
}

/** Rebuild struts only when the assembly changes. Joint motion updates transforms in place. */
export class Linkages extends THREE.Group {
  private rods:Link[]=[];
  private scissors:Link[]=[];
  build(c:SceneConfig,brush:THREE.Texture){
    this.rods=[];this.scissors=[];
    for(const support of c.assembly.supports){
      const owner=c.devices.devices.find(d=>d.type==='hexapod'&&d.output_frame===support.moving_frame);
      const radius=owner?.visual.upper_disc_size_mm?owner.visual.size_mm[1]/2:4.5;
      const shell=surfaceMaterial('alloy',owner?.visual.color??0xb9c3cc,brush);
      shell.vertexColors=true;
      const rod=new THREE.Mesh(actuator(radius),shell);
      rod.name='hexapod-actuator';
      this.add(rod);this.rods.push(new Link(rod));
    }
    for(const d of c.devices.devices)if(d.type==='z_stage'){
      for(let i=0;i<4;i++){
        const link=new THREE.Mesh(new THREE.CylinderGeometry(5,5,1,12),surfaceMaterial('alloy',0x91a5b7,brush));
        this.add(link);this.scissors.push(new Link(link));
      }
    }
  }
  pose(scene:Scene,c:SceneConfig){
    let error=0;
    c.assembly.supports.forEach((s,i)=>{
      const a=point(scene.get_frame_transform('LAB',s.base_frame).matrix,s.base_point_mm);
      const b=point(scene.get_frame_transform('LAB',s.moving_frame).matrix,s.moving_point_mm);
      this.rods[i].place(a,b);
      error=Math.max(error,this.rods[i].endpointError());
    });
    let i=0;
    for(const d of c.devices.devices)if(d.type==='z_stage'){
      const f=c.assembly.frames.find(f=>f.id===d.output_frame)!,[x,y,z]=d.visual.size_mm;
      const base=scene.get_frame_transform('LAB',f.parent).matrix,top=scene.get_world_transform(d.id).matrix;
      for(const side of [-1,1])for(const diagonal of [-1,1]){
        this.scissors[i++].place(point(base,[-diagonal*x*.4,side*y*.35,z]),point(top,[diagonal*x*.4,side*y*.35,-z]));
      }
    }
    return error;
  }
}
