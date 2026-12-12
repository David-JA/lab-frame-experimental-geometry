import { test,expect,type Page } from '@playwright/test';

async function ready(page:Page){
  await page.goto('http://127.0.0.1:4173/');
  await page.locator('#open-diffraction').click();
  const panel=page.locator('#diffraction-panel');
  await expect(page.locator('#dp-intensity')).toHaveValue('gaussian_3d');
  await expect(panel).toHaveAttribute('data-integration','resolved');
  return panel;
}

test('Gaussian preview reuses physics, preserves brightness on enlargement and reports real display latency',async({page})=>{
  const panel=await ready(page),local=page.locator('#dp-region');
  const result=()=>panel.evaluate(el=>JSON.parse(el.dataset.result!));
  const first=await result();
  expect(first.refined_stride).toBe(8);
  const requests=await panel.getAttribute('data-requests');
  await page.locator('#dp-lock').click();
  await expect(local).toHaveAttribute('data-state','resolved');
  const localTime=()=>local.evaluate(el=>JSON.parse(el.dataset.result!).ms);
  const time=await localTime();
  for(const [id,value] of [['lock-gray','.14'],['display-threshold','.0001']]){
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
  await expect(page.locator('.dp-region-image')).toHaveCount(1);
  await page.screenshot({path:'artifacts/gaussian-preview/expanded.png'});
  const area=page.locator('#dp-large .dp-raster');
  expect(await area.evaluate(el=>el.scrollHeight<=el.clientHeight+1)).toBe(true);
  await page.keyboard.press('Escape');await expect(panel).toHaveAttribute('data-preview-grid','[536,536]');
  expect(await localTime()).toBe(time);
  await page.locator('#dp-lock').click();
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

test('wheel and pan anchor the detector and refine the visible peak without changing board totals',async({page})=>{
  const panel=await ready(page),region=page.locator('#dp-region');
  await page.locator('#dp-expand').click();
  await expect(panel).toHaveAttribute('data-preview-grid','[1072,1072]');
  const board=page.locator('#dp-board'),hit=page.locator('.diffraction-hit[data-hkl="2,0,0"]');
  const requests=await panel.getAttribute('data-requests'),sum=await panel.getAttribute('data-preview-sum');
  const ctm=()=>board.evaluate(el=>{
    const m=(el as unknown as SVGSVGElement).getScreenCTM()!;
    return {a:m.a,x:m.e,y:m.f};
  });
  const pos=await hit.boundingBox();if(!pos)throw Error('No peak');
  const x=Math.round(pos.x+pos.width/2),y=Math.round(pos.y+pos.height/2);
  const before=await ctm();
  await page.mouse.move(x,y);await page.mouse.wheel(0,-300);
  await expect.poll(async()=>(await ctm()).a).toBeGreaterThan(before.a*1.5);
  const zoomed=await ctm();
  expect((x-zoomed.x)/zoomed.a).toBeCloseTo((x-before.x)/before.a,3);
  expect((y-zoomed.y)/zoomed.a).toBeCloseTo((y-before.y)/before.a,3);
  await page.mouse.down();await page.mouse.move(x-36,y+27,{steps:5});await page.mouse.up();
  const moved=await ctm();
  expect(moved.x-zoomed.x).toBeCloseTo(-36,2);expect(moved.y-zoomed.y).toBeCloseTo(27,2);
  expect(await page.locator('#dp-spots').inputValue()).toBe('');
  await page.mouse.click(x-36,y+27);await expect(page.locator('#dp-spots')).toHaveValue('2,0,0');
  await page.locator('#dp-fit').click();
  expect((await ctm()).a).toBeCloseTo(before.a);
  const times=await board.evaluate(async el=>{
    const board=el as unknown as SVGSVGElement,region=document.querySelector<HTMLElement>('#dp-region')!;
    const centered=board.querySelector('.diffraction-hit[data-hkl="2,0,0"]')!.getBoundingClientRect();
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const times=[];let last=1;
    for(const zoom of [4.1,8,12,20]){
      let delta=Math.log(zoom/last);
      while(delta>1e-8){
        board.dispatchEvent(new WheelEvent('wheel',{clientX:Math.round(centered.x+centered.width/2),clientY:Math.round(centered.y+centered.height/2),deltaY:-Math.min(.6,delta)*500,cancelable:true}));
        delta-=.6;
      }
      const t=performance.now();
      while(region.dataset.state==='computing'&&performance.now()-t<5000)await frame();
      const r=JSON.parse(region.dataset.result!);
      if(r.status!=='resolved'||r.stride!==(zoom<=8?2:1)||!r.sum)throw Error(region.textContent!);
      const img=new Image();img.src=board.querySelector('.dp-region-image')!.getAttribute('href')!;
      await img.decode();await frame();await frame();
      times.push([zoom,Math.round(performance.now()-t),r.stride,r.gray,r.sum,Number(region.dataset.requests)]);
      last=zoom;
    }
    return times;
  });
  console.log('zoom, release to decoded image + two frames (ms), stride, per-pixel limit, sum, requests',times);
  expect(times.map(t=>t[5])).toEqual([1,2,3,4]);
  const fullScale=await panel.evaluate(el=>JSON.parse(el.dataset.result!).gray_max);
  expect(times.every(t=>t[3]===fullScale/64)).toBe(true);
  await expect(page.locator('#dp-scale')).toHaveText('2000%');
  await page.screenshot({path:'artifacts/gaussian-preview/zoomed.png'});
  await page.mouse.move(x,y);await page.mouse.down({button:'middle'});await page.mouse.move(x+50,y,{steps:5});
  await expect(region).toHaveAttribute('data-state','moving');
  await page.waitForTimeout(180);expect(await region.getAttribute('data-requests')).toBe('4');
  await page.mouse.up({button:'middle'});await expect(region).toHaveAttribute('data-state','resolved');
  expect(await region.getAttribute('data-requests')).toBe('5');
  expect(await panel.getAttribute('data-requests')).toBe(requests);
  expect(await panel.getAttribute('data-preview-sum')).toBe(sum);
  await page.locator('#dp-fit').click();await expect(page.locator('.dp-region-image')).toHaveCount(0);
  await page.locator('#dp-zoom').click();await expect(page.locator('#dp-scale')).toHaveText('150%');
  await page.keyboard.press('Escape');await expect(board).toHaveAttribute('viewBox','42 18 438 438');
  await expect(panel).toHaveAttribute('data-integration','resolved');
});

test('worker startup failure leaves no stale frame and reopening can recover',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');
  await page.evaluate(()=>{
    const Original=window.Worker;
    window.Worker=new Proxy(Original,{construct(){window.Worker=Original;throw Error('No worker');}});
  });
  await page.locator('#open-diffraction').click();
  await expect(page.locator('#dp-status')).toContainText('预览线程');
  await expect(page.locator('.diffraction-intensity')).toHaveCount(0);
  const panel=page.locator('#diffraction-panel'),requests=await panel.getAttribute('data-requests');
  await page.locator('#dp-gray-max').fill('.03');await page.locator('#dp-gray-max').press('Tab');
  expect(await panel.getAttribute('data-requests')).toBe(requests);
  await expect(page.locator('#dp-status')).toContainText('预览线程');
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
  await page.locator('#dp-intensity').selectOption('uniform_sphere_3d');
  await expect(panel).toHaveAttribute('data-integration','resolved');
  expect(await panel.evaluate(el=>JSON.parse(el.dataset.result!).mode)).toBe('uniform_sphere_3d');
  await page.locator('#dp-intensity').selectOption('gaussian_3d');
  await page.locator('#dp-close').click();await expect(panel).toBeHidden();
  await page.locator('#open-diffraction').click();
  await expect(panel).toHaveAttribute('data-integration','resolved');
  await expect(page.locator('#dp-sigma')).toHaveValue('0.02');
});
