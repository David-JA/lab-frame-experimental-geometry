import {test,expect} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import {existsSync,writeFileSync} from 'node:fs';

test('web snapshot → offline edit → web import',async({page},info)=>{
  test.skip(!existsSync('build-cli/labgeo.mjs'),'Run npm run build:cli first');
  await page.goto('http://127.0.0.1:4173/');
  await page.locator('#open-config').click();
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'保存配置文件'}).click()]);
  const scene=info.outputPath('scene.json'),edit=info.outputPath('edit.json'),out=info.outputPath('changed');
  await download.saveAs(scene);
  writeFileSync(edit,JSON.stringify({api_version:1,joints:{'xy.x':{value:1,unit:'mm'}}}));
  execFileSync(process.execPath,['build-cli/labgeo.mjs','edit',scene,edit,'--out',out]);
  await page.locator('#file').setInputFiles(info.outputPath('changed','scene.json'));
  await expect(page.locator('#apply-file')).toBeEnabled();
  await page.locator('#apply-file').click();
  const state=JSON.parse((await page.locator('#readout').getAttribute('data-state'))!);
  expect(state.snapshot.experiment_state.joints['xy.x']).toBe(1);
});

test('offline screenshots and interactive presets share scale, layers and sample pose',async({page},info)=>{
  test.skip(!existsSync('build-cli/viewer.js'),'Run npm run build:cli first');
  test.setTimeout(140000);
  const cli=(...args:string[])=>JSON.parse(execFileSync(process.execPath,['build-cli/labgeo.mjs',...args],
    {encoding:'utf8',timeout:60000})).summary;
  await page.goto('http://127.0.0.1:4173/');
  await page.addStyleTag({content:'#viewport{width:960px!important;height:640px!important;flex:none!important}'});
  for(const preset of ['apparatus','illumination','macro']){
    const dest=info.outputPath(preset);
    const sample=preset==='macro'?'cylinder':'plate';
    cli('create','examples/cli/'+sample+'.json','--out',dest);
    const scene=info.outputPath(preset,'scene.json');
    const {view}=cli('screenshot',scene,'examples/cli/'+preset+'.json','--out',dest+'-shot');
    await page.locator('#open-config').click();
    await page.locator('#file').setInputFiles(scene);
    await page.locator('#apply-file').click();
    await page.locator('#close-drawer').click();
    await page.locator('#coordinate-diagnostics').setChecked(view.diagnostic_layers.enabled);
    if(view.diagnostic_layers.enabled)await page.locator('#diagnostic-preset').selectOption('devices');
    await page.locator('#camera-'+preset).click();
    await expect(page.locator('#camera-'+preset)).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('.scale span')).toHaveText(view.scale_label);
    const labelDistance=Number(view.scale_label.match(/≈ (.+) mm/)[1]);
    const width=await page.locator('.scale i').evaluate(el=>parseFloat((el as HTMLElement).style.width));
    expect(labelDistance/width).toBeCloseTo(view.mm_per_css_px_at_target,4);
    const d=JSON.parse((await page.locator('#diagnostics').getAttribute('data-diagnostics'))!);
    expect(d.rendered_sample).toEqual(view.rendered_sample);
    expect(d.diagnostic_layers).toEqual(view.diagnostic_layers);
    expect(d.selected_device_id).toBe(view.selected_device_id);
  }
});
