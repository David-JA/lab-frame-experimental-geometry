import { test,expect,type Page } from '@playwright/test';

async function open(page:Page){
  await page.addInitScript(()=>{
    window.Worker=new Proxy(window.Worker,{construct(Target,args){
      const worker=Reflect.construct(Target,args);
      worker.addEventListener('message',(e:MessageEvent)=>{
        if(e.data.raster)(window as any).board=e.data.raster;
        if(e.data.region)(window as any).roi=e.data.region;
      });
      return worker;
    }});
  });
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  await expect(page.locator('#diffraction-panel')).toHaveAttribute('data-integration','resolved');
}

async function checkRaster(page:Page,locked=false){
  const measured=await page.evaluate(async locked=>{
    const r=locked?(window as any).roi:(window as any).board;
    const result=JSON.parse(document.querySelector<HTMLElement>(locked?'#dp-region':'#diffraction-panel')!.dataset.result!);
    const [low,high]=locked?[result.lower,result.gray]:[result.gray_min,result.gray_max];
    const values=Array.from(r.pixels as Float64Array,n=>n*(!locked&&r.grid[0]===1072?4:1));
    const mean=values.reduce((a,b)=>a+b,0)/values.length;
    const std=Math.sqrt(values.reduce((a,b)=>a+(b-mean)**2,0)/values.length);
    const image=new Image();image.src=document.querySelector(locked?'.dp-region-image':'.diffraction-intensity')!.getAttribute('href')!;
    await image.decode();const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
    const ctx=c.getContext('2d')!;ctx.drawImage(image,0,0);
    const rgba=ctx.getImageData(0,0,image.width,image.height).data;
    let error=0;
    for(let i=0;i<values.length;i++){
      const expected=Math.max(0,Math.min(255,Math.round(255*(values[i]-low)/(high-low))));
      error=Math.max(error,Math.abs(expected-rgba[4*i]));
    }
    return {error,low,high,autoMin:Math.max(0,mean-3*std),autoMax:mean+3*std,sum:result.integrated_sum??result.sum};
  },locked);
  expect(measured.error).toBe(0);
  if(await page.locator('#dp-auto').getAttribute('aria-pressed')==='true'){
    expect(measured.low).toBeCloseTo(measured.autoMin,11);
    expect(measured.high).toBeCloseTo(measured.autoMax,11);
  }
  return measured;
}
test('automatic levels, dragging both endpoints and panning the range only recolor sampled intensities',async({page})=>{
  await open(page);
  const panel=page.locator('#diffraction-panel'),rail=page.locator('#dp-rail'),auto=page.locator('#dp-auto');
  const before=await checkRaster(page);
  await page.locator('#dp-stage').screenshot({path:'artifacts/gaussian-preview/range.png'});
  const requests=await panel.getAttribute('data-requests');
  const drag=async(id:string,dx:number)=>{
    const el=page.locator(id);await el.scrollIntoViewIfNeeded();
    const b=await el.boundingBox();if(!b)throw Error('No slider');
    const x=b.x+b.width/2,y=b.y+b.height/2;
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x+dx,y,{steps:4});
    await expect(page.locator('#dp-fixed')).toHaveAttribute('aria-pressed','true');
    await page.mouse.up();
  };
  await drag('#dp-white',120);const lighter=await checkRaster(page);
  expect(lighter.high).toBeGreaterThan(before.high);
  await drag('#dp-black',22);const fixed=await checkRaster(page);expect(fixed.low).toBeGreaterThan(0);
  await drag('.dp-span',34);const shifted=await checkRaster(page);
  expect(shifted.low).toBeGreaterThan(fixed.low);
  expect(shifted.high-shifted.low).toBeCloseTo(fixed.high-fixed.low,11);
  await page.locator('#dp-black').press('ArrowLeft');
  const after=await checkRaster(page);
  expect(after.low).toBeLessThan(shifted.low);expect(after.sum).toBe(before.sum);
  expect(await panel.getAttribute('data-requests')).toBe(requests);
  await page.locator('#dp-width-up').click();await expect(panel).toHaveAttribute('data-integration','resolved');
  expect(await checkRaster(page)).toMatchObject({low:after.low,high:after.high});
  await auto.click();const wider=await checkRaster(page);
  expect(wider.high).not.toBe(before.high);
  await page.locator('#dp-expand').click();await expect(panel).toHaveAttribute('data-preview-grid','[1072,1072]');
  await checkRaster(page);await expect(rail).toBeVisible();
  await page.locator('#dp-large').screenshot({path:'artifacts/gaussian-preview/range-expanded.png'});
  const handle=(await page.locator('#dp-white').boundingBox())!;
  await page.mouse.move(handle.x+10,handle.y+8);await page.mouse.down();await page.mouse.move(handle.x+80,handle.y+8);
  await expect(page.locator('#dp-fixed')).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('Escape');await page.mouse.up();
  await expect(page.locator('#dp-large')).toBeVisible();
  await expect(auto).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveAttribute('data-preview-grid','[536,536]');
  await expect(auto).toHaveAttribute('aria-pressed','true');
  await page.locator('#dp-fixed').click();
  await page.locator('#dp-spots').selectOption('2,0,0');await page.locator('#dp-lock').click();
  const region=page.locator('#dp-region');
  await expect(region).toHaveAttribute('data-state','resolved');
  const inherited=await checkRaster(page,true);expect(inherited.high).toBeCloseTo(wider.high/64,11);
  const localRequests=await region.getAttribute('data-requests');
  await auto.click();const local=await checkRaster(page,true);expect(local.high).not.toBe(inherited.high);
  await drag('#dp-white',-32);expect((await checkRaster(page,true)).sum).toBe(local.sum);
  expect(await region.getAttribute('data-requests')).toBe(localRequests);
  await page.locator('#dp-lock').click();
  expect((await checkRaster(page)).high).toBe(wider.high);
  await expect(page.locator('#dp-fixed')).toHaveAttribute('aria-pressed','true');
});

test('changing contrast during continuous motion keeps the motor running and late frames use the new limits',async({page})=>{
  await open(page);
  await page.locator('#expand-devices').click();await page.locator('.device-tree-row[data-device="rotary"]').click();
  const motor=page.locator('#device-rotary .motion-runner');
  await motor.getByRole('combobox').selectOption('rotary.phi');await motor.getByRole('textbox').fill('+1');
  await motor.locator('button').click();await expect(page.locator('#dp-grid')).toContainText('运动采样');
  const gray=page.locator('#dp-gray-max');
  await gray.fill('0.041');await gray.press('Tab');
  const pose=()=>page.locator('#readout').evaluate(el=>JSON.parse(el.dataset.state!).snapshot.experiment_state.joints['rotary.phi']);
  const start=await pose();await expect.poll(pose).toBeGreaterThan(start+.22);
  await expect(page.locator('#dp-grid')).toContainText('运动采样');
  await expect(page.locator('#dp-fixed')).toHaveAttribute('aria-pressed','true');
  await motor.locator('button').click();await expect(page.locator('#diffraction-panel')).toHaveAttribute('data-integration','resolved');
  expect((await checkRaster(page)).high).toBe(.041);
});
