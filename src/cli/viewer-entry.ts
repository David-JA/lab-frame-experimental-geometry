// Browser-only entry. The page has no startup scene, network or saved UI state.
import html from '../../index.html?raw';
import styles from '../style.css?inline';
import {load_scene,type SceneConfig} from '../core';
import {effectiveDiffraction} from '../diffraction/model';
import {GeometryViewer} from '../viewer/viewer';
import {CameraControls,presets} from '../ui/camera-controls';
import type {CameraPreset} from '../viewer/view-policy';
import type {Shot} from './screenshot';

declare const __LABGEO_BUILD__:string;
declare global {
  interface Window {labgeoViewer:{capture:typeof capture;lastFrame:typeof lastFrame}}
}
let viewer:GeometryViewer;
const frame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
export function lastFrame(){
  if(viewer.renderPending||viewer.renderer.getContext().isContextLost())throw Error('Viewer is not stable');
  return viewer.diagnostics().draw_count;
}

export async function capture({scene,r,font,build}:{scene:SceneConfig;r:Shot;font:string;build:string}){
  if(build!==__LABGEO_BUILD__)throw Error('Viewer and CLI builds differ');
  const geometry=load_scene(scene);
  const template=new DOMParser().parseFromString(html,'text/html');
  const container=template.querySelector<HTMLElement>('#viewport')!;
  const actions=template.querySelector<HTMLElement>('.camera-actions')!;
  const css=document.createElement('style');
  css.textContent=styles+'\nbody.viewport-wrap{margin:0;width:100vw;height:100vh;min-height:0;border:0;font-family:"'+font+'",sans-serif} .camera-actions{display:none}';
  document.head.append(css);
  document.body.className='viewport-wrap';
  document.body.replaceChildren(actions,container);
  const cameras=new CameraControls();
  const diff=effectiveDiffraction(scene);
  cameras.setAvailable(true,!!diff,scene.devices.devices.some(d=>d.type==='hexapod'),!!scene.assembly.lab_rails);
  if(diff)document.querySelector('#beam-size')!.textContent=diff.beam_size_mm.join(' × ')+' mm';
  let shown:CameraPreset|undefined,scope:CameraPreset|undefined,scale=0;
  viewer=new GeometryViewer(container,{onCamera:(preset,s,b,mm)=>{
    shown=preset;scope=s;scale=mm;cameras.update(preset,s,b,mm);
  }});
  viewer.update(geometry,{diagnostics:r.layers!=='off',diagnosticPreset:r.layers==='off'?'crystal':r.layers,
    selectedDeviceId:r.selected_device_id});
  const {camera,controls,renderer}=viewer;
  if(typeof r.camera==='string')presets[r.camera](viewer);
  else {
    controls.target.fromArray(r.camera.target_mm);
    camera.position.fromArray(r.camera.eye_mm);
    controls.update();
  }
  await document.fonts.ready;
  await frame();
  await frame();
  while(viewer.renderPending)await frame();
  const diag=viewer.diagnostics();
  const preset=typeof r.camera==='string'?r.camera:undefined;
  if(!lastFrame()||diag.rendered_revision!==geometry.revision||!scale||scope!==(preset??'all')||
      (preset&&shown!==preset)||container.clientWidth!==r.width||container.clientHeight!==r.height||
      renderer.getPixelRatio()!==r.pixel_ratio||document.fonts.status!=='loaded')throw Error('Unexpected scene, camera or viewport');
  const eye_mm=camera.position.toArray(),target_mm=controls.target.toArray();
  if(typeof r.camera==='object'){
    const {eye_mm:eye,target_mm:target}=r.camera;
    if(eye.some((v,i)=>Math.abs(v-eye_mm[i])>1e-6)||target.some((v,i)=>Math.abs(v-target_mm[i])>1e-6))
      throw Error('Camera changed during framing');
  }
  // Test the actual transparent WebGL surface before the DOM adds a background and labels.
  const gl=renderer.getContext();
  const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  const pixels=new Uint8Array(w*h*4);
  gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  let opaque=0,lo=255,hi=0;
  for(let i=3;i<pixels.length;i+=4)if(pixels[i]>150){
    opaque++;lo=Math.min(lo,pixels[i-1]);hi=Math.max(hi,pixels[i-1]);
  }
  if(gl.getError()!==gl.NO_ERROR||opaque<32||lo===hi)throw Error('Empty or invalid WebGL canvas');
  return {...diag,scope,preset,eye_mm,target_mm,up:camera.up.toArray(),fov_deg:camera.getEffectiveFOV(),
    near_mm:camera.near,far_mm:camera.far,mm_per_css_px_at_target:scale,
    scale_label:document.querySelector('.scale span')!.textContent,canvas_pixels:[w,h],
    ready:{fonts:true,scene:true,settled:true,opaque_pixels:opaque}};
}
