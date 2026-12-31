import { test, expect, type Page } from '@playwright/test';

async function stage(page:Page){
  await page.locator('#expand-devices').click();
  const card=page.locator('.device-card').filter({has:page.locator('[data-joint="theta.angle"]')});
  const id=await card.getAttribute('data-device');
  await page.locator('.device-tree-row[data-device="'+id+'"]').click();
  return card.locator('.motion-runner');
}

test('device sidebar preserves controls, scroll, motion and independent board',async({page})=>{
  test.setTimeout(120000);
  await page.goto('http://127.0.0.1:4173/');
  const toggle=page.locator('#toggle-devices'),panel=page.locator('#device-panel'),canvas=page.locator('#viewport canvas');
  const bar=await stage(page);
  const speed=bar.locator('input');
  await speed.fill('+2.3');
  const width=(await canvas.boundingBox())!.width;
  await panel.evaluate(el=>el.scrollTop=120);
  await toggle.click();
  await expect(panel).toBeHidden();
  await expect.poll(async()=>(await canvas.boundingBox())!.width).toBeGreaterThan(width+200);
  await page.locator('#open-diffraction').click();
  await toggle.click();
  await expect(speed).toHaveValue('+2.3');
  expect(await panel.evaluate(el=>el.scrollTop)).toBe(120);
  await bar.locator('button').click();
  await toggle.click();
  await page.locator('#pause-hidden-motion').click();
  await expect(page.locator('#pause-hidden-motion')).toBeHidden();
  await expect(page.locator('#diffraction-panel')).toBeVisible();
  await page.setViewportSize({width:900,height:900});
  await expect.poll(async()=>(await canvas.boundingBox())!.width).toBeGreaterThan(820);
  await toggle.press('Enter');
  await expect(bar.locator('button')).toHaveText('开始');
});

test('FCC pairs, reciprocal hover, tracking and full-board contrast',async({page},info)=>{
  test.setTimeout(150000);
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4173/');
  const cell=page.locator('#cell-window'),panel=page.locator('#diffraction-panel');
  const face=cell.locator('polygon[data-plane="2,0,0"]'),list=page.locator('#cell-list');
  const plus=page.locator('.diffraction-hit[data-hkl="2,0,0"]');
  await page.locator('#cell-open').click();
  await expect(cell.locator('.cell-atom')).toHaveCount(14);
  await expect(panel).toBeHidden();
  await page.locator('#open-diffraction').click();
  await expect(face).toHaveCount(1,{timeout:20000});
  await expect(list.locator('> div')).toHaveCount(4);
  await expect(list.locator('button[data-key]')).toHaveCount(8);
  await expect(list.locator('div[data-plane="2,0,0"]')).toContainText('2 个信号(−2 0 0)(2 0 0)');
  await page.screenshot({path:info.outputPath('linked.png')});
  const revision=await cell.getAttribute('data-revision');
  const chart=page.locator('#cell-chart'),box=(await chart.boundingBox())!;
  const before=await face.getAttribute('points');
  await page.mouse.move(box.x+150,box.y+90);await page.mouse.down();
  await page.mouse.move(box.x+215,box.y+130);await page.mouse.up();
  await expect(face).not.toHaveAttribute('points',before!);
  await page.locator('#cell-camera').click();
  await expect(face).toHaveAttribute('points',before!);
  await expect(cell).toHaveAttribute('data-revision',revision!);
  await plus.hover();
  await expect(face).toHaveClass(/lit/);
  await cell.locator('.cell-marks [data-plane="2,0,0"] rect').hover();
  await expect(page.locator('.cell-linked')).toHaveCount(2);
  await cell.locator('.cell-marks [data-plane="2,0,0"] rect').click();
  await expect(page.locator('#cell-target')).toContainText('±(2 0 0)');
  await list.locator('[data-key="-2,0,0"]').click();
  await expect(page.locator('#dp-spots')).toHaveValue('-2,0,0');
  await list.locator('[data-key="2,0,0"]').click();
  await expect(page.locator('#dp-spots')).toHaveValue('2,0,0');
  await page.locator('#cell-solo').click();
  await expect(cell.locator('polygon')).toHaveCount(1);
  await page.locator('#cell-large').click();
  await page.screenshot({path:info.outputPath('solo.png')});
  await page.locator('#cell-large').click();
  await page.locator('#dp-lock').click();
  await expect(page.locator('#dp-region')).toHaveAttribute('data-state','resolved',{timeout:15000});
  const local=page.locator('#dp-lock-gray');
  await local.fill('12');await local.press('Tab');
  await page.locator('#cell-contrast').click();
  await expect(panel).toHaveAttribute('data-gray-origin','固定');
  await expect(local).toHaveValue('12');
  await expect(face).toHaveCount(1);
  await page.locator('#dp-lock').click();
  await page.locator('#dp-gray-max').fill('100');
  await page.locator('#dp-gray-max').press('Tab');
  await expect(cell.locator('polygon')).toHaveCount(0);
  await expect(page.locator('#cell-target')).toContainText('暂暗');
  await page.locator('#cell-contrast').click();
  await expect(face).toHaveCount(1);
  await page.locator('#dp-close').click();
  await expect(cell.locator('polygon')).toHaveCount(0);
  await expect(page.locator('#cell-target')).toContainText('挂起');
  await page.locator('#open-diffraction').click();
  await expect(face).toHaveCount(1,{timeout:15000});
  await page.locator('#cell-clear').click();
  await expect(page.locator('#cell-tracking')).toBeHidden();
  await page.locator('#dp-labels').uncheck();
  await expect(list.locator('button[data-key]')).toHaveCount(8);
  await expect(page.locator('.diffraction-hkl-label')).toHaveCount(0);
  await page.locator('#dp-gray-max').fill('0.0000001');
  await page.locator('#dp-gray-max').press('Tab');
  const fifth=list.locator('> div').nth(4);
  await expect(fifth).toBeVisible();
  const id=await fifth.getAttribute('data-plane');
  await fifth.hover();
  await expect(cell.locator('polygon[data-plane="'+id+'"]').first()).toBeAttached();
  await page.locator('#cell-contrast').click();
  await page.locator('#dp-labels').check();
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:info.outputPath('mobile.png'),fullPage:true});
  await expect(cell).toBeVisible();
  await page.locator('#cell-close').click();
  await expect(cell).toBeHidden();
  expect(errors).toEqual([]);
});

test('sampled orientation stays with delayed worker frame and stops at the final pose',async({page})=>{
  test.setTimeout(150000);
  await page.addInitScript(()=>{
    const send=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(message){
      if(message.detail==='motion'){
        setTimeout(()=>send.call(this,message,{}),260);
      }else send.call(this,message,{});
    };
  });
  await page.goto('http://127.0.0.1:4173/');
  const cell=page.locator('#cell-window'),panel=page.locator('#diffraction-panel');
  await page.locator('#cell-open').click();
  const initial=JSON.parse((await cell.getAttribute('data-rotation'))!);
  const bar=await stage(page);
  await bar.locator('input').fill('1');
  await page.locator('#open-diffraction').click();
  await expect(panel).toHaveAttribute('data-integration','resolved',{timeout:20000});
  await page.evaluate(()=>{
    const angles=new Map<number,number>();
    const readout=document.getElementById('readout')!,cell=document.getElementById('cell-window')!;
    new MutationObserver(()=>{
      const {revision,snapshot}=JSON.parse(readout.dataset.state!);
      angles.set(revision,snapshot.experiment_state.joints['theta.angle']);
      const frame=Number(cell.dataset.revision);
      if(angles.has(frame)&&frame<revision&&frame>0&&angles.get(frame)!>0){
        cell.dataset.measured=JSON.stringify({angle:angles.get(frame),rotation:JSON.parse(cell.dataset.rotation!),
          frame,board:Number(document.getElementById('diffraction-panel')!.dataset.revision)});
      }
    }).observe(readout,{attributes:true,attributeFilter:['data-state']});
  });
  await bar.locator('button').click();
  await expect(cell).toHaveAttribute('data-measured',/.+/,{timeout:30000});
  await bar.locator('button').click();
  const {frame,board,angle,rotation}=JSON.parse((await cell.getAttribute('data-measured'))!);
  expect(frame).toBe(board);
  const t=angle*Math.PI/180;
  for(let i=0;i<3;i++)expect(rotation[i]).toBeCloseTo(initial[i]*Math.cos(t)+initial[6+i]*Math.sin(t),7);
  const final=await page.locator('#readout').evaluate(el=>JSON.parse(el.dataset.state!).revision);
  await expect(cell).toHaveAttribute('data-revision',String(final),{timeout:15000});
  await expect(panel).toHaveAttribute('data-revision',String(final));
  const stopped=await cell.getAttribute('data-rotation');
  const x=page.locator('[data-joint="xy.x"]');
  await x.fill('4');await x.press('Tab');
  await expect(panel).toHaveAttribute('data-illumination','outside',{timeout:15000});
  await expect(cell).toHaveAttribute('data-rotation',stopped!);
  await expect(cell.locator('polygon')).toHaveCount(0);
  await page.locator('#dp-model').evaluate((el:HTMLSelectElement)=>{el.value='primitive';el.dispatchEvent(new Event('change'));});
  await expect(cell.locator('.cell-atom')).toHaveCount(0);
});
