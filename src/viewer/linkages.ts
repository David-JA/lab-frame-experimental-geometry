import * as THREE from 'three';
import type { Scene, SceneConfig, Vec3 } from '../core';
import { direction, point } from '../core/math';
import { matchesH840 } from '../h840';
import { barrelLength, headLength, h840End } from './h840';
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

class TelescopicLink {
  private start=new THREE.Vector3();
  private end=new THREE.Vector3();
  private axis=new THREE.Vector3();
  private side=new THREE.Vector3();
  private forward=new THREE.Vector3();
  private basis=new THREE.Matrix4();
  constructor(readonly barrel:THREE.Mesh,readonly shaft:THREE.Mesh,readonly head:THREE.Mesh){}
  place(a:Vec3,b:Vec3,radial:Vec3){
    this.start.fromArray(a);this.end.fromArray(b);
    const axis=this.axis.subVectors(this.end,this.start);
    const length=axis.length();
    if(length>1e-12){
      axis.normalize();
      // Keep the visible pin transverse to the leg as the whole table rotates.
      this.side.crossVectors(axis,this.forward.fromArray(radial));
      if(this.side.lengthSq()>1e-12){
        this.side.normalize();
        this.barrel.quaternion.setFromRotationMatrix(this.basis.makeBasis(this.side,axis,this.forward.crossVectors(this.side,axis)));
      }else this.barrel.quaternion.setFromUnitVectors(up,axis);
    }
    this.shaft.quaternion.copy(this.barrel.quaternion);
    this.head.quaternion.copy(this.barrel.quaternion);
    this.barrel.position.copy(this.start);
    this.head.position.copy(this.end);
    // The scene permits arbitrary poses, including shorter than the closed
    // housing. Keep the illustration bounded without imposing a travel limit.
    const k=Math.min(1,length/(barrelLength+headLength));
    this.head.scale.y=this.barrel.scale.y=k;
    this.shaft.scale.y=Math.max(0,length-(barrelLength+headLength)*k);
    this.shaft.visible=this.shaft.scale.y>1e-8;
    this.shaft.position.copy(this.start).addScaledVector(axis,barrelLength*k+this.shaft.scale.y/2);
    for(const mesh of [this.barrel,this.head,this.shaft])mesh.updateMatrixWorld(true);
  }
  endpointError(){
    const at=this.forward;
    return Math.max(at.setFromMatrixPosition(this.barrel.matrixWorld).distanceTo(this.start),
      at.setFromMatrixPosition(this.head.matrixWorld).distanceTo(this.end),
      at.set(0,-.5,0).applyMatrix4(this.shaft.matrixWorld).distanceTo(this.side.set(0,barrelLength,0).applyMatrix4(this.barrel.matrixWorld)),
      at.set(0,.5,0).applyMatrix4(this.shaft.matrixWorld).distanceTo(this.side.set(0,-headLength,0).applyMatrix4(this.head.matrixWorld)));
  }
}

/** Rebuild struts only when the assembly changes. Joint motion updates transforms in place. */
export class Linkages extends THREE.Group {
  private rods:(Link|TelescopicLink)[]=[];
  private scissors:Link[]=[];
  readonly pickable:THREE.Mesh[]=[];
  telescopic(index:number){
    const link=this.rods[index];
    if(!(link instanceof TelescopicLink))throw Error('Expected an H-840 display linkage');
    return link;
  }
  build(c:SceneConfig,brush:THREE.Texture){
    this.rods=[];this.scissors=[];this.pickable.length=0;
    const detailed=new Set(c.devices.devices.filter(d=>matchesH840(d,c)));
    const ends=detailed.size?[h840End(false),h840End(true).rotateX(Math.PI)]:[];
    for(const support of c.assembly.supports){
      const owner=c.devices.devices.find(d=>d.type==='hexapod'&&d.output_frame===support.moving_frame);
      const radius=owner?.visual.upper_disc_size_mm?owner.visual.size_mm[1]/2:4.5;
      const shell=surfaceMaterial('alloy',owner?.visual.color??0xb9c3cc,brush);
      shell.vertexColors=true;
      if(owner&&detailed.has(owner)){
        const barrel=new THREE.Mesh(ends[0],shell),head=new THREE.Mesh(ends[1],shell);
        const shaft=new THREE.Mesh(new THREE.CylinderGeometry(8.5,8.5,1,24),surfaceMaterial('alloy',0xafbcc9,brush));
        shaft.material.roughness=.18;
        barrel.name='hexapod-actuator';head.name='hexapod-head';shaft.name='hexapod-shaft';
        for(const mesh of [barrel,shaft,head]){
          mesh.userData.deviceId=owner.id;
          this.add(mesh);this.pickable.push(mesh);
        }
        this.rods.push(new TelescopicLink(barrel,shaft,head));
        continue;
      }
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
      const base=scene.get_frame_transform('LAB',s.base_frame).matrix;
      const a=point(base,s.base_point_mm);
      const b=point(scene.get_frame_transform('LAB',s.moving_frame).matrix,s.moving_point_mm);
      this.rods[i].place(a,b,direction(base,[s.base_point_mm[0],0,s.base_point_mm[2]]));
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
