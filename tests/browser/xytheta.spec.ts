import {test,expect,type Page} from '@playwright/test';
import {existsSync,readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

const state=(page:Page)=>page.locator('#readout').evaluate(el=>JSON.parse(el.dataset.state!));
const swap=async(page:Page)=>{
  await page.locator('#stage-open').click();
  await page.locator('#stage-apply').click();
};

test.beforeEach(async({page})=>{
  await page.goto('http://127.0.0.1:4173/');
  await expect(page.locator('#stage-height')).toContainText('120 mm');
});

test('preview, cancel, apply and undo with the live diffraction panel',async({page},info)=>{
  const panel=page.locator('#diffraction-panel'),dialog=page.locator('#stage-preview');
  await page.locator('#open-diffraction').click();
  await expect(panel).toHaveAttribute('data-integration','resolved');
  await page.locator('#dp-spots').selectOption('2,0,0');
  await page.locator('#dp-lock').click();
  await expect(page.locator('#dp-region')).toHaveAttribute('data-state','resolved');
  const before=await state(page);
  await page.locator('#stage-open').click();
  await expect(dialog).toBeVisible();
  await expect(page.locator('#stage-choice')).toContainText('132 mm · 仅作模拟');
  for(const part of ['center','target']){
    await expect(page.locator('#stage-'+part+' tr').nth(1).locator('td')).toHaveText(['1380','1392','+12']);
  }
  await expect(page.locator('#stage-offset')).toContainText('Y +12 mm');
  await dialog.screenshot({path:info.outputPath('preview.png')});
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await state(page)).toEqual(before);
  await expect(page.locator('#dp-lock')).toHaveAttribute('aria-pressed','true');
  await swap(page);
  await expect(page.locator('#stage-height')).toContainText('仅作模拟');
  await expect(page.locator('#beam-offset')).toContainText('Y 12 mm');
  await expect(panel).toHaveAttribute('data-illumination','outside');
  await expect(panel).toHaveAttribute('data-spot-count','0');
  await expect(page.locator('#dp-lock')).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('#dp-region')).toBeHidden();
  const after=await state(page);
  expect(after.revision).toBe(before.revision+1);
  await expect(panel).toHaveAttribute('data-revision',String(after.revision));
  const diag=await page.locator('#diagnostics').evaluate(el=>JSON.parse(el.dataset.diagnostics!));
  expect(diag.rendered_revision).toBe(after.revision);
  expect(diag.max_world_matrix_error).toBeLessThan(1e-8);
  await page.locator('#stage-undo').click();
  expect((await state(page)).snapshot).toEqual(before.snapshot);
  await expect(panel).toHaveAttribute('data-illumination','lit');
  await expect(page.locator('#stage-undo')).toBeHidden();
  await expect(page.locator('#dp-lock')).toHaveAttribute('aria-pressed','false');
});

test('saved scene survives reload, reverse preview and a manual offline Z edit',async({page},info)=>{
  test.skip(!existsSync('build-cli/labgeo.mjs'),'Run npm run build:cli first');
  const cli=(...args:string[])=>JSON.parse(execFileSync(process.execPath,['build-cli/labgeo.mjs',...args],{encoding:'utf8'})).summary;
  cli('create','examples/cli/xytheta-lab.json','--out',info.outputPath('base'));
  await page.locator('#open-config').click();
  await page.locator('#file').setInputFiles(info.outputPath('base','scene.json'));
  await page.locator('#apply-file').click();await page.locator('#close-drawer').click();
  await expect(page.locator('#beam-offset')).toContainText('Y 0 mm');
  await swap(page);
  const saved=(await state(page)).snapshot;
  await page.locator('#open-config').click();
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#export').click()]);
  const file=info.outputPath('simulated.json');
  await download.saveAs(file);
  expect(JSON.parse(readFileSync(file,'utf8'))).toEqual(saved);
  expect(saved.assembly.description).toContain('132 mm · 仅作模拟');
  const reload=async(path:string)=>{
    await page.locator('#file').setInputFiles(path);
    await page.locator('#apply-file').click();
    await page.locator('#close-drawer').click();
    await expect(page.locator('#stage-undo')).toBeHidden();
    await expect(page.locator('#stage-height')).toContainText('132 mm · 仅作模拟');
  };
  await reload(file);
  expect((await state(page)).snapshot).toEqual(saved);
  await page.locator('#stage-open').click();
  await expect(page.locator('#stage-center tr').nth(1).locator('td')).toHaveText(['1392','1380','-12']);
  await page.locator('#stage-cancel').click();
  await page.locator('#open-config').click();
  await page.locator('#reset').click();
  const out=info.outputPath('manual');
  cli('edit',file,'examples/cli/xytheta-z188.json','--out',out);
  for(const [path,y,status] of [[info.outputPath('base','scene.json'),1380,'lit'],[file,1392,'outside'],[info.outputPath('manual','scene.json'),1380,'lit']] as const){
    const {active}=cli('inspect',path,'examples/cli/query.json');
    expect(active.center_mm[1]).toBeCloseTo(y,8);
    expect(active.illumination.status).toBe(status);
  }
  await reload(info.outputPath('manual','scene.json'));
  await expect(page.locator('#beam-offset')).toContainText('Y 0 mm');
  expect((await state(page)).snapshot.experiment_state.joints['z_stage.z']).toBe(188);
});

test('compact preview pauses motion and sample changes invalidate undo',async({page},info)=>{
  await page.setViewportSize({width:390,height:844});
  const toggle=page.locator('#motion-theta [data-action="motion-toggle"]');
  await toggle.click();
  await expect(toggle).toHaveText('暂停');
  await page.locator('#stage-open').click();
  const dialog=page.locator('#stage-preview');
  await expect(toggle).toHaveText('开始');
  expect(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth)).toBe(true);
  await dialog.screenshot({path:info.outputPath('mobile.png')});
  await page.locator('#stage-apply').click();
  await expect(page.locator('#stage-undo')).toBeVisible();
  await page.screenshot({path:info.outputPath('applied.png')});
  await page.locator('#sample-model').selectOption('large');
  await expect(page.locator('#stage-undo')).toBeHidden();
  await expect(page.locator('#stage-height')).toContainText('132 mm');
  await page.locator('#open-config').click();
  await page.locator('#reset').click();await page.locator('#close-drawer').click();
  await expect(page.locator('#stage-height')).toContainText('120 mm');
});

test('incompatible notes or a rotated lift block only the swap before preview',async({page})=>{
  const current=(await state(page)).snapshot;
  for(const problem of ['说明','安装基准']){
    const c=structuredClone(current);
    if(problem==='说明')c.assembly.description+='当前已对中，保持原读数即可。';
    else c.assembly.frames.find((f:{id:string})=>f.id==='Z0').mount.quaternion_xyzw=[0,0,0,1];
    await page.locator('#open-config').click();
    await page.locator('#file').setInputFiles({name:'variant.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(c))});
    await page.locator('#apply-file').click();await page.locator('#close-drawer').click();
    expect((await state(page)).snapshot).toEqual(c);
    await expect(page.locator('#stage-open')).toBeDisabled();
    await expect(page.locator('#stage-note')).toContainText(problem);
    const x=page.locator('[data-joint="xy.x"]');
    await x.fill('1');await x.press('Tab');
    expect((await state(page)).snapshot.experiment_state.joints['xy.x']).toBe(1);
    await expect(page.locator('#stage-note')).toContainText(problem);
  }
});

test('late results from the previous assembly cannot repaint after apply or undo',async({page})=>{
  // Hold real worker replies at the delivery boundary, then deliver them out of order.
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(request){
      const receive=this.onmessage;
      if(receive&&request.config){
        this.onmessage=event=>{
          const n=Number(document.body.dataset.held??0)+1;
          document.body.dataset.held=String(n);
          window.addEventListener('release-'+n,()=>receive.call(this,event),{once:true});
        };
      }
      send.call(this,request);
    };
  });
  const panel=page.locator('#diffraction-panel');
  await page.locator('#open-diffraction').click();
  await expect(page.locator('body')).toHaveAttribute('data-held','1');
  await swap(page);
  await expect(page.locator('body')).toHaveAttribute('data-held','2');
  await page.evaluate(()=>window.dispatchEvent(new Event('release-1')));
  await expect(panel).toHaveAttribute('aria-busy','true');
  await expect(panel).not.toHaveAttribute('data-illumination','lit');
  await page.locator('#stage-undo').click();
  await expect(page.locator('body')).toHaveAttribute('data-held','3');
  await page.evaluate(()=>window.dispatchEvent(new Event('release-3')));
  await expect(panel).toHaveAttribute('data-illumination','lit');
  const fresh=await panel.getAttribute('data-result');
  await page.evaluate(()=>window.dispatchEvent(new Event('release-2')));
  expect(await panel.getAttribute('data-result')).toBe(fresh);
  await expect(panel).toHaveAttribute('data-revision',String((await state(page)).revision));
});
