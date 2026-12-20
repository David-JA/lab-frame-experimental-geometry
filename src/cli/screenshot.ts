import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import type {SceneConfig,Vec3} from '../core';
import {effectiveDiffraction} from '../diffraction/model';
import {cameraPresets,type CameraPreset,type DiagnosticPreset} from '../viewer/view-policy';
import {chineseFont} from './fonts';
import {build,check,checkDestination,json,name,obj,Output,request,tuple,validate} from './protocol';

export interface Shot {
  width:number;height:number;pixel_ratio:1|2;
  camera:CameraPreset|{eye_mm:Vec3;target_mm:Vec3};
  layers:'off'|DiagnosticPreset;selected_device_id?:string;
}
export const shotSchema=request({
  width:{type:'integer',minimum:480,maximum:2560},
  height:{type:'integer',minimum:320,maximum:1600},pixel_ratio:{enum:[1,2]},
  camera:{oneOf:[{enum:cameraPresets},obj({eye_mm:tuple(3),target_mm:tuple(3)})]},
  layers:{enum:['off','crystal','lattice','devices','all']},selected_device_id:name
},['width','height','pixel_ratio','camera','layers']);

export async function screenshot(scene:SceneConfig,input:unknown,dest:string){
  const r=validate<Shot>(shotSchema,input);
  const {camera,width,height,pixel_ratio}=r;
  check(!r.selected_device_id||scene.devices.devices.some(d=>d.id===r.selected_device_id),
    '/selected_device_id','Unknown device');
  if(camera==='illumination'||camera==='macro')check(effectiveDiffraction(scene),'/camera','This view needs a sample and beam');
  if(camera==='hexapod')check(scene.devices.devices.some(d=>d.type==='hexapod'),'/camera','This view needs a hexapod');
  if(camera==='panel')check(scene.assembly.lab_rails,'/camera','This view needs the downstream rail assembly');
  if(typeof camera==='object'){
    const [x,y,z]=camera.eye_mm.map((n,i)=>n-camera.target_mm[i]);
    const length=Math.hypot(x,y,z);
    check(length>1&&length<10000&&Math.hypot(x,z)>length*1e-5,'/camera','Use a visible target and a direction distinct from LAB Y');
  }
  checkDestination(dest);
  const font=chineseFont();
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({headless:true,channel:process.platform==='win32'?'msedge':undefined,
    timeout:20000,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  let timer:ReturnType<typeof setTimeout>|undefined;
  try {
    const capture=async()=>{
      const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:pixel_ratio,locale:'zh-CN',serviceWorkers:'block'});
      const errors:string[]=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',route=>route.abort());
      await page.setContent('<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><body></body></html>');
      await page.addScriptTag({path:join(dirname(fileURLToPath(import.meta.url)),'viewer.js')});
      const view=await page.evaluate(async args=>window.labgeoViewer.capture(args),{scene,r,font,build});
      const png=await page.screenshot({type:'png',scale:'device',timeout:12000});
      const current=await page.evaluate(()=>window.labgeoViewer.lastFrame());
      if(errors.length||view.draw_count!==current||png.readUInt32BE(16)!==width*pixel_ratio||png.readUInt32BE(20)!==height*pixel_ratio)
        throw Error(errors[0]??'Viewport changed during capture');
      return {view,png};
    };
    const timedOut=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Viewer timed out')),30000);});
    // Promise.race also observes a late rejection when closing a timed-out page.
    const {view,png}=await Promise.race([capture(),timedOut]);
    const summary={file:'view.png',scene_sha256:createHash('sha256').update(json(scene)).digest('hex'),
      browser:browser.version(),font,request:r,view};
    const out=new Output(dest);
    out.write(summary.file,png);
    out.write('scene.json',json(scene));
    out.finish('screenshot',summary);
    return summary;
  } finally {
    clearTimeout(timer);
    await browser.close();
  }
}
