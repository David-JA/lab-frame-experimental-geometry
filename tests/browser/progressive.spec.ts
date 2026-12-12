import { test,expect,type Page } from '@playwright/test';

async function ready(page:Page){
  await page.goto('http://127.0.0.1:4173/');
  await page.locator('#open-diffraction').click();
  const panel=page.locator('#diffraction-panel');
  await page.locator('#dp-intensity').selectOption('gaussian_3d');
  await expect(panel).toHaveAttribute('data-integration','resolved');
  return panel;
}

test('Gaussian preview reuses physics, preserves brightness on enlargement and reports real display latency',async({page})=>{
  const panel=await ready(page),local=page.locator('#dp-local');
  const result=()=>panel.evaluate(el=>JSON.parse(el.dataset.result!));
  const first=await result();
  expect(first.refined_stride).toBe(8);
  const requests=await panel.getAttribute('data-requests');
  await page.locator('#dp-local-toggle').click();
  await expect(local).toHaveAttribute('data-state','resolved');
  const localTime=()=>local.evaluate(el=>JSON.parse(el.dataset.result!).ms);
  const time=await localTime();
  for(const [id,value] of [['gray-max','.14'],['display-threshold','.0001']]){
    const field=page.locator('#dp-'+id);await field.fill(value);await field.press('Tab');
  }
  await page.locator('#dp-labels').uncheck();await page.locator('#dp-labels').check();
  await page.locator('#open-details').click();
  await page.locator('#display input').first().click();
  await page.locator('#close-drawer').click();
  expect(await panel.getAttribute('data-requests')).toBe(requests);
  expect(await localTime()).toBe(time);
  const brightness=()=>page.locator('.diffraction-intensity').evaluate(async el=>{
    const img=new Image();img.src=el.getAttribute('href')!;await img.decode();
    const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
    const ctx=c.getContext('2d')!;ctx.drawImage(img,0,0);
    return ctx.getImageData(0,0,c.width,c.height).data.reduce((m,v,i)=>i%4===0?Math.max(v,m):m,0);
  });
  const before=await brightness();
  await page.locator('#dp-expand').click();
  await expect(panel).toHaveAttribute('data-preview-grid','[1072,1072]');
  expect(await page.locator('#dp-large').isVisible()).toBe(true);
  const hd=await result();
  expect(hd.gray_factor).toBe(4);expect(hd.refined_stride).toBe(4);
  expect(hd.preview_sum).toBeCloseTo(first.preview_sum,6);
  expect(Math.abs(await brightness()-before)).toBeLessThanOrEqual(2);
  await expect(page.locator('#dp-local-box')).toHaveCount(1);
  await page.screenshot({path:'artifacts/gaussian-preview/expanded.png'});
  const area=page.locator('#dp-large .dp-raster');
  expect(await area.evaluate(el=>el.scrollHeight<=el.clientHeight+1)).toBe(true);
  await page.locator('#dp-zoom').click();
  expect(await area.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);
  expect(await panel.getAttribute('data-requests')).toBe(String(Number(requests)+1));
  await page.keyboard.press('Escape');await expect(panel).toHaveAttribute('data-preview-grid','[536,536]');
  expect(await localTime()).toBe(time);
  await page.locator('#dp-local-toggle').click();
  await panel.evaluate(e=>e.scrollTop=0);
  const report=await page.evaluate(async()=>{
    const root=document.querySelector<HTMLElement>('#diffraction-panel')!;
    async function measure(id:string){
      const t=performance.now();document.getElementById(id)!.click();
      const frame=()=>new Promise<number>(resolve=>requestAnimationFrame(resolve));
      while(root.getAttribute('aria-busy')==='true'&&performance.now()-t<5000)await frame();
      const img=new Image();img.src=root.querySelector('.diffraction-intensity')!.getAttribute('href')!;
      await img.decode();await frame();await frame();
      return Math.round(performance.now()-t);
    }
    const times=[];
    for(let i=0;i<3;i++)times.push([await measure('dp-expand'),await measure('dp-expand')]);
    return times;
  });
  console.log('warm expand/restore click to raster decode and two animation frames, ms',report);
  await page.setViewportSize({width:390,height:844});await page.locator('#dp-expand').click();
  await expect(panel).toHaveAttribute('data-preview-grid','[1072,1072]');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'artifacts/gaussian-preview/expanded-mobile.png'});
  await page.locator('#dp-expand').click();await expect(page.locator('#dp-large')).toBeHidden();
});

test('worker startup failure leaves no stale frame and reopening can recover',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');
  await page.locator('#open-diffraction').click();
  await page.evaluate(()=>{
    const Original=window.Worker;
    window.Worker=new Proxy(Original,{construct(){window.Worker=Original;throw Error('No worker');}});
  });
  await page.locator('#dp-intensity').selectOption('gaussian_3d');
  await expect(page.locator('#dp-status')).toContainText('预览线程');
  await expect(page.locator('.diffraction-intensity')).toHaveCount(0);
  await page.locator('#dp-close').click();await page.locator('#open-diffraction').click();
  await expect(page.locator('#diffraction-panel')).toHaveAttribute('data-integration','resolved');
});

test('late results cannot starve motion, replace a stopped pose, or reopen a closed preview',async({page})=>{
  await page.addInitScript(()=>{
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(data:any,...args:any[]){
      const send=()=>Reflect.apply(post,this,[data,...args]);
      if(data?.detail)setTimeout(send,300);else send();
    };
  });
  const panel=await ready(page);
  await page.locator('#expand-devices').click();await page.locator('.device-tree-row[data-device="rotary"]').click();
  const motor=page.locator('#device-rotary .motion-runner');
  await motor.getByRole('combobox').selectOption('rotary.phi');await motor.getByRole('textbox').fill('+1');
  await motor.locator('button').click();
  const sample=()=>panel.evaluate(el=>{
    const r=JSON.parse(el.dataset.result!);
    return r.detail==='motion'?r.revision:-1;
  });
  await expect.poll(sample,{timeout:10000}).toBeGreaterThan(0);
  const first=await sample();
  await expect.poll(sample,{timeout:10000}).toBeGreaterThan(first);
  await expect(page.locator('#dp-fit-gray')).toBeDisabled();
  await motor.locator('button').click();
  await expect(panel).toHaveAttribute('data-integration','resolved');
  const revision=await page.locator('#readout').evaluate(el=>JSON.parse(el.dataset.state!).revision);
  await expect(panel).toHaveAttribute('data-revision',String(revision));
  expect(await panel.evaluate(el=>JSON.parse(el.dataset.result!).detail)).toBe('still');
  await page.locator('#dp-width-down').click();await page.locator('#dp-width-up').click();
  await page.locator('#dp-intensity').selectOption('legacy');
  await expect(page.locator('.diffraction-intensity')).toHaveCount(0);
  await page.locator('#dp-intensity').selectOption('gaussian_3d');
  await page.locator('#dp-close').click();await expect(panel).toBeHidden();
  await page.locator('#open-diffraction').click();
  await expect(panel).toHaveAttribute('data-integration','resolved');
  await expect(page.locator('#dp-sigma')).toHaveValue('0.02');
});
