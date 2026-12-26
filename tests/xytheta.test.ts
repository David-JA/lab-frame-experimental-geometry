import {expect,it} from 'vitest';
import {load_scene,type SceneConfig} from '../src/core';
import {lab_height_config,example_config} from '../src/example';
import {withPreviewModel} from '../src/diffraction/presets';
import {illumination} from '../src/diffraction/model';
import {previewSwap,stackHeight,SwapSession} from '../src/xytheta';

const config=()=>withPreviewModel(lab_height_config());
const frame=(c:SceneConfig,id:string)=>c.assembly.frames.find(f=>f.id===id)!;
function setup(angle=0){
  const scene=load_scene(config());
  scene.set_joint_value('hexapod.u',angle);
  const session=new SwapSession(scene);
  return {scene,session};
}

it.each([0,4])('keeps readouts and translates the sample along the tilted axis at U=%d',angle=>{
  const {scene,session}=setup(angle);
  const original=scene.save_state(),rev=scene.revision;
  const h1=scene.get_world_transform('hexapod'),pivot=scene.get_pivot('hexapod');
  const detector=scene.get_world_transform(original.diffraction!.detector_id);
  session.preview();
  expect(scene.save_state()).toEqual(original);
  expect(scene.revision).toBe(rev);
  const p=session.pending!,u=angle*Math.PI/180;
  for(const value of [p.center,p.target]){
    [0,12*Math.cos(u),12*Math.sin(u)].forEach((x,i)=>expect(value.delta[i]).toBeCloseTo(x,8));
  }
  session.apply();
  const saved=scene.save_state();
  expect(scene.revision).toBe(rev+1);
  expect(scene.get_pivot('hexapod')).toEqual(pivot);
  expect(scene.get_world_transform('hexapod')).toEqual(h1);
  expect(scene.get_world_transform(original.diffraction!.detector_id)).toEqual(detector);
  expect(saved.experiment_state).toEqual(original.experiment_state);
  expect(saved.diffraction).toEqual(original.diffraction);
  expect(frame(saved,'P1')).toEqual(frame(original,'P1'));
  expect(frame(saved,'P0').mount.position_mm[2]).toBe(132);
  const restored=load_scene(JSON.parse(JSON.stringify(saved)));
  expect(restored.get_sample_point('sample','center').position).toEqual(p.center.b);
  const theta=restored.save_state().devices.devices.find(d=>d.id==='theta')!;
  expect(theta.visual.offset_mm).toEqual([0,0,-91]);
  expect(theta.visual.size_mm[2]).toBe(82);
  expect(theta.description).not.toContain('120 mm');
  expect(saved.assembly.description).toContain('仅作模拟');
  expect(saved.assembly.description).not.toContain('120 mm');
  expect(illumination(scene,saved.diffraction!,4).volume_mm3).toBe(0);
  expect(previewSwap(restored).to).toBe(120);
  session.undo();
  expect(scene.save_state()).toEqual(original);
});

it('cancel, an edit after preview and an edit after commit cannot overwrite the live scene',()=>{
  const {scene,session}=setup();
  const before=scene.save_state(),version=scene.revision;
  session.preview();session.cancel();
  expect(scene.revision).toBe(version);
  expect(()=>session.apply()).toThrow();
  expect(scene.save_state()).toEqual(before);
  session.preview();scene.set_joint_value('hexapod.u',2);
  expect(()=>session.apply()).toThrow();
  expect(stackHeight(scene.save_state())).toBe(120);
  session.preview();session.apply();scene.set_joint_value('hexapod.u',3);
  expect(()=>session.undo()).toThrow();
  expect(scene.save_state().experiment_state.joints['hexapod.u']).toBe(3);
});

it('preserves annotations and refuses to guess the meaning of unrecognised notes',()=>{
  const c=config();
  c.assembly.description+='现场备注 A';
  c.devices.devices.find(x=>x.id==='theta')!.description+='现场备注 B';
  c.devices.devices.find(x=>x.id==='xy')!.description='保留 XY 原注';
  const saved=previewSwap(load_scene(c)).after;
  for(const d of [saved,previewSwap(load_scene(saved)).after]){
    expect(d.assembly.description).toContain('【换件前备注，需复核】现场备注 A');
    expect(d.assembly.description?.match(/换件前备注/g)).toHaveLength(1);
    expect(d.assembly.description).toContain('待复测');
    expect(d.assembly.description).toContain('pivot');
    expect(d.devices.devices.find(x=>x.id==='theta')!.description).toContain('现场备注 B');
    expect(d.devices.devices.find(x=>x.id==='xy')!.description).toBe('保留 XY 原注');
  }
  c.assembly.description='另一套装夹的警示';
  const scene=load_scene(c);
  expect(()=>previewSwap(scene)).toThrow('自定义');
  expect(scene.save_state()).toEqual(c);
});

it('declines unknown reference planes, changed axes, sources and extra branches',()=>{
  expect(stackHeight(example_config())).toBeUndefined();
  const c=config();
  frame(c,'P0').mount.position_mm[0]=1;
  expect(()=>previewSwap(load_scene(c))).toThrow();
  const b=config(),r=frame(b,'P1').motion;
  if(r.kind!=='revolute')throw Error('fixture');
  r.axis=[0,0,-1];
  expect(stackHeight(b)).toBeUndefined();
  const d=config();d.devices.devices.find(x=>x.id==='xy')!.provenance='source_statement';
  expect(stackHeight(d)).toBeUndefined();
  const e=config();
  e.assembly.frames.push({...structuredClone(frame(e,'P0')),id:'unaccounted',parent:'P2'});
  expect(stackHeight(e)).toBeUndefined();
});

it('translates the mounted assembly along the rotated axis without shifting its contacts',()=>{
  const c=config();
  Object.assign(c.experiment_state.joints,{'rotary.phi':30,'hexapod.u':-4,'theta.angle':64,'xy.x':2,'xy.y':-1});
  frame(c,'S').mount.position_mm=[3,4,1.75];
  c.devices.devices.find(d=>d.id==='sample')!.crystal!.target_point_s_mm=[.25,0,.5];
  const scene=load_scene(c),p=previewSwap(scene),next=load_scene(p.after);
  const u=-4*Math.PI/180,delta=[6*Math.sin(u),12*Math.cos(u),6*Math.sqrt(3)*Math.sin(u)];
  expect(p.center.a).not.toEqual(p.target.a);
  for(const v of [p.center,p.target])delta.forEach((d,i)=>expect(v.delta[i]).toBeCloseTo(d,8));
  for(const f of ['P0','P1','P2','S','C']){
    const a=scene.get_frame_transform('LAB',f).matrix,b=next.get_frame_transform('LAB',f).matrix;
    b.forEach((x,i)=>expect(x-a[i]).toBeCloseTo([3,7,11].includes(i)?delta[(i-3)/4]:0,8));
  }
  expect(next.get_frame_transform('LAB','Z1')).toEqual(scene.get_frame_transform('LAB','Z1'));
  expect(next.get_axis('theta')).toEqual(scene.get_axis('theta'));
  expect(next.get_pivot('hexapod')).toEqual(scene.get_pivot('hexapod'));
  expect(next.get_world_transform('detector')).toEqual(scene.get_world_transform('detector'));
  const back=previewSwap(next);
  expect(back.after.assembly.frames).toEqual(c.assembly.frames);
  for(const [model,total] of [[next,132],[load_scene(back.after),120]] as const){
    const devices=model.save_state().devices.devices;
    const theta=devices.find(d=>d.id==='theta')!.visual,xy=devices.find(d=>d.id==='xy')!.visual;
    const h=model.get_frame_transform('Z1','P1').matrix[11];
    const middle=h+theta.offset_mm![2],half=theta.size_mm[2]/2;
    expect(h).toBeCloseTo(total,8);
    expect(middle-half).toBeCloseTo(0,8);
    expect(middle+half+xy.fixed_base_size_mm![2]).toBeCloseTo(h+xy.offset_mm![2]-xy.size_mm[2]/2,8);
    expect(xy.offset_mm![2]+xy.size_mm[2]/2).toBe(0);
  }
});

it('uses the recorded height budget and requires explicit recentering',()=>{
  const {scene,session}=setup();
  const p=session.preview(),nominal=670+18+350+20.5+200+120+1.5;
  expect(p.center.a[1]).toBeCloseTo(nominal,8);
  expect(p.center.b[1]).toBeCloseTo(1392,8);
  expect(p.offset[1]).toBeCloseTo(12,8);
  session.apply();
  expect(scene.save_state().experiment_state.joints['z_stage.z']).toBe(200);
  scene.set_joint_value('z_stage.z',188);
  expect(scene.get_sample_point('sample','center').position[1]).toBeCloseTo(1380,8);
  expect(illumination(scene,scene.save_state().diffraction!,4).status).toBe('lit');
  expect(session.canUndo).toBe(false);
  session.preview();session.apply();
  expect(scene.get_sample_point('sample','center').position[1]).toBeCloseTo(1368,8);
});

it('an edit reverted by hand or an identical snapshot reload invalidates the transaction',()=>{
  const {scene,session}=setup();
  session.preview();scene.set_joint_value('xy.x',1);scene.set_joint_value('xy.x',0);
  expect(()=>session.apply()).toThrow();
  session.preview();session.apply();
  scene.restore_state(scene.save_state());
  expect(session.canUndo).toBe(false);expect(()=>session.undo()).toThrow();
});

it('rejects partial swaps and references to moving or derived frames',()=>{
  const c=config();frame(c,'P0').mount.position_mm[2]=132;
  expect(stackHeight(c)).toBeUndefined();
  const s=config();s.assembly.supports[0].moving_frame='C';
  expect(stackHeight(s)).toBeUndefined();
  const b=config();b.devices.devices.push({id:'extra',type:'fixture',output_frame:'P0',provenance:'synthetic',
    visual:{shape:'box',size_mm:[1,1,1],color:'#224466'}});
  expect(stackHeight(b)).toBeUndefined();
  const d=config();d.diffraction!.sample_id='other';
  expect(stackHeight(d)).toBeUndefined();
  const a=config();a.assembly.description+='总高 125 mm';
  expect(()=>previewSwap(load_scene(a))).toThrow('自定义');
});

it('loads the earlier simulated description and blocks a conflicting slide annotation',()=>{
  const c=previewSwap(load_scene(config())).after;
  c.assembly.description='XYθ 名义模拟 · 132 mm。未核实装配孔位，未做束心补偿。台面和六轴沿用输入配置，现场状态待复测。装样位置、XYθ 内部拆分、pivot 与支杆为示意。';
  c.devices.devices.find(d=>d.id==='theta')!.description='XYθ 名义模拟 · 总高 132 mm，θ 段 82 mm。旋转中心与 XY 基准不变。';
  const back=previewSwap(load_scene(c));
  expect(back.after.assembly.description).toContain('120 mm · 常规示意');
  expect(back.after.assembly.description).not.toContain('132');
  c.devices.devices.find(d=>d.id==='xy')!.description='一体台总高 132 mm';
  expect(()=>previewSwap(load_scene(c))).toThrow('滑台说明');
});

it('refuses changed lift registration and joint bindings even in loadable v1 scenes',()=>{
  const wrong=config();frame(wrong,'Z0').mount.quaternion_xyzw=[0,0,0,1];
  const shifted=config();frame(shifted,'Z0').mount.position_mm[1]+=1;
  const crossed=config(),slide=frame(crossed,'P2').motion;
  if(slide.kind!=='xy_translation')throw Error('fixture');
  slide.joints.reverse();
  for(const c of [wrong,shifted,crossed]){
    const scene=load_scene(c),before=scene.save_state();
    expect(()=>previewSwap(scene)).toThrow('无法确认');
    expect(scene.save_state()).toEqual(before);
  }
});

it('keeps stale measurements and alignment claims out of the new description',()=>{
  for(const note of ['本体厚度 70 mm，已实测。','当前已对中，保持原读数即可。']){
    for(const source of ['theta','xy','assembly']){
      const c=config();
      const part=source==='assembly'?c.assembly:c.devices.devices.find(d=>d.id===source)!;
      part.description+=note;
      const scene=load_scene(c),before=scene.save_state();
      expect(()=>previewSwap(scene)).toThrow('已保留原配置');
      expect(scene.save_state()).toEqual(before);
    }
  }
});
