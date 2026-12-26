import devices from '../examples/experimental-setup/devices.json';
import assembly from '../examples/experimental-setup/assembly.json';
import experiment_state from '../examples/experimental-setup/experiment_state.json';
import { load_scene, type SceneConfig, type Mount } from './core';
import { setRotaryElevation } from './core/rotary-elevation';
import { detectorSupport } from './core/detector-support';
import { withAprilParameters } from './diffraction/presets';
import { samplePresetShape } from './diffraction/sample-models';
import { h840Supports } from './h840';
export const example_config = ():SceneConfig => load_scene({schema_version:1,devices,assembly,experiment_state}).save_state();

// Drawing dimensions, tape-survey installation heights and synthetic parts share one snapshot.
export function lab_height_config():SceneConfig {
  const c=withAprilParameters(labAssembly()),support=detectorSupport(c,c.diffraction!.detector_id)!;
  c.assembly.lab_rails={
    rotary_id:c.assembly.sample_mount!.rotary_id,support_id:support.device.id,
    panel_zero_y_mm:support.frame.mount.position_mm[1],middle_z:0,middle_y:0,camera_z:0,camera_y:0,
  };
  support.device.description='深蓝底架带动三条纵轨横移。左为平板，中间预留 PILATUS，右为成像相机。';
  support.device.visual.color='#28516f';
  c.devices.devices.find(d=>d.id===c.assembly.lab_rails!.rotary_id)!.visual.color='#b9c5ce';
  return load_scene(c).save_state();
}

export const labStageNotes={
  xy:'100 mm方底座固定在θ中心；80 mm上层随X/Y平移，底座电机随θ旋转、不随XY平移。分层厚度和电机尺寸为示意。',
  assembly:'实验室高度配置，待复测：台面基础高度670 mm、额外升高0–100 mm，450×450 mm方柱；六轴含转接板350 mm，XYθ总高120 mm。默认台面额外升高18 mm、六轴Y取+20.5 mm。样品底面贴合XY滑台，默认样品中心与1380 mm固定光束对中。装样位置、XYθ内部拆分、pivot与支杆为示意。',
  theta:'θ圆台直径130 mm；上方固定方底座100×100 mm、移动XY滑台80×80 mm，总高120 mm（不含样品/夹具）。θ70 mm、底座20 mm、滑台30 mm及侧伸电机外壳均为示意；底座随θ旋转但不随XY平移。',
} as const;

export const labLiftMount=():Mount=>({
  position_mm:[0,24.1,0],quaternion_xyzw:[-Math.SQRT1_2,0,0,Math.SQRT1_2],
});

/** Mechanical height preset before any beamline panel calibration is applied. */
export function labAssembly():SceneConfig {
  const c=example_config(),device=(id:string)=>c.devices.devices.find(d=>d.id===id)!,frame=(id:string)=>c.assembly.frames.find(f=>f.id===id)!;
  c.assembly.description=labStageNotes.assembly;
  const rotary=device('rotary');rotary.visual.size_mm=[450,670,450];rotary.visual.offset_mm=[0,-365,0];
  rotary.elevation={base_mount_y_mm:700,travel_mm:100};
  rotary.description='台面最低离地670 mm，额外可升约100 mm，最高770 mm；升高带动上方装配，光束与探测器固定。';
  frame('R').mount.position_mm=[0,700,0];
  const phi=frame('R').motion;if(phi.kind==='revolute')phi.center_mm=[0,700,0];
  setRotaryElevation(c,'rotary',18);
  const hexDevice=device('hexapod');hexDevice.visual.size_mm=[348,30,348];hexDevice.visual.upper_disc_size_mm=[260,18.2,260];hexDevice.visual.adapter_thickness_mm=15;
  hexDevice.visual.color='#DDE3E8';
  // User-specified total/widths; the internal 70/20/30 split and motors remain schematic.
  const thetaHeight=70,xyBaseHeight=20,xyMovingHeight=30,xyHeight=xyBaseHeight+xyMovingHeight;
  const theta=device('theta'),xy=device('xy');
  theta.visual.size_mm=[130,130,thetaHeight];theta.visual.offset_mm=[0,0,-(xyHeight+thetaHeight/2)];theta.visual.color='#AEB6BC';
  theta.visual.motor_size_mm=[60,42,40];
  xy.visual.size_mm=[80,80,xyMovingHeight];xy.visual.offset_mm=[0,0,-xyMovingHeight/2];xy.visual.color='#D5DADD';
  xy.visual.fixed_base_size_mm=[100,100,xyBaseHeight];xy.visual.motor_size_mm=[40,55,20];
  theta.description=labStageNotes.theta;
  xy.description=labStageNotes.xy;
  hexDevice.description='外形参考 PI H-840.x2x。零位本体高 320 mm，上下各加 15 mm 转接板后总高 350 mm。H1 在上盘中心。支杆端点取自模型轴线与盘面的交点。接头、转接板边长和安装朝向为示意，不能据此判断行程或干涉。';
  frame('H1').mount.position_mm=[0,295.9,0];
  // Synthetic pivot follows the sample reference with this initial translation; not a controller calibration.
  const hex=frame('H1').motion;if(hex.kind==='six_dof')hex.pivot_mm=[0,641.5,0];
  c.assembly.supports=h840Supports(frame('H1').parent,'H1');
  c.assembly.frames.push(
    {id:'Z0',parent:'H1',mount:labLiftMount(),motion:{kind:'fixed'}},
    {id:'Z1',parent:'Z0',mount:{position_mm:[0,0,0],quaternion_xyzw:[0,0,0,1]},motion:{kind:'prismatic',joint:'z_stage.z',axis:[0,0,1]}},
  );
  frame('P0').parent='Z1';frame('P0').mount={position_mm:[0,0,thetaHeight+xyHeight],quaternion_xyzw:[0,0,0,1]};
  frame('S').mount.position_mm=[0,0,samplePresetShape('small').size_mm[2]/2];
  c.assembly.sample_mount={sample_id:'sample',z_stage_id:'z_stage',rotary_id:'rotary'};
  c.devices.devices.push({id:'z_stage',type:'z_stage',output_frame:'Z1',visual:{shape:'box',size_mm:[240,240,12],color:'#252A30'},provenance:'synthetic',description:'连接六轴上转接板与XYθ平台。上下方板240×240 mm，边长按用户要求由120 mm放大两倍；高度指上下安装面间距，可调10–20 cm。板厚和剪叉轮廓为简化示意。'});
  c.assembly.joints.push({id:'z_stage.z',unit:'mm',limits:[100,200]});c.experiment_state.joints['z_stage.z']=200;
  c.experiment_state.joints['hexapod.y']=20.5;
  c.assembly.beam.point_mm=[0,1380,0];frame('D').mount.position_mm=[0,1380,1000];
  return load_scene(c).save_state();
}

export function diffraction_demo_config():SceneConfig {
  const c=withAprilParameters(example_config());
  c.experiment_state.joints['rotary.phi']=Math.asin(0.1265/3.59033485)*180/Math.PI;
  c.assembly.description='理想对中衍射示例：合成装配与取向，借用四月能量、探测器和晶格参照；不是实测四月姿态。';
  return load_scene(c).save_state();
}
