import { test,expect,type Page } from '@playwright/test';
import type { SceneConfig } from '../../src/core/types';

// Inspect the actual Worker transfer in the test only. Production DOM stores metrics, never the raster.
async function capture(page:Page){
  await page.addInitScript(()=>{
    window.Worker=new Proxy(window.Worker,{construct(Target,args){
      const worker=Reflect.construct(Target,args);
      worker.addEventListener('message',(event:MessageEvent)=>{
        if(event.data.region)(window as any).__region=event.data.region;
      });
      return worker;
    }});
  });
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
}
const transfer=(page:Page)=>page.evaluate(()=>{
  const r=(window as any).__region;
  return {...r,pixels:Array.from(r.pixels) as number[],mask:r.mask&&Array.from(r.mask) as number[]};
});

async function dragLock(page:Page,dx:number,dy:number){
  const plot=page.locator('#dp-plot');
  await plot.scrollIntoViewIfNeeded();
  const b=await plot.boundingBox();if(!b)throw Error('Missing detector plot');
  const x=Math.round(b.x+b.width*.4),y=Math.round(b.y+b.height*.4);
  const u=Number(await page.locator('[data-axis="u"]').first().textContent());
  const v=Number(await page.locator('[data-axis="v"]').first().textContent());
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(x+dx,y+dy,{steps:5});
  const u0=u-Math.round(dx*256/(b.width*438/500)),v0=v-Math.round(dy*256/(b.height*438/500));
  await expect(page.locator('[data-axis="u"]').first()).toHaveText(String(u0));
  await expect(page.locator('[data-axis="v"]').first()).toHaveText(String(v0));
  return {u0,v0,width:256,height:256};
}

test('drag a locked image in either view, commit once on release and roll back a cancelled gesture',async({page})=>{
  await capture(page);
  const panel=page.locator('#diffraction-panel'),region=page.locator('#dp-region'),spots=page.locator('#dp-spots');
  const result=()=>region.evaluate(el=>JSON.parse(el.dataset.result!));
  await spots.selectOption('2,0,0');await page.locator('#dp-lock').click();
  await expect(region).toHaveAttribute('data-state','resolved');
  await spots.selectOption('-2,0,0');
  for(const expanded of [false,true]){
    if(expanded){
      await page.locator('#dp-expand').click();
      await expect(panel).toHaveAttribute('data-preview-grid','[1072,1072]');
    }
    const boardRequests=await panel.getAttribute('data-requests');
    const count=Number(await region.getAttribute('data-requests'));
    const target=await dragLock(page,expanded?-43:36,expanded?25:-29);
    await expect(region).toContainText('松手');
    await expect(page.locator('.dp-region-image')).toHaveCount(0);
    await expect(page.locator('#dp-retry')).toBeDisabled();
    expect(await region.getAttribute('data-result')).toBeNull();
    await page.waitForTimeout(200);
    expect(await region.getAttribute('data-requests')).toBe(String(count));
    await page.mouse.up();
    await expect(region).toHaveAttribute('data-state','resolved');
    expect(await result()).toMatchObject({rectangle:target,stride:1});
    await expect(page.locator('#dp-auto')).toHaveAttribute('aria-pressed','true');
    expect((await transfer(page)).rectangle).toEqual(target);
    await expect(page.locator('#dp-lock')).toHaveAttribute('aria-pressed','true');
    await expect(spots).toHaveValue('-2,0,0');
    expect(await region.getAttribute('data-requests')).toBe(String(count+1));
    expect(await panel.getAttribute('data-requests')).toBe(boardRequests);
  }
  const before=await result();
  await page.locator('.diffraction-hit[data-hkl="2,0,0"]').click();
  await expect(spots).toHaveValue('2,0,0');
  await page.mouse.wheel(0,-200);
  await dragLock(page,32,21);
  await page.keyboard.press('Escape');await page.mouse.up();
  await expect(page.locator('#dp-large')).toBeHidden();
  await expect(region).toHaveAttribute('data-state','resolved');
  expect((await result()).rectangle).toEqual(before.rectangle);
});

test('motor sampling pauses during a locked drag and only the final pose and released pixels are integrated',async({page})=>{
  await capture(page);
  const panel=page.locator('#diffraction-panel'),region=page.locator('#dp-region');
  await page.locator('#dp-spots').selectOption('2,0,0');await page.locator('#dp-lock').click();
  await expect(region).toHaveAttribute('data-state','resolved');
  await page.locator('#expand-devices').click();await page.locator('.device-tree-row[data-device="rotary"]').click();
  const motor=page.locator('#device-rotary .motion-runner'),toggle=motor.locator('button');
  await motor.getByRole('combobox').selectOption('rotary.phi');await motor.getByRole('textbox').fill('+1');
  const revision=()=>page.locator('#readout').evaluate(el=>JSON.parse(el.dataset.state!).revision);
  // Hold one motion job until the next pose is queued. Count actual dispatches,
  // since the panel counts requests even if the worker is busy.
  await page.evaluate(()=>{
    const post=Worker.prototype.postMessage,w=window as any;
    w.motionPosts=0;
    Worker.prototype.postMessage=function(data:any,...args:any[]){
      const send=()=>Reflect.apply(post,this,[data,...args]);
      if(data?.detail==='motion'&&++w.motionPosts===1){
        w.releaseSample=()=>new Promise<void>(resolve=>{
          this.addEventListener('message',()=>resolve(),{once:true});send();
        });
      }else send();
    };
  });
  for(const stopFirst of [false,true]){
    const count=Number(await region.getAttribute('data-requests'));
    const previous=Number(await panel.getAttribute('data-requests'));
    await toggle.click();
    if(!stopFirst)await expect.poll(async()=>Number(await panel.getAttribute('data-requests'))).toBeGreaterThan(previous+1);
    else await expect(page.locator('#dp-grid')).toContainText('运动采样');
    const target=await dragLock(page,28,-19);
    const frame=await panel.getAttribute('data-revision'),requests=await panel.getAttribute('data-requests'),pose=await revision();
    if(!stopFirst){
      await page.evaluate(()=>(window as any).releaseSample());
      expect(await page.evaluate(()=>(window as any).motionPosts)).toBe(1);
    }
    await expect.poll(revision).toBeGreaterThan(pose);
    await page.waitForTimeout(300);
    expect(await panel.getAttribute('data-requests')).toBe(requests);
    expect(await panel.getAttribute('data-revision')).toBe(frame);
    if(stopFirst){
      await toggle.evaluate(button=>(button as HTMLButtonElement).click());
      expect(await region.getAttribute('data-requests')).toBe(String(count));
      expect(await panel.getAttribute('data-requests')).toBe(requests);
      await page.mouse.up();
    }else{
      await page.mouse.up();
      await expect.poll(async()=>Number(await panel.getAttribute('data-revision'))).toBeGreaterThan(Number(frame));
      expect(await region.getAttribute('data-requests')).toBe(String(count));
      await toggle.click();
    }
    await expect(region).toHaveAttribute('data-state','resolved');
    expect(await region.getAttribute('data-requests')).toBe(String(count+1));
    expect((await transfer(page)).rectangle).toEqual(target);
    await expect(panel).toHaveAttribute('data-revision',String(await revision()));
  }
});

test('one locked raw region survives sampling, HKL changes, motion and failed board integration',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await capture(page);
  const panel=page.locator('#diffraction-panel'),region=page.locator('#dp-region'),lock=page.locator('#dp-lock');
  const get=()=>region.evaluate(el=>JSON.parse(el.dataset.result!));
  const ready=async()=>{await expect(region).toHaveAttribute('data-state','resolved',{timeout:15000});return get();};
  const set=async(id:string,value:string)=>{const el=page.locator('#dp-'+id);await el.fill(value);await el.press('Tab');};
  await page.locator('#dp-intensity').selectOption('gaussian_3d');
  await page.locator('#dp-spots').selectOption('2,0,0');await lock.click();
  const first=await ready(),raw=await transfer(page);
  expect(first.rectangle).toEqual({u0:2819,v0:1955,width:256,height:256});expect(first.stride).toBe(1);
  expect(first.sum).toBeGreaterThan(0);expect(raw.pixels.length).toBe(65536);
  expect(raw.pixels.reduce((a:number,b:number)=>a+b,0)).toBeCloseTo(first.sum,8);
  expect(first.gray).toBeCloseTo(autoRange(raw.pixels).upper,11);
  const count=await region.getAttribute('data-requests');
  await page.locator('#dp-spots').selectOption('-2,0,0');
  await page.locator('#dp-lock-fit').click();const gray=(await get()).gray;
  expect(gray).toBe(Math.max(...raw.pixels));
  await set('display-threshold','2');
  expect((await get()).threshold).toBe(2/64);
  const brightest=()=>page.locator('.dp-region-image').evaluate(async el=>{
    const img=new Image();img.src=el.getAttribute('href')!;await img.decode();
    const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
    const ctx=c.getContext('2d')!;ctx.drawImage(img,0,0);
    return ctx.getImageData(0,0,c.width,c.height).data.reduce((m,v,i)=>i%4===0?Math.max(v,m):m,0);
  });
  expect(await brightest()).toBe(0);
  await set('display-threshold','0');expect(await brightest()).toBe(255);
  expect(await region.getAttribute('data-requests')).toBe(count);
  await page.locator('#dp-retry').click();expect((await ready()).rectangle).toEqual(first.rectangle);
  expect(Number(await region.getAttribute('data-requests'))).toBe(Number(count)+1);
  await page.locator('#dp-sampling').selectOption('raw');await expect(panel).toHaveAttribute('data-integration','unresolved');
  expect((await ready()).sum).toBe(first.sum);expect(Number(await region.getAttribute('data-requests'))).toBe(Number(count)+1);
  await set('sigma','.01');expect((await ready()).sum).toBeGreaterThan(0);
  await expect(panel).toHaveAttribute('data-integration','unresolved');
  await page.locator('#dp-sampling').selectOption('adaptive');await expect(panel).toHaveAttribute('data-integration','resolved');
  await set('sigma','.05');
  await expect(region).toHaveAttribute('data-state','unresolved');
  expect((await get()).sum).toBeNull();expect((await get()).evaluations).toBeLessThanOrEqual(2000000);
  await expect(page.locator('#dp-lock-fit')).toBeDisabled();await expect(page.locator('.dp-region-image')).toHaveCount(0);
  await set('sigma','.02');expect((await ready()).gray).toBe(gray);
  await page.locator('#dp-intensity').selectOption('uniform_sphere_3d');
  expect((await ready()).rectangle).toEqual(first.rectangle);
  await page.locator('#dp-expand').click();await expect(page.locator('#dp-large')).toBeVisible();
  await expect(page.locator('#dp-lock')).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('Escape');
  await page.locator('#expand-devices').click();await page.locator('.device-tree-row[data-device="rotary"]').click();
  const motor=page.locator('#device-rotary .motion-runner');
  await motor.getByRole('combobox').selectOption('rotary.phi');await motor.getByRole('textbox').fill('+1');await motor.locator('button').click();
  await expect(region).toHaveAttribute('data-state','moving');
  await expect(page.locator('.dp-region-image')).toHaveCount(0);expect(await region.getAttribute('data-result')).toBeNull();
  await expect(page.locator('#dp-lock-fit')).toBeDisabled();
  await expect.poll(()=>page.locator('#readout').evaluate(el=>JSON.parse(el.dataset.state!).snapshot.experiment_state.joints['rotary.phi'])).toBeGreaterThan(1);
  await motor.locator('button').click();expect((await ready()).rectangle).toEqual(first.rectangle);
  await page.locator('#dp-intensity').selectOption('gaussian_3d');
  const after=await ready();expect(after.gray).toBe(gray);expect(after.sum).not.toBe(first.sum);
  await page.locator('#dp-plot').scrollIntoViewIfNeeded();
  await page.screenshot({path:'artifacts/gaussian-preview/locked-desktop.png'});
  await page.setViewportSize({width:390,height:844});await page.locator('#dp-expand').click();await ready();
  await expect(panel).toHaveAttribute('data-preview-grid','[1072,1072]');
  await page.screenshot({path:'artifacts/gaussian-preview/locked-mobile.png'});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.keyboard.press('Escape');await lock.click();
  await page.locator('#dp-plot').scrollIntoViewIfNeeded();
  const board=page.locator('#dp-plot'),b=await board.boundingBox();if(!b)throw Error('Missing plot');
  await page.mouse.dblclick(b.x+b.width*44/500,b.y+b.height*20/500);
  const edge=await ready();expect(edge.masked).toBe(true);expect(edge.sum).toBe(0);
  expect((await transfer(page)).mask.includes(0)).toBe(true);await expect(page.locator('#dp-lock-fit')).toBeDisabled();
  await page.locator('#dp-reset').click();await expect(lock).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('.dp-region-image')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a late zoom tile cannot overwrite a newer lock, and a worker error is recoverable',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(data:any,...args:any[]){
      const send=()=>Reflect.apply(post,this,[data,...args]);
      if(data?.region&&(window as any).__fail){
        (window as any).__fail=false;this.dispatchEvent(new ErrorEvent('error'));return;
      }
      if(data?.region?.stride===2)setTimeout(send,400);else send();
    };
  });
  await capture(page);await page.locator('#dp-intensity').selectOption('uniform_sphere_3d');
  await page.locator('#dp-expand').click();
  const region=page.locator('#dp-region');
  for(let i=0;i<4;i++)await page.locator('#dp-zoom').click();
  await expect(region).toHaveAttribute('data-requests','1');
  await page.locator('#dp-lock').click();await expect(region).toHaveAttribute('data-state','resolved');
  expect(await region.evaluate(el=>JSON.parse(el.dataset.result!).stride)).toBe(1);
  await page.evaluate(()=>{(window as any).__fail=true;});
  await page.locator('#dp-retry').click();await expect(region).toHaveAttribute('data-state','unresolved');
  await expect(page.locator('.dp-region-image')).toHaveCount(0);
  const gray=page.locator('#dp-lock-gray');await gray.fill('0.21');await gray.press('Tab');
  expect(errors).toEqual([]);
  await page.locator('#dp-retry').click();await expect(region).toHaveAttribute('data-state','resolved');
  expect(await region.evaluate(el=>JSON.parse(el.dataset.result!).gray)).toBe(.21);
  await page.keyboard.press('Escape');await page.locator('#dp-close').click();
  expect(await region.getAttribute('data-result')).toBeNull();
});

test('Locked detector region includes distinct overlapping reflections rather than selected HKL alone',async({page})=>{
  await capture(page);await page.locator('#dp-reference').evaluate(el=>(el as HTMLDetailsElement).open=true);await page.locator('#dp-demo').click();
  const c:SceneConfig=await page.locator('#readout').evaluate(el=>JSON.parse((el as HTMLElement).dataset.state!).snapshot),p=c.diffraction!,sample=c.devices.devices.find(d=>d.id===p.sample_id)!;
  sample.crystal!.cell.a=sample.crystal!.cell.b=sample.crystal!.cell.c=1000;p.reflection_model='primitive';p.hkl_limit=1;p.intensity_model={kind:'gaussian_3d',sigma_g_invA:.0004};
  await page.locator('#open-config').click();await page.locator('#json-settings > summary').click();await page.locator('#config').fill(JSON.stringify(c));await page.locator('#restore').click();await page.locator('#close-drawer').click();
  await page.locator('#dp-spots').selectOption('1,0,0');await page.locator('#dp-lock').click();
  const local=page.locator('#dp-region');await expect(local).toHaveAttribute('data-state','resolved',{timeout:20000});
  const r=await transfer(page);
  const reference=await page.evaluate(async({snapshot,rectangle})=>{
    const scenePath='/src/core/scene.ts',modelPath='/src/diffraction/model.ts',localPath='/src/diffraction/local.ts';
    const {load_scene}=await import(scenePath),{DiffractionModel}=await import(modelPath),{rawWindow}=await import(localPath);
    const model=new DiffractionModel(),scene=load_scene(snapshot),all=model.compute(scene,snapshot.diffraction,{rawROI:rectangle}),selected=model.compute(scene,snapshot.diffraction,{rawROI:rectangle,hkls:[[1,0,0]]});
    return {status:all.integration_status,expected:Array.from(rawWindow(all.images.map((i:any)=>i.tile),all.panel.pixels,rectangle).data),single:Array.from(rawWindow(selected.images.map((i:any)=>i.tile),selected.panel.pixels,rectangle).data)};
  },{snapshot:c,rectangle:r.rectangle});
  expect(reference.status).toBe('resolved');
  expect(r.reflections.length).toBeGreaterThan(1);expect(r.reflections.every((i:{tail_bound:number;estimated_quadrature_error:number})=>Number.isFinite(i.tail_bound)&&Number.isFinite(i.estimated_quadrature_error))).toBe(true);
  expect(r.pixels.some((v:number,i:number)=>v>Number(reference.single[i])+1e-6)).toBe(true);
  expect(r.pixels.length).toBe(65536);expect(Math.max(...r.pixels.map((v:number,i:number)=>Math.abs(v-Number(reference.expected[i]))))).toBeLessThan(1e-8);
});
test('double clicking a peak locks its detector pixels, and the same region fills a single plot',async({page})=>{
  await capture(page);
  await page.locator('#dp-intensity').selectOption('gaussian_3d');
  const region=page.locator('#dp-region'),layer=page.locator('.dp-region-image');
  const hit=page.locator('.diffraction-hit[data-hkl="2,0,0"]');
  await hit.scrollIntoViewIfNeeded();
  const b=await hit.boundingBox();if(!b)throw Error('Missing peak');
  await page.mouse.dblclick(b.x+b.width/2,b.y+b.height/2);
  await expect(region).toHaveAttribute('data-state','resolved');
  expect(await region.evaluate(el=>JSON.parse(el.dataset.result!).sum)).toBeGreaterThan(0);
  await expect(layer).toHaveCount(1);
  const box=await layer.boundingBox(),plot=await page.locator('#dp-plot').boundingBox();
  if(!box||!plot)throw Error('Missing region');
  expect(box.width).toBeCloseTo(plot.width*438/500,2);expect(box.height).toBeCloseTo(box.width,2);
  await page.locator('#dp-reset').click();await expect(layer).toHaveCount(0);
  await expect(page.locator('#dp-lock')).toHaveAttribute('aria-pressed','false');
});

test('a failed board cannot hide axes or a reflection recovered by region integration',async({page})=>{
  await capture(page);
  await page.locator('#dp-intensity').selectOption('gaussian_3d');
  await page.locator('#dp-spots').selectOption('2,0,0');await page.locator('#dp-lock').click();
  const region=page.locator('#dp-region');
  await expect(region).toHaveAttribute('data-state','resolved');
  await page.evaluate(()=>{
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(data:any,...args:any[]){
      if(data?.detail){
        this.dispatchEvent(new MessageEvent('message',{data:{error:'全板线程模拟错误'}}));return;
      }
      return Reflect.apply(post,this,[data,...args]);
    };
  });
  await page.locator('#dp-width-down').click();
  await expect(page.locator('#dp-status')).toContainText('全板线程模拟错误');
  await expect(region).toHaveAttribute('data-state','resolved');
  await expect(page.locator('.diffraction-intensity')).toHaveCount(0);
  await expect(page.locator('.dp-region-image')).toHaveCount(1);
  await expect(page.locator('[data-axis="u"]').first()).toHaveText('2819');
  await expect(page.locator('.diffraction-hkl-label[data-hkl="2,0,0"]')).toBeVisible();
  await page.locator('#dp-spots').selectOption('2,0,0');
  await expect(page.locator('#dp-detail')).toContainText('原始像素');
  expect(await page.locator('#diffraction-panel').getAttribute('data-preview-sum')).toBeNull();
  await page.locator('#dp-lock').click();await expect(page.locator('.diffraction-hit')).toHaveCount(0);
});

test('a peak crossing the detector boundary locks at its off-board center, even if a retry fails',async({page})=>{
  await capture(page);
  await page.locator('#dp-intensity').selectOption('gaussian_3d');
  const c:SceneConfig=await page.locator('#readout').evaluate(el=>JSON.parse(el.dataset.state!).snapshot);
  c.devices.devices.find(d=>d.id===c.diffraction!.detector_id)!.detector!.pixels=[1600,2001];
  await page.locator('#open-config').click();await page.locator('#json-settings > summary').click();
  await page.locator('#config').fill(JSON.stringify(c));await page.locator('#restore').click();await page.locator('#close-drawer').click();
  await page.locator('#dp-spots').selectOption('2,0,0');await page.locator('#dp-lock').click();
  const region=page.locator('#dp-region');
  await expect(region).toHaveAttribute('data-state','resolved');
  const r=await region.evaluate(el=>JSON.parse(el.dataset.result!));
  expect(r.rectangle).toMatchObject({u0:1475,v0:811});expect(r.sum).toBeGreaterThan(0);expect(r.masked).toBe(true);
  const raw=await transfer(page);
  expect(r.gray).toBeCloseTo(autoRange(raw.pixels.filter((_:number,i:number)=>raw.mask[i])).upper,11);
  const moved=await dragLock(page,34,-39);await page.mouse.up();
  await expect(region).toHaveAttribute('data-state','resolved');
  expect((await transfer(page)).rectangle).toEqual(moved);
  await page.evaluate(()=>{
    Worker.prototype.postMessage=function(){this.dispatchEvent(new ErrorEvent('error'));};
  });
  await page.locator('#dp-retry').click();await expect(region).toHaveAttribute('data-state','unresolved');
  await expect(page.locator('.dp-region-image')).toHaveCount(0);
  await expect(page.locator('#dp-plot > rect')).toHaveAttribute('fill','url(#dp-outside)');
  await expect(page.locator('[data-axis="u"]').first()).toHaveText(String(moved.u0));
});

function autoRange(pixels:number[]){
  const mean=pixels.reduce((sum,v)=>sum+v,0)/pixels.length;
  const std=Math.sqrt(pixels.reduce((sum,v)=>sum+(v-mean)**2,0)/pixels.length);
  return {lower:Math.max(0,mean-3*std),upper:mean+3*std};
}
