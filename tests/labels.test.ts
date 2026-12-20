import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box3, Group, Mesh, PerspectiveCamera, Raycaster, Vector3 } from 'three';
import { groupSceneLabels, labelPresentation, overlaps, placeLabels, SceneLabels, type LabelAnchor, type SceneLabel } from '../src/viewer/scene-labels';
import { viewPolicy } from '../src/viewer/view-policy';
import { GeometryViewer } from '../src/viewer/viewer';
import { load_scene, type Vec3 } from '../src/core';
import { setRail,linkPanelReading } from '../src/core/lab-rails';
import { setRotaryElevation } from '../src/core/rotary-elevation';
import { example_config, lab_height_config } from '../src/example';
import { samplePresetShape } from '../src/diffraction/sample-models';
import { withSampleShape } from '../src/diffraction/presets';
import { defaultDiffraction } from '../src/diffraction/model';

vi.mock('three',async importOriginal=>{
  const actual=await importOriginal<typeof import('three')>();
  return {...actual,WebGLRenderer:class {
    domElement=document.createElement('canvas');
    setPixelRatio(){} setSize(){} setAnimationLoop(){} render(){} dispose(){}
  }};
});
vi.mock('three/addons/controls/OrbitControls.js',async()=>{
  const { EventDispatcher, Vector3 }=await import('three');
  return {OrbitControls:class extends EventDispatcher {
    target=new Vector3();enableDamping=false;
    constructor(private camera:PerspectiveCamera){super();}
    update(){this.camera.lookAt(this.target);this.camera.updateMatrixWorld();}
    dispose(){}
  }};
});

describe('screen-space label placement',()=>{
  it('keeps a valid label side through subpixel pan rounding instead of alternating left and right',()=>{
    let previousOffset:{x:number;y:number}|undefined;
    let initialOffset:number|undefined;
    const sides:number[]=[];
    for(const x of [200.1,200.9,201.1,201.9,202.1,202.9]){
      const anchor:LabelAnchor&{previousOffset?:{x:number;y:number}}={x,y:200,width:100,height:30,priority:6,preferSide:true,previousOffset};
      const box=placeLabels([anchor],800,600)[0]!;
      sides.push(Math.sign(box.x+box.width/2-x));previousOffset={x:box.x-x,y:box.y-anchor.y};
      initialOffset??=previousOffset.x;expect(previousOffset.x).toBeCloseTo(initialOffset,8);
    }
    expect(sides).toEqual([1,1,1,1,1,1]);
  });
  it('abandons a remembered placement when it would leave the canvas',()=>{
    const anchor:LabelAnchor={x:370,y:200,width:100,height:30,priority:6,preferSide:true,previousOffset:{x:28,y:-15}};
    const box=placeLabels([anchor],390,400)[0]!;
    expect(box.x+box.width).toBeLessThan(anchor.x-24);expect(box.x).toBeGreaterThanOrEqual(8);expect(box.x+box.width).toBeLessThanOrEqual(382);
  });
  it.each([[1062,756],[390,400]])('keeps dense labels separate and inside a %sx%s canvas',(width,height)=>{
    const anchors:LabelAnchor[]=Array.from({length:16},(_,i)=>({x:width/2+i%3,y:height/2+i%4,width:i===0?176:60,height:i===0?64:30,priority:i===0?5:1}));
    const boxes=placeLabels(anchors,width,height);
    expect(boxes.every(Boolean)).toBe(true);
    boxes.forEach((box,i)=>{
      expect(box!.x).toBeGreaterThanOrEqual(8);expect(box!.y).toBeGreaterThanOrEqual(8);
      expect(box!.x+box!.width).toBeLessThanOrEqual(width-8);expect(box!.y+box!.height).toBeLessThanOrEqual(height-8);
      for(const other of boxes.slice(i+1))expect(overlaps(box!,other!)).toBe(false);
      for(const anchor of anchors)expect(anchor.x>=box!.x-4&&anchor.x<=box!.x+box!.width+4&&anchor.y>=box!.y-4&&anchor.y<=box!.y+box!.height+4).toBe(false);
    });
    expect(placeLabels(anchors,width,height)).toEqual(boxes);
  });
  it.each([[792,726],[390,400]])('places compact point badges beside the sample with short leaders in %sx%s',(width,height)=>{
    const anchors:LabelAnchor[]=[{x:width/2,y:height/2,width:114,height:30,priority:7,preferSide:true},{x:width/2,y:height/2-110,width:96,height:24,priority:5}],before=structuredClone(anchors);
    const boxes=placeLabels(anchors,width,height),badge=boxes[0]!,point=anchors[0];
    expect(badge.x>=point.x+24||badge.x+badge.width<=point.x-24).toBe(true);
    expect(Math.abs(badge.y+badge.height/2-point.y)).toBeLessThanOrEqual(1);
    const gap=badge.x>point.x?badge.x-point.x:point.x-badge.x-badge.width;
    expect(gap).toBeGreaterThan(24);expect(gap).toBeLessThanOrEqual(28);
    expect(overlaps(badge,boxes[1]!)).toBe(false);expect(anchors).toEqual(before);
    expect(badge.x).toBeGreaterThanOrEqual(8);expect(badge.x+badge.width).toBeLessThanOrEqual(width-8);
  });
  it.each([20,370])('switches badge sides near canvas edge x=%s',(x)=>{
    const anchor:LabelAnchor={x,y:200,width:114,height:30,priority:7,preferSide:true},box=placeLabels([anchor],390,400)[0]!;
    expect(x===20?box.x>x:box.x+box.width<x).toBe(true);
    expect(box.x).toBeGreaterThanOrEqual(8);expect(box.x+box.width).toBeLessThanOrEqual(382);
  });
  it('reserves vertical sample clearance when neither side can fit',()=>{
    const anchor:LabelAnchor={x:50,y:120,width:70,height:26,priority:7,preferSide:true},box=placeLabels([anchor],100,240)[0]!;
    expect(box).toBeDefined();expect(box.y+box.height<anchor.y-44||box.y>anchor.y+44).toBe(true);
    expect(box.x).toBeGreaterThanOrEqual(8);expect(box.x+box.width).toBeLessThanOrEqual(92);
  });
  it('places high-priority labels first when space is limited',()=>{
    const anchors=[{x:2,y:2,width:60,height:30,priority:1},{x:2,y:2,width:60,height:30,priority:5}];
    const boxes=placeLabels(anchors,100,60);
    expect(boxes[0]).toBeUndefined();expect(boxes[1]).toBeDefined();
  });
  it('rejects labels that cannot fit instead of clipping them',()=>{
    expect(placeLabels([{x:20,y:20,width:100,height:30,priority:1}],80,60)).toEqual([undefined]);
  });
  it('clamps edge anchors without changing their coordinates',()=>{
    const anchors=[{x:0,y:0,width:55,height:25,priority:1},{x:200,y:100,width:55,height:25,priority:1}],before=structuredClone(anchors);
    const boxes=placeLabels(anchors,200,100);
    expect(boxes.every(Boolean)).toBe(true);expect(anchors).toEqual(before);
  });
});

function label(text:string,parent=new Group(),position=new Vector3(),options:Partial<SceneLabel>={}):SceneLabel{
  return {text,parent,position,role:'frame',color:'#36566c',priority:1,...options};
}
describe('world coincidence and sparse captions',()=>{
  it('groups transformed world anchors, never labels sharing only a projection',()=>{
    const a=new Group(),b=new Group();a.position.set(1,2,3);b.position.set(1,2,4);
    const camera=new PerspectiveCamera(42,1,1,100);camera.position.set(1,2,10);camera.lookAt(1,2,0);camera.updateMatrixWorld();
    const entries=[label('A',a),label('B',b),label('same world',b,new Vector3(0,0,-1))];
    const groups=groupSceneLabels(entries);
    const pa=groups[0].world.clone().project(camera),pb=groups[1].world.clone().project(camera);
    expect(pa.x).toBeCloseTo(pb.x);expect(pa.y).toBeCloseTo(pb.y);
    expect(groups.map(g=>g.entries.map(e=>e.text))).toEqual([['A','same world'],['B']]);
    expect(entries[2].position.toArray()).toEqual([0,0,-1]);
  });
  it('uses numerical world tolerance without merging nearby distinct points',()=>{
    const entries=[label('a'),label('roundoff',undefined,new Vector3(1e-9,0,0)),label('separate',undefined,new Vector3(1e-4,0,0))];
    expect(groupSceneLabels(entries).map(g=>g.entries.length)).toEqual([2,1]);
  });
  it('keeps target explicit and selected caption short while retaining hidden members',()=>{
    const entries=[label('P0',undefined,undefined,{visible:false}),label('P1',undefined,undefined,{emphasis:'selected',caption:'theta · P1'}),
      label('样品中心',undefined,undefined,{role:'point',visible:false}),label('目标点',undefined,undefined,{role:'point',targetPoint:true})];
    const group=groupSceneLabels(entries)[0],routine=labelPresentation(group.entries);
    expect(routine.summary).toBe('目标点 · theta · P1');expect(routine.emphasis).toBe('coincident');expect(routine.details).toEqual([]);
    expect(group.entries).toHaveLength(4);
    expect(groupSceneLabels([entries[0],entries[2]])).toEqual([]);
    expect(labelPresentation([entries[1]]).emphasis).toBe('selected');
  });
  it('keeps C basis, lattice and target direction semantically distinct',()=>{
    const entries=[label('晶体 X',undefined,undefined,{role:'crystal'}),label('[100]',undefined,undefined,{role:'lattice'}),label('目标方向 [1 0 0]',undefined,undefined,{role:'target',priority:5})];
    const presentation=labelPresentation(entries,true);
    expect(presentation.primary?.role).toBe('target');expect(presentation.details.map(e=>e.role)).toEqual(['crystal','lattice']);
    expect(labelPresentation(entries).details).toEqual([]);
    expect(presentation.coincident).toBe(false);
  });
  it('never creates common-point groups from display arrow tips or axis captions',()=>{
    const p=new Vector3(55,200,0);
    const entries=[label('S',undefined,p),label('目标点',undefined,p,{role:'point'}),label('晶体 X',undefined,p,{role:'crystal'}),
      label('[100]',undefined,p,{role:'lattice'}),label('目标方向 [1 0 0]',undefined,p,{role:'target'}),label('φ 轴',undefined,p,{role:'axis'})];
    expect(groupSceneLabels(entries).map(g=>g.entries.map(e=>e.text))).toEqual([['S','目标点'],['晶体 X'],['[100]'],['目标方向 [1 0 0]'],['φ 轴']]);
  });
});

describe('presentation-only layer policy',()=>{
  it('isolates diagnostic families and their device context without rewriting saved display choices',()=>{
    const config=example_config(),before=structuredClone(config);
    expect(viewPolicy(config,{diagnostics:true}).layers).toEqual({frames:false,crystal:true,lattice:false});
    expect([...viewPolicy(config,{diagnostics:true}).axisDeviceIds]).toEqual([]);
    expect(viewPolicy(config,{diagnostics:true,diagnosticPreset:'lattice'}).layers).toEqual({frames:false,crystal:false,lattice:true});
    expect(viewPolicy(config,{diagnostics:true,diagnosticPreset:'devices'}).layers).toEqual({frames:true,crystal:false,lattice:false});
    expect(config).toEqual(before);
    config.experiment_state.display.crystal=false;
    expect(viewPolicy(config,{diagnostics:true,diagnosticPreset:'crystal'}).layers).toEqual({frames:false,crystal:false,lattice:false});
  });
  it('defaults to the integrated theta host without changing scientific display flags',()=>{
    const config=example_config(),before=structuredClone(config),policy=viewPolicy(config,{});
    expect(policy.selected?.id).toBe('theta');expect(policy.diagnostics).toBe(false);
    expect(policy.layers).toEqual({frames:false,crystal:false,lattice:false});
    expect([...policy.axisDeviceIds]).toEqual(['rotary','theta']);expect(config).toEqual(before);
    config.devices.devices.find(d=>d.id==='xy')!.integrated_into=undefined;
    expect(viewPolicy(config,{}).selected?.id).toBe('rotary');
    expect(viewPolicy(config,{selectedDeviceId:null}).selected).toBeUndefined();
  });
  it('honors each independent display flag only in diagnostics',()=>{
    const config=example_config();config.experiment_state.display={frames:false,crystal:true,lattice:false};
    expect(viewPolicy(config,{diagnostics:true,diagnosticPreset:'all',selectedDeviceId:'xy'}).layers).toEqual({frames:false,crystal:true,lattice:false});
    config.experiment_state.display={frames:true,crystal:false,lattice:true};
    expect(viewPolicy(config,{diagnostics:true,diagnosticPreset:'all'}).layers).toEqual({frames:true,crystal:false,lattice:true});
    expect(viewPolicy(config,{diagnostics:false}).layers).toEqual({frames:false,crystal:false,lattice:false});
  });
});

// Minimal DOM/renderer doubles exercise display policy without a browser or WebGL.
class ElementStub extends EventTarget {
  children:ElementStub[]=[];parent?:ElementStub;className='';dataset:Record<string,string>={};hidden=false;title='';type='';
  clientWidth=1062;clientHeight=756;namespaceURI='http://www.w3.org/2000/svg';
  style={fontSize:'',pointerEvents:'',transform:'',setProperty:(_name:string,_value:string)=>{}};
  classList={add:(value:string)=>{this.className+=' '+value;}};
  attributes=new Map<string,string>();#text='';
  get offsetWidth(){return Math.min(300,Math.max(60,this.textContent.length*7));}get offsetHeight(){return this.children.length>1?40:24;}
  get textContent():string{return this.#text+this.children.map(c=>c.textContent).join('');}set textContent(value:string){this.#text=value;this.children=[];}
  append(...children:ElementStub[]){children.forEach(c=>{c.parent=this;this.children.push(c);});}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);}
  replaceChildren(){this.children=[];}
  setAttribute(name:string,value:string){this.attributes.set(name,value);}
  toggleAttribute(name:string,force:boolean){if(force)this.attributes.set(name,'');else this.attributes.delete(name);}
  querySelectorAll(selector:string):ElementStub[]{return this.children.flatMap(c=>[...(c.className.split(' ').includes(selector.slice(1))?[c]:[]),...c.querySelectorAll(selector)]);}
  getBoundingClientRect(){return {left:0,top:0,right:this.clientWidth,bottom:this.clientHeight,width:this.clientWidth,height:this.clientHeight};}
}
class ButtonStub extends ElementStub {}
function pointer(target:EventTarget,type:string,x:number,y:number){
  target.dispatchEvent(Object.assign(new Event(type),{pointerId:1,button:0,isPrimary:true,clientX:x,clientY:y}));
}
describe('viewer display integration',()=>{
  let host:ElementStub,viewer:GeometryViewer|undefined;
  beforeEach(()=>{
    host=new ElementStub();
    vi.stubGlobal('document',{createElement:(tag:string)=>tag==='button'?new ButtonStub():new ElementStub(),createElementNS:()=>new ElementStub()});
    vi.stubGlobal('HTMLButtonElement',ButtonStub);vi.stubGlobal('window',{devicePixelRatio:1,requestAnimationFrame:()=>1,cancelAnimationFrame:()=>{}});
    vi.stubGlobal('ResizeObserver',class {observe(){}disconnect(){}});
  });
  afterEach(()=>{viewer?.dispose();viewer=undefined;vi.unstubAllGlobals();});
  it('places surveyed ground, adapters and independent Z plates at their actual height references',()=>{
    const geometry=load_scene(lab_height_config());geometry.set_joint_value('hexapod.y',0);geometry.set_joint_value('z_stage.z',150);viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(geometry);
    const part=(id:string,name='body')=>{let mesh:Mesh|undefined;viewer!.scene.traverse(o=>{if(o instanceof Mesh&&o.userData.deviceId===id&&o.userData.bodyPart===name)mesh=o;});expect(mesh).toBeDefined();return mesh!;};
    const bounds=(id:string,name='body')=>new Box3().setFromObject(part(id,name));
    const column=bounds('rotary'),base=bounds('rotary','sample-rail');
    expect(base.min.y).toBeCloseTo(0,8);expect(base.max.y).toBeCloseTo(62,8);
    expect(column.min.y).toBeCloseTo(bounds('rotary','turntable').max.y,8);expect(column.max.y).toBeCloseTo(688,8);
    expect(part('rotary','rotary-base').geometry.type).toBe('CylinderGeometry');
    expect(bounds('hexapod','lower-adapter').min.y).toBeCloseTo(688,8);expect(bounds('hexapod','lower-adapter').max.y).toBeCloseTo(703,8);
    expect(column.getSize(new Vector3()).toArray()).toEqual([450,24,450]);
    expect(base.getSize(new Vector3()).x).toBeCloseTo(1920,8);
    expect(base.clone().union(column).max.y-base.min.y).toBeCloseTo(688,8);
    expect(bounds('hexapod','lower-disc').min.y).toBeCloseTo(703,8);expect(bounds('hexapod','lower-disc').max.y).toBeCloseTo(733,8);
    // Mesh vertices are Float32; the 18.2 mm drawing thickness is not exactly representable.
    expect(bounds('hexapod','upper-disc').min.y).toBeCloseTo(1004.8,6);expect(bounds('hexapod','upper-disc').max.y).toBeCloseTo(1023,6);
    expect(bounds('hexapod','upper-disc').getSize(new Vector3()).x).toBeCloseTo(260,8);expect(bounds('hexapod','lower-disc').getSize(new Vector3()).x).toBeCloseTo(348,8);
    expect(bounds('hexapod','upper-disc').max.y-bounds('hexapod','lower-disc').min.y).toBeCloseTo(320,6);
    expect(bounds('hexapod','upper-adapter').min.y).toBeCloseTo(1023,8);expect(bounds('hexapod','upper-adapter').max.y).toBeCloseTo(1038,8);
    expect(bounds('hexapod','upper-adapter').max.y-bounds('hexapod','lower-adapter').min.y).toBeCloseTo(350,8);
    expect(bounds('z_stage','lower-plate').min.y).toBeCloseTo(1038,8);expect(bounds('z_stage','upper-plate').max.y).toBeCloseTo(1188,8);
    expect(bounds('theta').min.y).toBeCloseTo(1188,8);expect(bounds('theta').max.y).toBeCloseTo(bounds('xy','fixed-base').min.y,8);
    expect(bounds('xy','fixed-base').max.y).toBeCloseTo(bounds('xy').min.y,8);
    expect(bounds('sample').min.y).toBeCloseTo(bounds('xy').max.y,8);
    expect(bounds('xy').max.y-bounds('theta').min.y).toBeCloseTo(120,8);
    geometry.set_joint_value('z_stage.z',200);viewer.update(geometry);
    expect(bounds('z_stage','lower-plate').min.y).toBeCloseTo(1038,8);expect(bounds('z_stage','upper-plate').max.y).toBeCloseTo(1238,8);expect(bounds('theta').min.y).toBeCloseTo(1238,8);
    const actuator=viewer.scene.getObjectByName('hexapod-actuator') as Mesh;
    const pose=actuator.matrixWorld.clone();
    geometry.set_platform_pose('hexapod',{translation_mm:[2,3,4],rotation_deg:[0,0,90]});viewer.update(geometry);
    expect(viewer.scene.getObjectByName('hexapod-actuator')).toBe(actuator);
    expect(actuator.matrixWorld.equals(pose)).toBe(false);
    expect(viewer.diagnostics().max_support_endpoint_error_mm).toBeLessThan(1e-8);
    const upper=new Vector3().setFromMatrixPosition(part('hexapod','upper-adapter').matrixWorld);
    expect(upper.x).toBeCloseTo(331,8);expect(upper.y).toBeCloseTo(1362.5,8);expect(upper.z).toBeCloseTo(4,8);
    expect(new Vector3().setFromMatrixPosition(part('hexapod','lower-adapter').matrixWorld).toArray()).toEqual([0,695.5,0]);
    expect(viewer.diagnostics().max_world_matrix_error).toBeLessThan(1e-8);
  });
  it('uses the STEP plate cuts and paired anchors, extending only the visible shaft in ordinary travel',()=>{
    const c=lab_height_config(),scene=load_scene(c);
    scene.set_joint_value('hexapod.y',0);
    viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(scene);
    const barrels:Mesh[]=[],heads:Mesh[]=[],shafts:Mesh[]=[],plates:Mesh[]=[];
    viewer.scene.traverse(o=>{
      if(!(o instanceof Mesh))return;
      if(o.name==='hexapod-actuator')barrels.push(o);
      if(o.name==='hexapod-head')heads.push(o);
      if(o.name==='hexapod-shaft')shafts.push(o);
      if(o.userData.deviceId==='hexapod'&&o.userData.bodyPart?.endsWith('-disc'))plates.push(o);
    });
    expect([barrels.length,heads.length,shafts.length,plates.length]).toEqual([6,6,6,2]);
    // Independently measured intersections of the first two barrel axes, in LAB.
    for(const [i,sign] of [-1,1].entries()){
      expect(barrels[i].position.toArray()).toEqual([sign*21.095,733,147.748]);
      expect(heads[i].position.toArray()).toEqual([sign*69.925,1004.8,64.26]);
    }
    const ray=(z:number)=>new Raycaster(new Vector3(0,1200,z),new Vector3(0,-1,0)).intersectObjects(plates,false);
    expect(ray(0)).toHaveLength(0);
    expect(ray(110).map(h=>h.object.userData.bodyPart)).toEqual(['lower-disc']);
    expect(ray(-145)).toHaveLength(0);
    expect(ray(145).length).toBeGreaterThan(0);
    for(const shaft of shafts)expect(shaft.scale.y).toBeCloseTo(33.496,2);
    scene.set_joint_value('hexapod.y',20.5);viewer.update(scene);
    for(const shaft of shafts)expect(shaft.scale.y).toBeCloseTo(Math.hypot(96.72,292.3)-255,1);
    scene.set_joint_value('hexapod.u',3);scene.set_joint_value('rotary.phi',27);viewer.update(scene);
    for(const end of [...barrels,...heads])expect(end.scale.toArray()).toEqual([1,1,1]);
    expect(new Set(shafts.map(s=>s.scale.y.toFixed(1))).size).toBeGreaterThan(2);
    expect(viewer.diagnostics().max_support_endpoint_error_mm).toBeLessThan(1e-8);
    c.assembly.supports[0].base_point_mm[0]=12;
    viewer.update(load_scene(c));
    expect(viewer.scene.getObjectByName('hexapod-shaft')).toBeUndefined();
    expect(viewer.diagnostics().max_support_endpoint_error_mm).toBeLessThan(1e-8);
  });
  it('renders physical sample and beam boundaries and keeps ordinary framing during a model change',()=>{
    const geometry=load_scene(lab_height_config());
    viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(geometry);
    const part=(id:string)=>{
      let mesh:Mesh|undefined;viewer!.scene.traverse(o=>{if(o instanceof Mesh&&o.userData.deviceId===id&&o.userData.bodyPart==='body')mesh=o;});
      expect(mesh).toBeDefined();return mesh!;
    };
    const switchTo=(preset:'small'|'large')=>{
      geometry.restore_state(withSampleShape(geometry.save_state(),samplePresetShape(preset)));
      viewer!.update(geometry);
    };
    const expectContact=(height:number)=>{
      const sampleBounds=new Box3().setFromObject(part('sample')),slideBounds=new Box3().setFromObject(part('xy'));
      expect(sampleBounds.min.y).toBeCloseTo(height,8);expect(slideBounds.max.y).toBeCloseTo(height,8);
    };
    const model=()=>viewer!.diagnostics().rendered_sample!;
    const center=geometry.get_sample_point('sample','center').position;
    expect(model().center_lab_mm).toEqual(center);
    expect(model().kind).toBe('cylinder');
    model().size_s_mm.forEach((size,i)=>expect(size).toBeCloseTo([1.92,1.92,3][i],6));
    expectContact(1378.5);
    const beamBounds=new Box3().setFromObject(viewer.scene.getObjectByName('incident-beam')!);
    expect(beamBounds.min.y).toBeCloseTo(1379.9,8);
    expect(beamBounds.max.y-beamBounds.min.y).toBeCloseTo(.2,8);
    const sampleTop=new Vector3(0,1381.5,0),beamTop=new Vector3(0,beamBounds.max.y,0);
    viewer.focus_illumination();
    expect(host.querySelectorAll('.scene-label-layer')[0].hidden).toBe(true);
    expect(viewer.camera.position.distanceTo(viewer.controls.target)).toBeCloseTo(140,6);
    // In the reference frame the 80 mm slide spans 800 px on a 765 px-high viewport.
    const slideBounds=new Box3().setFromObject(part('xy'));
    const cornerX=[slideBounds.min.x,slideBounds.max.x].flatMap(x=>
      [slideBounds.min.z,slideBounds.max.z].map(z=>new Vector3(x,slideBounds.max.y,z).project(viewer!.camera).x));
    const widthInPixels=(Math.max(...cornerX)-Math.min(...cornerX))*host.clientWidth/2;
    expect(widthInPixels/host.clientHeight).toBeCloseTo(800/765,1);
    expect((sampleTop.project(viewer.camera).y-beamTop.project(viewer.camera).y)*host.clientHeight/2).toBeGreaterThan(8);
    viewer.focus_sample();
    expect(host.querySelectorAll('.scene-label-layer')[0].hidden).toBe(false);
    const camera=viewer.camera.position.clone(),target=viewer.controls.target.clone();
    switchTo('large');
    expect(model().size_s_mm).toEqual([15,15,35]);expect(model().center_lab_mm).toEqual(center);
    expectContact(1362.5);
    expect(viewer.camera.position).toEqual(camera);expect(viewer.controls.target).toEqual(target);
    switchTo('small');
    viewer.focus_illumination();
    viewer.camera.position.sub(viewer.controls.target).multiplyScalar(.8).add(viewer.controls.target);
    viewer.controls.update();
    const zoomedPosition=viewer.camera.position.clone(),zoomedTarget=viewer.controls.target.clone();
    switchTo('large');
    expect(new Box3().setFromObject(part('sample')).containsPoint(viewer.camera.position)).toBe(false);
    expect(viewer.camera.position).toEqual(zoomedPosition);
    expect(viewer.controls.target).toEqual(zoomedTarget);
    viewer.focus_illumination();
    expect(viewer.camera.position.distanceTo(viewer.controls.target)).toBeCloseTo(140,6);
    expect(host.querySelectorAll('.scene-label-layer')[0].hidden).toBe(true);
    geometry.set_platform_pose('hexapod',{translation_mm:[2,18,4],rotation_deg:[5,2,-4]});
    geometry.set_joint_value('theta.angle',37);geometry.set_joint_value('xy.x',3);
    for(const preset of ['small','large'] as const){
      switchTo(preset);
      const sample=part('sample'),slide=part('xy');
      const cap=sample.localToWorld(new Vector3(0,0,sample.geometry.boundingBox!.min.z));
      const capInSlide=slide.worldToLocal(cap);
      expect(capInSlide.x).toBeCloseTo(0,8);expect(capInSlide.y).toBeCloseTo(0,8);
      expect(capInSlide.z).toBeCloseTo(slide.geometry.boundingBox!.max.z,8);
    }
  });
  it('follows the selected diffraction object and uses the legacy visual when no pair is resolved',()=>{
    const config=example_config(),geometry=load_scene(config);
    viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(geometry);
    const mesh=(id:string)=>{
      let result:Mesh|undefined;viewer!.scene.traverse(o=>{if(o instanceof Mesh&&o.userData.deviceId===id)result=o;});return result!;
    };
    expect(viewer.diagnostics().rendered_sample?.id).toBe('sample');
    expect(mesh('sample').geometry.boundingBox!.getSize(new Vector3()).z).toBeCloseTo(3,7);
    const other=structuredClone(config.devices.devices.find(d=>d.crystal)!);
    other.id='other';other.crystal!.frame='C_other';other.crystal!.center_s_mm=[4,2,3];other.visual.offset_mm=[40,40,40];
    config.devices.devices.push(other);config.experiment_state.samples.other=structuredClone(config.experiment_state.samples.sample);
    geometry.restore_state(config);viewer.update(geometry);
    expect(viewer.diagnostics().rendered_sample).toBeUndefined();
    expect(mesh('sample').geometry.boundingBox!.getSize(new Vector3()).z).toBeCloseTo(35,7);
    config.diffraction={...defaultDiffraction(config,'other','detector')!,sample_shape:{kind:'box',size_mm:[2,3,4]}};
    config.experiment_state.joints['theta.angle']=38;config.experiment_state.joints['xy.x']=10;
    geometry.restore_state(config);viewer.update(geometry);
    const rendered=viewer.diagnostics().rendered_sample!;
    expect(rendered.id).toBe('other');expect(rendered.kind).toBe('box');expect(rendered.size_s_mm).toEqual([2,3,4]);
    expect(mesh('other').parent!.name).toBe('S');expect(mesh('other').position.toArray()).toEqual([4,2,3]);
    rendered.center_lab_mm.forEach((value,i)=>expect(value).toBeCloseTo(geometry.get_sample_point('other','center').position[i],8));
    expect(mesh('sample').geometry.boundingBox!.getSize(new Vector3()).z).toBeCloseTo(35,7);
  });
  it('coalesces requests, runs damping to rest, wakes on edits and cancels pending paints',()=>{
    const queue=new Map<number,FrameRequestCallback>();let id=0;
    window.requestAnimationFrame=fn=>{queue.set(++id,fn);return id;};
    window.cancelAnimationFrame=key=>{queue.delete(key);};
    const paint=()=>{const batch=[...queue.values()];queue.clear();batch.forEach(fn=>fn(0));};
    const scene=load_scene(lab_height_config());
    viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(scene);viewer.resize();
    expect(queue.size).toBe(1);
    vi.spyOn(viewer.controls,'update').mockImplementationOnce(()=>{
      viewer!.controls.dispatchEvent({type:'change'});return true;
    });
    paint();expect(queue.size).toBe(1);paint();expect(queue.size).toBe(0);
    expect(viewer.diagnostics().draw_count).toBe(2);
    scene.set_joint_value('xy.x',2);viewer.update(scene);paint();
    expect(viewer.diagnostics().draw_count).toBe(3);
    viewer.focus_sample();expect(queue.size).toBe(1);viewer.dispose();viewer=undefined;
    expect(queue.size).toBe(0);
  });
  it('isolates the macro view, refits larger specimens and restores the ordinary scope',()=>{
    const scene=load_scene(lab_height_config());
    viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(scene);
    const part=(id:string)=>{
      let result:Mesh|undefined;
      viewer!.scene.traverse(o=>{if(o instanceof Mesh&&o.userData.deviceId===id&&o.userData.bodyPart==='body')result=o;});
      return result!;
    };
    const height=()=>new Vector3(0,1381.5,0).project(viewer!.camera).y-new Vector3(0,1378.5,0).project(viewer!.camera).y;
    viewer.focus_illumination();const ordinary=height();
    expect(part('detector').visible).toBe(false);expect(part('xy').visible).toBe(true);
    viewer.focus_illumination(true);
    expect(height()).toBeGreaterThan(3*ordinary);expect(part('xy').visible).toBe(false);
    expect(part('sample').visible).toBe(true);expect(scene.revision).toBe(0);
    scene.restore_state(withSampleShape(scene.save_state(),samplePresetShape('large')));viewer.update(scene);
    expect(new Box3().setFromObject(part('sample')).containsPoint(viewer.camera.position)).toBe(false);
    viewer.focus_sample();expect(part('detector').visible).toBe(true);expect(part('xy').visible).toBe(true);
    expect(viewer.camera.near).toBe(1);
  });
  it('shows a gap in the illumination close-up for a purely horizontal beam miss',()=>{
    const geometry=load_scene(lab_height_config());
    geometry.set_joint_value('xy.x',3);
    viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(geometry);
    const [x,y,z]=geometry.get_sample_point('sample','center').position;
    expect(x).toBeCloseTo(3,8);expect(y).toBeCloseTo(1380,8);
    viewer.focus_illumination();
    const camera=viewer.camera,approach=camera.position.clone().sub(viewer.controls.target);
    expect(approach.x).toBeCloseTo(0,8);
    expect(approach.length()).toBeCloseTo(140,6);
    expect(viewer.controls.target.distanceTo(new Vector3(x,y,z))).toBeLessThan(1e-8);
    const sampleEdge=new Vector3(x-.96,y,z).project(camera);
    const beamEdge=new Vector3(.1,y,z).project(camera);
    expect((sampleEdge.x-beamEdge.x)*host.clientWidth/2).toBeGreaterThan(10);
  });
  it.each([
    {name:'vertical travel limit',width:1062,height:756,joint:'z_stage.z',value:100,widen:false},
    {name:'horizontal offset in a narrow viewport',width:280,height:640,joint:'xy.x',value:100,widen:true},
  ])('keeps both sample and beam in the illumination close-up at $name',({width,height,joint,value,widen})=>{
    host.clientWidth=width;host.clientHeight=height;
    const geometry=load_scene(lab_height_config());geometry.set_joint_value(joint,value);
    viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(geometry);
    let sample:Mesh|undefined;
    viewer.scene.traverse(o=>{if(o instanceof Mesh&&o.userData.deviceId==='sample')sample=o;});
    const sampleBounds=new Box3().setFromObject(sample!);
    const sampleCenter=sampleBounds.getCenter(new Vector3()),beamSection=new Box3().setFromObject(viewer.scene.getObjectByName('incident-beam')!);
    beamSection.min.z=beamSection.max.z=sampleCenter.z;

    viewer.focus_illumination();
    const {camera,controls}=viewer,distance=camera.position.distanceTo(controls.target);
    expect(controls.target.distanceTo(sampleCenter)).toBeGreaterThan(0);
    if(widen)expect(distance).toBeGreaterThan(140);else expect(distance).toBeCloseTo(140,6);
    for(const {min,max} of [sampleBounds,beamSection])
      for(const x of [min.x,max.x])for(const y of [min.y,max.y])for(const z of [min.z,max.z]){
        const p=new Vector3(x,y,z).project(camera);
        expect(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))).toBeLessThan(1);
      }
  });
  it('keeps the 100 mm XY base centered under its moving 80 mm top and binds each motor to its housing',()=>{
    const geometry=load_scene(lab_height_config()),before=geometry.save_state();viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(geometry);
    const meshes:Mesh[]=[];viewer.scene.traverse(o=>{if(o instanceof Mesh&&o.userData.deviceId)meshes.push(o);});
    const part=(id:string,name='body')=>meshes.find(o=>o.userData.deviceId===id&&o.userData.bodyPart===name)!;
    const bounds=(id:string,name='body')=>new Box3().setFromObject(part(id,name));
    for(const [id,name,size] of [['theta','body',[130,70,130]],['xy','fixed-base',[100,20,100]],['xy','body',[80,30,80]]] as const)
      bounds(id,name).getSize(new Vector3()).toArray().forEach((value,i)=>expect(value).toBeCloseTo(size[i],8));
    expect(bounds('xy').max.y-bounds('theta').min.y).toBeCloseTo(120,8);
    expect(part('xy','fixed-base').parent!.name).toBe('P1');expect(part('xy','motor').parent!.name).toBe('P1');
    expect(part('theta','motor').parent!.name).toBe('P0');
    expect(bounds('theta','motor').max.x).toBeCloseTo(bounds('theta').min.x,8);
    expect(bounds('xy','motor').min.z).toBeCloseTo(bounds('xy','fixed-base').max.z,8);
    const base=part('xy','fixed-base').matrixWorld.clone(),xyMotor=part('xy','motor').matrixWorld.clone(),thetaMotor=part('theta','motor').matrixWorld.clone();
    const top=new Vector3().setFromMatrixPosition(part('xy').matrixWorld);
    geometry.set_joint_value('xy.x',10);geometry.set_joint_value('xy.y',5);viewer.update(geometry);
    expect(part('xy','fixed-base').matrixWorld.elements).toEqual(base.elements);expect(part('xy','motor').matrixWorld.elements).toEqual(xyMotor.elements);
    const moved=new Vector3().setFromMatrixPosition(part('xy').matrixWorld).sub(top);
    expect(moved.x).toBeCloseTo(10,8);expect(moved.y).toBeCloseTo(0,8);expect(moved.z).toBeCloseTo(-5,8);
    geometry.set_joint_value('theta.angle',90);viewer.update(geometry);
    expect(part('theta','motor').matrixWorld.elements).toEqual(thetaMotor.elements);
    const motorPosition=new Vector3().setFromMatrixPosition(part('xy','motor').matrixWorld);
    expect(Math.abs(motorPosition.x)).toBeCloseTo(77.5,8);expect(motorPosition.z).toBeCloseTo(0,8);
    const basePosition=new Vector3().setFromMatrixPosition(part('xy','fixed-base').matrixWorld);
    expect(basePosition.x).toBeCloseTo(0,8);expect(basePosition.z).toBeCloseTo(0,8);
    expect(geometry.get_sample_point('sample').position[1]).toBeCloseTo(1380,8);
    expect(geometry.save_state().assembly).toEqual(before.assembly);
    expect(viewer.diagnostics().max_world_matrix_error).toBeLessThan(1e-8);
  });
  it('moves each rail layer independently, retaining meshes through motion',()=>{
    const c=lab_height_config(),scene=load_scene(c);
    viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(scene);
    function body(part:string,id='detector_support'){
      let result:Mesh|undefined;
      viewer!.scene.traverse(o=>{if(o instanceof Mesh&&o.userData.deviceId===id&&o.userData.bodyPart===part)result=o;});
      return result!;
    }
    const fixed=body('bank-rail'),sled=body('carriage','rotary'),lower=body('sample-rail','rotary');
    const before=[fixed,lower,sled].map(m=>m.matrixWorld.clone());
    const pos=(m:Mesh)=>new Vector3().setFromMatrixPosition(m.matrixWorld);
    const initial=pos(body('panel-cap'));
    for(const key of ['panel','middle','camera']){
      for(const part of ['-cap','-carriage']){
        const size=new Box3().setFromObject(body(key+part)).getSize(new Vector3());
        expect(size.x).toBeCloseTo(540);expect(size.z).toBeCloseTo(600);
      }
    }
    expect(new Box3().setFromObject(body('panel-cap')).min.x-new Box3().setFromObject(body('middle-cap')).max.x).toBeCloseTo(17.5);
    linkPanelReading(c,650);
    setRail(c,'sample_x',0);setRotaryElevation(c,'rotary',100);c.experiment_state.joints['rotary.phi']=90;
    setRail(c,'bank_x',-465);setRail(c,'panel_z',1000);setRail(c,'panel_y',-50);
    setRail(c,'middle_z',-1000);setRail(c,'middle_y',50);setRail(c,'camera_z',1000);
    scene.restore_state(c);viewer.update(scene);
    expect(body('bank-rail')).toBe(fixed);expect(body('carriage','rotary')).toBe(sled);
    expect(fixed.matrixWorld.equals(before[0])).toBe(true);expect(lower.matrixWorld.equals(before[1])).toBe(true);
    expect(sled.matrixWorld.equals(before[2].setPosition(-1089,139,0))).toBe(true);
    const platter=body('body','rotary');
    expect(platter.matrixWorld.elements[0]).toBeCloseTo(0);
    expect(new Box3().setFromObject(platter).max.y).toBeCloseTo(770);
    expect(pos(body('panel-cap')).sub(initial).toArray()).toEqual([1115,-50,-350]);
    expect(pos(body('middle-cap')).toArray()).toEqual([557.5,1067,3025]);
    expect(pos(body('camera-head')).toArray()).toEqual([0,1380,1001]);
    expect(pos(body('camera-carriage')).y).toBe(388);
    expect(pos(body('middle-carriage')).y).toBe(388);
    expect(pos(body('panel-carriage')).y).toBe(388);
    expect(pos(body('camera-rail')).z).toBe(1950);
    expect(body('camera-aperture').userData.deviceId).toBe('detector_support');
    for(const [d,dx] of [[650,0],[450,200],[-465,1115],[-650,1300]]){
      setRail(c,'bank_x',d);scene.restore_state(c);viewer.update(scene);
      expect(pos(body('panel-cap')).x).toBe(dx);
      expect(pos(body('middle-cap')).x).toBe(dx-557.5);
      expect(pos(body('camera-head')).x).toBe(dx-1115);
      expect(fixed.matrixWorld.equals(before[0])).toBe(true);
    }
    for(const key of ['panel','middle','camera'] as const){
      const cap=body(key+'-cap'),others=['panel','middle','camera'].filter(k=>k!==key).map(k=>body(k+'-cap'));
      const positions=others.map(pos);
      for(const sign of [-1,1] as const){
        setRail(c,`${key}_z`,sign*1000);setRail(c,`${key}_y`,sign*50);
        scene.restore_state(c);viewer.update(scene);
        expect(pos(cap).y).toBe(1017+sign*50);
        expect(pos(cap).z).toBeCloseTo((key==='panel'?initial.z+650:2025)-sign*1000);
        expect(others.map(pos)).toEqual(positions);
      }
    }
  });
  it('opens the full active rectangle and lowers a separate plate across the housing',()=>{
    const c=lab_height_config(),scene=load_scene(c),d=c.devices.devices.find(d=>d.id==='detector')!;
    viewer=new GeometryViewer(host as unknown as HTMLElement);
    for(const [reading,w,h] of [[650,428.8,428.8],[450,428.8,428.8],[450,480,280]]){
      if(w===480){
        d.detector!.pixels=[3000,2000];d.detector!.pixel_size_mm=[.16,.14];
        d.visual.offset_mm=[27,-13,0];
      }
      setRail(c,'bank_x',reading);setRail(c,'panel_y',50);
      delete c.assembly.lab_rails!.panel_shield;
      scene.restore_state(c);viewer.update(scene);
      const shield=viewer.scene.getObjectByName('panel-shield')!,panel=viewer.scene.getObjectByName('D')!;
      expect(shield.parent!.parent!.name).toBe('D_support');
      const housing=panel.children.find(o=>o.userData.bodyPart==='body') as Mesh;
      const skin=housing.geometry.boundingBox!.clone().applyMatrix4(housing.matrix);
      expect(skin.min.z).toBeCloseTo(2);expect(skin.max.z).toBeCloseTo(20);
      const bounds=new Box3().setFromObject(housing),active=new Box3(new Vector3(-w/2,-h/2,0),new Vector3(w/2,h/2,0)).applyMatrix4(panel.matrixWorld);
      const parts:Mesh[]=[];shield.traverse(o=>{if(o instanceof Mesh&&o.userData.bodyPart)parts.push(o);});
      const plate=parts.find(m=>m.userData.bodyPart==='shield-plate')!;
      const grips=parts.filter(m=>m.userData.bodyPart==='shield-grip');
      expect(grips).toHaveLength(2);
      const fixed=parts.filter(m=>m.userData.bodyPart==='shield-guide');
      expect(fixed).toHaveLength(2);
      const pose=(m:Mesh)=>m.getWorldPosition(new Vector3());
      const gripY=grips.map(m=>pose(m).y),railsAt=fixed.map(pose);
      viewer.focus_panel();
      const eye=viewer.camera.position.clone();
      const raised=new Box3().setFromObject(plate);
      expect(raised.min.y).toBeGreaterThan(bounds.max.y);
      const nominal=new Box3(new Vector3(-230,-230,0),new Vector3(230,230,20))
        .translate(new Vector3(...(d.visual.offset_mm??[0,0,0]))).applyMatrix4(panel.matrixWorld);
      const nearest=Math.min(active.min.z,nominal.min.z);
      expect(nearest-raised.max.z).toBeCloseTo(5,4);
      expect(nearest-new Box3().setFromObject(shield).max.z).toBeCloseTo(5,4);
      if(w===428.8){
        const rim=panel.children.filter(o=>o.userData.bodyPart==='panel-rim');
        expect(rim).toHaveLength(4);
        expect(Math.min(...rim.map(o=>new Box3().setFromObject(o).min.z))-raised.max.z).toBeCloseTo(5,4);
      }
      for(const m of parts){
        const {min,max}=new Box3().setFromObject(m);
        expect(min.x>active.max.x||max.x<active.min.x||min.y>active.max.y||max.y<active.min.y,m.userData.bodyPart).toBe(true);
      }
      const origin=new Vector3(0,1380,0);
      for(const x of [-w/2,w/2])for(const y of [-h/2,h/2]){
        const corner=panel.localToWorld(new Vector3(x,y,0));
        const ray=new Raycaster(origin,corner.clone().sub(origin).normalize(),0,origin.distanceTo(corner));
        expect(ray.intersectObjects(parts,false)).toHaveLength(0);
      }
      const oldPose=panel.matrixWorld.clone();
      c.assembly.lab_rails!.panel_shield='lowered';scene.restore_state(c);viewer.update(scene);
      const lowered=new Box3().setFromObject(plate);
      viewer.focus_panel();
      expect(eye.distanceTo(viewer.camera.position)).toBeLessThan(1e-5);
      expect(fixed.map(pose)).toEqual(railsAt);
      grips.forEach((m,i)=>expect(gripY[i]-pose(m).y).toBeCloseTo(raised.min.y-lowered.min.y));
      expect(lowered.min.z).toBeCloseTo(raised.min.z);
      expect(lowered.min.x).toBeCloseTo(raised.min.x);
      for(const axis of ['x','y'] as const){
        expect(lowered.min[axis]).toBeLessThan(Math.min(bounds.min[axis],active.min[axis]));
        expect(lowered.max[axis]).toBeGreaterThan(Math.max(bounds.max[axis],active.max[axis]));
      }
      expect(panel.matrixWorld.equals(oldPose)).toBe(true);
      expect(viewer.diagnostics().max_detector_plane_error_mm).toBeLessThan(1e-8);
    }
    viewer.update(load_scene(example_config()));
    expect(viewer.scene.getObjectByName('panel-shield')).toBeUndefined();
  });
  it('keeps detector support hardware outside the calibrated panel and preserves its physical plane',()=>{
    for(const tilted of [false,true]){
      const config=lab_height_config();
      if(tilted){
        const panel=config.assembly.frames.find(f=>f.id==='D')!;
        config.assembly.frames.push({id:'panel_shim',parent:panel.parent,mount:{position_mm:[15,-12,25],quaternion_xyzw:[0,Math.sin(Math.PI/12),0,Math.cos(Math.PI/12)]},motion:{kind:'fixed'}});
        panel.parent='panel_shim';panel.mount.position_mm=[12,-6,25];
      }
      const geometry=load_scene(config),original=geometry.save_state();
      viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(geometry);
      const bodies:Mesh[]=[];viewer.scene.traverse(o=>{if(o instanceof Mesh&&o.userData.deviceId)bodies.push(o);});
      const panel=bodies.find(o=>o.userData.deviceId==='detector'&&o.userData.bodyPart==='body')!,panelBounds=new Box3().setFromObject(panel);
      const support=bodies.filter(o=>o.userData.deviceId==='detector_support');
      expect(support.map(o=>o.userData.bodyPart)).toEqual(expect.arrayContaining(['bank-rail','panel-cap','panel-bracket','support-post']));
      // Only the screw spacers contact the back. A tilted back cannot be tested
      // for contact with a world axis-aligned bounding box.
      const spacers=support.filter(m=>m.userData.bodyPart==='back-spacer');
      expect(spacers).toHaveLength(4);
      expect(support.filter(m=>m.userData.bodyPart==='back-screw')).toHaveLength(4);
      for(const m of spacers){
        const center=new Vector3().setFromMatrixPosition(m.matrixWorld);
        center.z=new Box3().setFromObject(m).min.z;
        expect(viewer.scene.getObjectByName('D')!.worldToLocal(center).z).toBeCloseTo(20,4);
      }
      for(const part of support.filter(m=>!spacers.includes(m)))expect(new Box3().setFromObject(part).intersectsBox(panelBounds),part.userData.bodyPart).toBe(false);
      const bracket=new Box3().setFromObject(support.find(o=>o.userData.bodyPart==='panel-bracket')!);
      expect(bracket.min.z-panelBounds.max.z).toBeCloseTo(2,5);
      expect(viewer.diagnostics().max_detector_plane_error_mm).toBeLessThan(1e-8);
      const before=panel.matrixWorld.clone(),f=geometry.save_state();f.assembly.frames.find(f=>f.id==='D_support')!.mount.position_mm[0]+=40;f.assembly.frames.find(f=>f.id==='D_support')!.mount.position_mm[2]+=100;
      geometry.restore_state(f);viewer.update(geometry);
      const moved:Mesh[]=[];viewer.scene.traverse(o=>{if(o instanceof Mesh&&o.userData.deviceId)moved.push(o);});
      const after=moved.find(o=>o.userData.deviceId==='detector'&&o.userData.bodyPart==='body')!,movedBounds=new Box3().setFromObject(after);
      for(const part of moved.filter(o=>o.userData.deviceId==='detector_support'&&o.userData.bodyPart!=='back-spacer'))expect(new Box3().setFromObject(part).intersectsBox(movedBounds)).toBe(false);
      expect(after.matrixWorld.elements[12]-before.elements[12]).toBeCloseTo(40,8);expect(after.matrixWorld.elements[14]-before.elements[14]).toBeCloseTo(100,8);
      expect(geometry.save_state().devices).toEqual(original.devices);expect(geometry.save_state().experiment_state).toEqual(original.experiment_state);
      expect(geometry.save_state().assembly.frames.find(f=>f.id==='D')).toEqual(original.assembly.frames.find(f=>f.id==='D'));
      viewer.dispose();viewer=undefined;
    }
  });
  it('keeps compact metal discs, adapter plates and the column attached to their actual frames',()=>{
    const geometry=load_scene(example_config());viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(geometry);
    const bodies:Mesh[]=[];viewer.scene.traverse(o=>{if(o instanceof Mesh&&o.userData.deviceId)bodies.push(o);});
    const part=(id:string,name='body')=>bodies.find(o=>o.userData.deviceId===id&&o.userData.bodyPart===name)!;
    const bounds=(id:string,name='body')=>new Box3().setFromObject(part(id,name));
    expect(part('hexapod','upper-disc').geometry.type).toBe('CylinderGeometry');
    expect(part('hexapod','lower-disc').geometry.type).toBe('CylinderGeometry');
    expect(bounds('hexapod','upper-disc').getSize(new Vector3()).x).toBeCloseTo(180,8);
    expect(bounds('hexapod','lower-disc').getSize(new Vector3()).x).toBeCloseTo(240,8);
    for(const name of ['upper-adapter','lower-adapter'])expect(part('hexapod',name).geometry.type).toBe('BoxGeometry');
    expect(part('hexapod','upper-adapter').parent!.name).toBe('H1');expect(part('hexapod','lower-adapter').parent!.name).toBe('H0');
    expect(bounds('rotary').max.y).toBeCloseTo(bounds('hexapod','lower-adapter').min.y,8);
    expect(bounds('hexapod','lower-adapter').max.y).toBeCloseTo(bounds('hexapod','lower-disc').min.y,8);
    expect(bounds('hexapod','upper-disc').max.y).toBeCloseTo(bounds('hexapod','upper-adapter').min.y,8);
    expect(bounds('hexapod','upper-adapter').max.y).toBeCloseTo(bounds('theta').min.y,8);
    expect(bounds('theta').max.y).toBeCloseTo(bounds('xy').min.y,8);
    expect(bounds('sample').getCenter(new Vector3()).y-bounds('xy').max.y).toBeCloseTo(17.5,8);
    const bodyColor=(part('rotary').material as any).color.getHexString();
    viewer.set_view({selectedDeviceId:'rotary'});expect((part('rotary').material as any).color.getHexString()).toBe(bodyColor);
    geometry.set_platform_pose('hexapod',{translation_mm:[2,3,4],rotation_deg:[0,0,90]});viewer.update(geometry);
    const upper=new Vector3().setFromMatrixPosition(part('hexapod','upper-adapter').matrixWorld);
    expect(upper.x).toBeCloseTo(47.5,8);expect(upper.y).toBeCloseTo(203,8);expect(upper.z).toBeCloseTo(4,8);
    expect(new Vector3().setFromMatrixPosition(part('hexapod','lower-adapter').matrixWorld).toArray()).toEqual([0,-12,0]);
    expect(geometry.save_state().assembly.supports).toHaveLength(6);
  });
  it('remembers the selected label placement across real camera projection updates',()=>{
    const labels=new SceneLabels(host as unknown as HTMLElement),camera=new PerspectiveCamera(42,host.clientWidth/host.clientHeight,1,10000);
    labels.set([label('当前装置',undefined,undefined,{emphasis:'selected',priority:6})],0);
    const sides:number[]=[];
    for(const x of [0,.05,0,.05,0,.05]){
      camera.position.set(x,0,1000);camera.lookAt(x,0,0);labels.render(camera);
      const el=host.querySelectorAll('.scene-label')[0],boxX=Number(el.style.transform.match(/-?\d+(?:\.\d+)?/)![0]);
      const projected=(new Vector3().project(camera).x+1)*host.clientWidth/2;
      sides.push(Math.sign(boxX+el.offsetWidth/2-projected));
    }
    expect(new Set(sides).size).toBe(1);labels.dispose();
  });
  it('keeps subpixel placement across moving-scene revisions and reordered coincidence members',()=>{
    const labels=new SceneLabels(host as unknown as HTMLElement),camera=new PerspectiveCamera(42,host.clientWidth/host.clientHeight,1,10000);
    camera.position.set(0,0,1000);camera.lookAt(0,0,0);
    const worldPerPixel=2000*Math.tan(42*Math.PI/360)/host.clientHeight,offsets:number[]=[];
    for(const [revision,dx] of [.1,.9,1.1,1.9,2.1,2.9].entries()){
      const parent=new Group();parent.position.x=dx*worldPerPixel;parent.updateMatrixWorld();
      const entries=[label('目标点',parent,undefined,{targetPoint:true,role:'point'}),label('P1',parent,undefined,{emphasis:'selected',caption:'XYθ',priority:6})];
      labels.set(revision%2?entries.reverse():entries,revision);labels.render(camera);
      const el=host.querySelectorAll('.scene-label')[0],boxX=Number(el.style.transform.match(/-?\d+(?:\.\d+)?/)![0]);
      offsets.push(boxX-host.clientWidth/2-dx);expect(el.hidden).toBe(false);
      expect(JSON.parse(el.dataset.world)[0]).toBeCloseTo(parent.position.x,10);
    }
    offsets.forEach(offset=>expect(offset).toBeCloseTo(offsets[0],10));labels.dispose();
  });
  it('routes a compact common-point button to a fresh world-position tuple',()=>{
    const inspect=vi.fn(),labels=new SceneLabels(host as unknown as HTMLElement,inspect),entries=[label('目标点',undefined,new Vector3(1,2,3),{targetPoint:true,role:'point'}),label('C',undefined,new Vector3(1,2,3),{visible:false})];
    labels.set(entries,7);
    const element=host.querySelectorAll('.scene-label')[0],button=host.querySelectorAll('.scene-label-inspect')[0];
    expect(element.dataset.emphasis).toBe('coincident');expect(element.textContent).toBe('目标点 · 共点');
    expect(JSON.parse(element.dataset.members)).toHaveLength(2);expect(JSON.parse(element.dataset.world)).toEqual([1,2,3]);
    expect(button.style.pointerEvents).toBe('auto');expect(element.style.pointerEvents).toBe('none');expect(element.style.fontSize).toBe('12px');
    button.dispatchEvent(new Event('click'));expect(inspect).toHaveBeenLastCalledWith([1,2,3]);
    inspect.mock.calls[0][0][0]=99;button.dispatchEvent(new Event('click'));expect(inspect).toHaveBeenLastCalledWith([1,2,3]);labels.dispose();
  });
  it('redraws cached geometry without revising or persisting selection or layers',()=>{
    const geometry=load_scene(example_config()),before=geometry.save_state();viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(geometry);
    expect(viewer.diagnostics().selected_device_id).toBe('theta');
    const physicalBefore:unknown[]=[];viewer.scene.traverse(o=>{if(o instanceof Mesh&&o.userData.deviceId)physicalBefore.push([o.uuid,Array.from(o.geometry.attributes.position.array),[...o.matrixWorld.elements]]);});
    const captions=host.querySelectorAll('.scene-label').map(el=>el.textContent);
    expect(captions.join(' ')).toContain('目标点');expect(captions.join(' ')).not.toContain('晶体 X');expect(captions.join(' ')).not.toContain('[100]');expect(captions.join(' ')).not.toContain('pivot');
    expect(captions.join(' ')).toContain('XYθ');expect(captions.join(' ')).not.toContain('theta');expect(captions.join(' ')).not.toContain('P1');
    expect(host.querySelectorAll('.scene-label').some(el=>JSON.parse(el.dataset.members).some((entry:{text:string})=>entry.text==='P1'))).toBe(true);
    viewer.set_view({selectedDeviceId:'hexapod',diagnostics:true,diagnosticPreset:'all'});
    const bodies:Mesh[]=[];viewer.scene.traverse(o=>{if(o instanceof Mesh&&o.userData.deviceId)bodies.push(o);});
    expect(bodies.filter(o=>o.userData.selection==='selected').map(o=>o.userData.bodyPart).sort()).toEqual(['lower-adapter','lower-disc','upper-adapter','upper-disc']);
    expect(host.querySelectorAll('.scene-label').map(el=>el.textContent).join(' ')).toContain('晶体 X');
    expect(host.querySelectorAll('.scene-label').map(el=>el.textContent).join(' ')).toContain('[100]');
    viewer.set_view({diagnostics:false});expect(viewer.diagnostics().selected_device_id).toBe('hexapod');
    const physicalAfter=bodies.map(o=>[o.uuid,Array.from(o.geometry.attributes.position.array),[...o.matrixWorld.elements]]);
    expect(physicalAfter).toEqual(physicalBefore);expect(geometry.revision).toBe(0);expect(geometry.save_state()).toEqual(before);
  });
  it('preserves matrix, support, detector-plane and C-origin diagnostics under nonzero poses',()=>{
    const config=example_config(),sample=config.devices.devices.find(d=>d.crystal)!;sample.crystal!.center_s_mm=[3,7,-2];sample.crystal!.target_point_s_mm=[9,-4,6];
    const geometry=load_scene(config);geometry.set_platform_pose('hexapod',{translation_mm:[2,4,6],rotation_deg:[13,21,-9]});geometry.set_joint_value('rotary.phi',31);geometry.set_joint_value('theta.angle',47);
    viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.set_view({diagnostics:true,diagnosticPreset:'all'});viewer.update(geometry);
    for(const key of ['max_world_matrix_error','max_support_endpoint_error_mm','max_detector_plane_error_mm','max_crystal_origin_error_mm'] as const)expect(viewer.diagnostics()[key]).toBeLessThan(1e-8);
    viewer.focus_sample();expect(viewer.controls.target.toArray()).toEqual(geometry.get_sample_point('sample').position);
    const closeDistance=viewer.camera.position.distanceTo(viewer.controls.target);viewer.reset_camera();
    expect(viewer.camera.position.distanceTo(viewer.controls.target)).toBeGreaterThan(closeDistance*2);
    expect(viewer.controls.target.z).toBeGreaterThan(400);
  });
  it.each([[1320,770],[390,400]])('keeps target-direction tips and captions visible in a %sx%s sample closeup',(width,height)=>{
    host.clientWidth=width;host.clientHeight=height;
    for(const indices of [[0,0,1],[1,0,0],[0,1,0],[0,0,-1],[-1,0,0],[0,-1,0]] as Vec3[]){
      const config=example_config();config.experiment_state.samples.sample.target_indices=indices;
      const geometry=load_scene(config);viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(geometry);viewer.focus_sample();
      const caption=host.querySelectorAll('.scene-label').find(el=>JSON.parse(el.dataset.members).some((entry:{role:string})=>entry.role==='target'))!;
      expect(caption.hidden).toBe(false);expect(caption.textContent).toContain('目标方向');
      const tip=new Vector3(...JSON.parse(caption.dataset.world)).project(viewer.camera);
      expect(Math.abs(tip.x)).toBeLessThan(.85);expect(Math.abs(tip.y)).toBeLessThan(.85);expect(Math.abs(tip.z)).toBeLessThan(1);
      const [x,y]=caption.style.transform.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      expect(x).toBeGreaterThanOrEqual(8);expect(y).toBeGreaterThanOrEqual(8);
      expect(x+caption.offsetWidth).toBeLessThanOrEqual(width-8);expect(y+caption.offsetHeight).toBeLessThanOrEqual(height-8);
      const badge=host.querySelectorAll('.scene-label').find(el=>JSON.parse(el.dataset.members).some((entry:{text:string})=>entry.text==='目标点'))!;
      const anchor=new Vector3(...JSON.parse(badge.dataset.world)).project(viewer.camera),anchorX=(anchor.x+1)*width/2;
      const [badgeX]=badge.style.transform.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      expect(badge.hidden).toBe(false);expect(badgeX>=anchorX+24||badgeX+badge.offsetWidth<=anchorX-24).toBe(true);
      expect(viewer.camera.position.distanceTo(viewer.controls.target)).toBeLessThan(600);
      viewer.dispose();viewer=undefined;
    }
  });
  it('renders lattice independently of C and generic frames in diagnostics',()=>{
    const config=example_config();config.experiment_state.display={frames:false,crystal:false,lattice:true};
    viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.update(load_scene(config));viewer.set_view({diagnostics:true,diagnosticPreset:'all'});
    const labels=host.querySelectorAll('.scene-label'),text=labels.map(el=>el.textContent).join(' ');
    expect(text).toContain('[100]');expect(text).not.toContain('晶体 X');expect(text).toContain('theta · P1');
    const frames=labels.flatMap(el=>JSON.parse(el.dataset.members)).filter((entry:{role:string})=>entry.role==='frame');
    expect(frames.map((entry:{text:string})=>entry.text)).toEqual(['P1']);
    expect(viewer.diagnostics().diagnostic_layers).toEqual({enabled:true,frames:false,crystal:false,lattice:true});
  });
  it('keeps coincident C-X and lattice-100 display tips separate for an offset sample center',()=>{
    const config=example_config();config.devices.devices.find(d=>d.crystal)!.crystal!.center_s_mm=[-30,0,0];
    viewer=new GeometryViewer(host as unknown as HTMLElement);viewer.set_view({diagnostics:true,diagnosticPreset:'all'});viewer.update(load_scene(config));
    const labels=host.querySelectorAll('.scene-label');
    const find=(text:string)=>labels.find(el=>JSON.parse(el.dataset.members).some((entry:{text:string})=>entry.text===text))!;
    const cX=find('晶体 X'),a=find('晶向 [100]');
    expect(cX).not.toBe(a);expect(JSON.parse(cX.dataset.world)).toEqual([55,200,0]);expect(cX.dataset.world).toBe(a.dataset.world);
    expect(cX.textContent).toBe('晶体 X');expect(a.textContent).toBe('晶向 [100]');
    expect(cX.dataset.emphasis).toBe('plain');expect(a.dataset.emphasis).toBe('plain');
    expect(cX.querySelectorAll('.scene-label-inspect')).toHaveLength(0);expect(a.querySelectorAll('.scene-label-inspect')).toHaveLength(0);
  });
  it('picks real XY bodies with raw ids and ignores pointer drags and control changes',()=>{
    const select=vi.fn(),geometry=load_scene(example_config());viewer=new GeometryViewer(host as unknown as HTMLElement,{onSelect:select});viewer.update(geometry);
    const p=new Vector3(30,175,30).project(viewer.camera),x=(p.x+1)*host.clientWidth/2,y=(1-p.y)*host.clientHeight/2;
    const canvas=viewer.renderer.domElement;
    pointer(canvas,'pointerdown',x,y);pointer(canvas,'pointerup',x,y);expect(select).toHaveBeenLastCalledWith('xy');
    select.mockClear();pointer(canvas,'pointerdown',x,y);pointer(canvas,'pointermove',x+20,y);pointer(canvas,'pointermove',x,y);pointer(canvas,'pointerup',x,y);expect(select).not.toHaveBeenCalled();
    pointer(canvas,'pointerdown',x,y);viewer.controls.dispatchEvent({type:'change'});pointer(canvas,'pointerup',x,y);expect(select).not.toHaveBeenCalled();
  });
});
