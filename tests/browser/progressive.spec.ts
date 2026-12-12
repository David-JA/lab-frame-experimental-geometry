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
  await expect(page.locator('#dp-scale')).toHaveText('150%');
  await page.locator('#dp-zoom-out').click();await expect(page.locator('#dp-scale')).toHaveText('100%');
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

test('wheel anchors the raw detector, pan keeps the raster and ROI, and the blue box still moves',async({page})=>{
  const panel=await ready(page);
  await page.locator('#dp-local-toggle').click();
  const local=page.locator('#dp-local');
  await expect(local).toHaveAttribute('data-state','resolved');
  await page.locator('#dp-expand').click();
  await expect(panel).toHaveAttribute('data-preview-grid','[1072,1072]');
  const board=page.locator('#dp-board'),root=page.locator('#dp-plot'),box=page.locator('#dp-local-box');
  const frame=await root.boundingBox();if(!frame)throw Error('No plot');
  const requests=await panel.getAttribute('data-requests'),sum=await panel.getAttribute('data-preview-sum');
  const ctm=()=>board.evaluate(el=>{
    const m=(el as unknown as SVGSVGElement).getScreenCTM()!;
    return {a:m.a,x:m.e,y:m.f};
  });
  const rawRect=async()=>JSON.parse((await local.getAttribute('data-rectangle'))!);
  const originalRect=await rawRect();
  const x=Math.round(frame.x+frame.width*.59),y=Math.round(frame.y+frame.height*.43);
  const before=await ctm();
  await page.mouse.move(x,y);await page.mouse.wheel(0,-300);
  await expect.poll(async()=>(await ctm()).a).toBeGreaterThan(before.a*1.5);
  const zoomed=await ctm();
  expect((x-zoomed.x)/zoomed.a).toBeCloseTo((x-before.x)/before.a,3);
  expect((y-zoomed.y)/zoomed.a).toBeCloseTo((y-before.y)/before.a,3);
  expect(await page.locator('[data-axis="u"]').first().textContent()).not.toBe('0');
  const drag=async(x:number,y:number,dx:number,dy:number,button:'left'|'middle'='left')=>{
    await page.mouse.move(x,y);await page.mouse.down({button});
    await page.mouse.move(x+dx,y+dy,{steps:5});await page.mouse.up({button});
  };
  await drag(x,y,50,27);
  const moved=await ctm();
  expect(moved.x-zoomed.x).toBeCloseTo(50,2);expect(moved.y-zoomed.y).toBeCloseTo(27,2);
  expect(await rawRect()).toEqual(originalRect);
  const rect=await box.boundingBox();if(!rect)throw Error('No local box');
  const bx=rect.x+rect.width/2,by=rect.y+rect.height/2;
  await drag(bx,by,12,0,'middle');
  expect((await ctm()).x-moved.x).toBeCloseTo(12,2);
  expect(await rawRect()).toEqual(originalRect);
  await drag(bx+12,by,16,0);
  await expect(local).toHaveAttribute('data-state','resolved');
  expect(Math.abs((await rawRect()).u0-originalRect.u0-16/moved.a*4288/438)).toBeLessThan(1.1);
  expect((await ctm()).x-moved.x).toBeCloseTo(12,2);
  await page.locator('#dp-fit').click();
  expect((await ctm()).a).toBeCloseTo(before.a);
  await expect(page.locator('#dp-scale')).toHaveText('100%');
  const hit=page.locator('.diffraction-hit[data-hkl="2,0,0"]');
  const pos=await hit.boundingBox();if(!pos)throw Error('No peak');
  const cx=pos.x+pos.width/2,cy=pos.y+pos.height/2;
  await page.mouse.move(cx,cy);await page.mouse.wheel(0,-300);
  await expect.poll(async()=>(await ctm()).a).toBeGreaterThan(before.a);
  await drag(cx,cy,-20,0);
  expect(await page.locator('#dp-spots').inputValue()).toBe('');
  await page.mouse.click(cx-20,cy);
  await expect(page.locator('#dp-spots')).toHaveValue('2,0,0');
  await expect(local).toHaveAttribute('data-state','resolved');
  await page.screenshot({path:'artifacts/gaussian-preview/zoomed.png'});
  expect(await board.evaluate(el=>{
    const b=el.querySelector('.diffraction-intensity')!.getBoundingClientRect();
    const plot=el.parentElement!.getBoundingClientRect();
    return b.width>plot.width&&[...el.querySelectorAll('[data-label-box]')].every(label=>{
      const r=label.getBoundingClientRect();
      return !r.width||(r.left>=plot.left+.084*plot.width-1&&r.right<=plot.left+.96*plot.width+1);
    });
  })).toBe(true);
  expect(await panel.getAttribute('data-requests')).toBe(requests);
  expect(await panel.getAttribute('data-preview-sum')).toBe(sum);
  await page.mouse.wheel(0,400);
  await expect(page.locator('#dp-scale')).toHaveText('100%');
  await page.locator('#dp-zoom').click();
  // Clear just the HKL selection. The local rectangle stays over the (200) peak.
  await page.locator('#dp-spots').evaluate(el=>{
    (el as HTMLSelectElement).value='';el.dispatchEvent(new Event('change',{bubbles:true}));
  });
  const roi=await box.boundingBox();if(!roi)throw Error('No local box');
  await page.mouse.click(roi.x+roi.width/2,roi.y+roi.height/2);
  await expect(page.locator('#dp-spots')).toHaveValue('2,0,0',{timeout:1000});
  await page.mouse.move(roi.x+4,roi.y+4);await page.mouse.down();
  await expect(local).toHaveAttribute('data-state','dragging');
  await page.keyboard.press('Escape');await page.mouse.up();
  await expect(local).toHaveAttribute('data-state','resolved');
  await expect(board).toHaveAttribute('viewBox','42 18 438 438');
  await expect(panel).toHaveAttribute('data-integration','resolved');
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
