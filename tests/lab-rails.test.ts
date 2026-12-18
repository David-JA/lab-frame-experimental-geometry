import {describe,it,expect} from 'vitest';
import {load_scene,withDetectorSupportPosition,type SceneConfig} from '../src/core';
import {setRail,railReadings,linkPanelReading} from '../src/core/lab-rails';
import {lab_height_config,labAssembly} from '../src/example';
import {withAprilParameters} from '../src/diffraction/presets';
import {detectorPanel,DiffractionModel,projectRay} from '../src/diffraction/model';

const frame=(c:SceneConfig,id:string)=>c.assembly.frames.find(f=>f.id===id)!;
describe('laboratory rail references',()=>{
  it('keeps the legacy calibration, but constrains the linked branch only',()=>{
    const old=withAprilParameters(labAssembly()),current=lab_height_config();
    expect(current.assembly.frames).toEqual(old.assembly.frames);
    expect(detectorPanel(load_scene(current),'detector')).toEqual(detectorPanel(load_scene(old),'detector'));
    expect(railReadings(current)).toEqual({sample_x:1089,bank_x:650,panel_y:0,panel_z:undefined,camera_z:0,camera_y:0,middle_y:0,middle_z:0});
    expect(withDetectorSupportPosition(old,'detector',{x_mm:-300,z_mm:3456}).assembly.lab_rails).toBeUndefined();
    expect(()=>withDetectorSupportPosition(current,'detector',{x_mm:-1,z_mm:1000})).toThrow();
    expect(()=>setRail(current,'panel_z',10)).toThrow();
  });
  it('moves a rotated eccentric assembly without changing its orientation or beam',()=>{
    const c=lab_height_config();
    c.experiment_state.joints['rotary.phi']=73;c.experiment_state.joints['xy.x']=5;
    const before=load_scene(c),initial=before.get_sample_point('sample').position;
    const pose=before.get_world_transform('sample').matrix;
    for(const [s,x] of [[0,-1089],[1200,111],[1089,0]]){
      setRail(c,'sample_x',s);
      const scene=load_scene(c),after=scene.get_sample_point('sample').position;
      expect(scene.get_axis('rotary').point_mm[0]).toBe(x);
      expect(after[0]).toBeCloseTo(initial[0]+x,8);
      expect(after.slice(1)).toEqual(initial.slice(1));
      expect(scene.get_world_transform('sample').matrix.filter((_,i)=>i!==3)).toEqual(pose.filter((_,i)=>i!==3));
      expect(scene.get_world_transform('detector')).toEqual(before.get_world_transform('detector'));
    }
  });
  it('distinguishes a missed sensor from a dark sample, without stale spots',()=>{
    const c=lab_height_config(),model=new DiffractionModel(),p=c.diffraction!;
    const panel=detectorPanel(load_scene(c),'detector');
    for(const [d,dx] of [[650,0],[450,200],[-465,1115],[-650,1300]]){
      setRail(c,'bank_x',d);
      const now=load_scene(c),view=detectorPanel(now,'detector');
      expect(view.center[0]).toBeCloseTo(panel.center[0]+dx);
      expect(view.normal).toEqual(panel.normal);
      expect(projectRay(view,[0,1380,0],[0,0,1])?.on_panel).toBe(dx<=200);
      expect(model.compute(now,p,{hkls:[]}).illumination.status).toBe('lit');
    }
    setRail(c,'sample_x',0);
    const dark=model.compute(load_scene(c),p);
    expect(dark.illumination.status).toBe('outside');expect(dark.spots).toEqual([]);
  });
  it('links without moving, enforces travel through absolute edits and survives reapplying April',()=>{
    const c=lab_height_config(),z=frame(c,'D_support').mount.position_mm[2];
    expect(()=>linkPanelReading(c,1001)).toThrow();
    linkPanelReading(c,650);expect(frame(c,'D_support').mount.position_mm[2]).toBe(z);
    setRail(c,'panel_z',1000);setRail(c,'panel_y',-50);
    expect(frame(c,'D_support').mount.position_mm).toEqual([0,1330,z-350]);
    const applied=withAprilParameters(c);
    expect(applied.assembly.lab_rails).toEqual(c.assembly.lab_rails);
    expect(frame(applied,'D_support')).toEqual(frame(c,'D_support'));
    const far=withDetectorSupportPosition(applied,'detector',{x_mm:22,z_mm:z+1650});
    expect(railReadings(far).panel_z).toBeCloseTo(-1000);
    expect(()=>withDetectorSupportPosition(far,'detector',{x_mm:22,z_mm:z+1651})).toThrow();
    linkPanelReading(far);expect(frame(far,'D_support').mount.position_mm[2]).toBeCloseTo(z+1650);
    expect(railReadings(far).panel_z).toBeUndefined();
  });
  it('allows the exact far stop at a fractional installation zero',()=>{
    const c=lab_height_config();c.assembly.lab_rails!.panel_zero_z_mm=284.21715600000005;
    setRail(c,'panel_z',-1000);
    expect(railReadings(load_scene(c).save_state()).panel_z).toBe(-1000);
    frame(c,'D_support').mount.position_mm[2]+=1e-8;
    expect(()=>load_scene(c)).toThrow();
  });
  it('rejects invalid references and motor inputs without changing scene revision',()=>{
    const c=lab_height_config(),scene=load_scene(c);
    for(const edit of [
      (s:SceneConfig)=>{s.assembly.lab_rails!.support_id='sample';},
      (s:SceneConfig)=>{frame(s,'D').parent='LAB';},
      (s:SceneConfig)=>{s.assembly.lab_rails!.rotary_id='theta';},
      (s:SceneConfig)=>{frame(s,'D_support').mount.position_mm[1]=1431;},
      (s:SceneConfig)=>{s.assembly.lab_rails!.camera_z=-1001;},
      (s:SceneConfig)=>{s.assembly.lab_rails!.middle_y=51;},
      (s:SceneConfig)=>{const m=frame(s,'R').motion;if(m.kind==='revolute')m.center_mm[0]=112;},
    ]){
      const bad=scene.save_state();edit(bad);expect(()=>scene.restore_state(bad)).toThrow();
      expect(scene.revision).toBe(0);expect(scene.save_state()).toEqual(c);
    }
  });
});
