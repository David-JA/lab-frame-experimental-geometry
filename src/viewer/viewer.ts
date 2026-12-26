import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Scene as GeometryScene, SceneConfig, Device, DiffractionSettings, Mat4, Vec3 } from '../core';
import { detectorPanel,effectiveDiffraction,projectRay } from '../diffraction/model';
import { samplePreset } from '../diffraction/sample-models';
import { point, direction, unit } from '../core/math';
import { detectorSupport } from '../core/detector-support';
import { railFrames,illustrativeBed } from '../core/lab-rails';
import { detectorPlatform,railStructure,samplePlatform,type PoseRails } from './platforms';
import { SceneLabels, type SceneLabel, type LabelRole } from './scene-labels';
import { viewPolicy, type ViewerCallbacks, type CameraPreset, type ViewerView } from './view-policy';
import { Linkages } from './linkages';
import type {ViewerAppearance} from './cad/appearance';
import { matchesH840 } from '../h840';
import { h840Plate, h840Port } from './h840';
import { markWindow, panelEdge } from './panel-cradle';
import { MachineFinishes } from './machining';
import { contactFootprint, brushedTexture, studioEnvironment, surfaceMaterial, type Finish } from './appearance';

interface Body {id:string;mesh:THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;color:THREE.Color;edges:THREE.LineBasicMaterial}
interface PointerGesture {id:number;x:number;y:number;dragged:boolean}

const colors={xyz:[0xff625e,0x30db9e,0x64a8ff],phi:0xffc35c,theta:0xc39aff,beam:0xffb43b,pivot:0xafc3d9,sample:0xd3e5eb,target:0xff74b3};
const ILLUMINATION_DISTANCE_MM=140;
const vector=(p:Vec3)=>new THREE.Vector3(...p);
function matrix(m:Mat4){
  return new THREE.Matrix4().set(m[0],m[1],m[2],m[3],m[4],m[5],m[6],m[7],m[8],m[9],m[10],m[11],m[12],m[13],m[14],m[15]);
}
export class GeometryViewer {
  readonly renderer:THREE.WebGLRenderer;
  readonly scene=new THREE.Scene();
  readonly camera=new THREE.PerspectiveCamera(42,1,1,10000);
  readonly controls:OrbitControls;
  #root=new THREE.Group();#dynamic=new THREE.Group();#annotations=new THREE.Group();#groups=new Map<string,THREE.Group>();
  #axes=new Map<string,THREE.AxesHelper>();#key='';#revision=-1;#maxError=0;#rodError=0;#detectorError=0;#crystalOriginError=0;#config?:SceneConfig;
  #feet:{base:THREE.Mesh;shadow:ReturnType<typeof contactFootprint>}[]=[];
  #activePanels:{id:string;mesh:THREE.Mesh;width:number;height:number}[]=[];
  #bodies:Body[]=[];#geometry?:GeometryScene;#view:ViewerView={};#policy?:ReturnType<typeof viewPolicy>;
  #pointer?:PointerGesture;#raycaster=new THREE.Raycaster();
  #sampleFocus:Vec3=[0,200,0];#sampleRadius=100;
  #diffraction?:DiffractionSettings;
  #scope:CameraPreset='all';
  #preset?:CameraPreset;
  #frame?:number;
  #draws=0;
  #presetEye=new THREE.Vector3();
  #presetTarget=new THREE.Vector3();
  #disposed=false;
  #settingCamera=false;
  #annotationUnit=1;
  #mechanics=new Linkages();
  #appearance?:ViewerAppearance;
  installAppearance<A extends ViewerAppearance>(create:(redraw:()=>void)=>A){
    this.#appearance?.dispose();
    const appearance=this.#appearance=create(()=>this.#invalidate());
    if(this.#config)appearance.bind(this.#config,this.#bodies,this.#mechanics);
    return appearance;
  }
  #railPoses:PoseRails[]=[];
  #labels:SceneLabels;#labelEntries:SceneLabel[]=[];
  #observer:ResizeObserver;
  #grid:THREE.GridHelper;
  #brush=brushedTexture();
  #finishes=new MachineFinishes();
  #environment=studioEnvironment();
  constructor(private container:HTMLElement,private callbacks:ViewerCallbacks={}){
    this.scene.background=null;
    this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true});
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.renderer.toneMapping=THREE.NeutralToneMapping;this.renderer.toneMappingExposure=1;
    this.scene.environment=this.#environment;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
    this.renderer.domElement.setAttribute('aria-label','实验装置三维场景');container.append(this.renderer.domElement);
    this.#labels=new SceneLabels(container,position=>this.callbacks.onInspectCoincident?.(position));
    this.controls=new OrbitControls(this.camera,this.renderer.domElement);this.controls.enableDamping=true;this.controls.dampingFactor=.2;
    this.controls.mouseButtons={LEFT:THREE.MOUSE.ROTATE,MIDDLE:THREE.MOUSE.PAN,RIGHT:null};
    this.controls.addEventListener('change',this.#onControlsChange);
    this.controls.addEventListener('end',this.#wake);
    const canvas=this.renderer.domElement;
    canvas.addEventListener('pointerdown',this.#onPointerDown);
    canvas.addEventListener('pointermove',this.#onPointerMove);
    canvas.addEventListener('pointerup',this.#onPointerUp);
    canvas.addEventListener('pointercancel',this.#onPointerCancel);
    this.scene.add(new THREE.HemisphereLight(0xe1ebfa,0x586a85,.52));
    const light=new THREE.DirectionalLight(0xfff4dd,2.1);light.position.set(-600,1200,800);this.scene.add(light);
    const fill=new THREE.DirectionalLight(0xc0dcff,1.8);fill.position.set(700,500,-600);this.scene.add(fill);
    const grid=this.#grid=new THREE.GridHelper(3400,34,0x7294aa,0x55758c);grid.position.y=-30;
    grid.material.transparent=true;grid.material.opacity=.19;grid.material.toneMapped=false;this.scene.add(grid);
    this.scene.add(this.#root,this.#dynamic,this.#annotations,this.#mechanics);this.reset_camera();
    this.#observer=new ResizeObserver(()=>this.resize());this.#observer.observe(container);this.resize();
  }
  // OrbitControls emits change during damping. Merge edits and camera events into one paint.
  #wake=()=>this.#invalidate();
  #invalidate(){
    if(this.#disposed||this.#frame!==undefined)return;
    this.#frame=window.requestAnimationFrame(()=>{
      this.#frame=undefined;
      const eye=this.camera.position.clone(),target=this.controls.target.clone();
      this.controls.update();
      const distance=this.camera.position.distanceTo(this.controls.target);
      // OrbitControls uses an absolute 0.001 world-unit threshold. At microscopic
      // scales a visible pan (or even a full wheel step) can be smaller than that.
      const epsilon=Math.max(1e-11,distance*1e-6);
      if(eye.distanceTo(this.camera.position)>epsilon||target.distanceTo(this.controls.target)>epsilon)this.#invalidate();
      if(this.#preset&&(this.#presetEye.distanceTo(this.camera.position)>epsilon||this.#presetTarget.distanceTo(this.controls.target)>epsilon))this.#preset=undefined;
      if(this.#scope==='macro')this.#macroClip(distance);
      // Scale illustrative arrows, not their physical anchors. Only refresh
      // annotations on a change of preset or a substantial zoom, never on orbit.
      const close=this.#scope==='macro'||this.#scope==='illumination';
      const unit=close&&this.#policy?.diagnostics?THREE.MathUtils.clamp(distance/430,1e-7,1):1;
      if(this.#geometry&&(unit===1?this.#annotationUnit!==1:Math.abs(unit/this.#annotationUnit-1)>.1)){
        this.#annotationUnit=unit;
        this.update(this.#geometry);
      }
      try{this.renderer.render(this.scene,this.camera);}
      catch(error){
        if(this.#appearance?.state!=='ready')throw error;
        console.warn('CAD display unavailable, retrying with procedural geometry',error);
        this.#appearance.fallback();
        this.renderer.render(this.scene,this.camera);
      }
      this.#draws++;
      this.renderer.domElement.dataset.draws=String(this.#draws);
      this.#labels.render(this.camera);
      const scale=2*distance*Math.tan(THREE.MathUtils.degToRad(this.camera.getEffectiveFOV()/2))/Math.max(1,this.container.clientHeight);
      this.callbacks.onCamera?.(this.#preset,this.#scope,this.camera.matrixWorldInverse.elements,scale);
    });
  }
  #onControlsChange=()=>{
    if(this.#pointer)this.#pointer.dragged=true;
    if(!this.#settingCamera)this.#preset=undefined;
    this.#invalidate();
  };
  #onPointerDown=(event:PointerEvent)=>{
    if(this.#pointer){this.#pointer.dragged=true;return;}
    if(event.button===0&&event.isPrimary)this.#pointer={id:event.pointerId,x:event.clientX,y:event.clientY,dragged:false};
  };
  #onPointerMove=(event:PointerEvent)=>{
    if(event.buttons)this.#invalidate();
    if(this.#pointer&&event.pointerId===this.#pointer.id&&Math.hypot(event.clientX-this.#pointer.x,event.clientY-this.#pointer.y)>5)this.#pointer.dragged=true;
  };
  #onPointerCancel=(event:PointerEvent)=>{if(event.pointerId===this.#pointer?.id)this.#pointer=undefined;};
  #onPointerUp=(event:PointerEvent)=>{
    const gesture=this.#pointer;if(!gesture||gesture.id!==event.pointerId)return;this.#pointer=undefined;
    if(gesture.dragged||event.button!==0||Math.hypot(event.clientX-gesture.x,event.clientY-gesture.y)>5)return;
    const rect=this.renderer.domElement.getBoundingClientRect();
    if(!rect.width||!rect.height||event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)return;
    this.camera.updateMatrixWorld();this.#root.updateWorldMatrix(true,true);
    this.#raycaster.setFromCamera(new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2),this.camera);
    const targets:THREE.Mesh[]=this.#bodies.filter(b=>b.mesh.visible).map(b=>b.mesh);
    if(this.#mechanics.visible)targets.push(...this.#mechanics.pickable.filter(m=>m.visible));
    const hit=this.#raycaster.intersectObjects(targets,false)[0];
    if(!hit)return;
    const id=hit.object.userData.deviceId as string;
    this.set_view({selectedDeviceId:id});this.callbacks.onSelect?.(id);
  };
  set_view(options:ViewerView):void{
    const next={...this.#view,...options};
    if(next.selectedDeviceId===this.#view.selectedDeviceId&&next.diagnostics===this.#view.diagnostics&&next.diagnosticPreset===this.#view.diagnosticPreset)return;
    this.#view=next;if(this.#geometry)this.update(this.#geometry);
  }
  #bodyBounds(predicate:(body:Body)=>boolean=()=>true){
    this.#root.updateWorldMatrix(true,true);
    const bounds=new THREE.Box3();
    for(const body of this.#bodies.filter(predicate)){
      if(!body.mesh.geometry.boundingBox)body.mesh.geometry.computeBoundingBox();
      bounds.union(body.mesh.geometry.boundingBox!.clone().applyMatrix4(body.mesh.matrixWorld));
    }
    return bounds;
  }
  #fitCamera(center:THREE.Vector3,radius:number,approach=new THREE.Vector3(1.1,.65,1.5)){
    const vertical=THREE.MathUtils.degToRad(this.camera.fov),horizontal=2*Math.atan(Math.tan(vertical/2)*this.camera.aspect);
    const distance=radius/Math.sin(Math.min(vertical,horizontal)/2)*1.12;
    this.#placeCamera(center,distance,approach);
  }
  #placeCamera(center:THREE.Vector3,distance:number,approach:THREE.Vector3){
    this.#settingCamera=true;
    // Consume pending pan/rotation before placing a preset, even midway through a drag's damping tail.
    this.controls.enableDamping=false;
    this.controls.update();
    this.controls.target.copy(center);this.camera.position.copy(center).addScaledVector(approach.normalize(),distance);
    this.controls.update();
    this.controls.enableDamping=true;
    this.#settingCamera=false;
    this.#preset=this.#scope;
    this.#presetEye.copy(this.camera.position);this.#presetTarget.copy(this.controls.target);
    this.#invalidate();
  }
  #viewDistance(center:THREE.Vector3,approach:THREE.Vector3,bounds:THREE.Box3[]){
    const outward=approach.clone().normalize();
    const right=new THREE.Vector3().crossVectors(this.camera.up,outward).normalize();
    const up=new THREE.Vector3().crossVectors(outward,right);
    const vertical=Math.tan(THREE.MathUtils.degToRad(this.camera.getEffectiveFOV()/2)),horizontal=vertical*this.camera.aspect;
    let distance=0;
    // Each corner must have enough depth for both its horizontal and vertical displacement.
    for(const {min,max} of bounds)
      for(const x of [min.x,max.x])for(const y of [min.y,max.y])for(const z of [min.z,max.z]){
        const offset=new THREE.Vector3(x,y,z).sub(center);
        const depth=Math.max(this.camera.near,Math.abs(offset.dot(right))/horizontal,Math.abs(offset.dot(up))/vertical);
        distance=Math.max(distance,offset.dot(outward)+depth);
      }
    return distance;
  }
  #macroClip(distance:number){
    this.camera.near=THREE.MathUtils.clamp(distance*.015,1e-6,1);
    this.camera.far=Math.max(10000,distance*4);
    this.camera.updateProjectionMatrix();
  }
  #setScope(scope:CameraPreset){
    this.#scope=scope;
    const macro=scope==='macro',close=macro||scope==='illumination'||scope==='hexapod';
    const bank=scope==='panel';
    const showAnnotations=(!close&&!bank)||!!this.#policy?.diagnostics;
    this.#dynamic.visible=!bank;
    this.#annotations.visible=showAnnotations;this.#labels.layer.hidden=!showAnnotations;
    this.#axes.forEach((axes,id)=>axes.visible=!close&&!bank&&!this.#policy?.diagnostics&&id===this.#policy?.selected?.output_frame);
    this.#grid.visible=!close&&!bank;
    for(const {shadow} of this.#feet)shadow.visible=!close&&!bank;
    this.#mechanics.visible=!macro&&!bank;
    for(const {mesh,id} of this.#bodies){
      const type=this.#config?.devices.devices.find(d=>d.id===id)?.type;
      const downstream=type==='detector'||type==='detector_support';
      mesh.visible=bank?downstream:macro?id===this.#diffraction?.sample_id:!close||!downstream;
    }
    for(const panel of this.#activePanels)panel.mesh.visible=!close;
    if(!macro){
      this.controls.minDistance=0;
      this.camera.near=1;this.camera.far=this.#railPoses.length?50000:10000;this.camera.updateProjectionMatrix();
    }
    this.#invalidate();
  }
  // Centre the sloping assembly between the four frustum planes. Fitting its
  // world box instead would waste most of the upper half of the viewport.
  #fitPlatforms(bounds:THREE.Box3,approach:THREE.Vector3,include:(body:Body)=>boolean){
    const eye=approach.normalize(),right=new THREE.Vector3().crossVectors(this.camera.up,eye).normalize();
    const up=new THREE.Vector3().crossVectors(eye,right);
    const vertical=Math.tan(THREE.MathUtils.degToRad(this.camera.getEffectiveFOV()/2))*.81;
    const horizontal=vertical*this.camera.aspect*1.11;
    const center=bounds.getCenter(new THREE.Vector3()),corner=new THREE.Vector3();
    let left=-Infinity,bottom=-Infinity,top=-Infinity,end=-Infinity;
    for(const {mesh} of this.#bodies.filter(include)){
      const {min,max}=mesh.geometry.boundingBox!;
      for(const x of [min.x,max.x])for(const y of [min.y,max.y])for(const z of [min.z,max.z]){
        corner.set(x,y,z).applyMatrix4(mesh.matrixWorld).sub(center);
        const u=corner.dot(right),v=corner.dot(up),depth=corner.dot(eye);
        left=Math.max(left,depth-u/horizontal);end=Math.max(end,depth+u/horizontal);
        bottom=Math.max(bottom,depth-v/vertical);top=Math.max(top,depth+v/vertical);
      }
    }
    const distance=Math.max(left+end,top+bottom)/2;
    center.addScaledVector(right,(end-left)*horizontal/2).addScaledVector(up,(top-bottom)*vertical/2+distance*vertical*.04);
    this.#placeCamera(center,distance,eye);
  }
  reset_camera(){
    this.#setScope('all');
    const box=this.#bodyBounds();
    if(box.isEmpty()){this.camera.position.set(950,640,1450);this.controls.target.set(0,180,400);this.controls.update();}
    else if(this.#railPoses.length)this.#fitPlatforms(box,new THREE.Vector3(-1.75,1.05,-.9),()=>true);
    else{const sphere=box.getBoundingSphere(new THREE.Sphere());this.#fitCamera(sphere.center,Math.max(sphere.radius,20));}
  }
  focus_sample(){this.#setScope('sample');this.#fitCamera(vector(this.#sampleFocus),this.#sampleRadius);this.#labels.render(this.camera);}
  focus_illumination(macro=false){
    const p=this.#diffraction,beam=this.#config?.assembly.beam.point_mm;
    if(!p||!beam)return;
    const bounds=this.#bodyBounds(body=>body.id===p.sample_id);
    if(bounds.isEmpty())return;
    const center=bounds.getCenter(new THREE.Vector3()),{x,y,z}=center,[width,height]=p.beam_size_mm;
    const preset=samplePreset(p.sample_shape);
    const dx=x-beam[0],dy=y-beam[1];
    // Oblique view of the 80 mm slide, calibrated to the user's reference framing.
    let approach=new THREE.Vector3(.626,.335,-.705);
    if(Math.hypot(dx,dy)>1e-8){
      // Look across the transverse offset so neither a horizontal nor a vertical miss is foreshortened.
      approach=new THREE.Vector3(-dy,dx,0).normalize();
      if(approach.y<0)approach.negate();
      approach.z=.22;
    }
    this.#setScope(macro?'macro':'illumination');
    // Frame the beam at the sample depth, rather than fitting its full line toward the detector.
    const beamSection=new THREE.Box3(
      new THREE.Vector3(beam[0]-width/2,beam[1]-height/2,z),
      new THREE.Vector3(beam[0]+width/2,beam[1]+height/2,z),
    );
    const combined=bounds.clone().union(beamSection);
    if(macro){
      const target=combined.getCenter(new THREE.Vector3());
      const radius=combined.getBoundingSphere(new THREE.Sphere()).radius;
      this.controls.minDistance=Math.max(.0001,radius*1.08);
      this.camera.near=this.controls.minDistance*.015;
      const fit=this.#viewDistance(target,approach,[bounds,beamSection]);
      const distance=Math.max(this.controls.minDistance,fit*1.38);
      this.#macroClip(distance);
      this.#placeCamera(target,distance,approach);
      return;
    }
    if(preset){
      const targets=[bounds,beamSection];
      if(this.#viewDistance(center,approach,targets)<=ILLUMINATION_DISTANCE_MM){
        this.#placeCamera(center,ILLUMINATION_DISTANCE_MM,approach);
      }else{
        const recentered=combined.getCenter(new THREE.Vector3());
        const needed=this.#viewDistance(recentered,approach,targets);
        this.#placeCamera(recentered,needed>ILLUMINATION_DISTANCE_MM?needed*1.12:ILLUMINATION_DISTANCE_MM,approach);
      }
      return;
    }
    const sphere=combined.getBoundingSphere(new THREE.Sphere());
    this.#fitCamera(sphere.center,Math.max(sphere.radius,2),approach);
  }
  focus_hexapod(){
    this.#appearance?.request();
    const devices=this.#config?.devices.devices.filter(d=>d.type==='hexapod')??[];
    const device=devices.find(d=>d.id===this.#policy?.selected?.id)??devices[0];
    if(!device){this.focus_apparatus();return;}
    this.#setScope('hexapod');
    const bounds=this.#bodyBounds(b=>b.id===device.id);
    // Face the connector on the initial assembly so the rear pair is visible
    // through the front legs. Keep the LAB view fixed when the table turns.
    const center=bounds.getCenter(new THREE.Vector3()),eye=new THREE.Vector3(-.04,.31,-1);
    this.#placeCamera(center,this.#viewDistance(center,eye,[bounds])*1.04,eye);
    this.#labels.render(this.camera);
  }
  focus_panel(){
    const cradle=this.#root.getObjectByName('panel-cradle');
    if(!cradle){this.focus_apparatus();return;}
    this.#setScope('panel');
    this.#root.updateWorldMatrix(true,true);
    const bounds=new THREE.Box3().setFromObject(cradle);
    // Frame the full stroke even if the shield is currently closed.
    bounds.expandByPoint(cradle.localToWorld(new THREE.Vector3(0,cradle.userData.raisedTop,0)));
    const center=bounds.getCenter(new THREE.Vector3()),eye=new THREE.Vector3(.56,.16,-1);
    this.#placeCamera(center,this.#viewDistance(center,eye,[bounds])*1.1,eye);
    this.#labels.render(this.camera);
  }
  focus_apparatus(){
    this.#setScope('apparatus');
    const detectors=new Set(this.#config?.devices.devices.filter(d=>d.type==='detector'||d.type==='detector_support').map(d=>d.id));
    const include=({id}:Body)=>!detectors.has(id);
    const box=this.#bodyBounds(include);
    if(box.isEmpty())return;
    if(this.#railPoses.length){
      this.#fitPlatforms(box,new THREE.Vector3(-.85,.75,-1.45),include);
      this.#labels.render(this.camera);return;
    }
    const sphere=box.getBoundingSphere(new THREE.Sphere());this.#fitCamera(sphere.center,Math.max(sphere.radius,20),new THREE.Vector3(1.45,.62,-1));this.#labels.render(this.camera);
  }
  resize(){
    const w=this.container.clientWidth,h=this.container.clientHeight;
    if(!w||!h)return;
    this.camera.aspect=w/h;this.camera.updateProjectionMatrix();this.renderer.setSize(w,h,false);
    if(this.#preset==='apparatus')this.focus_apparatus();
    else if(this.#preset==='hexapod')this.focus_hexapod();
    else if(this.#preset==='panel')this.focus_panel();
    else if(this.#preset==='macro')this.focus_illumination(true);
    else if(this.#railPoses.length&&this.#preset==='all')this.reset_camera();
    this.#invalidate();
  }
  #clear(group:THREE.Group){
    group.traverse(o=>{
      if(o instanceof THREE.Mesh||o instanceof THREE.Line||o instanceof THREE.Sprite){
        if('geometry' in o)o.geometry.dispose();
        for(const m of Array.isArray(o.material)?o.material:[o.material]){
          m.dispose(); // shared maps belong to the viewer
        }
      }
    });group.clear();
  }
  #label(text:string,parent:THREE.Object3D,position:Vec3,role:LabelRole='frame',color=0x9bcede,priority=1,options:Pick<SceneLabel,'visible'|'emphasis'|'targetPoint'|'preferSide'|'caption'>={}){
    this.#labelEntries.push({text,parent,position:vector(position),role,color:'#'+color.toString(16).padStart(6,'0'),priority,...options});
  }
  #highlightBodies(){
    for(const body of this.#bodies){
      const selected=body.id===this.#policy?.selected?.id;
      body.mesh.material.color.copy(body.color);
      body.mesh.material.emissive.setHex(selected?0x18384f:0x000000);body.mesh.material.emissiveIntensity=selected?.06:0;
      body.edges.color.setHex(selected?0x155b91:0x647683);body.edges.opacity=selected?1:.24;
      body.mesh.userData.selection=selected?'selected':'none';
    }
  }
  #body(d:Device,sampleShape?:DiffractionSettings['sample_shape']){
    const [x,y,z]=d.visual.size_mm;
    const finish:Finish=d.type==='hexapod'||d.type==='detector_support'||d.type==='theta'||d.type==='xy'?'alloy':d.type==='z_stage'?'graphite':d.crystal?'specimen':'coated';
    const material=surfaceMaterial(finish,d.visual.color,this.#brush);
    const register=(frame:string|THREE.Group,geometry:THREE.BufferGeometry,mat:THREE.MeshStandardMaterial,position:Vec3,part:string,rotation?:THREE.Quaternion)=>{
      if(typeof frame==='string')this.#finishes.apply(d,part,geometry,mat);
      if(rotation)geometry.applyQuaternion(rotation);
      const mesh=new THREE.Mesh(geometry,mat);mesh.position.copy(vector(position));
      const edges=new THREE.LineBasicMaterial({color:0x4b545b,transparent:true,opacity:.24,toneMapped:false});
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry,25),edges));mesh.userData.deviceId=d.id;mesh.userData.bodyPart=part;
      if(part==='support-carriage'||(part==='rotary-base'&&typeof frame==='string')||part==='sample-rail'||part==='rail-foot'){
        const shadow=contactFootprint();
        this.#root.add(shadow);this.#feet.push({base:mesh,shadow});
      }
      const parent=typeof frame==='string'?this.#groups.get(frame)!:frame;
      parent.add(mesh);this.#bodies.push({id:d.id,mesh,color:mat.color.clone(),edges});return mesh;
    };
    if(sampleShape){
      const [width,depth,height]=sampleShape.size_mm;
      const geometry=sampleShape.kind==='cylinder'
        ?new THREE.CylinderGeometry(width/2,width/2,height,64).rotateX(Math.PI/2)
        :new THREE.BoxGeometry(width,depth,height);
      register(d.output_frame,geometry,material,d.crystal!.center_s_mm,'body');
      return;
    }
    // Attach stationary housing parts before this device's motion, retaining its fixed mount.
    const registerFixed=(geometry:THREE.BufferGeometry,mat:THREE.MeshStandardMaterial,position:Vec3,part:string)=>{
      const f=this.#config!.assembly.frames.find(f=>f.id===d.output_frame)!;
      const rotation=new THREE.Quaternion(...f.mount.quaternion_xyzw);
      const mounted=vector(position).applyQuaternion(rotation).add(vector(f.mount.position_mm));
      return register(f.parent,geometry,mat,mounted.toArray() as Vec3,part,rotation);
    };
    const rails=this.#config!.assembly.lab_rails;
    if(rails?.rotary_id===d.id){
      this.#railPoses.push(samplePlatform(this.#groups.get('LAB')!,this.#groups.get(d.output_frame)!,d,register,this.#brush));
      material.dispose();return;
    }
    if(d.type==='detector_support'){
      // Keep the LAB-aligned hardware behind the full calibrated panel envelope.
      const panels=new THREE.Box3(),bolts:THREE.Vector3[]=[];
      for(const panel of this.#config!.devices.devices.filter(panel=>panel.detector&&detectorSupport(this.#config!,panel.id)?.device.id===d.id)){
        const [width,height,depth]=panel.visual.size_mm,offset=panel.visual.offset_mm??[0,0,0];
        const envelope=new THREE.Box3(new THREE.Vector3(-width/2,-height/2,0),new THREE.Vector3(width/2,height/2,depth));
        const mount=matrix(this.#geometry!.get_frame_transform(d.output_frame,panel.output_frame).matrix);
        panels.union(envelope.translate(vector(offset)).applyMatrix4(mount));
        if(rails?.support_id===d.id){
          const {pixels:[nu,nv],pixel_size_mm:[px,py]}=panel.detector!;
          const extent=new THREE.Vector3(nu*px/2,nv*py/2,0);
          panels.union(new THREE.Box3(extent.clone().negate(),extent).applyMatrix4(mount));
          for(const sx of [-1,1])for(const sy of [-1,1]){
            bolts.push(new THREE.Vector3(sx*width*.31,sy*height*.28,depth).add(vector(offset)).applyMatrix4(mount));
          }
        }
      }
      if(rails?.support_id===d.id){
        this.#railPoses.push(detectorPlatform(this.#groups.get('LAB')!,this.#groups.get(d.output_frame)!,panels,bolts,rails.panel_zero_y_mm,register,this.#brush));
        material.dispose();return;
      }
      const center=panels.isEmpty()?new THREE.Vector3():panels.getCenter(new THREE.Vector3());
      const rear=(panels.isEmpty()?20:panels.max.z)+2,postZ=rear+55/2;
      const postBottom=-y+35,postTop=center.y-45/2,postHeight=Math.max(1,postTop-postBottom);
      register(d.output_frame,new THREE.BoxGeometry(55,postHeight,55),material,[center.x,postTop-postHeight/2,postZ],'support-post');
      register(d.output_frame,new THREE.BoxGeometry(x,35,z),material.clone(),[center.x,-y+35/2,postZ],'support-carriage');
      register(d.output_frame,new THREE.BoxGeometry(110,45,30),material.clone(),[center.x,center.y,rear+30/2],'panel-bracket');
      return;
    }
    if(d.type==='rotary'&&d.visual.shape==='box'){
      const offset=d.visual.offset_mm??[0,0,0],thickness=Math.min(20,y);
      const bottom=offset[1]-y/2,diameter=Math.hypot(x,z);
      // The base occupies the bottom of the existing envelope; the table top stays fixed.
      const baseMaterial=surfaceMaterial('alloy',0x77818b,this.#brush);
      register(d.output_frame,new THREE.CylinderGeometry(diameter/2,diameter/2,thickness,64),baseMaterial,[offset[0],bottom+thickness/2,offset[2]],'rotary-base');
      if(y>thickness)register(d.output_frame,new THREE.BoxGeometry(x,y-thickness,z),material,[offset[0],offset[1]+thickness/2,offset[2]],'body');
      return;
    }
    if(d.type==='hexapod'&&d.visual.shape==='cylinder'){
      const f=this.#config!.assembly.frames.find(f=>f.id===d.output_frame)!,offset=d.visual.offset_mm??[0,0,0];
      const [ux,uy,uz]=d.visual.upper_disc_size_mm??[x*.75,y,z*.75];
      const disc=(dx:number,dy:number,dz:number)=>new THREE.CylinderGeometry(.5,.5,1,64).scale(dx,dy,dz);
      const adapterMaterial=surfaceMaterial('alloy',0x77818b,this.#brush);
      const detailed=matchesH840(d,this.#config!);
      register(d.output_frame,detailed?h840Plate(true):disc(ux,uy,uz),material,offset,'upper-disc');
      const lower=material.clone();lower.vertexColors=detailed;
      register(f.parent,detailed?h840Plate(false):disc(x,y,z),lower,[0,0,0],'lower-disc');
      if(detailed){
        const port=material.clone();port.vertexColors=true;
        register(f.parent,h840Port(),port,[0,0,0],'base-connector');
      }
      const thickness=d.visual.adapter_thickness_mm??y;
      register(d.output_frame,new THREE.BoxGeometry(x*.85,thickness,z*.85),adapterMaterial,[offset[0],offset[1]+(uy+thickness)/2,offset[2]],'upper-adapter');
      register(f.parent,new THREE.BoxGeometry(x*1.08,thickness,z*1.08),adapterMaterial.clone(),[0,-(y+thickness)/2,0],'lower-adapter');
      return;
    }
    if(d.type==='z_stage'){
      const f=this.#config!.assembly.frames.find(f=>f.id===d.output_frame)!;
      register(d.output_frame,new THREE.BoxGeometry(x,y,z),material,[0,0,-z/2],'upper-plate');
      register(f.parent,new THREE.BoxGeometry(x,y,z),material.clone(),[0,0,z/2],'lower-plate');
      return;
    }
    let geometry:THREE.BufferGeometry;
    if(d.visual.shape==='cylinder'){
      const vertical=d.type==='rotary';geometry=new THREE.CylinderGeometry(.5,.5,1,32);
      if(!vertical)geometry.rotateX(Math.PI/2);
      geometry.scale(x,y,z);
    }else geometry=new THREE.BoxGeometry(x,y,z);
    const position=[...(d.visual.offset_mm??[0,0,0])] as Vec3;if(d.type==='detector')position[2]+=z/2;
    const onBank=d.detector&&rails&&detectorSupport(this.#config!,d.id)?.device.id===rails.support_id;
    if(onBank)material.color.multiplyScalar(.08);
    const body=register(d.output_frame,geometry,material,position,'body');
    if(d.type==='xy'&&d.visual.fixed_base_size_mm){
      const base=d.visual.fixed_base_size_mm,center:Vec3=[position[0],position[1],position[2]-(z+base[2])/2];
      registerFixed(new THREE.BoxGeometry(...base),surfaceMaterial('alloy',0xaeb6bc,this.#brush),center,'fixed-base');
      const motor=d.visual.motor_size_mm;
      if(motor)registerFixed(new THREE.BoxGeometry(...motor),surfaceMaterial('graphite',0x30363c,this.#brush),[center[0],center[1]-(base[1]+motor[1])/2,center[2]],'motor');
    }
    if(d.type==='theta'&&d.visual.motor_size_mm){
      const motor=d.visual.motor_size_mm;
      registerFixed(new THREE.BoxGeometry(...motor),surfaceMaterial('graphite',0x30363c,this.#brush),[position[0]-(x+motor[0])/2,position[1],position[2]],'motor');
    }
    if(d.detector){
      const [nu,nv]=d.detector.pixels,[px,py]=d.detector.pixel_size_mm;
      const panel=this.#groups.get(d.output_frame)!,width=nu*px,height=nv*py;
      if(onBank){
        // Keep the housing front behind the sensitive plane to avoid coplanar
        // depth artefacts. Its back face and the calibrated z=0 stay fixed.
        const inset=Math.min(2,z/2);
        body.scale.z=(z-inset)/z;body.position.z+=inset/2;
        material.map=null;
        // Restore the outer lip to the nominal face without covering any pixels.
        const rim=Math.min(10,(x-width)/2-Math.abs(position[0]),(y-height)/2-Math.abs(position[1]));
        if(rim>0)panelEdge(panel,d.visual.size_mm,position,register,this.#brush);
        if(rim>0)for(const sign of [-1,1]){
          const [cx,cy,cz]=position,front=cz-(z-inset)/2;
          register(panel,new THREE.BoxGeometry(rim,y,inset),surfaceMaterial('graphite',0x314352,this.#brush),
            [cx+sign*(x-rim)/2,cy,front],'panel-rim');
          register(panel,new THREE.BoxGeometry(x-2*rim,rim,inset),surfaceMaterial('graphite',0x314352,this.#brush),
            [cx,cy+sign*(y-rim)/2,front],'panel-rim');
        }
      }
      const active=new THREE.Mesh(new THREE.PlaneGeometry(width,height),new THREE.MeshBasicMaterial({color:onBank?0xffffff:0x3a5267,toneMapped:false,side:THREE.DoubleSide,polygonOffset:!onBank,polygonOffsetFactor:-1,polygonOffsetUnits:-1}));
      if(onBank)markWindow(active,width,height);
      panel.add(active);
      this.#activePanels.push({id:d.id,mesh:active,width,height});
    }
    if(d.type==='hexapod'){
      const f=this.#config!.assembly.frames.find(f=>f.id===d.output_frame)!;
      register(f.parent,new THREE.BoxGeometry(x,y,z),material.clone(),[0,0,0],'lower-plate');
    }
  }
  #rebuild(c:SceneConfig,p?:DiffractionSettings){
    this.#railPoses=[];
    this.#appearance?.unbind();
    this.#clear(this.#mechanics);this.#mechanics.build(c,this.#brush);
    this.#clear(this.#root);this.#groups.clear();this.#axes.clear();this.#bodies=[];this.#activePanels=[];this.#feet=[];this.#config=c;
    const root=new THREE.Group();root.name='LAB';this.#root.add(root);this.#groups.set('LAB',root);
    const create=(id:string):THREE.Group=>{
      if(this.#groups.has(id))return this.#groups.get(id)!;
      const f=c.assembly.frames.find(f=>f.id===id)!,g=new THREE.Group();
      g.name=id;g.matrixAutoUpdate=false;create(f.parent).add(g);this.#groups.set(id,g);return g;
    };
    c.assembly.frames.forEach(f=>create(f.id));
    c.devices.devices.filter(d=>d.crystal).forEach(d=>{
      const g=new THREE.Group();g.name=d.crystal!.frame;g.matrixAutoUpdate=false;this.#groups.get(d.output_frame)!.add(g);this.#groups.set(g.name,g);
    });
    const crystalFrames=new Set(c.devices.devices.filter(d=>d.crystal).map(d=>d.crystal!.frame));
    for(const [id,g]of this.#groups){
      if(!crystalFrames.has(id)){const axes=new THREE.AxesHelper(id==='LAB'?180:35);axes.setColors(...colors.xyz as [number,number,number]);(axes.material as THREE.LineBasicMaterial).toneMapped=false;g.add(axes);this.#axes.set(id,axes);}
    }
    c.devices.devices.forEach(d=>this.#body(d,d.id===p?.sample_id?p.sample_shape:undefined));
    this.#appearance?.bind(c,this.#bodies,this.#mechanics);
  }
  #line(a:Vec3,b:Vec3,color:number,radius=1.5){
    const delta=vector(b).sub(vector(a)),length=delta.length();
    const mesh=new THREE.Mesh(new THREE.CylinderGeometry(radius,radius,1,16),new THREE.MeshBasicMaterial({color,toneMapped:false}));
    mesh.position.copy(vector(a).add(vector(b)).multiplyScalar(.5));mesh.scale.y=length;
    if(length>1e-12)mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),delta.normalize());
    this.#annotations.add(mesh);return mesh;
  }
  #guide(a:Vec3,b:Vec3,color:number,overlay=false){
    const path=new THREE.BufferGeometry().setFromPoints([vector(a),vector(b)]);
    const line=new THREE.Line(path,new THREE.LineBasicMaterial({color,depthTest:!overlay,toneMapped:false}));
    if(overlay)line.renderOrder=2;
    this.#annotations.add(line);
  }
  #dashedLine(a:Vec3,b:Vec3,color:number,overlay=false,radius=1.1){
    const delta=vector(b).sub(vector(a)),length=delta.length();if(length<1e-12)return;
    const direction=delta.normalize();
    const step=19*this.#annotationUnit;
    for(let start=0;start<length;start+=step){
      const line=this.#line(vector(a).addScaledVector(direction,start).toArray(),vector(a).addScaledVector(direction,Math.min(start+11*this.#annotationUnit,length)).toArray(),color,radius);
      line.material.depthTest=!overlay;if(overlay)line.renderOrder=2;
    }
  }
  #marker(p:Vec3,color:number,label:string,pivot=false,visible=true,targetPoint=false,radius=4){
    if(visible){
      const geometry=pivot?new THREE.OctahedronGeometry(7*this.#annotationUnit):new THREE.SphereGeometry(Math.min(radius,4*this.#annotationUnit),14,10);
      const marker=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color,wireframe:pivot,depthTest:false,toneMapped:false}));
      marker.position.copy(vector(p));if(targetPoint)marker.renderOrder=3;this.#annotations.add(marker);
    }
    this.#label(label,this.#annotations,p,'point',color,targetPoint?7:5,{visible,targetPoint});
  }
  #arrow(p:Vec3,d:Vec3,color:number,label:string|undefined,length=75,role:LabelRole='crystal',dashed=false,thinShaft=false){
    const scale=this.#annotationUnit;
    length*=scale;
    const head=(role==='target'?14:11)*scale,radius=(role==='target'?1.5:1)*scale;
    const arrow=new THREE.ArrowHelper(vector(d),vector(p),length,color,head,(role==='target'?9:7)*scale);this.#annotations.add(arrow);
    arrow.line.visible=false;
    (arrow.cone.material as THREE.MeshBasicMaterial).depthTest=false;(arrow.cone.material as THREE.MeshBasicMaterial).toneMapped=false;arrow.cone.renderOrder=3;
    const end=p.map((x,i)=>x+d[i]*length) as Vec3;
    const shaft=p.map((x,i)=>x+d[i]*(length-head)) as Vec3;
    if(dashed)this.#dashedLine(p,shaft,color,true,radius);
    else if(thinShaft)this.#guide(p,shaft,color,true);
    else{const line=this.#line(p,shaft,color,radius);line.material.depthTest=false;line.renderOrder=2;}
    if(label)this.#label(label,this.#annotations,end,role,color,role==='target'?5:3);
    return arrow;
  }
  update(geometry:GeometryScene,view?:ViewerView){
    if(view)this.#view={...this.#view,...view};
    this.#geometry=geometry;
    const c=geometry.save_state(),p=effectiveDiffraction(c);
    const close=this.#scope==='illumination'||this.#scope==='macro';
    const changedSample=this.#diffraction?.sample_id!==p?.sample_id;
    const changedShape=this.#scope==='macro'&&JSON.stringify(this.#diffraction?.sample_shape)!==JSON.stringify(p?.sample_shape);
    this.#diffraction=p;
    const key=JSON.stringify([c.assembly.lab_rails?railStructure(c):[c.devices,c.assembly],p?.sample_id,p?.sample_shape]);
    this.#policy=viewPolicy(c,this.#view);const {selected,diagnostics,diagnosticPreset,layers,axisDeviceIds}=this.#policy;
    const deviceContext=diagnostics&&(diagnosticPreset==='devices'||diagnosticPreset==='all');
    const primarySample=c.devices.devices.find(d=>d.id===p?.sample_id)??(selected?.crystal?selected:c.devices.devices.find(d=>d.crystal));
    if(primarySample)this.#sampleFocus=geometry.get_sample_point(primarySample.id).position;
    if(this.#key!==key){this.#rebuild(c,p);this.#key=key;}
    if(c.assembly.lab_rails){
      const state=railFrames(c);this.#railPoses.forEach(pose=>pose(state));
    }
    this.#config=c;
    for(const [id,g]of this.#groups)g.matrix.copy(matrix(geometry.get_local_transform(id)));
    this.#setScope(this.#scope);
    if(this.#scope==='panel'&&!c.assembly.lab_rails)this.focus_apparatus();
    else if(this.#scope==='hexapod'&&!c.devices.devices.some(d=>d.type==='hexapod'))this.focus_apparatus();
    else if(close&&!p)this.reset_camera();
    else if(close&&(changedSample||changedShape))this.focus_illumination(this.#scope==='macro');
    this.#highlightBodies();this.#clear(this.#dynamic);this.#clear(this.#annotations);this.#labelEntries=[];
    const crystalFrames=new Set(c.devices.devices.filter(d=>d.crystal).map(d=>d.crystal!.frame));
    const integratedTheta=selected?.type==='theta'&&c.devices.devices.some(d=>d.type==='xy'&&d.integrated_into===selected.id);
    const selectedCaption=selected?(diagnostics&&diagnosticPreset==='all'?selected.id+' · '+selected.output_frame:integratedTheta?'XYθ':selected.crystal?'样品':'当前装置'):undefined;
    for(const [id,g]of this.#groups){
      const isSelected=id===selected?.output_frame,frameVisible=layers.frames&&(diagnosticPreset==='all'||id==='LAB'||isSelected),visible=isSelected||(crystalFrames.has(id)?layers.crystal:frameVisible);
      if(!diagnostics||visible)this.#label(id,g,[0,0,0],'frame',0x9bcede,isSelected?6:1,{visible,emphasis:isSelected?'selected':'plain',caption:isSelected?selectedCaption:undefined});
      if(frameVisible&&!crystalFrames.has(id)){
        const m=geometry.get_frame_transform('LAB',id).matrix,p=point(m,[0,0,0]);
        ([[1,0,0],[0,1,0],[0,0,1]] as Vec3[]).forEach((v,i)=>this.#arrow(p,unit(direction(m,v)),colors.xyz[i],diagnosticPreset==='devices'?(id==='LAB'?'实验室 ':'装置 ')+['X','Y','Z'][i]:undefined,id==='LAB'?60:38,'axis'));
      }
    }
    const pb=c.assembly.beam.point_mm,sampleZ=primarySample?geometry.get_sample_point(primarySample.id,'center').position[2]:pb[2];
    const startZ=Math.min(pb[2]-250,sampleZ-100);
    let endZ=Math.max(pb[2]+1200,sampleZ+100);
    if(c.assembly.lab_rails){
      const {rails,position}=railFrames(c);
      endZ=Math.max(endZ,position[2]+50,illustrativeBed.centerZ-rails.camera_z);
      if(p&&detectorSupport(c,p.detector_id)?.device.id===rails.support_id){
        const hit=projectRay(detectorPanel(geometry,p.detector_id),pb,[0,0,1]);
        if(hit?.on_panel&&hit.point_lab_mm[2]>startZ)endZ=hit.point_lab_mm[2];
      }
      if(rails.panel_shield==='lowered'){
        const plate=this.#bodies.find(b=>b.mesh.userData.bodyPart==='shield-plate')?.mesh;
        if(plate){
          plate.updateWorldMatrix(true,false);
          const box=new THREE.Box3().setFromObject(plate);
          if(box.min.z>startZ&&pb[0]>=box.min.x&&pb[0]<=box.max.x&&pb[1]>=box.min.y&&pb[1]<=box.max.y)
            endZ=Math.min(endZ,box.min.z);
        }
      }
    }
    this.#guide([pb[0],pb[1],startZ],[pb[0],pb[1],endZ],colors.beam);
    if(p){
      const box=new THREE.BoxGeometry(...p.beam_size_mm,endZ-startZ);
      // Distinguish the top and lateral faces without changing the rectangular aperture.
      const colorsByFace=new THREE.BufferAttribute(new Float32Array(box.attributes.position.count*3),3);
      for(let i=0;i<colorsByFace.count;i++){
        const top=Math.abs(box.attributes.normal.getY(i))>.5;
        colorsByFace.setXYZ(i,1,top?.72:.36,top?.22:.022);
      }
      box.setAttribute('color',colorsByFace);
      const beam=new THREE.Mesh(box,new THREE.MeshBasicMaterial({
        vertexColors:true,toneMapped:false,transparent:true,opacity:.8,depthWrite:false,
      }));
      const edges=new THREE.LineSegments(new THREE.EdgesGeometry(box),new THREE.LineBasicMaterial({
        color:0xffcc68,toneMapped:false,transparent:true,opacity:.85,depthWrite:false,
      }));
      edges.renderOrder=1;beam.add(edges);
      beam.name='incident-beam';beam.position.set(pb[0],pb[1],(startZ+endZ)/2);this.#dynamic.add(beam);
    }
    if(deviceContext)this.#label('入射光束 +Z',this.#annotations,[pb[0],pb[1],pb[2]+700],'beam',colors.beam,2);
    const axes=c.devices.devices.filter(d=>(d.type==='rotary'||d.type==='theta')&&axisDeviceIds.has(d.id)).map(d=>{
      const axis=geometry.get_axis(d.id),m=geometry.get_frame_transform('LAB',axis.frame).matrix;
      return {device:d,p:point(m,axis.point_mm),v:unit(direction(m,axis.direction))};
    });
    const coaxial=(a:typeof axes[number],b:typeof axes[number])=>vector(a.v).cross(vector(b.v)).length()<1e-8&&vector(a.p).sub(vector(b.p)).cross(vector(b.v)).length()<1e-6;
    this.#rodError=this.#mechanics.pose(geometry,c);
    this.#appearance?.pose();
    this.#crystalOriginError=0;
    let primaryTargetTip:THREE.Vector3|undefined;
    for(const d of c.devices.devices){
      if(d.type==='hexapod')this.#marker(geometry.get_pivot(d.id).position,colors.pivot,'旋转参考点',true,deviceContext&&(diagnosticPreset==='all'||selected?.id===d.id));
      if((d.type==='rotary'||d.type==='theta')&&axisDeviceIds.has(d.id)){
        const a=axes.find(a=>a.device.id===d.id)!,{p,v}=a;
        const focusDistance=vector(this.#sampleFocus).sub(vector(p)).dot(vector(v)),extent=Math.max(260,focusDistance+100);
        const scale=this.#annotationUnit;
        const lower=scale<1?focusDistance-210*scale:-80,upper=scale<1?focusDistance+210*scale:extent;
        const start=p.map((x,i)=>x+v[i]*lower) as Vec3,end=p.map((x,i)=>x+v[i]*upper) as Vec3;
        if(d.type==='theta')this.#dashedLine(start,end,colors.theta,true,1.1*scale);else this.#line(start,end,colors.phi,1.2*scale);
        const shared=axes.find(b=>b.device.type!==d.type&&coaxial(a,b));
        if(d.type==='theta'&&shared)continue;
        const label=shared?'φ / θ 共轴':d.type==='rotary'?'φ 轴':'θ 轴';
        const captionDistance=scale<1?focusDistance+60*scale:Math.max(-65,Math.min(extent===260?245:extent-15,focusDistance+60));
        this.#label(label,this.#annotations,p.map((x,i)=>x+v[i]*captionDistance) as Vec3,'axis',d.type==='rotary'?colors.phi:colors.theta,4,{preferSide:!!shared});
      }
      if(d.crystal){
        const p=geometry.get_sample_point(d.id,'center').position,target=geometry.get_sample_point(d.id).position,state=c.experiment_state.samples[d.id];
        const model=d.id===this.#diffraction?.sample_id?this.#diffraction.sample_shape:undefined;
        const markerRadius=Math.min(4,Math.min(...(model?.size_mm??d.visual.size_mm))/8);
        this.#marker(p,colors.sample,'样品中心',false,deviceContext,false,markerRadius);
        this.#marker(target,colors.target,'目标点',false,true,true,markerRadius);
        const basis:Vec3[]=[[1,0,0],[0,1,0],[0,0,1]];
        if(layers.crystal){
          const r=geometry.get_frame_transform('LAB',d.crystal.frame).matrix;
          const origin=point(r,[0,0,0]);
          basis.forEach((v,i)=>{
            const arrow=this.#arrow(origin,unit(direction(r,v)),colors.xyz[i],'晶体 '+['X','Y','Z'][i],55);arrow.updateWorldMatrix(true,false);
            this.#crystalOriginError=Math.max(this.#crystalOriginError,new THREE.Vector3().setFromMatrixPosition(arrow.matrixWorld).distanceTo(vector(origin)));
          });
        }
        if(layers.lattice)basis.forEach((v,i)=>this.#arrow(p,geometry.get_crystal_direction(d.id,v).vector,colors.xyz[i],'晶向 '+['[100]','[010]','[001]'][i],85,'lattice',true));
        const targetDirection=geometry.get_crystal_direction(d.id,state.target_indices,state.direction_type).vector,targetLength=110;
        this.#arrow(target,targetDirection,colors.target,(state.direction_type==='direct'?'目标方向 [':'目标法向 (')+state.target_indices.join(' ')+(state.direction_type==='direct'?']':')'),targetLength,'target',false,markerRadius<1.5);
        if(d.id===primarySample?.id)primaryTargetTip=vector(target).addScaledVector(vector(targetDirection),targetLength);
      }
    }
    this.scene.updateMatrixWorld(true);this.#maxError=0;
    const upperFrames=new Set<string>();let upperFrame=primarySample?.output_frame;
    while(upperFrame&&!upperFrames.has(upperFrame)){
      upperFrames.add(upperFrame);upperFrame=c.assembly.frames.find(f=>f.id===upperFrame)?.parent;
    }
    const upperIds=new Set(c.devices.devices.filter(d=>upperFrames.has(d.output_frame)&&(d.type==='theta'||d.type==='xy'||d.crystal)).map(d=>d.id));
    const upper=this.#bodyBounds(body=>upperIds.has(body.id));
    this.#sampleRadius=65;
    if(!upper.isEmpty())for(const x of [upper.min.x,upper.max.x])for(const y of [upper.min.y,upper.max.y])for(const z of [upper.min.z,upper.max.z])
      this.#sampleRadius=Math.max(this.#sampleRadius,new THREE.Vector3(x,y,z).distanceTo(vector(this.#sampleFocus)));
    // Reserve caption space around the primary scientific direction, not long auxiliary axes.
    if(primaryTargetTip)this.#sampleRadius=Math.max(this.#sampleRadius,primaryTargetTip.distanceTo(vector(this.#sampleFocus))*1.2);
    for(const [id,g]of this.#groups){
      const expected=geometry.get_frame_transform('LAB',id).matrix,e=g.matrixWorld.elements;
      expected.forEach((v,i)=>this.#maxError=Math.max(this.#maxError,Math.abs(v-e[(i%4)*4+Math.floor(i/4)])));
    }
    this.#detectorError=0;
    for(const panel of this.#activePanels){
      const t=geometry.get_world_transform(panel.id).matrix;
      for(const p of [[0,0,0],[-panel.width/2,panel.height/2,0],[panel.width/2,-panel.height/2,0]] as Vec3[])
        this.#detectorError=Math.max(this.#detectorError,vector(p).applyMatrix4(panel.mesh.matrixWorld).distanceTo(vector(point(t,p))));
    }
    const floor=this.#bodyBounds();
    this.#grid.scale.setScalar(c.assembly.lab_rails?1.4:1);
    if(!floor.isEmpty())this.#grid.position.set(0,floor.min.y-2,Math.round((floor.max.z+floor.min.z)/200)*100);
    for(const {base,shadow} of this.#feet){
      const bounds=base.geometry.boundingBox!.clone().applyMatrix4(base.matrixWorld);
      const size=bounds.getSize(new THREE.Vector3());
      bounds.getCenter(shadow.position);shadow.position.y=this.#grid.position.y+.5;
      shadow.scale.set(size.x*.85,size.z*.85,1);
      shadow.material.opacity=1/(1+Math.max(0,bounds.min.y-floor.min.y)/30);
    }
    if(this.#revision<0)this.reset_camera();
    this.#labels.set(this.#labelEntries,geometry.revision,{diagnostics:diagnostics&&diagnosticPreset==='all'});this.#labels.render(this.camera);
    this.#revision=geometry.revision;
  }
  get renderPending(){return this.#frame!==undefined;}
  diagnostics(){
    const sample=this.#bodies.find(b=>b.id===this.#diffraction?.sample_id)?.mesh;
    const rendered_sample=sample&&{
      id:sample.userData.deviceId as string,
      kind:sample.geometry.type==='CylinderGeometry'?'cylinder':'box',
      size_s_mm:sample.geometry.boundingBox!.getSize(new THREE.Vector3()).toArray(),
      center_lab_mm:new THREE.Vector3().setFromMatrixPosition(sample.matrixWorld).toArray(),
    };
    return {draw_count:this.#draws,rendered_revision:this.#revision,frame_count:this.#groups.size,max_world_matrix_error:this.#maxError,max_support_endpoint_error_mm:this.#rodError,max_detector_plane_error_mm:this.#detectorError,max_crystal_origin_error_mm:this.#crystalOriginError,selected_device_id:this.#policy?.selected?.id??null,diagnostic_layers:{enabled:this.#policy?.diagnostics??false,...(this.#policy?.layers??{frames:false,crystal:false,lattice:false})},rendered_sample,webgl:true};
  }
  dispose(){
    this.#disposed=true;
    this.#appearance?.dispose();
    if(this.#frame!==undefined)window.cancelAnimationFrame(this.#frame);
    this.#observer.disconnect();
    const canvas=this.renderer.domElement;
    canvas.removeEventListener('pointerdown',this.#onPointerDown);canvas.removeEventListener('pointermove',this.#onPointerMove);
    canvas.removeEventListener('pointerup',this.#onPointerUp);canvas.removeEventListener('pointercancel',this.#onPointerCancel);
    this.controls.removeEventListener('end',this.#wake);
    this.controls.removeEventListener('change',this.#onControlsChange);this.controls.dispose();
    this.#grid.dispose();this.#clear(this.#root);this.#clear(this.#dynamic);this.#clear(this.#mechanics);this.#clear(this.#annotations);this.scene.environment=null;this.#environment.dispose();this.#brush.dispose();this.#finishes.dispose();this.#labels.dispose();this.renderer.dispose();this.#geometry=undefined;
  }
}
