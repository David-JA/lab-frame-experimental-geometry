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
