import { test, expect, type Page } from '@playwright/test';

async function stage(page:Page){
  await page.locator('#expand-devices').click();
  const card=page.locator('.device-card').filter({has:page.locator('[data-joint="theta.angle"]')});
  const id=await card.getAttribute('data-device');
  await page.locator('.device-tree-row[data-device="'+id+'"]').click();
  return card.locator('.motion-runner');
}

test('device sidebar preserves controls, scroll, motion and independent board',async({page})=>{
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
