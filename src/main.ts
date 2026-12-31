import { load_scene, SceneError, type Scene, type SceneConfig } from './core';
import { example_config, lab_height_config } from './example';
import { GeometryViewer } from './viewer/viewer';
import { DeviceControls } from './ui/device-controls';
import { DiffractionPanel } from './ui/diffraction-panel';
import { effectiveDiffraction } from './diffraction/model';
import { withPreviewModel, withSampleShape } from './diffraction/presets';
import { samplePreset, samplePresets, samplePresetShape, sampleShapeText } from './diffraction/sample-models';
import type { DiagnosticPreset } from './viewer/view-policy';
import { CameraControls } from './ui/camera-controls';
import { xyThetaControls } from './ui/xytheta-controls';
import { cellPose } from './ui/cell-geometry';
import './style.css';
import './ui/cell-window.css';

const byId=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const sampleModel=byId<HTMLSelectElement>('sample-model');
const samplePresetNames={small:'小样品',large:'大样品示意'};
for(const preset of samplePresets)sampleModel.add(new Option(samplePresetNames[preset]+' · '+sampleShapeText(samplePresetShape(preset)),preset));
const syntheticExample=new URLSearchParams(location.search).get('example')==='synthetic';
let scene:Scene=load_scene(withPreviewModel(syntheticExample?example_config():lab_height_config())),viewer:GeometryViewer|undefined;
let deviceControls:DeviceControls,diagnosticView=false;
let diagnosticPreset:DiagnosticPreset='crystal';
let diffractionPanel:DiffractionPanel|undefined;
const cameraControls=new CameraControls();
const sidebar=byId('device-panel'),sidebarToggle=byId('toggle-devices'),pauseHidden=byId('pause-hidden-motion');
let sidebarScroll=0;
sidebarToggle.onclick=()=>{
  if(!sidebar.hidden)sidebarScroll=sidebar.scrollTop;
  sidebar.hidden=!sidebar.hidden;
  if(!sidebar.hidden)sidebar.scrollTop=sidebarScroll;
  sidebarToggle.setAttribute('aria-expanded',String(!sidebar.hidden));
  sidebarToggle.ariaLabel=sidebarToggle.title=sidebar.hidden?'展开装置栏':'收起装置栏';
  pauseHidden.hidden=!sidebar.hidden||!deviceControls.motionRunning;
};
pauseHidden.onclick=()=>deviceControls.pauseMotion();
try{viewer=new GeometryViewer(byId('viewport'),{onCamera:(...args)=>{cameraControls.update(...args);diffractionPanel?.cell.view(args[2]);},onSelect:id=>deviceControls?.select(id),onInspectCoincident:position=>showCoincident(position)});}catch(error){
  const host=byId('viewport');
  host.classList.add('unavailable');
  host.append('无法初始化 WebGL，数值查询仍可用。'+String(error));
}
const fmt=(n:number)=>Math.abs(n)<1e-9?'0':Number(n.toFixed(6)).toString();
const xyz=(v:number[])=>v.map(fmt).join(', ');
function status(message:string,error=false){for(const id of ['status','drawer-status']){byId(id).textContent=message;byId(id).classList.toggle('error',error);}}
function fail(error:unknown){
  const message=error instanceof SceneError?(error.code==='INVALID_QUATERNION'?'晶体取向未应用：四个分量的平方和需要等于 1。':error.message.includes('Target indices cannot be zero')?'观察方向未应用：三个指标不能同时为 0。':JSON.stringify(error.toJSON())):error instanceof SyntaxError?'配置尚未载入：文件内容不是有效的 JSON。':String(error);
  status(error instanceof SceneError&&error.code==='INVALID_RAIL'?error.message:message,true);
}
function change(action:()=>void,input?:HTMLInputElement,automatic=false):boolean{
  if(!automatic)deviceControls?.pauseMotion('已手动修改参数，已暂停。');
  try{action();input?.removeAttribute('aria-invalid');render();status('状态已更新');return true;}
  catch(error){input?.setAttribute('aria-invalid','true');fail(error);return false;}
}
function applyDiffractionConfig(create:()=>SceneConfig,rebuild=false):boolean{
  let heightChange:number|undefined;
  const applied=change(()=>{
    const previous=effectiveDiffraction(scene.save_state()),next=create(),current=effectiveDiffraction(next);
    const sampleId=next.assembly.sample_mount?.sample_id;
    const resized=sampleId&&previous?.sample_id===sampleId&&current?.sample_id===sampleId
      &&previous.sample_shape.size_mm[2]!==current.sample_shape.size_mm[2];
    const before=resized?scene.get_sample_point(sampleId,'center').position[1]:undefined;
    scene.restore_state(next);
    if(before!==undefined)heightChange=scene.get_sample_point(sampleId!,'center').position[1]-before;
    if(rebuild)buildControls();
  });
  if(applied&&heightChange!==undefined&&Math.abs(heightChange)>1e-6)status(`补偿行程不足，换样后中心高度改变 ${fmt(heightChange)} mm。`);
  return applied;
}
function buildControls(){
  const c=scene.save_state();
  const selectedId=deviceControls?.selectedId;deviceControls?.dispose();
  deviceControls=new DeviceControls(scene,byId('devices'),change,{selectedId,xyThetaControls:stage.panel,onSelect:()=>render(),motionEdit:action=>change(action,undefined,true),onMotionChange:running=>{pauseHidden.hidden=!sidebar.hidden||!running;diffractionPanel?.update(running);}});byId('display').replaceChildren();
  for(const [key,label]of [['frames','装置坐标（含实验室）'],['crystal','晶体坐标 X/Y/Z'],['lattice','晶格方向 [100]/[010]/[001]']] as const){
    const el=document.createElement('label');el.className='check';const input=document.createElement('input');input.type='checkbox';input.checked=c.experiment_state.display[key];input.setAttribute('aria-label',label);
    input.addEventListener('change',()=>change(()=>{const next=scene.save_state();next.experiment_state.display[key]=input.checked;scene.restore_state(next);}));
    el.append(input,document.createTextNode(' '+label));byId('display').append(el);
  }
}
function render(){
  const c=scene.save_state(),diffraction=effectiveDiffraction(c);
  cameraControls.setAvailable(!!viewer,!!diffraction,c.devices.devices.some(d=>d.type==='hexapod'),!!c.assembly.lab_rails);
  byId('sample-model-controls').hidden=!diffraction;
  byId('beam-offset').hidden=!diffraction;
  if(diffraction){
    const center=scene.get_sample_point(diffraction.sample_id,'center').position,beam=c.assembly.beam.point_mm;
    byId('beam-size').textContent=diffraction.beam_size_mm.map(fmt).join(' × ')+' mm';
    byId('beam-offset').textContent='样品中心相对束心（LAB）  X '+fmt(center[0]-beam[0])+' mm   ·   Y '+fmt(center[1]-beam[1])+' mm';
    const preset=samplePreset(diffraction.sample_shape),custom=sampleModel.querySelector<HTMLOptionElement>('option[value="custom"]');
    if(preset)custom?.remove();
    else{
      const text='自定义 · '+sampleShapeText(diffraction.sample_shape);
      if(custom)custom.text=text;else sampleModel.add(new Option(text,'custom'));
    }
    sampleModel.value=preset??'custom';
    const multipleSamples=c.devices.devices.filter(d=>d.crystal).length>1;
    byId('sample-model-name').textContent=multipleSamples?`样品模型（${diffraction.sample_id}）`:'样品模型';
  }
  const mount=c.assembly.sample_mount,readout=byId('sample-mount-readout');
  readout.hidden=!mount||mount.sample_id!==diffraction?.sample_id;
  if(mount&&!readout.hidden){
    const rotary=c.devices.devices.find(d=>d.id===mount.rotary_id)!,zStage=c.devices.devices.find(d=>d.id===mount.z_stage_id)!;
    const rotaryFrame=c.assembly.frames.find(f=>f.id===rotary.output_frame)!,zFrame=c.assembly.frames.find(f=>f.id===zStage.output_frame)!;
    const rise=rotaryFrame.mount.position_mm[1]-rotary.elevation!.base_mount_y_mm;
    if(zFrame.motion.kind==='prismatic')readout.textContent=`Z 升降台 ${fmt(c.experiment_state.joints[zFrame.motion.joint])} mm · 大样品台升高 ${fmt(rise)} mm`;
  }
  viewer?.update(scene,{selectedDeviceId:deviceControls.selectedId,diagnostics:diagnosticView,diagnosticPreset});
  diffractionPanel?.cell.updateLive(cellPose(scene,c,diffraction));
  diffractionPanel?.update(deviceControls.motionRunning);
  byId('diagnostic-guide').hidden=!diagnosticView;
  const descriptions:Record<DiagnosticPreset,string>={crystal:'晶体坐标：三条相互垂直的 X/Y/Z 轴。箭头长度仅供示意。',lattice:'晶格方向：[100]/[010]/[001] 不一定相互垂直，箭头长度不代表晶格常数。',devices:'实验室与当前装置的坐标；φ/θ 表示转轴。',all:'全部图层叠加，适合逐项核对；日常观察建议只看一类。'};
  const enabled=diagnosticPreset==='all'?Object.values(c.experiment_state.display).some(Boolean):c.experiment_state.display[diagnosticPreset==='devices'?'frames':diagnosticPreset];
  byId('diagnostic-explanation').textContent=descriptions[diagnosticPreset]+(enabled?'':' 此类图层已在配置中关闭，可在“图层设置”中开启。');
  deviceControls.refresh();stage.refresh(c);
  byId('inheritance').textContent=c.assembly.frames.map(f=>f.parent+' → '+f.id+' · '+f.motion.kind).concat(c.devices.devices.filter(d=>d.crystal).map(d=>d.output_frame+' → '+d.crystal!.frame+' · R_SC'),'LAB → Beam').join('\n');
  byId('selected-caption').textContent='当前：'+byId('selected-device-name').textContent;
  byId('model-identity').textContent=(c.assembly.description?'粗测与示意配置':c.devices.devices.some(d=>d.provenance==='synthetic')?'合成配置':'来源配置')+' · 未实物标定';
  for(const id of ['key-alignment','key-phi','key-theta'])byId(id).textContent='—';byId('target-summary').textContent='';
  const sample=c.devices.devices.find(d=>diffraction?d.id===diffraction.sample_id:!!d.crystal);
  const lines=['LAB 位置 (mm) · 横向 X，高度 Y，束向 Z（+Z 下游）','角度 ° · revision: '+scene.revision];
  if(c.assembly.description)lines.push(c.assembly.description);
  if(sample){
    const frames=new Map(c.assembly.frames.map(frame=>[frame.id,frame]));
    const mountingFrames=new Set<string>();
    for(let frame=frames.get(sample.output_frame);frame;frame=frames.get(frame.parent))mountingFrames.add(frame.id);
    const mountedOn=c.devices.devices.filter(device=>mountingFrames.has(device.output_frame));
    const rotary=mountedOn.find(device=>device.type==='rotary');
    const theta=mountedOn.find(device=>device.type==='theta');
    const hex=mountedOn.find(device=>device.type==='hexapod');
    const s=c.experiment_state.samples[sample.id],center=scene.get_sample_point(sample.id,'center'),target=scene.get_sample_point(sample.id,'target'),d=scene.get_crystal_direction(sample.id,s.target_indices,s.direction_type).vector;
    lines.push('样品中心：'+xyz(center.position),'目标点：'+xyz(target.position),'有向目标：'+xyz(d));
    lines.push('目标点相对光束高度：'+fmt(target.position[1]-c.assembly.beam.point_mm[1])+' mm');
    byId('target-summary').textContent=(s.direction_type==='direct'?'目标晶向 ['+s.target_indices.join(' ')+']':'目标法向 ('+s.target_indices.join(' ')+')')+' → LAB 单位方向 ('+xyz(d)+')'+(c.assembly.description?' · 目标点相对光束高度 '+fmt(target.position[1]-c.assembly.beam.point_mm[1])+' mm':'');
    if(rotary){
      const distance=scene.get_point_to_axis_distance({frame:'LAB',position_mm:target.position},scene.get_axis(rotary.id)).distance_mm;
      lines.push('目标点到 φ 轴：'+fmt(distance)+' mm');byId('key-phi').textContent=fmt(distance)+' mm';
      if(s.direction_type==='direct'){
        const a=scene.get_zone_axis_alignment(sample.id,s.target_indices,rotary.id);
        lines.push('带轴误差：'+fmt(a.axis_error_deg)+'°','模型内几何对齐：'+(a.aligned?'是':'否'));byId('key-alignment').textContent=fmt(a.axis_error_deg)+'°';
      }else{lines.push('当前显示倒易法向；带轴对齐仅用于 direct。');byId('key-alignment').textContent='—（法向）';}
    }
    if(theta){const distance=scene.get_point_to_axis_distance({frame:'LAB',position_mm:center.position},scene.get_axis(theta.id)).distance_mm;lines.push('样品中心到 θ 轴：'+fmt(distance)+' mm');byId('key-theta').textContent=fmt(distance)+' mm';}
    if(hex){const pivot=scene.get_pivot(hex.id).position;lines.push('当前 pivot：'+xyz(pivot),'样品中心到 pivot：'+fmt(Math.hypot(...center.position.map((v,i)=>v-pivot[i])))+' mm','目标点到 pivot：'+fmt(Math.hypot(...target.position.map((v,i)=>v-pivot[i])))+' mm');}
  }
  byId('readout').textContent=lines.join('\n');
  const diag=viewer?.diagnostics()??{webgl:false,rendered_revision:-1};
  byId('diagnostics').textContent=JSON.stringify(diag);byId('diagnostics').dataset.diagnostics=JSON.stringify(diag);
  byId('readout').dataset.state=JSON.stringify({revision:scene.revision,snapshot:scene.save_state()});
}
const drawer=byId<HTMLDialogElement>('workspace-drawer');
function openDrawer(tab:'config'|'details'|'coincident'){
  if(tab==='config')deviceControls?.pauseMotion('已打开配置，已暂停。');
  for(const name of ['config','details','coincident']){byId('panel-'+name).hidden=name!==tab;byId('tab-'+name).setAttribute('aria-selected',String(name===tab));byId('tab-'+name).tabIndex=name===tab?0:-1;}
  if(!drawer.open)drawer.showModal();byId('tab-'+tab).focus();
}
function showCoincident(position:number[]){
  const c=scene.save_state(),host=byId('coincident-details');host.replaceChildren();host.dataset.world=JSON.stringify(position);
  const heading=document.createElement('p');heading.textContent='LAB 位置 ('+xyz(position)+') mm';host.append(heading);
  const list=document.createElement('ul');list.className='coincident-list';host.append(list);
  const same=(p:number[])=>Math.hypot(...p.map((v,i)=>v-position[i]))<=1e-6;
  const add=(name:string,description:string)=>{const row=document.createElement('li'),title=document.createElement('strong'),body=document.createElement('p');title.textContent=name;body.textContent=description;row.append(title,body);list.append(row);};
  const frames=['LAB',...c.assembly.frames.map(f=>f.id),...c.devices.devices.filter(d=>d.crystal).map(d=>d.crystal!.frame)];
  for(const id of frames){const m=scene.get_frame_transform('LAB',id).matrix;if(same([m[3],m[7],m[11]]))add(id+' 原点','LAB 方向：X ('+xyz([m[0],m[4],m[8]])+') · Y ('+xyz([m[1],m[5],m[9]])+') · Z ('+xyz([m[2],m[6],m[10]])+')');}
  for(const d of c.devices.devices){
    if(d.crystal){for(const [kind,label]of [['center','样品中心'],['target','目标点']] as const)if(same(scene.get_sample_point(d.id,kind).position))add(label+' · '+d.id,'定义于 '+d.output_frame+'，与上述原点/点仅共享位置。');}
    if(d.type==='hexapod'&&same(scene.get_pivot(d.id).position))add('pivot · '+d.id,'当前旋转参考点，包含六轴平移，不等于移动安装基座。');
  }
  host.dataset.memberCount=String(list.children.length);openDrawer('coincident');
}
function setDiagnostics(value:boolean){diagnosticView=value;for(const id of ['coordinate-diagnostics','drawer-diagnostics'])byId<HTMLInputElement>(id).checked=value;render();}
for(const tab of ['config','details','coincident'] as const)byId('tab-'+tab).onclick=()=>openDrawer(tab);
byId('open-config').onclick=()=>openDrawer('config');byId('open-display-settings').onclick=()=>openDrawer('details');byId('open-details').onclick=()=>openDrawer('details');byId('close-drawer').onclick=()=>drawer.close();
drawer.addEventListener('click',e=>{if(e.target===drawer){const r=drawer.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)drawer.close();}});
for(const id of ['coordinate-diagnostics','drawer-diagnostics'])byId<HTMLInputElement>(id).onchange=e=>setDiagnostics((e.target as HTMLInputElement).checked);
byId<HTMLSelectElement>('diagnostic-preset').onchange=e=>{diagnosticPreset=(e.target as HTMLSelectElement).value as DiagnosticPreset;render();};
const editor=byId<HTMLTextAreaElement>('config');
let pendingFileText:string|undefined;
byId('expand-devices').onclick=()=>deviceControls.setExpanded(true);
byId('collapse-devices').onclick=()=>deviceControls.setExpanded(false);
byId('show-current').onclick=()=>editor.value=JSON.stringify(scene.save_state(),null,2);
byId('compare').onclick=()=>{
  try{const r=scene.revision;byId('comparison').textContent=JSON.stringify(scene.compare_states(scene.save_state(),JSON.parse(editor.value)),null,2);status('比较完成，场景保持 revision '+r);}
  catch(error){fail(error);}
};
function rebuildScene(action:()=>void){
  action();diffractionPanel?.resetPreviewSession();buildControls();
}
function replaceScene(config:SceneConfig){rebuildScene(()=>scene.restore_state(config))}
const stage=xyThetaControls(scene,()=>deviceControls.pauseMotion('预览换件，已暂停。'),action=>change(()=>rebuildScene(action)));
byId('restore').onclick=()=>change(()=>replaceScene(JSON.parse(editor.value)));
byId('apply-file').textContent='载入所选文件';
byId('apply-file').onclick=()=>{if(pendingFileText!==undefined)change(()=>replaceScene(JSON.parse(pendingFileText!)));};
byId('reset').onclick=()=>change(()=>{replaceScene(withPreviewModel(lab_height_config()));editor.value=JSON.stringify(scene.save_state(),null,2);byId('comparison').textContent='已恢复实验室粗测高度配置。';});
const syntheticReset=document.createElement('button');syntheticReset.id='reset-synthetic';syntheticReset.textContent='恢复合成示例';byId('reset').textContent='恢复实验室高度配置';byId('reset').after(syntheticReset);
syntheticReset.onclick=()=>change(()=>{replaceScene(withPreviewModel(example_config()));editor.value=JSON.stringify(scene.save_state(),null,2);byId('comparison').textContent='已恢复合成示例。';});
byId<HTMLInputElement>('file').onchange=async e=>{
  const input=e.target as HTMLInputElement,file=input.files?.[0],button=byId<HTMLButtonElement>('apply-file');
  pendingFileText=undefined;button.disabled=true;
  if(!file){status('请选择要载入的配置文件。');return;}
  try{const contents=await file.text();if(input.files?.[0]!==file)return;pendingFileText=contents;editor.value=contents;button.disabled=false;status('文件已读取，点击“载入所选文件”后应用。');}
  catch(error){if(input.files?.[0]===file)fail(error);}
};
byId('export').onclick=()=>{
  const blob=new Blob([JSON.stringify(scene.save_state(),null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='lab-frame-scene.json';a.click();URL.revokeObjectURL(url);status('已导出完整 snapshot。');
};
if(viewer)cameraControls.connect(viewer);
byId('edit-sample-model').onclick=()=>diffractionPanel?.openSampleEditor();
sampleModel.onchange=()=>{
  const preset=samplePresets.find(preset=>preset===sampleModel.value);
  if(!preset)return;
  if(!applyDiffractionConfig(()=>withSampleShape(scene.save_state(),samplePresetShape(preset))))render();
};
window.addEventListener('pagehide',event=>{
  deviceControls?.pauseMotion('已离开页面，已暂停。');
  if(!event.persisted){deviceControls?.dispose();viewer?.dispose();diffractionPanel?.dispose();}
});
diffractionPanel=new DiffractionPanel(byId('diffraction-panel'),byId('open-diffraction'),()=>scene,
  next=>applyDiffractionConfig(()=>next,true),next=>change(()=>scene.restore_state(next),undefined,true));
buildControls();editor.value=JSON.stringify(scene.save_state(),null,2);render();
viewer?.focus_apparatus();
status('配置已加载');
