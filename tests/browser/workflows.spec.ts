import { test, expect, type Page } from '@playwright/test';
import { Buffer } from 'node:buffer';
import type { SceneConfig } from '../../src/core';
const state=async(page:Page)=>JSON.parse((await page.locator('#readout').getAttribute('data-state'))!);
const diagnostics=async(page:Page)=>JSON.parse((await page.locator('#diagnostics').getAttribute('data-diagnostics'))!);
async function closeTools(page:Page){if(await page.locator('#workspace-drawer').evaluate(el=>(el as HTMLDialogElement).open))await page.locator('#close-drawer').click();}
async function tools(page:Page,tab='config'){
  if(!await page.locator('#workspace-drawer').evaluate(el=>(el as HTMLDialogElement).open))await page.locator('#open-config').click();
  await page.locator('#tab-'+tab).click();
  if(tab==='config'&&!await page.locator('#json-settings').evaluate(el=>(el as HTMLDetailsElement).open))await page.locator('#json-settings > summary').click();
}
async function resetScene(page:Page){await tools(page);await page.locator('#reset-synthetic').click();await closeTools(page);}
async function applyConfig(page:Page,config:unknown){await tools(page);await page.locator('#config').fill(JSON.stringify(config));await page.locator('#restore').click();await closeTools(page);}
async function openDevice(page:Page,id:string){
  await closeTools(page);
  const cards=await page.locator('.device-card').evaluateAll(els=>els.map(el=>({id:(el as HTMLElement).dataset.device!,members:JSON.parse((el as HTMLElement).dataset.devices!)})));
  const card=cards.find(c=>c.members.includes(id))!;
  await page.locator('#expand-devices').click();await page.locator('.device-tree-row[data-device="'+card.id+'"]').click();
}
async function openInstallation(page:Page,id:string){await openDevice(page,id);const box=page.locator('#placement-'+id);if(!await box.evaluate(el=>(el as HTMLDetailsElement).open))await box.locator(':scope > summary').click();}
async function joint(page:Page,id:string,value:number){
  await openDevice(page,id.split('.')[0]);
  const input=page.locator('[data-joint="'+id+'"]');await input.fill(String(value));await input.press('Tab');
  await expect.poll(async()=> (await state(page)).snapshot.experiment_state.joints[id]).toBe(value);
}
async function checkViewer(page:Page){
  const d=await diagnostics(page),s=await state(page);
  expect(d.webgl).toBe(true);expect(d.rendered_revision).toBe(s.revision);
  expect(d.max_world_matrix_error).toBeLessThan(1e-8);
  expect(d.max_support_endpoint_error_mm).toBeLessThan(1e-8);
  expect(d.max_detector_plane_error_mm).toBeLessThan(1e-8);
  expect(d.max_crystal_origin_error_mm).toBeLessThan(1e-8);
  await expect(page.locator('canvas[aria-label="实验装置三维场景"]')).toBeVisible();
  const canvas=await page.locator('#viewport canvas').boundingBox();expect(canvas!.height).toBeGreaterThan(200);expect(canvas!.height).toBeLessThan(1600);
}
async function checkLabels(page:Page){
  const layer=page.locator('.scene-label-layer');
  await expect(layer).toHaveAttribute('data-hidden-count','0');
  const layout=()=>page.locator('.scene-label:not([hidden])').evaluateAll(els=>{
    const canvas=document.querySelector('#viewport')!.getBoundingClientRect();
    return els.map(el=>{const r=el.getBoundingClientRect();return {text:el.textContent,left:r.left-canvas.left,top:r.top-canvas.top,right:r.right-canvas.left,bottom:r.bottom-canvas.top,font:parseFloat(getComputedStyle(el).fontSize),width:canvas.width,height:canvas.height};});
  });
  await expect.poll(async()=>{
    const boxes=await layout();
    return boxes.length>0&&boxes.every((a,i)=>a.left>=0&&a.top>=0&&a.right<=a.width&&a.bottom<=a.height&&boxes.slice(i+1).every(b=>a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top));
  }).toBe(true);
  for(const box of await layout())expect(box.font).toBeGreaterThanOrEqual(12);
  // Visible-only layout checks cannot detect a scientific caption outside the frustum.
  const keyLabels=[page.locator('.scene-label').filter({has:page.locator('[data-role="target"]')}),page.locator('.scene-label').filter({hasText:'目标点'})];
  for(const label of keyLabels){
    await expect(label).toBeVisible();
    await expect.poll(async()=>{
      const box=await label.boundingBox(),canvas=await page.locator('#viewport').boundingBox();
      return !!box&&!!canvas&&box.x>=canvas.x&&box.y>=canvas.y&&box.x+box.width<=canvas.x+canvas.width&&box.y+box.height<=canvas.y+canvas.height;
    }).toBe(true);
  }
}
test('Macro diagnostics fit the crystal axes and return to rest without mutating geometry',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');
  const original=await state(page);
  const macro=page.locator('#camera-macro'),canvas=page.locator('#viewport canvas');
  await macro.click();await page.locator('#coordinate-diagnostics').check();
  const axes=page.locator('.scene-label:not([hidden]) [data-role=crystal]');
  await expect(axes).toHaveCount(3);
  const box=(await canvas.boundingBox())!;
  await page.mouse.move(box.x+box.width*.7,box.y+box.height*.4);
  await page.mouse.down();await page.mouse.move(box.x+box.width*.75,box.y+box.height*.45,{steps:4});await page.mouse.up();
  await expect(macro).toHaveAttribute('aria-pressed','false');
  const draws=()=>canvas.evaluate(c=>Number(c.dataset.draws));
  const released=await draws();
  await expect.poll(draws).toBeGreaterThan(released);
  await expect.poll(async()=>{
    const n=await draws();
    await page.evaluate(()=>new Promise<void>(resolve=>{
      let ticks=0;
      const next=()=>{if(++ticks===5)resolve();else requestAnimationFrame(next);};
      requestAnimationFrame(next);
    }));
    return (await draws())-n;
  },{timeout:15000}).toBe(0);
  expect(await state(page)).toEqual(original);
});

test('Initial view shows apparatus on first load and reload, including narrow screens',async({page})=>{
  await page.setViewportSize({width:1130,height:1120});
  await page.goto('http://127.0.0.1:4173/');
  const verify=async()=>{
    await expect(page.locator('#camera-apparatus')).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('#isolation')).toBeEmpty();
    await checkViewer(page);
    // Count opaque pixels on the actual WebGL canvas, excluding the CSS backdrop and labels.
    await expect.poll(()=>page.locator('#viewport canvas').evaluate(el=>{
      const thumb=document.createElement('canvas');thumb.width=thumb.height=100;
      const ctx=thumb.getContext('2d')!;
      ctx.drawImage(el as HTMLCanvasElement,0,0,100,100);
      return ctx.getImageData(0,0,100,100).data.filter((v,i)=>i%4===3&&v>240).length;
    })).toBeGreaterThan(300);
  };
  await verify();await page.screenshot({path:'artifacts/initial-apparatus.png'});
  await page.locator('#camera-illumination').click();
  await expect(page.locator('#camera-illumination')).toHaveAttribute('aria-pressed','true');
  await page.reload();await verify();
  await page.setViewportSize({width:390,height:844});await page.reload();await verify();
  await page.screenshot({path:'artifacts/initial-apparatus-mobile.png'});
});

test('Hexapod close-up shows the moving legs, preserves state and allows barrel picking',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');
  const original=await state(page);
  const near=page.locator('#camera-hexapod');
  await near.click();await expect(near).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#isolation')).toContainText('已隐藏探测器');
  const canvas=page.locator('#viewport canvas'),box=(await canvas.boundingBox())!;
  await canvas.click({position:{x:box.width/2+box.height*.123,y:box.height*.54}});
  await expect(page.locator('.device-tree-row[data-device="hexapod"]')).toHaveAttribute('aria-selected','true');
  expect(await state(page)).toEqual(original);
  await joint(page,'hexapod.u',4);await joint(page,'hexapod.x',6);await checkViewer(page);
  await page.screenshot({path:'artifacts/h840-tilt.png'});
  const moved=await state(page);
  await page.setViewportSize({width:390,height:844});await near.click();
  await expect(near).toHaveAttribute('aria-pressed','true');
  expect(await page.locator('.camera-actions').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
  await page.screenshot({path:'artifacts/h840-mobile.png'});
  await page.locator('#camera-apparatus').click();await expect(page.locator('#isolation')).toBeEmpty();
  expect(await state(page)).toEqual(moved);
});

test('Macro view wakes on sub-millimetre input and leaves the physical snapshot untouched',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');
  const macro=page.locator('#camera-macro'),canvas=page.locator('#viewport canvas');
  await expect(page.locator('#camera-apparatus')).toHaveAttribute('aria-pressed','true');
  const config=(await state(page)).snapshot;
  config.diffraction.sample_shape.size_mm=[.0001,.0001,.0001];
  config.diffraction.beam_size_mm=[.0001,.0001];
  await applyConfig(page,config);
  const original=await state(page);
  expect(original.snapshot.diffraction.beam_size_mm).toEqual([.0001,.0001]);
  await macro.click();await expect(macro).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#isolation')).toContainText('仅样品');
  const scale=page.locator('.scale i'),initial=(await scale.boundingBox())!.width;
  await canvas.hover();await page.mouse.wheel(0,-120);
  await expect(macro).toHaveAttribute('aria-pressed','false');
  await expect.poll(async()=>Math.abs((await scale.boundingBox())!.width-initial)).toBeGreaterThan(1);
  await page.locator('#camera-sample').click();await expect(page.locator('#isolation')).toBeEmpty();
  expect(await state(page)).toEqual(original);
});

test('Numerical controls remain available without a WebGL context',async({page})=>{
  await page.addInitScript(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(this:HTMLCanvasElement,type:string,...args:unknown[]){
      return type.startsWith('webgl')?null:Reflect.apply(get,this,[type,...args]);
    } as typeof get;
  });
  await page.goto('http://127.0.0.1:4173/');
  await expect(page.locator('#viewport')).toContainText('无法初始化 WebGL');
  await expect(page.locator('#camera-macro')).toBeDisabled();
  await page.locator('#stage-open').click();await page.locator('#stage-apply').click();
  await expect(page.locator('#beam-offset')).toContainText('Y 12 mm');
  await page.locator('#stage-undo').click();
  await joint(page,'xy.x',3);
  await expect(page.locator('#beam-offset')).toContainText('X 3 mm');
  await expect(page.locator('#key-theta')).toHaveText('3 mm');
});

test('Active sample uses the axes of its own mounting branch for eccentricity',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');
  const config:SceneConfig=(await state(page)).snapshot;
  for(const id of ['P0','P1','P2','S']){
    const frame=structuredClone(config.assembly.frames.find(f=>f.id===id)!);
    frame.id=id+'2';
    if(id==='P0')frame.mount.position_mm[0]+=45;
    else frame.parent+='2';
    if(frame.motion.kind==='revolute')frame.motion.joint='theta2.angle';
    if(frame.motion.kind==='xy_translation')frame.motion.joints=['xy2.x','xy2.y'];
    config.assembly.frames.push(frame);
  }
  for(const id of ['theta.angle','xy.x','xy.y']){
    const joint=structuredClone(config.assembly.joints.find(j=>j.id===id)!);
    joint.id=id.replace('.','2.');
    config.assembly.joints.push(joint);
    config.experiment_state.joints[joint.id]=0;
  }
  for(const id of ['theta','xy','sample']){
    const device=structuredClone(config.devices.devices.find(d=>d.id===id)!);
    device.id+='2';device.output_frame+='2';
    if(device.integrated_into)device.integrated_into+='2';
    if(device.crystal)device.crystal.frame+='2';
    config.devices.devices.push(device);
  }
  config.experiment_state.samples.sample2=structuredClone(config.experiment_state.samples.sample);
  config.diffraction!.sample_id='sample2';
  await applyConfig(page,config);
  await expect(page.locator('#key-phi')).toHaveText('45 mm');
  await expect(page.locator('#key-theta')).toHaveText('0 mm');
  config.experiment_state.joints['xy2.x']=3;
  await applyConfig(page,config);
  await expect(page.locator('#key-theta')).toHaveText('3 mm');
  config.diffraction!.sample_id='sample';
  await applyConfig(page,config);
  await expect(page.locator('#key-phi')).toHaveText('0 mm');
  await expect(page.locator('#key-theta')).toHaveText('0 mm');
});

test('V04/V05/V12: eccentricity → centering → nested theta, actual render matrices',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.goto('http://127.0.0.1:4173/?example=synthetic');await expect(page.locator('#readout')).toContainText('样品中心：0, 200, 0');
  await checkViewer(page);await page.screenshot({path:'artifacts/overview.png',fullPage:true});
  await joint(page,'xy.x',1);await expect(page.locator('#readout')).toContainText('到 θ 轴：1 mm');
  await joint(page,'xy.x',0);await joint(page,'theta.angle',90);
  await expect(page.locator('#readout')).toContainText('到 θ 轴：0 mm');
  await joint(page,'hexapod.u',20);await joint(page,'hexapod.v',-12);await joint(page,'rotary.phi',35);
  await expect(page.locator('#readout')).toContainText('样品中心：0, 200, 0');await checkViewer(page);
  await page.getByRole('button',{name:'样品近景'}).click();
  await page.screenshot({path:'artifacts/initial-preview.png',fullPage:true});
  await resetScene(page);
  const separated=(await state(page)).snapshot;
  const crystal=separated.devices.devices.find((d:{id:string})=>d.id==='sample').crystal;
  crystal.center_s_mm=[0,0,2];crystal.target_point_s_mm=[10,0,0];
  await applyConfig(page,separated);
  await expect(page.locator('#readout')).toContainText('样品中心：0, 202, 0');
  await expect(page.locator('#readout')).toContainText('目标点：10, 200, 0');
  await expect(page.locator('#readout')).toContainText('样品中心到 θ 轴：0 mm');
  await expect(page.locator('#readout')).toContainText('目标点到 φ 轴：10 mm');
  await expect(page.locator('#readout')).toContainText('样品中心到 pivot：2 mm');
  await expect(page.locator('#readout')).toContainText('目标点到 pivot：10 mm');await checkViewer(page);
  separated.assembly.frames.find((f:{id:string})=>f.id==='P0').mount.position_mm[0]=30;
  await applyConfig(page,separated);
  await expect(page.locator('#readout')).toContainText('样品中心：30, 202, 0');
  await expect(page.locator('#readout')).toContainText('目标点到 φ 轴：40 mm');
  await expect(page.locator('#readout')).toContainText('样品中心到 θ 轴：0 mm');
  await expect(page.locator('#axis-legend')).toHaveText('φ 轴 · θ 轴 · beam +Z');await checkViewer(page);
  await page.screenshot({path:'artifacts/separated-geometry.png',fullPage:true});
  expect(errors).toEqual([]);
});
test('V08/V12: crystal tilt → phi scan and antiparallel alignment',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4173/?example=synthetic');
  await openDevice(page,'sample');
  await page.locator('#orientation-sample > summary').click();
  await page.getByRole('spinbutton',{name:'q_x',exact:true}).fill(String(Math.sin(Math.PI/12)));
  await page.getByRole('spinbutton',{name:'q_w',exact:true}).fill(String(Math.cos(Math.PI/12)));
  await page.locator('#apply-crystal').click();
  await expect(page.locator('#readout')).toContainText('带轴误差：30°');
  await joint(page,'rotary.phi',90);await expect(page.locator('#readout')).toContainText('带轴误差：30°');await checkViewer(page);
  // Close the user workflow: compensate the crystal's +30 deg tilt with the hexapod,
  // then scan phi while its ideal target stays on the common rotation axis.
  await joint(page,'hexapod.u',-30);
  for(const phi of [0,90,180]){
    await joint(page,'rotary.phi',phi);
    await expect(page.locator('#readout')).toContainText('带轴误差：0°');
    await expect(page.locator('#readout')).toContainText('目标点：0, 200, 0');
    await expect(page.locator('#readout')).toContainText('目标点到 φ 轴：0 mm');
    await expect(page.locator('#readout')).toContainText('几何对齐：是');
    await checkViewer(page);
  }
  await page.screenshot({path:'artifacts/g0g1-aligned-scan.png',fullPage:true});
  await resetScene(page);await openDevice(page,'sample');
  await page.getByRole('spinbutton',{name:'观察方向指标 w',exact:true}).fill('-1');
  await page.locator('#apply-direction').click();
  await expect(page.locator('#readout')).toContainText('有向目标：0, -1, 0');
  await expect(page.locator('#readout')).toContainText('带轴误差：0°');await expect(page.locator('#readout')).toContainText('几何对齐：是');
  await tools(page,'details');
  await page.getByRole('checkbox',{name:'晶体坐标 X/Y/Z',exact:true}).uncheck();await checkViewer(page);
  expect(errors).toEqual([]);
});

test('Device blocks: installation inheritance, separate joint values, hints and daylight layout',async({page})=>{
  await page.setViewportSize({width:1062,height:956});
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4173/?example=synthetic');
  expect(await page.locator('.device-card').evaluateAll(els=>els.map(el=>(el as HTMLElement).dataset.device))).toEqual(['rotary','hexapod','theta','sample','detector']);
  await page.locator('#collapse-devices').click();
  expect(await page.locator('.device-tree-row[aria-expanded=true]').count()).toBe(0);await openDevice(page,'rotary');
  await joint(page,'rotary.phi',90);
  const install=async(name:string,value:number)=>{const box=page.locator('.device-card:not([hidden]) [id^="placement-"]');if(!await box.evaluate(el=>(el as HTMLDetailsElement).open))await box.locator(':scope > summary').click();const input=page.getByRole('spinbutton',{name,exact:true});await input.fill(String(value));await input.press('Tab');};
  await install('大样品台 · φ · 安装 X / mm',25);
  await expect(page.locator('#readout')).toContainText('样品中心：25, 200, 0');
  await expect(page.locator('#readout')).toContainText('目标点到 φ 轴：0 mm');
  let config=(await state(page)).snapshot;
  expect(config.experiment_state.joints['rotary.phi']).toBe(90);
  expect(config.assembly.frames.find((f:{id:string})=>f.id==='D').mount.position_mm).toEqual([0,200,1000]);
  expect(config.assembly.beam.point_mm).toEqual([0,200,0]);
  await openDevice(page,'hexapod');await install('六轴位移台 · 安装 Y / mm',20);
  await expect(page.locator('#readout')).toContainText('样品中心：25, 220, 0');
  await expect(page.locator('#readout')).toContainText('当前 pivot：25, 220, 0');
  await openDevice(page,'theta');await install('XYθ 一体位移台 · 安装 X / mm',10);
  await expect(page.locator('#readout')).toContainText('样品中心：25, 220, -10');
  await joint(page,'xy.x',3);
  await expect(page.locator('#readout')).toContainText('样品中心到 θ 轴：3 mm');
  await openDevice(page,'sample');await install('样品与晶体 · 安装 Z / mm',4);
  await expect(page.locator('#readout')).toContainText('样品中心：25, 224, -13');
  await openInstallation(page,'detector');await expect(page.locator('#placement-detector input[type=number]')).toHaveCount(0);
  await page.locator('#open-diffraction').click();await page.locator('#dp-advanced').evaluate(el=>(el as HTMLDetailsElement).open=true);
  await page.locator('#dp-enable-support').click();await page.locator('#dp-close').click();
  await openDevice(page,'detector_support');await install('探测器支撑架 · LAB X / mm',7);
  await expect(page.locator('#readout')).toContainText('样品中心：25, 224, -13');
  config=(await state(page)).snapshot;
  for(const [id,value]of Object.entries(config.experiment_state.joints))expect(value).toBe(id==='rotary.phi'?90:id==='xy.x'?3:0);
  expect(config.assembly.frames.find((f:{id:string})=>f.id==='P2').mount.position_mm).toEqual([0,0,0]);
  await checkViewer(page);
  const revision=(await state(page)).revision;
  await page.getByRole('spinbutton',{name:'探测器支撑架 · LAB X / mm',exact:true}).fill('');
  await page.getByRole('spinbutton',{name:'探测器支撑架 · LAB X / mm',exact:true}).press('Tab');
  expect((await state(page)).revision).toBe(revision);await expect(page.locator('#status')).toHaveClass('error');
  await resetScene(page);
  const reordered=(await state(page)).snapshot;reordered.devices.devices.reverse();
  await applyConfig(page,reordered);
  await page.locator('#collapse-devices').click();await openDevice(page,'rotary');
  await page.getByRole('button',{name:'样品近景'}).click();
  const description=page.locator('#device-rotary .device-description');
  await expect(description).toContainText('六轴位移台');await expect(description).toContainText('C 晶体坐标系');
  expect(await page.getByRole('tooltip').count()).toBe(0);expect(await page.locator('.parameter-name:is(button)').count()).toBe(0);
  expect(await description.evaluate(el=>el.parentElement!.lastElementChild===el)).toBe(true);
  await page.screenshot({path:'artifacts/daylight-1062.png',fullPage:true});
  await openDevice(page,'hexapod');const hexDescription=page.locator('#device-hexapod .device-description');
  await expect(hexDescription).toContainText('UVW');await hexDescription.scrollIntoViewIfNeeded();
  await page.screenshot({path:'artifacts/device-description-hexapod.png',fullPage:true});
  await page.locator('#pivot-hexapod > summary').click();await expect(page.locator('#pivot-hexapod')).toContainText('不平移底座');
  await page.setViewportSize({width:390,height:844});await page.evaluate(()=>window.scrollTo(0,0));
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await expect(page.locator('canvas[aria-label="实验装置三维场景"]')).toBeInViewport();
  await page.screenshot({path:'artifacts/daylight-mobile.png'});expect(errors).toEqual([]);
});
test('V09/V10/V12/V13: export → modify → compare → import/restore; invalid restore stays atomic',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4173/?example=synthetic');
  await tools(page);const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'保存配置文件'}).click();
  const download=await downloadPromise,stream=await download.createReadStream(),chunks:Buffer[]=[];
  for await(const chunk of stream!)chunks.push(Buffer.from(chunk));
  const text=Buffer.concat(chunks).toString('utf8'),saved=JSON.parse(text);
  await joint(page,'xy.x',1);const before=(await state(page)).revision;await tools(page);
  await page.locator('#file').setInputFiles({name:'saved.json',mimeType:'application/json',buffer:Buffer.from(text)});
  await expect(page.locator('#status')).toContainText('点击“载入所选文件”后应用');
  await page.getByRole('button',{name:'查看差异'}).click();
  const comparison=JSON.parse((await page.locator('#comparison').textContent())!);
  expect(comparison.joint_delta['xy.x'].delta).toBe(-1);expect((await state(page)).revision).toBe(before);
  await page.getByRole('button',{name:'应用编辑后的配置'}).click();
  await expect(page.locator('[data-joint="xy.x"]')).toHaveValue('0');await checkViewer(page);
  const spin=structuredClone(saved);spin.experiment_state.samples.sample.orientation_quaternion_xyzw=[0,0,Math.SQRT1_2,Math.SQRT1_2];
  await page.locator('#config').fill(JSON.stringify(spin));await page.getByRole('button',{name:'查看差异'}).click();
  const result=JSON.parse((await page.locator('#comparison').textContent())!);
  expect(result.sample_delta.sample.crystal_rotation_delta_deg).toBeCloseTo(90,8);expect(result.sample_delta.sample.direction_delta_deg).toBeLessThan(1e-8);
  const labBound=structuredClone(saved);labBound.devices.devices.find((d:{id:string})=>d.id==='detector').output_frame='LAB';
  await applyConfig(page,labBound);
  await expect(page.locator('#status')).toContainText('状态已更新');await openDevice(page,'detector');
  await expect(page.locator('#device-detector')).toContainText('直接使用 LAB 坐标系，安装位置只读');
  await expect(page.locator('#device-detector .position-info')).toHaveText('绑定原点 · LAB (0, 0, 0) mm');
  expect(await page.locator('#device-detector input').count()).toBe(0);await checkViewer(page);
  const crystalBound=structuredClone(saved);
  crystalBound.devices.devices.unshift({id:'crystal_fixture',type:'fixture',output_frame:'C',visual:{shape:'box',size_mm:[1,1,1],color:'#ffffff'},provenance:'synthetic'});
  await applyConfig(page,crystalBound);
  await expect(page.locator('#status')).toContainText('状态已更新');await openDevice(page,'crystal_fixture');
  await expect(page.locator('#device-crystal_fixture')).toContainText('直接使用 C 坐标系，安装位置只读');
  await expect(page.locator('#device-crystal_fixture .position-info')).toHaveText('绑定原点 · LAB (0, 200, 0) mm');
  expect(await page.locator('#device-crystal_fixture input').count()).toBe(0);
  await joint(page,'rotary.phi',35);await checkViewer(page);
  const invalid=structuredClone(saved);invalid.assembly.frames.find((f:{id:string})=>f.id==='D').parent='H1';
  const revision=(await state(page)).revision;
  await applyConfig(page,invalid);
  await expect(page.locator('#status')).toContainText('Detector must be fixed to LAB');
  expect((await state(page)).revision).toBe(revision);await checkViewer(page);expect(errors).toEqual([]);
});
test('Screen labels: sparse routine view, true coincidence details and explicit scientific diagnostics',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4173/?example=synthetic');await checkLabels(page);await checkViewer(page);
  const before=await state(page);
  expect(await page.locator('.scene-label:not([hidden])').count()).toBeLessThanOrEqual(6);
  expect(await page.locator('.scene-label-entry[data-role=crystal],.scene-label-entry[data-role=lattice]').count()).toBe(0);
  await expect(page.locator('.scene-label-entry[data-role=target]')).toHaveText('目标方向 [0 0 1]');
  const origin=page.locator('.scene-label[data-world="[0,200,0]"]');
  await expect(origin).toContainText('目标点');await expect(origin).toContainText('共点');await expect(origin).not.toContainText('P0 P1 P2 S C');
  await origin.locator('[data-action="inspect-coincident"]').click();
  await expect(page.locator('#panel-coincident')).toBeVisible();
  for(const name of ['P0 原点','P1 原点','P2 原点','S 原点','C 原点','样品中心','目标点','pivot'])await expect(page.locator('#coincident-details')).toContainText(name);
  expect(JSON.parse((await page.locator('#coincident-details').getAttribute('data-world'))!)).toEqual([0,200,0]);
  await closeTools(page);expect(await state(page)).toEqual(before);
  await page.screenshot({path:'artifacts/labels-overview.png',fullPage:true});
  await page.setViewportSize({width:1062,height:956});await page.getByRole('button',{name:'样品近景'}).click();await checkLabels(page);
  await page.screenshot({path:'artifacts/labels-closeup-1062.png',fullPage:true});
  const canvas=(await page.locator('#viewport canvas').boundingBox())!;
  const selectedBeforeDrag=(await diagnostics(page)).selected_device_id;
  await page.mouse.move(canvas.x+canvas.width*.75,canvas.y+canvas.height*.65);await page.mouse.down();
  await page.mouse.move(canvas.x+canvas.width*.55,canvas.y+canvas.height*.75,{steps:8});await page.mouse.up();await page.mouse.wheel(0,200);await checkLabels(page);
  expect((await diagnostics(page)).selected_device_id).toBe(selectedBeforeDrag);
  expect(await state(page)).toEqual(before);await checkViewer(page);
  await page.locator('#coordinate-diagnostics').check();await page.locator('#diagnostic-preset').selectOption('all');expect(await state(page)).toEqual(before);
  await page.getByRole('button',{name:'全景',exact:true}).click();await checkLabels(page);
  expect(await page.locator('.scene-label-entry[data-role=crystal]').count()).toBe(3);expect(await page.locator('.scene-label-entry[data-role=lattice]').count()).toBe(3);
  await tools(page,'details');
  await page.getByRole('checkbox',{name:'装置坐标（含实验室）',exact:true}).uncheck();
  await page.getByRole('checkbox',{name:'晶体坐标 X/Y/Z',exact:true}).uncheck();expect(await page.locator('.scene-label-entry[data-role=crystal]').count()).toBe(0);
  await page.getByRole('checkbox',{name:'晶格方向 [100]/[010]/[001]',exact:true}).uncheck();expect(await page.locator('.scene-label-entry[data-role=lattice]').count()).toBe(0);
  await openDevice(page,'sample');await page.getByRole('combobox',{name:'方向类型',exact:true}).selectOption('reciprocal');await page.locator('#apply-direction').click();
  await expect(page.locator('.scene-label-entry[data-role=target]')).toHaveText('目标法向 (0 0 1)');await expect(page.locator('#key-alignment')).toHaveText('—（法向）');
  await page.locator('#coordinate-diagnostics').uncheck();await resetScene(page);
  await joint(page,'rotary.phi',35);await joint(page,'hexapod.u',20);await joint(page,'hexapod.v',-12);await joint(page,'theta.angle',25);
  await page.getByRole('button',{name:'样品近景'}).click();await checkLabels(page);await checkViewer(page);await page.screenshot({path:'artifacts/labels-tilted.png',fullPage:true});
  await resetScene(page);await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'样品近景'}).click();await page.evaluate(()=>window.scrollTo(0,0));
  await checkLabels(page);await checkViewer(page);await page.screenshot({path:'artifacts/labels-mobile.png'});
  const overlap=(await state(page)).snapshot;overlap.devices.devices.find((d:{id:string})=>d.id==='sample').crystal.center_s_mm=[-30,0,0];
  await page.setViewportSize({width:1062,height:956});await applyConfig(page,overlap);await page.locator('#coordinate-diagnostics').check();await page.locator('#diagnostic-preset').selectOption('all');await page.locator('#camera-sample').click();
  const cX=page.locator('.scene-label').filter({hasText:/^晶体 X$/}),a=page.locator('.scene-label').filter({hasText:/^晶向 \[100\]$/});
  await expect(cX).toBeVisible();await expect(a).toBeVisible();
  expect(JSON.parse((await cX.getAttribute('data-world'))!)).toEqual([55,200,0]);expect(await cX.getAttribute('data-world')).toBe(await a.getAttribute('data-world'));
  expect(await cX.locator('[data-action="inspect-coincident"]').count()).toBe(0);expect(await a.locator('[data-action="inspect-coincident"]').count()).toBe(0);
  await checkLabels(page);await checkViewer(page);await page.screenshot({path:'artifacts/final-direction-overlap.png',fullPage:true});expect(errors).toEqual([]);
});
test('Stage travel labels report the current LAB direction of positive motion',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');
  const x=page.getByRole('spinbutton',{name:'台面 X 行程 / mm',exact:true});
  const y=page.getByRole('spinbutton',{name:'台面 Y 行程 / mm',exact:true});
  const height=page.getByRole('spinbutton',{name:'升降台高度 / cm',exact:true});
  await expect(x).toHaveAccessibleDescription('当前正向 · LAB +X（横向）');
  await expect(y).toHaveAccessibleDescription('当前正向 · LAB −Z（上游）');
  await expect(page.locator('#motion-theta option[value="xy.y"]')).toHaveText('台面 Y');
  await joint(page,'theta.angle',90);
  await expect(x).toHaveAccessibleDescription('当前正向 · LAB −Z（上游）');
  await expect(y).toHaveAccessibleDescription('当前正向 · LAB −X（横向）');
  await openDevice(page,'z_stage');
  await expect(height).toHaveAccessibleDescription('当前正向 · LAB +Y（向上）');
  await expect(height).toHaveValue('20');
  await expect(page.locator('#motion-z_stage option[value="z_stage.z"]')).toHaveText('升降台高度');
  await expect(page.locator('#readout')).toContainText('横向 X，高度 Y，束向 Z');
  await page.locator('#open-diffraction').click();
  await expect(page.locator('#dp-light-info')).toContainText('X 横向 0 mm，Y 高度 0 mm');
  await page.locator('#dp-close').click();

  const config:SceneConfig=(await state(page)).snapshot;
  const slide=config.assembly.frames.find(f=>f.id==='P2')!;
  if(slide.motion.kind!=='xy_translation')throw Error('Expected an XY slide');
  slide.motion.joints=['xy.y','xy.x'];
  slide.motion.axes=[[1,1,0],[1,0,0]];
  config.experiment_state.joints['rotary.phi']=23;
  config.experiment_state.joints['hexapod.u']=19;
  await applyConfig(page,config);
  await openDevice(page,'theta');
  await expect(x).toHaveAttribute('data-joint','xy.x');
  await expect(y).toHaveAttribute('data-joint','xy.y');
  const center=async():Promise<number[]> => (await diagnostics(page)).rendered_sample.center_lab_mm;
  for(const [device,input,value,deltaMm] of [
    ['theta',x,'1',1],['theta',y,'1',1],['z_stage',height,'19.9',-1],
  ] as const){
    await openDevice(page,device);
    const noteId=await input.getAttribute('aria-describedby');
    const note=await page.locator('[id="'+noteId+'"]').innerText();
    const match=note.match(/LAB \(X, Y, Z\) = \(([^)]+)\)/);
    expect(match).toBeTruthy();
    const direction=match![1].split(',').map(Number),before=await center();
    await input.fill(value);await input.press('Tab');
    const after=await center();
    for(const [i,component] of direction.entries())expect((after[i]-before[i])/deltaMm).toBeCloseTo(component,5);
  }
});

test('Stage travel labels distinguish imported motor IDs with a shared suffix',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');
  const config:SceneConfig=(await state(page)).snapshot;
  const slide=config.assembly.frames.find(f=>f.id==='P2')!;
  if(slide.motion.kind!=='xy_translation')throw Error('Expected an XY slide');
  const motors=['motorA.pos','motorB.pos'] as const;
  for(const [index,id] of motors.entries()){
    const previous=slide.motion.joints[index];
    config.assembly.joints.find(j=>j.id===previous)!.id=id;
    config.experiment_state.joints[id]=config.experiment_state.joints[previous];
    delete config.experiment_state.joints[previous];
    slide.motion.joints[index]=id;
  }
  await applyConfig(page,config);
  await openDevice(page,'theta');
  const select=page.locator('#motion-theta').getByRole('combobox',{name:'连续运动轴'});
  for(const id of motors){
    const name='台面 pos（'+id+'）';
    const input=page.getByRole('spinbutton',{name:name+' 行程 / mm',exact:true});
    await expect(input).toHaveAttribute('data-joint',id);
    await expect(input.locator('..').locator('.parameter-name')).toHaveText(name+' 行程 / mm');
    await select.selectOption({label:name});
    await expect(select).toHaveValue(id);
  }
});

test('Integrated XYtheta: one shared installation, a locked centered base and three internal joints',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:1062,height:956});await page.goto('http://127.0.0.1:4173/?example=synthetic');
  await page.locator('#collapse-devices').click();await openDevice(page,'theta');
  const card=page.locator('#device-theta'),base=card.locator('[data-integrated-base="theta"]');
  await expect(card.locator(':scope > summary')).toContainText('XYθ 一体位移台');
  await expect(card).toHaveAttribute('data-devices','["theta","xy"]');expect(await page.locator('#device-xy').count()).toBe(0);
  await expect(card.locator('#placement-theta')).not.toHaveAttribute('open','');
  expect(await card.locator('input').count()).toBe(7);expect(await card.locator('[data-joint]').count()).toBe(3);
  expect(await page.getByRole('spinbutton',{name:'XY 位移台 · 安装 X / mm',exact:true}).count()).toBe(0);
  await expect(base).toContainText('LAB (0, 200, 0)');
  await expect(card.locator('#part-xy')).toContainText('不移动一体台的固定基座');
  await expect(card.locator('.device-description')).toContainText('X/Y 是一体台内部平移行程');
  await joint(page,'xy.x',3);await joint(page,'xy.y',2);await joint(page,'theta.angle',90);
  await expect(page.locator('#readout')).toContainText('样品中心：-2, 200, -3');await expect(base).toContainText('LAB (0, 200, 0)');
  await openInstallation(page,'theta');const installation=page.getByRole('spinbutton',{name:'XYθ 一体位移台 · 安装 X / mm',exact:true});
  await installation.fill('5');await installation.press('Tab');
  await expect(page.locator('#readout')).toContainText('样品中心：3, 200, -3');await expect(base).toContainText('LAB (5, 200, 0)');
  const current=await state(page),saved=current.snapshot;
  expect(saved.assembly.frames.find((f:{id:string})=>f.id==='P2').mount.position_mm).toEqual([0,0,0]);
  await checkViewer(page);await checkLabels(page);
  await page.locator('.left').evaluate(el=>el.scrollTop=(el.querySelector('#device-theta') as HTMLElement).offsetTop-(el as HTMLElement).offsetTop);
  await page.screenshot({path:'artifacts/xytheta-integrated.png',fullPage:true});
  const invalid=structuredClone(saved);invalid.assembly.frames.find((f:{id:string})=>f.id==='P2').mount.position_mm[0]=1;
  await applyConfig(page,invalid);
  await expect(page.locator('#status')).toContainText('Integrated XY base must remain at theta rotation center');
  expect(await state(page)).toEqual(current);
  const legacy=structuredClone(invalid);delete legacy.devices.devices.find((d:{id:string})=>d.id==='xy').integrated_into;
  await applyConfig(page,legacy);
  await openInstallation(page,'xy');await expect(page.getByRole('spinbutton',{name:'XY 位移台 · 安装 X / mm',exact:true})).toHaveValue('1');
  const reordered=structuredClone(saved);reordered.devices.devices.reverse();
  await applyConfig(page,reordered);await openDevice(page,'theta');
  expect(await page.locator('.device-card').count()).toBe(5);expect(await page.locator('#device-xy').count()).toBe(0);
  for(const [id,value]of [['theta.angle','90'],['xy.x','3'],['xy.y','2']])await expect(page.locator('[data-joint="'+id+'"]')).toHaveValue(value);
  await page.setViewportSize({width:390,height:844});await card.scrollIntoViewIfNeeded();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'artifacts/xytheta-mobile.png'});await checkViewer(page);expect(errors).toEqual([]);
});
test('Workbench: scene-first layout, motion-first tree inspector and presentation-only selection',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewportSize({width:1062,height:956});
  await page.goto('http://127.0.0.1:4173/?example=synthetic');const original=await state(page);
  await expect(page.locator('#workspace-drawer')).not.toBeVisible();await expect(page.locator('#config')).not.toBeVisible();
  await expect(page.locator('#devices')).toHaveAttribute('data-selected-device','theta');expect(await page.locator('.device-card:not([hidden])').count()).toBe(1);
  await expect(page.locator('#placement-theta')).not.toHaveAttribute('open','');await expect(page.locator('[data-joint="theta.angle"]')).toBeVisible();
  const sidebar=(await page.locator('.left').boundingBox())!,canvas=(await page.locator('#viewport canvas').boundingBox())!;
  expect(sidebar.width).toBeGreaterThanOrEqual(240);expect(sidebar.width).toBeLessThanOrEqual(280);expect(canvas.width).toBeGreaterThan(700);expect(canvas.height).toBeGreaterThan(600);
  expect(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1)).toBe(true);
  await expect(page.locator('#key-alignment')).toHaveText('0°');await expect(page.locator('#key-phi')).toHaveText('0 mm');await expect(page.locator('#key-theta')).toHaveText('0 mm');
  await expect(page.locator('#target-summary')).toContainText('LAB 单位方向 (0, 1, 0)');expect(await page.locator('.toolbar #reset').count()).toBe(0);
  await page.screenshot({path:'artifacts/workbench-1062.png',fullPage:true});
  await openDevice(page,'hexapod');await expect(page.locator('.device-tree-row[data-device="hexapod"]')).toHaveAttribute('aria-selected','true');
  expect((await diagnostics(page)).selected_device_id).toBe('hexapod');expect(await state(page)).toEqual(original);
  await expect(page.locator('[data-joint="hexapod.x"]')).toBeVisible();await expect(page.locator('#placement-hexapod')).not.toHaveAttribute('open','');
  await page.locator('#coordinate-diagnostics').check();await page.locator('#diagnostic-preset').selectOption('all');expect(await state(page)).toEqual(original);expect((await diagnostics(page)).diagnostic_layers.enabled).toBe(true);
  await page.locator('#coordinate-diagnostics').uncheck();expect(await state(page)).toEqual(original);
  await tools(page);await expect(page.locator('#config')).toBeVisible();await expect(page.locator('#reset')).toBeVisible();await page.keyboard.press('Escape');await expect(page.locator('#workspace-drawer')).not.toBeVisible();
  await page.getByRole('button',{name:'全景',exact:true}).click();expect(await state(page)).toEqual(original);await page.screenshot({path:'artifacts/workbench-overview.png',fullPage:true});
  // Small real pans used to alternate the selected label between equally near left/right candidates.
  const selectedLabel=page.locator('.scene-label[data-selected="true"]');await expect(selectedLabel).toBeVisible();
  const labelSide=()=>selectedLabel.evaluate(el=>{
    const layer=el.parentElement!,labels=Array.from(layer.querySelectorAll('.scene-label')),index=labels.indexOf(el),dot=layer.querySelectorAll('circle')[index];
    const box=el.getBoundingClientRect(),canvas=document.querySelector('#viewport')!.getBoundingClientRect();
    return Math.sign(box.x-canvas.x+box.width/2-Number(dot.getAttribute('cx')));
  });
  const sides=[await labelSide()];
  await page.mouse.move(canvas.x+canvas.width*.8,canvas.y+canvas.height*.7);await page.mouse.down({button:'middle'});
  for(let i=1;i<=12;i++){
    await page.mouse.move(canvas.x+canvas.width*.8+i*.75,canvas.y+canvas.height*.7);
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));sides.push(await labelSide());
  }
  await page.mouse.up({button:'middle'});expect(new Set(sides).size).toBe(1);expect(await state(page)).toEqual(original);
  const panMetrics=()=>page.locator('.scene-label-layer').evaluate(layer=>{
    const labels=Array.from(layer.querySelectorAll<HTMLElement>('.scene-label')),dots=layer.querySelectorAll('circle');
    const selected=labels.findIndex(el=>el.dataset.selected==='true');
    return {x:Number(dots[selected].getAttribute('cx')),y:Number(dots[selected].getAttribute('cy'))};
  });
  const beforePan=await panMetrics(),panX=canvas.x+canvas.width*.8,panY=canvas.y+canvas.height*.7;
  await page.mouse.move(panX,panY);await page.mouse.down({button:'middle'});
  await page.mouse.move(panX+80,panY-50,{steps:8});await page.mouse.up({button:'middle'});
  await expect.poll(async()=> (await panMetrics()).x-beforePan.x).toBeGreaterThan(60);
  await expect.poll(async()=>{
    const a=await panMetrics();await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const b=await panMetrics();return Math.hypot(a.x-b.x,a.y-b.y);
  }).toBeLessThan(.05);
  const afterPan=await panMetrics();
  expect(afterPan.x-beforePan.x).toBeLessThan(95);expect(afterPan.y-beforePan.y).toBeLessThan(-35);expect(afterPan.y-beforePan.y).toBeGreaterThan(-65);
  await page.mouse.move(panX,panY);await page.mouse.down({button:'right'});
  await page.mouse.move(panX+80,panY-50,{steps:8});await page.mouse.up({button:'right'});
  const afterRight=await panMetrics();expect(Math.hypot(afterRight.x-afterPan.x,afterRight.y-afterPan.y)).toBeLessThan(1);
  expect(await state(page)).toEqual(original);await checkViewer(page);
  await expect(page.locator('.navigation-hint')).toContainText('中键拖动平移');
  expect((await diagnostics(page)).selected_device_id).toBe('hexapod');
  await openDevice(page,'theta');await joint(page,'xy.x',1);await expect(page.locator('#key-theta')).toHaveText('1 mm');
  await page.getByRole('button',{name:'样品近景'}).click();await page.setViewportSize({width:390,height:844});await page.evaluate(()=>window.scrollTo(0,0));await checkLabels(page);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:'artifacts/workbench-mobile.png'});
  await page.locator('[data-joint="xy.y"]').scrollIntoViewIfNeeded();await expect(page.locator('#viewport canvas')).toBeInViewport();
  await checkViewer(page);expect(errors).toEqual([]);
});

test('Appearance: column height is geometry-only, compact assembly and review views remain usable',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:1062,height:956});await page.goto('http://127.0.0.1:4173/?example=synthetic');
  const before=(await state(page)).snapshot;
  await page.locator('#camera-apparatus').click();await checkLabels(page);await checkViewer(page);
  await page.screenshot({path:'artifacts/appearance-apparatus.png',fullPage:true});
  await openInstallation(page,'rotary');
  const height=page.getByRole('spinbutton',{name:'大样品台 · φ · 柱体高度 / mm',exact:true});await expect(height).toHaveValue('180');
  await height.fill('250');await height.press('Tab');
  const after=(await state(page)).snapshot,visual=after.devices.devices.find((d:{id:string})=>d.id==='rotary').visual;
  expect(visual.size_mm).toEqual([190,250,190]);expect(visual.offset_mm).toEqual([0,-143,0]);expect(visual.color).toBe('#F8E68A');
  expect(after.assembly).toEqual(before.assembly);expect(after.experiment_state).toEqual(before.experiment_state);
  await expect(page.locator('#readout')).toContainText('样品中心：0, 200, 0');await checkViewer(page);
  await page.locator('#camera-apparatus').click();await page.screenshot({path:'artifacts/appearance-height-250.png',fullPage:true});
  const savedRevision=(await state(page)).revision;await height.fill('0');await height.press('Tab');
  expect((await state(page)).revision).toBe(savedRevision);await expect(height).toHaveAttribute('aria-invalid','true');
  await applyConfig(page,before);await openInstallation(page,'rotary');await expect(page.getByRole('spinbutton',{name:'大样品台 · φ · 柱体高度 / mm',exact:true})).toHaveValue('180');
  await page.locator('#camera-all').click();await checkLabels(page);await page.screenshot({path:'artifacts/appearance-overview.png',fullPage:true});
  await openDevice(page,'theta');await page.locator('#camera-sample').click();await checkLabels(page);
  await page.screenshot({path:'artifacts/appearance-sample.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.locator('#camera-apparatus').click();await page.evaluate(()=>window.scrollTo(0,0));
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await checkLabels(page);await checkViewer(page);
  await page.screenshot({path:'artifacts/appearance-mobile.png'});expect(errors).toEqual([]);
});

test('Lab rails: linked positions, independent stations, travel and reset',async({page})=>{
  test.setTimeout(90000);
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4173/');
  const read=async()=> (await state(page)).snapshot as SceneConfig;
  const support=async()=> (await read()).assembly.frames.find(f=>f.id==='D_support')!.mount.position_mm;
  const motor=(id:string)=>page.locator('[data-rail="'+id+'"]');
  const enter=async(id:string,n:number)=>{await motor(id).fill(String(n));await motor(id).press('Tab');};
  await page.locator('#camera-all').click();await checkViewer(page);
  await page.screenshot({path:'artifacts/lab-rails.png'});
  // Click the exposed carriage and camera pedestal in the fixed 1600 × 1000 panorama.
  const canvas=page.locator('#viewport canvas');
  await canvas.click({position:{x:371,y:451}});
  await expect(page.locator('#devices')).toHaveAttribute('data-selected-device','rotary');
  await canvas.click({position:{x:811,y:386}});
  await expect(page.locator('#devices')).toHaveAttribute('data-selected-device','detector_support');
  const card=page.locator('#motion-detector_support'),reset=card.locator('[data-action=reset-motion]');
  const z=(await support())[2];
  await expect(motor('panel_z')).toBeDisabled();
  await card.getByText('PDF 450',{exact:true}).click();expect((await support())[0]).toBe(200);
  await card.getByText('相机 -465',{exact:true}).click();expect((await support())[0]).toBe(1115);
  await page.locator('#camera-all').click();
  await page.screenshot({path:'artifacts/lab-rails-camera.png'});
  await reset.click();expect((await support())[2]).toBe(z);
  await card.getByRole('spinbutton',{name:'平板当前位置读数 / mm'}).fill('650');
  await card.getByText('关联',{exact:true}).click();
  await expect(motor('panel_z')).toBeEnabled();expect((await support())[2]).toBe(z);
  await enter('panel_z',1000);expect((await support())[2]).toBeCloseTo(z-350);
  await enter('panel_y',50);expect((await support())[1]).toBe(1430);
  await enter('bank_x',651);await expect(motor('bank_x')).toHaveAttribute('aria-invalid','true');
  expect((await support())[0]).toBe(0);
  await card.getByText('右 · 成像相机').click();await enter('camera_z',-1000);
  const saved=await read();await applyConfig(page,saved);expect(await read()).toEqual(saved);
  await openDevice(page,'detector_support');await reset.click();
  expect(await support()).toEqual([0,1380,z+650]);
  await card.getByText('解除关联').click();await expect(motor('panel_z')).toBeDisabled();
  await openDevice(page,'rotary');await page.locator('#camera-apparatus').click();
  await page.screenshot({path:'artifacts/lab-rails-stage.png'});
  await enter('sample_x',1199);
  const runner=page.locator('#motion-rotary .motion-runner');
  await runner.locator('select').selectOption('rail.sample_x');await runner.locator('input').fill('100');
  await runner.locator('button').click();await expect(motor('sample_x')).toHaveValue('1200');
  await expect(runner.locator('button')).toHaveText('开始');
  await page.locator('#motion-rotary [data-action=reset-motion]').click();await expect(motor('sample_x')).toHaveValue('1089');
  await joint(page,'rotary.phi',35);await openInstallation(page,'rotary');
  const installX=page.getByRole('spinbutton',{name:'大样品台 · φ · 安装 X / mm',exact:true});
  await installX.fill('-20');await installX.press('Tab');
  const moved=await read(),table=moved.assembly.frames.find(f=>f.id==='R')!;
  expect(moved.experiment_state.joints['rotary.phi']).toBe(35);
  expect(table.mount.position_mm[0]).toBe(-20);
  expect(table.motion).toMatchObject({kind:'revolute',center_mm:[-20,700,0]});
  await expect(motor('sample_x')).toHaveValue('1069');
  await page.locator('#motion-rotary [data-action=reset-motion]').click();
  await page.setViewportSize({width:390,height:844});await openDevice(page,'detector_support');
  await page.locator('#camera-all').click();await checkViewer(page);
  await page.screenshot({path:'artifacts/lab-rails-mobile.png',fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  expect(errors).toEqual([]);
});

test('Panel close-up isolates the downstream bank, including on mobile',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');
  const initial=await state(page),near=page.locator('#camera-panel');
  await near.click();await expect(near).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#isolation')).toHaveText('仅下游平台');
  await expect(page.locator('.beam-legend')).toBeHidden();
  expect(await state(page)).toEqual(initial);
  await openDevice(page,'detector_support');
  const card=page.locator('#motion-detector_support');
  await card.getByRole('button',{name:'放下保护'}).click();
  await page.setViewportSize({width:390,height:844});await near.click();
  await card.getByRole('button',{name:'升起工作'}).click();
  await expect(near).toHaveAttribute('aria-pressed','true');
  expect(await page.locator('.camera-actions').evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
  await checkViewer(page);await page.screenshot({path:'artifacts/panel-mobile.png'});
  await page.locator('#camera-all').click();await expect(page.locator('.beam-legend')).toBeVisible();
});

test('Panel shield: independent protection, preview pause, reset and snapshot restore',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4173/');await openDevice(page,'detector_support');
  const read=async()=> (await state(page)).snapshot as SceneConfig;
  const card=page.locator('#motion-detector_support');
  const lower=card.getByRole('button',{name:'放下保护'}),raise=card.getByRole('button',{name:'升起工作'});
  const preview=page.locator('#diffraction-panel');
  await expect(raise).toHaveAttribute('aria-pressed','true');
  await page.locator('#open-diffraction').click();
  await expect(preview).toHaveAttribute('data-illumination','lit',{timeout:20000});
  const before=await read();await lower.click();const closed=await read();
  expect(closed.assembly.lab_rails!.panel_shield).toBe('lowered');
  expect(closed.assembly.frames).toEqual(before.assembly.frames);
  expect(closed.experiment_state).toEqual(before.experiment_state);
  await expect(page.locator('#dp-status')).toContainText('预览暂停');
  await expect(preview).toHaveAttribute('data-spot-count','0');
  await expect(page.locator('#dp-grid')).toHaveText('保护位');
  await expect(page.locator('#dp-fit-gray')).toBeDisabled();
  await page.locator('#dp-close').click();await applyConfig(page,closed);await openDevice(page,'detector_support');
  await card.getByText('PDF 450',{exact:true}).click();await card.locator('[data-action=reset-motion]').click();
  await expect(lower).toHaveAttribute('aria-pressed','true');
  await page.locator('#open-diffraction').click();await expect(page.locator('#dp-status')).toContainText('预览暂停');
  await raise.click();await expect(preview).toHaveAttribute('data-illumination','lit',{timeout:20000});
  await expect(page.locator('#dp-status')).not.toContainText('预览暂停');
  await expect(page.locator('#dp-grid')).toHaveText(/^全板 \d+ × \d+/);
  await expect(page.locator('#dp-fit-gray')).toBeEnabled();
  await expect(page.locator('#dp-fit-gray')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Lab heights: independent Z stage in cm, stage elevation, fixed beam and snapshot restore',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:1062,height:956});await page.goto('http://127.0.0.1:4173/');
  await expect(page.locator('#readout')).toContainText('样品中心：0, 1380, 0');
  await expect(page.locator('#target-summary')).toContainText('相对光束高度 0 mm');
  await expect(page.locator('.scene-label-layer')).toBeVisible();
  await page.locator('#camera-illumination').click();
  await expect(page.locator('.scene-label-layer')).toBeHidden();
  await page.locator('#coordinate-diagnostics').check();
  await expect(page.locator('.scene-label-layer')).toBeVisible();
  await page.locator('#coordinate-diagnostics').uncheck();
  await page.locator('#camera-apparatus').click();
  await checkViewer(page);await checkLabels(page);
  const initial=(await state(page)).snapshot;
  expect(initial.devices.devices.find((d:{id:string})=>d.id==='rotary').visual.size_mm).toEqual([450,688,450]);
  const hex=initial.devices.devices.find((d:{id:string})=>d.id==='hexapod').visual;
  expect(hex.size_mm).toEqual([348,30,348]);expect(hex.upper_disc_size_mm).toEqual([260,18.2,260]);expect(hex.adapter_thickness_mm).toBe(15);
  await openDevice(page,'z_stage');const height=page.getByRole('spinbutton',{name:'升降台高度 / cm',exact:true});
  await expect(height).toHaveValue('20');await expect(height).toHaveAttribute('min','10');await expect(height).toHaveAttribute('max','20');
  await expect(page.locator('#motion-z_stage')).toContainText('可调高度10–20 cm');
  expect(await page.locator('#devices').textContent()).not.toContain('当前高度未测');
  await page.screenshot({path:'artifacts/lab-height-apparatus.png',fullPage:true});
  for(const cm of [10,20]){
    await height.fill(String(cm));await height.press('Tab');
    const current=(await state(page)).snapshot;expect(current.experiment_state.joints['z_stage.z']).toBe(cm*10);
    expect(current.assembly).toEqual(initial.assembly);await expect(page.locator('#readout')).toContainText('样品中心：0, '+(1180+cm*10)+', 0');await checkViewer(page);
  }
  const revision=(await state(page)).revision;await height.fill('21');await height.press('Tab');
  await expect(height).toHaveAttribute('aria-invalid','true');expect((await state(page)).revision).toBe(revision);
  await height.fill('15');await height.press('Tab');
  await openDevice(page,'rotary');const elevation=page.getByRole('spinbutton',{name:'大样品台 · φ · 台面升高 / cm',exact:true});
  await expect(elevation).toHaveValue('1.8');
  await elevation.fill('6');await elevation.press('Tab');
  await expect(page.locator('#target-summary')).toContainText('相对光束高度 -8 mm');await checkViewer(page);
  const raised=(await state(page)).snapshot,r=raised.assembly.frames.find((f:{id:string})=>f.id==='R');
  expect(r.mount.position_mm[1]).toBeCloseTo(760,8);expect(r.motion.center_mm[1]).toBeCloseTo(760,8);
  const column=raised.devices.devices.find((d:{id:string})=>d.id==='rotary').visual;
  expect(column.size_mm[1]).toBeCloseTo(730,8);expect(r.mount.position_mm[1]+column.offset_mm[1]-column.size_mm[1]/2).toBeCloseTo(0,8);
  expect(raised.assembly.beam).toEqual(initial.assembly.beam);expect(raised.assembly.frames.find((f:{id:string})=>f.id==='D')).toEqual(initial.assembly.frames.find((f:{id:string})=>f.id==='D'));
  const raisedRevision=(await state(page)).revision;await elevation.fill('11');await elevation.press('Tab');
  expect((await state(page)).revision).toBe(raisedRevision);await expect(elevation).toHaveAttribute('aria-invalid','true');
  await openInstallation(page,'rotary');const installY=page.getByRole('spinbutton',{name:'大样品台 · φ · 安装 Y / mm',exact:true});
  await installY.fill('750');await installY.press('Tab');await expect(elevation).toHaveValue('5');
  const viaInstall=(await state(page)).snapshot,installColumn=viaInstall.devices.devices.find((d:{id:string})=>d.id==='rotary').visual;
  expect(installColumn.size_mm[1]).toBeCloseTo(720,8);expect(750+installColumn.offset_mm[1]-installColumn.size_mm[1]/2).toBeCloseTo(0,8);
  await elevation.fill('10');await elevation.press('Tab');
  await joint(page,'rotary.phi',37);await expect(page.locator('#readout')).toContainText('样品中心：0, 1412, 0');await checkViewer(page);
  await applyConfig(page,initial);await openDevice(page,'z_stage');await expect(page.getByRole('spinbutton',{name:'升降台高度 / cm',exact:true})).toHaveValue('20');
  expect((await state(page)).snapshot).toEqual(initial);
  await page.locator('#camera-sample').click();await checkLabels(page);await page.screenshot({path:'artifacts/lab-height-sample.png',fullPage:true});
  await page.locator('#camera-all').click();await checkLabels(page);await page.screenshot({path:'artifacts/lab-height-overview.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.locator('#camera-apparatus').click();await page.evaluate(()=>window.scrollTo(0,0));await checkLabels(page);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await checkViewer(page);await page.screenshot({path:'artifacts/lab-height-mobile.png'});
  expect(errors).toEqual([]);
});

test('Readable diagnostics: isolated coordinate families and independent direction/orientation edits',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize({width:1062,height:956});await page.goto('http://127.0.0.1:4173/');
  await page.locator('#open-config').click();await expect(page.locator('#json-settings')).not.toHaveAttribute('open','');await expect(page.locator('#apply-file')).toBeDisabled();
  const initialImport=await state(page),fileConfig=structuredClone(initialImport.snapshot);fileConfig.experiment_state.joints['z_stage.z']=160;
  await page.locator('#file').setInputFiles({name:'readable.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fileConfig))});
  expect(await state(page)).toEqual(initialImport);
  await page.locator('#json-settings > summary').click();await page.locator('#show-current').click();
  const edited=structuredClone(initialImport.snapshot);edited.experiment_state.joints['z_stage.z']=170;await page.locator('#config').fill(JSON.stringify(edited));await page.locator('#json-settings > summary').click();
  await page.locator('#apply-file').click();expect((await state(page)).snapshot.experiment_state.joints['z_stage.z']).toBe(160);
  const beforeInvalidFile=await state(page);await page.locator('#file').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{bad')});await page.locator('#apply-file').click();
  expect(await state(page)).toEqual(beforeInvalidFile);await expect(page.locator('#status')).toContainText('不是有效的 JSON');
  await page.locator('#file').setInputFiles([]);await expect(page.locator('#apply-file')).toBeDisabled();
  await closeTools(page);await openDevice(page,'sample');
  await expect(page.locator('#orientation-sample')).not.toHaveAttribute('open','');
  await expect(page.getByRole('spinbutton',{name:'q_x',exact:true})).not.toBeVisible();
  await expect(page.locator('#motion-sample')).toBeHidden();
  const type=page.locator('#direction-type');await type.selectOption('reciprocal');
  const index=(name:string)=>page.getByRole('spinbutton',{name:'观察方向指标 '+name,exact:true});
  await expect(index('h')).toBeVisible();await expect(index('k')).toBeVisible();await expect(index('l')).toBeVisible();
  await index('h').fill('1');await index('k').fill('1');await index('l').fill('0');
  await page.locator('#orientation-sample > summary').click();await page.getByRole('spinbutton',{name:'q_w',exact:true}).fill('0');await page.locator('#orientation-sample > summary').click();
  await page.locator('#apply-direction').click();
  const afterDirection=await state(page);expect(afterDirection.snapshot.experiment_state.samples.sample).toEqual({orientation_quaternion_xyzw:[0,0,0,1],target_indices:[1,1,0],direction_type:'reciprocal'});
  await page.locator('#orientation-sample > summary').click();await page.locator('#apply-crystal').click();
  expect(await state(page)).toEqual(afterDirection);await expect(page.locator('#status')).toContainText('平方和');
  await page.getByRole('spinbutton',{name:'q_w',exact:true}).fill('1');
  await index('h').fill('0');await index('k').fill('0');
  await page.locator('#apply-crystal').click();expect((await state(page)).snapshot.experiment_state.samples.sample.target_indices).toEqual([1,1,0]);
  const beforeInvalid=await state(page);await page.locator('#apply-direction').click();expect(await state(page)).toEqual(beforeInvalid);await expect(page.locator('#status')).toContainText('不能同时为 0');
  await index('h').fill('1');await index('k').fill('1');await page.locator('#apply-direction').click();
  await page.locator('#orientation-sample > summary').click();await page.screenshot({path:'artifacts/readable-sample-controls.png',fullPage:true});

  const noncubic=(await state(page)).snapshot;noncubic.devices.devices.find((d:{id:string})=>d.id==='sample').crystal.cell={a:3,b:4,c:5,alpha_deg:70,beta_deg:80,gamma_deg:75};
  noncubic.experiment_state.joints['hexapod.u']=18;noncubic.experiment_state.joints['hexapod.v']=-12;
  await applyConfig(page,noncubic);await page.locator('#camera-sample').click();
  const beforeView=await state(page);await page.locator('#coordinate-diagnostics').check();
  const preset=page.locator('#diagnostic-preset');await expect(preset).toHaveValue('crystal');
  await expect(page.locator('.scene-label-entry[data-role=crystal]')).toHaveCount(3);await expect(page.locator('.scene-label-entry[data-role=lattice]')).toHaveCount(0);await expect(page.locator('.scene-label-entry[data-role=axis]')).toHaveCount(0);
  await expect(page.locator('#diagnostic-explanation')).toContainText('长度仅供示意');await checkLabels(page);
  await page.screenshot({path:'artifacts/readable-crystal-closeup.png',fullPage:true});
  await preset.selectOption('lattice');await expect(page.locator('.scene-label-entry[data-role=crystal]')).toHaveCount(0);await expect(page.locator('.scene-label-entry[data-role=lattice]')).toHaveCount(3);await checkLabels(page);
  await page.screenshot({path:'artifacts/readable-lattice-closeup.png',fullPage:true});
  await preset.selectOption('devices');await expect(page.locator('.scene-label-entry[data-role=crystal],.scene-label-entry[data-role=lattice]')).toHaveCount(0);
  await preset.selectOption('all');await expect(page.locator('.scene-label-entry[data-role=crystal]')).toHaveCount(3);await expect(page.locator('.scene-label-entry[data-role=lattice]')).toHaveCount(3);
  const tips=await page.locator('.scene-label').evaluateAll(els=>els.map(el=>({world:JSON.parse((el as HTMLElement).dataset.world!),members:JSON.parse((el as HTMLElement).dataset.members!)})));
  const tip=(text:string)=>tips.find(e=>e.members.some((m:{text:string})=>m.text===text))!.world;
  expect(Math.hypot(...tip('晶体 Y').map((v:number,i:number)=>v-tip('晶向 [010]')[i]))).toBeGreaterThan(10);
  expect(await state(page)).toEqual(beforeView);await checkViewer(page);
  const hidden=(await state(page)).snapshot;hidden.experiment_state.display.crystal=false;await applyConfig(page,hidden);await preset.selectOption('crystal');
  await expect(page.locator('#diagnostic-explanation')).toContainText('已在配置中关闭');await expect(page.locator('.scene-label-entry[data-role=crystal]')).toHaveCount(0);
  await applyConfig(page,noncubic);await openDevice(page,'sample');
  await page.setViewportSize({width:390,height:844});await page.locator('#camera-sample').click();await page.evaluate(()=>window.scrollTo(0,0));await checkLabels(page);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:'artifacts/readable-mobile.png'});
  await checkViewer(page);expect(errors).toEqual([]);
});

test('Continuous motion: signed speed, pause lifecycle, configured endpoints and compact controls',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install({time:new Date('2026-11-11T00:00:00Z')});
  await page.clock.pauseAt(new Date('2026-11-11T00:00:01Z'));await page.goto('http://127.0.0.1:4173/');
  const bar=()=>page.locator('.device-card:not([hidden]) .motion-runner');
  const axis=()=>bar().getByRole('combobox',{name:'连续运动轴',exact:true});
  const speed=()=>bar().getByRole('textbox',{name:'连续运动速度',exact:true});
  const toggle=()=>bar().locator('[data-action=motion-toggle]');
  const note=()=>page.locator('.device-card:not([hidden]) .motion-runner-status');
  const value=async(id:string)=>(await state(page)).snapshot.experiment_state.joints[id];
  await openDevice(page,'hexapod');await expect(axis().locator('option')).toHaveText(['X','Y','Z','U','V','W']);
  await expect(page.locator('[data-joint="hexapod.u"]')).toHaveAttribute('aria-label','hexapod.u / °');
  await expect(page.locator('#readout')).toContainText('角度 °');
  await speed().fill('+1');await toggle().click();await page.clock.runFor(1000);
  expect(await value('hexapod.x')).toBeCloseTo(1,1);await checkViewer(page);
  await toggle().click();const paused=await state(page);await page.clock.runFor(2000);expect(await state(page)).toEqual(paused);
  await speed().fill('-2');await toggle().click();await page.clock.runFor(500);await toggle().click();
  expect(await value('hexapod.x')).toBeCloseTo(0,1);
  await axis().selectOption('hexapod.u');await expect(bar().locator('.motion-speed span')).toHaveText('°/s');
  await speed().fill('+2');await toggle().click();await page.clock.runFor(500);
  expect(await value('hexapod.u')).toBeCloseTo(1,1);await axis().selectOption('hexapod.y');
  await expect(toggle()).toHaveText('开始');const switched=await state(page);await page.clock.runFor(500);expect(await state(page)).toEqual(switched);
  await speed().fill('1');await toggle().click();
  const manual=page.locator('[data-joint="hexapod.x"]');await manual.fill('3');await expect(toggle()).toHaveText('开始');
  await page.clock.runFor(250);await expect(manual).toHaveValue('3');await manual.press('Tab');expect(await value('hexapod.x')).toBe(3);
  await toggle().click();await openDevice(page,'z_stage');await expect(toggle()).toHaveText('开始');
  const selected=await state(page);await page.clock.runFor(500);expect(await state(page)).toEqual(selected);
  await expect(bar().locator('.motion-speed span')).toHaveText('mm/s');
  const zMiddle=page.locator('[data-joint="z_stage.z"]');await zMiddle.fill('15');await zMiddle.press('Tab');
  await speed().fill('20');await toggle().click();await page.clock.runFor(500);await toggle().click();
  expect(await value('z_stage.z')).toBeCloseTo(160,0);
  expect(Number(await page.locator('[data-joint="z_stage.z"]').inputValue())).toBeCloseTo(16,1);
  await speed().fill('1000');await toggle().click();await page.clock.runFor(200);
  expect(await value('z_stage.z')).toBe(200);await expect(toggle()).toHaveText('开始');await expect(note()).toContainText('端点');
  await speed().fill('-1000');await toggle().click();await page.clock.runFor(200);expect(await value('z_stage.z')).toBe(100);
  await openDevice(page,'rotary');await axis().selectOption('rotary.elevation');await speed().fill('1000');await toggle().click();await page.clock.runFor(200);
  const raised=(await state(page)).snapshot;
  expect(raised.assembly.frames.find((f:{id:string})=>f.id==='R').mount.position_mm[1]).toBe(800);
  expect(raised.devices.devices.find((d:{id:string})=>d.id==='rotary').visual.size_mm[1]).toBe(770);
  expect(raised.assembly.beam.point_mm).toEqual([0,1380,0]);await expect(note()).toContainText('端点');
  await openDevice(page,'hexapod');await speed().fill('0');await toggle().click();await expect(toggle()).toHaveText('开始');await expect(note()).toContainText('非零');
  await speed().fill('1');await toggle().click();
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
  await expect(toggle()).toHaveText('开始');await expect(note()).toContainText('离开');
  const cached=await state(page);await page.clock.runFor(1500);expect(await state(page)).toEqual(cached);
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
  await toggle().click();
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));
    delete (document as unknown as {hidden?:boolean}).hidden;
  });
  await expect(toggle()).toHaveText('开始');await expect(note()).toContainText('后台');
  const hiddenPause=await state(page);await page.clock.runFor(1500);expect(await state(page)).toEqual(hiddenPause);
  await toggle().click();await page.locator('#motion-hexapod > summary').click();await page.clock.runFor(100);
  await page.locator('#motion-hexapod > summary').click();await expect(toggle()).toHaveText('开始');
  await toggle().click();await page.locator('#open-config').click();await expect(toggle()).toHaveText('开始');
  await page.locator('#reset').click();await closeTools(page);const restored=await state(page);await page.clock.runFor(1500);expect(await state(page)).toEqual(restored);
  await openDevice(page,'hexapod');await page.screenshot({path:'artifacts/motion-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.clock.runFor(100);
  await page.evaluate(()=>{
    const bar=document.querySelector('.device-card:not([hidden]) .motion-runner')!,view=document.querySelector('.viewport-wrap')!;
    window.scrollBy(0,bar.getBoundingClientRect().top-view.getBoundingClientRect().height-12);
  });await page.clock.runFor(100);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const fields=await bar().locator('select,.motion-speed,button').evaluateAll(els=>els.map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top};}));
  expect(Math.max(...fields.map(f=>f.top))-Math.min(...fields.map(f=>f.top))).toBeLessThan(2);
  expect(fields.every(f=>f.left>=0&&f.right<=390)).toBe(true);
  const barBox=(await bar().boundingBox())!,viewBox=(await page.locator('.viewport-wrap').boundingBox())!;
  expect(barBox.y).toBeGreaterThanOrEqual(viewBox.y+viewBox.height);
  await page.screenshot({path:'artifacts/motion-mobile.png'});await checkViewer(page);expect(errors).toEqual([]);
});

test('Moving labels: retain placement during continuous translation and middle-button panning',async({page})=>{
  await page.clock.install({time:new Date('2026-11-11T00:00:00Z')});await page.clock.pauseAt(new Date('2026-11-11T00:00:01Z'));
  await page.setViewportSize({width:1062,height:956});await page.goto('http://127.0.0.1:4173/');await openDevice(page,'hexapod');
  const bar=page.locator('#device-hexapod .motion-runner');
  await bar.getByRole('combobox').selectOption('hexapod.x');await bar.getByRole('textbox').fill('+1');
  await bar.locator('button').click();await page.clock.runFor(160); // Allow the true zero-position coincidence to split once.
  const placement=()=>page.locator('.scene-label-layer').evaluate(layer=>{
    const labels=Array.from(layer.querySelectorAll<HTMLElement>('.scene-label')),dots=layer.querySelectorAll('circle');
    return [labels.findIndex(el=>el.dataset.selected==='true'),labels.findIndex(el=>JSON.parse(el.dataset.members!).some((e:{role:string})=>e.role==='target'))].map(i=>{
      const el=labels[i],box=el.getBoundingClientRect(),viewport=document.querySelector('#viewport')!.getBoundingClientRect();
      return {x:box.x-viewport.x-Number(dots[i].getAttribute('cx')),y:box.y-viewport.y-Number(dots[i].getAttribute('cy')),hidden:el.hidden};
    });
  });
  const before=await state(page),samples=[await placement()];
  for(let i=0;i<16;i++){await page.clock.runFor(80);samples.push(await placement());}
  const canvas=(await page.locator('#viewport canvas').boundingBox())!;
  await page.mouse.move(canvas.x+canvas.width*.8,canvas.y+canvas.height*.7);await page.mouse.down({button:'middle'});
  for(let i=1;i<=12;i++){
    await page.mouse.move(canvas.x+canvas.width*.8+i*.75,canvas.y+canvas.height*.7);await page.clock.runFor(32);samples.push(await placement());
  }
  await page.mouse.up({button:'middle'});await bar.locator('button').click();
  for(const sample of samples)sample.forEach((offset,i)=>{
    expect(offset.hidden).toBe(false);expect(Math.abs(offset.x-samples[0][i].x)).toBeLessThan(1);expect(Math.abs(offset.y-samples[0][i].y)).toBeLessThan(1);
  });
  expect((await state(page)).snapshot.experiment_state.joints['hexapod.x']).toBeGreaterThan(before.snapshot.experiment_state.joints['hexapod.x']);
  expect((await diagnostics(page)).selected_device_id).toBe('hexapod');await checkViewer(page);
  await page.screenshot({path:'artifacts/moving-labels-stable.png'});
});

test('Device reset: atomically zero current motors, pause motion and respect height bounds',async({page})=>{
  await page.clock.install({time:new Date('2026-11-11T00:00:00Z')});await page.clock.pauseAt(new Date('2026-11-11T00:00:01Z'));
  await page.goto('http://127.0.0.1:4173/');const config=(await state(page)).snapshot;
  const hex=['x','y','z','u','v','w'].map(key=>'hexapod.'+key);
  hex.forEach((id,i)=>config.experiment_state.joints[id]=i+1);
  config.experiment_state.joints['rotary.phi']=12;config.experiment_state.joints['theta.angle']=17;
  config.experiment_state.joints['xy.x']=2;config.experiment_state.joints['xy.y']=-3;
  await applyConfig(page,config);await openDevice(page,'hexapod');
  const reset=()=>page.locator('.device-card:not([hidden]) [data-action=reset-motion]');
  const bar=page.locator('#device-hexapod .motion-runner');await bar.locator('button').click();await page.clock.runFor(100);
  const before=await state(page);await reset().click();const after=await state(page);
  const expected=structuredClone(before.snapshot);hex.forEach(id=>expected.experiment_state.joints[id]=0);
  expect(after.snapshot).toEqual(expected);expect(after.revision).toBe(before.revision+1);
  await expect(bar.locator('button')).toHaveText('开始');await expect(page.locator('#motion-hexapod')).toHaveAttribute('open','');
  await page.clock.runFor(1000);expect(await state(page)).toEqual(after);await checkViewer(page);
  await page.screenshot({path:'artifacts/motion-reset-desktop.png'});
  await openDevice(page,'theta');await reset().click();const centered=(await state(page)).snapshot;
  for(const id of ['theta.angle','xy.x','xy.y'])expect(centered.experiment_state.joints[id]).toBe(0);
  expect(centered.experiment_state.joints['rotary.phi']).toBe(12);expect(centered.experiment_state.joints['z_stage.z']).toBe(200);
  await openDevice(page,'z_stage');await expect(reset()).toHaveText('复位');await reset().click();
  expect((await state(page)).snapshot.experiment_state.joints['z_stage.z']).toBe(100);
  await expect(page.locator('[data-joint="z_stage.z"]')).toHaveValue('10');await expect(page.locator('#device-z_stage .motion-runner-status')).toContainText('10 cm');
  await openDevice(page,'rotary');const rise=page.locator('#device-rotary input[aria-label$="台面升高 / cm"]');await rise.fill('2');await rise.press('Tab');
  await reset().click();const lowered=(await state(page)).snapshot;
  expect(lowered.experiment_state.joints['rotary.phi']).toBe(0);expect(lowered.experiment_state.joints['z_stage.z']).toBe(100);
  expect(lowered.assembly.frames.find((f:{id:string})=>f.id==='R').mount.position_mm[1]).toBe(700);
  expect(lowered.devices.devices.find((d:{id:string})=>d.id==='rotary').visual.size_mm[1]).toBe(670);
  expect(lowered.assembly.beam).toEqual(config.assembly.beam);await checkViewer(page);
  await openDevice(page,'hexapod');await page.setViewportSize({width:390,height:844});await page.clock.runFor(100);
  await page.evaluate(()=>{
    const heading=document.querySelector('#motion-hexapod > summary')!,view=document.querySelector('.viewport-wrap')!;
    window.scrollBy(0,heading.getBoundingClientRect().top-view.getBoundingClientRect().height-12);
  });await page.clock.runFor(100);
  const button=(await reset().boundingBox())!,heading=(await page.locator('#motion-hexapod > summary').boundingBox())!;
  expect(button.x+button.width).toBeLessThanOrEqual(390);expect(button.y).toBeGreaterThanOrEqual(heading.y);
  await expect(reset()).toBeVisible();await page.screenshot({path:'artifacts/motion-reset-mobile.png'});
  await openDevice(page,'sample');expect(await reset().count()).toBe(0);
});
