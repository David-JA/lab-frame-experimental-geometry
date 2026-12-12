import { test, expect, type Page } from '@playwright/test';

for(const first of ['gaussian_3d','uniform_sphere_3d']){
  test('LAB preset paints real signal without manual adjustments: '+first,async({page})=>{
    await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
    const panel=page.locator('#diffraction-panel'),select=page.locator('#dp-intensity');
    const snapshot=()=>page.locator('#readout').evaluate(el=>JSON.parse(el.dataset.state!).snapshot);
    const before=await snapshot();
    await expect(select).toHaveValue('gaussian_3d');
    expect(await select.locator('option').evaluateAll(opts=>opts.map(o=>(o as HTMLOptionElement).value))).toEqual(['gaussian_3d','uniform_sphere_3d']);
    expect(before.diffraction.intensity_model).toMatchObject({kind:'gaussian_3d',sigma_g_invA:.02});
    expect(before.diffraction.intensity_model.gray_max).toBeUndefined();
    const visibleFrame=async()=>{
      await expect(panel).toHaveAttribute('data-integration','resolved');
      // Read the intensity raster alone. Labels and the direct-beam cross cannot pass this test.
      const peak=await page.locator('.diffraction-intensity').evaluate(async el=>{
        const image=new Image();image.src=el.getAttribute('href')!;await image.decode();
        const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
        const ctx=canvas.getContext('2d')!;ctx.drawImage(image,0,0);
        return ctx.getImageData(0,0,image.width,image.height).data.reduce((m,x,i)=>i%4===0?Math.max(m,x):m,0);
      });
      await expect(page.locator('#dp-auto')).toHaveAttribute('aria-pressed','true');
      expect(peak).toBe(255);
      await expect(panel.locator('.diffraction-hkl-label')).toHaveCount(8);
    };
    if(first==='uniform_sphere_3d')await select.selectOption(first);
    await visibleFrame();
    const initial=await snapshot();
    expect(initial.assembly).toEqual(before.assembly);expect(initial.experiment_state).toEqual(before.experiment_state);
    await page.locator('#dp-spots').selectOption('2,0,0');await page.locator('#dp-lock').click();
    await expect(page.locator('#dp-region')).toHaveAttribute('data-state','resolved');
    const local=await page.locator('#dp-region').evaluate(el=>JSON.parse(el.dataset.result!));
    expect(local.sum).toBeGreaterThan(0);
    // A nearly uniform disk can have mean + 3σ above its brightest sample.
    expect(Math.max(...local.reflections.map((r:{peak:number})=>r.peak))/local.gray).toBeGreaterThan(.6);
    const localGray=page.locator('#dp-lock-gray');
    await localGray.fill('12');await localGray.press('Tab');
    await page.locator('#dp-lock').click();
    const width=page.locator(first==='gaussian_3d'?'#dp-sigma':'#dp-diameter');
    await page.locator('#dp-width-down').click();const changed=await width.inputValue();
    await page.locator('#dp-gray-max').fill('12');await page.locator('#dp-gray-max').press('Tab');
    await select.selectOption(first==='gaussian_3d'?'uniform_sphere_3d':'gaussian_3d');await visibleFrame();
    await page.locator('#dp-spots').selectOption('2,0,0');await page.locator('#dp-lock').click();
    await expect(page.locator('#dp-region')).toHaveAttribute('data-state','resolved');
    expect(Number(await localGray.inputValue())).toBeLessThan(.01);
    await select.selectOption(first);
    await expect(localGray).toHaveValue('12');
    await expect(width).toHaveValue(changed);expect((await snapshot()).diffraction.intensity_model.gray_max).toBe(12);
    await page.locator('#dp-display-threshold').fill('50');await page.locator('#dp-display-threshold').press('Tab');
    await page.locator('#dp-width-default').click();
    await expect(page.locator('#dp-region')).toHaveAttribute('data-state','resolved');
    expect(Number(await localGray.inputValue())).toBeCloseTo(local.gray,7);
    await page.locator('#dp-lock').click();await visibleFrame();
    await expect(page.locator('#dp-display-threshold')).toHaveValue('0');
    await page.locator('#dp-reset').click();await visibleFrame();
    expect((await snapshot()).diffraction).toEqual(initial.diffraction);
  });
}

test('old snapshots preview as Gaussian without rewriting source data or reusing the old spot diameter',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  const select=page.locator('#dp-intensity'),panel=page.locator('#diffraction-panel');
  const snapshot=()=>page.locator('#readout').evaluate(el=>JSON.parse(el.dataset.state!).snapshot);
  const restore=async(c:unknown)=>{
    await page.locator('#open-config').click();
    await page.locator('#json-settings').evaluate(el=>(el as HTMLDetailsElement).open=true);
    await page.locator('#config').fill(JSON.stringify(c));await page.locator('#restore').click();
    await page.locator('#close-drawer').click();
  };
  const original=await snapshot(),old=structuredClone(original);
  delete old.diffraction.intensity_model;old.diffraction.spot_diameter_invA=.001;
  await restore(old);await expect(select).toHaveValue('gaussian_3d');
  await expect(panel).toHaveAttribute('data-integration','resolved');
  await expect(page.locator('#dp-sigma')).toHaveValue('0.02');
  await expect(page.locator('.diffraction-hkl-label')).toHaveCount(8);
  await page.locator('#dp-spots').selectOption('2,0,0');await page.locator('#dp-lock').click();
  await expect(page.locator('#dp-region')).toHaveAttribute('data-state','resolved');
  expect(await snapshot()).toEqual(old);
  await page.locator('#dp-lock').click();await select.selectOption('uniform_sphere_3d');
  await expect(page.locator('#dp-diameter')).toHaveValue('0.1');
  await expect(page.locator('.diffraction-hkl-label')).toHaveCount(8);
  await select.selectOption('gaussian_3d');
  expect((await snapshot()).diffraction.spot_diameter_invA).toBe(.001);
  const explicit=structuredClone(original);
  explicit.diffraction.intensity_model={kind:'uniform_sphere_3d',gray_max:.018};explicit.diffraction.spot_diameter_invA=.04;
  await restore(explicit);
  await expect(select).toHaveValue('uniform_sphere_3d');await expect(page.locator('#dp-gray-max')).toHaveValue('0.018');
  await expect(page.locator('#dp-diameter')).toHaveValue('0.04');expect(await snapshot()).toEqual(explicit);
  delete old.diffraction;await restore(old);
  await expect(select).toHaveValue('gaussian_3d');await expect(panel).toHaveAttribute('data-integration','resolved');
  expect((await snapshot()).diffraction).toBeUndefined();
});

test('Broad-spot usability: adaptive grouping, honest raw mode, matching and one-shot brightness',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  await page.locator('#dp-reference').evaluate(el=>(el as HTMLDetailsElement).open=true);await page.locator('#dp-demo').click();await page.locator('#dp-reference').evaluate(el=>(el as HTMLDetailsElement).open=false);
  const panel=page.locator('#diffraction-panel'),result=()=>panel.evaluate(el=>JSON.parse((el as HTMLElement).dataset.result!));
  await page.locator('#dp-intensity').selectOption('gaussian_3d');await page.locator('#dp-sigma').fill('0.01');await page.locator('#dp-sigma').press('Tab');
  await expect(panel).toHaveAttribute('data-integration','resolved');
  const broad=await result();expect(broad.sampling_stride).toBeGreaterThan(1);expect(broad.raw_sum).toBeNull();expect(broad.integrated_sum).toBeGreaterThan(0);expect(broad.preview_sum).toBeCloseTo(broad.integrated_sum,7);
  await expect(page.locator('#dp-status')).toContainText('组内细节未解析');
  await page.locator('#dp-fit-gray').click();const fitted=await result();expect(fitted.gray_max).toBeGreaterThan(0);expect(fitted.integrated_sum).toBe(broad.integrated_sum);
  await page.locator('#dp-energy').fill('100');await page.locator('#dp-energy').press('Tab');await expect(panel).toHaveAttribute('data-integration','resolved');expect((await result()).gray_max).toBe(fitted.gray_max);
  await page.locator('#dp-sampling').selectOption('raw');await expect(panel).toHaveAttribute('data-integration','unresolved');await expect(page.locator('#dp-status')).toContainText('预算');await expect(page.locator('#dp-status')).not.toContainText('Nonfinite');
  const beforeFailedFit=(await result()).gray_max;await page.locator('#dp-fit-gray').click();await expect(page.locator('#dp-status')).toContainText('积分尚未完成');expect((await result()).gray_max).toBe(beforeFailedFit);
  await page.locator('#dp-sampling').selectOption('adaptive');await expect(panel).toHaveAttribute('data-integration','resolved');
  await page.locator('#dp-width-default').click();await expect(page.locator('#dp-sigma')).toHaveValue('0.02');
  await page.locator('#dp-width-down').click();expect(Number(await page.locator('#dp-sigma').inputValue())).toBeCloseTo(.016,10);
  await page.locator('#dp-width-up').click();expect(Number(await page.locator('#dp-sigma').inputValue())).toBeCloseTo(.02,10);
  await page.locator('#dp-match-width').click();await expect(page.locator('#dp-intensity')).toHaveValue('uniform_sphere_3d');expect(Number(await page.locator('#dp-diameter').inputValue())).toBeCloseTo(4*Math.sqrt(Math.log(2))*.02,7);
  await page.locator('#dp-match-width').click();await expect(page.locator('#dp-intensity')).toHaveValue('gaussian_3d');expect(Number(await page.locator('#dp-sigma').inputValue())).toBeCloseTo(.02,10);
  await page.locator('#dp-sigma').fill('0.01');await page.locator('#dp-sigma').press('Tab');await page.locator('#dp-fit-gray').click();
  await panel.evaluate(el=>el.scrollTop=0);await page.screenshot({path:'artifacts/issue3-usability/desktop.png'});
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:'artifacts/issue3-usability/mobile.png',fullPage:true});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(errors).toEqual([]);
});

test('Issue 3 A: 3D integrated modes preserve fixed scale, raw totals, configuration and narrow layout',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  await page.locator('#dp-reference').evaluate(el=>(el as HTMLDetailsElement).open=true);await page.locator('#dp-demo').click();
  await page.locator('#dp-reference').evaluate(el=>(el as HTMLDetailsElement).open=false);
  const panel=page.locator('#diffraction-panel'),result=()=>panel.evaluate(el=>JSON.parse((el as HTMLElement).dataset.result!));
  const snapshot=()=>page.locator('#readout').evaluate(el=>JSON.parse((el as HTMLElement).dataset.state!).snapshot);
  await page.locator('#dp-intensity').selectOption('gaussian_3d');
  // Explicitly request a narrow peak for the raw-pixel conservation check.
  await page.locator('#dp-sigma').fill('0.001');await page.locator('#dp-sigma').press('Tab');
  await expect(panel).toHaveAttribute('data-integration','resolved');await expect(page.locator('.diffraction-intensity')).toHaveCount(1);
  expect((await result()).raw_sum).toBeGreaterThan(0);expect((await result()).preview_sum).toBeCloseTo((await result()).raw_sum,7);
  await expect(page.locator('#dp-diameter')).toBeDisabled();
  await page.locator('#dp-gray-max').fill('25');await page.locator('#dp-gray-max').press('Tab');
  const before=await result();await page.locator('#dp-display-threshold').fill('100000');await page.locator('#dp-display-threshold').press('Tab');
  expect((await result()).raw_sum).toBe(before.raw_sum);
  await page.locator('#dp-display-threshold').fill('0');await page.locator('#dp-display-threshold').press('Tab');
  const valid=await snapshot();await page.locator('#dp-sigma').fill('0');await page.locator('#dp-sigma').press('Tab');expect(await snapshot()).toEqual(valid);
  await page.locator('#dp-sigma').fill('0.0004');await page.locator('#dp-sigma').press('Tab');
  await expect(panel).toHaveAttribute('data-integration','resolved');
  const centred=await snapshot(),centredSum=(await result()).raw_sum,moved=structuredClone(centred);moved.experiment_state.joints['rotary.phi']+=.05;
  const apply=async(c:unknown)=>{await page.locator('#open-config').click();await page.locator('#json-settings').evaluate(el=>(el as HTMLDetailsElement).open=true);await page.locator('#config').fill(JSON.stringify(c));await page.locator('#restore').click();await page.locator('#close-drawer').click();};
  await apply(moved);await expect(panel).toHaveAttribute('data-integration','resolved');expect((await result()).raw_sum).toBeLessThan(centredSum);expect((await result()).gray_max).toBe(25);await apply(centred);
  await page.locator('#dp-spots').selectOption('2,0,0');await expect(page.locator('#dp-detail')).toContainText('原始像素和');
  await panel.evaluate(el=>el.scrollTop=0);await page.screenshot({path:'artifacts/issue3-forward/ui-desktop.png'});
  // Use a narrow integrated sphere to exercise the raw-pixel path as well.
  await page.locator('#dp-intensity').selectOption('uniform_sphere_3d');await page.locator('#dp-diameter').fill('0.0008');await page.locator('#dp-diameter').press('Tab');
  await expect(panel).toHaveAttribute('data-integration','resolved');
  await expect(page.locator('#dp-sigma')).toBeDisabled();expect((await result()).raw_sum).toBeGreaterThan(0);
  await page.locator('#dp-intensity').selectOption('gaussian_3d');await expect(page.locator('#dp-sigma')).toHaveValue('0.0004');
  await page.locator('#dp-reset').click();await expect(page.locator('#dp-intensity')).toHaveValue('gaussian_3d');await expect(page.locator('#dp-sigma')).toHaveValue('0.02');
  await page.locator('#dp-gray-max').fill('25');await page.locator('#dp-gray-max').press('Tab');
  await page.setViewportSize({width:390,height:844});await panel.evaluate(el=>el.scrollTop=0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:'artifacts/issue3-forward/ui-mobile.png',fullPage:true});
  await expect(page.locator('#dp-gray-max')).toHaveValue('25');expect(errors).toEqual([]);
  await page.locator('#dp-sigma').fill('1e-110');await page.locator('#dp-sigma').press('Tab');
  await expect(panel).toHaveAttribute('aria-busy','false');expect(await panel.getAttribute('data-integration')).toBeNull();expect(await panel.getAttribute('data-raw-sum')).toBeNull();expect(await panel.getAttribute('data-preview-sum')).toBeNull();
  await page.locator('#dp-sigma').fill('0.001');await page.locator('#dp-sigma').press('Tab');await expect(panel).toHaveAttribute('data-integration','resolved');
  console.log('3D image compute ms:',await panel.getAttribute('data-compute-ms'));
});

async function positionSupport(page:Page,axis:'X'|'Z',value:number){
  await page.locator('#expand-devices').click();await page.locator('.device-tree-row[data-device="detector_support"]').click();
  await page.locator('#placement-detector_support').evaluate(el=>(el as HTMLDetailsElement).open=true);
  const input=page.getByRole('spinbutton',{name:'探测器支撑架 · LAB '+axis+' / mm',exact:true});
  await input.fill(String(value));await input.press('Tab');
}

test('DP07–DP09: live diffraction, scene parameters, no illumination, restore and collapsed lifecycle',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:4173/');
  const panel=page.locator('#diffraction-panel');await expect(panel).toBeHidden();
  await page.locator('#open-diffraction').click();await expect(panel).toBeVisible();
  await expect(page.locator('#dp-diameter')).toHaveValue('0.1');
  await expect(page.locator('#dp-cell-a')).toHaveValue('3.59033485');
  await expect(panel).toHaveAttribute('data-illumination','lit');
  await expect(page.locator('#dp-light-info')).toContainText('高度 0 mm');
  await page.locator('#dp-demo').evaluate(el=>(el.closest('details') as HTMLDetailsElement).open=true);
  await page.locator('#dp-demo').click();
  await expect(panel).toHaveAttribute('data-illumination','lit');
  await expect(page.locator('#dp-spots')).toContainText('(2 0 0)');
  await expect(panel.locator('.diffraction-spot')).toHaveCount(0);
  const raster=panel.locator('.diffraction-intensity'),originalMap=await raster.getAttribute('href');
  await expect(page.locator('#dp-plot > rect').first()).toHaveAttribute('fill','#000000');
  await expect(panel.locator('.diffraction-key')).toContainText('越亮');
  expect(originalMap).toMatch(/^data:image/);
  await page.locator('#dp-spots').selectOption('2,0,0');await expect(page.locator('#dp-detail')).toContainText('原始像素');
  expect(await raster.getAttribute('href')).toBe(originalMap);await expect(panel.locator('.diffraction-selection')).toHaveCount(0);
  await page.locator('#dp-energy').fill('110');await page.locator('#dp-energy').press('Tab');
  await expect(page.locator('#dp-energy')).toHaveValue('110');
  await page.locator('#dp-energy').fill('0');await page.locator('#dp-energy').press('Tab');
  await expect(page.locator('#dp-energy')).toHaveValue('110');
  await page.locator('#dp-advanced').evaluate(el=>(el as HTMLDetailsElement).open=true);
  await page.locator('#dp-labels').uncheck();await page.locator('#dp-objects').click();
  await expect(page.locator('#dp-energy')).toHaveValue('110');await expect(page.locator('#dp-labels')).not.toBeChecked();
  await page.locator('#dp-april').click();await expect(page.locator('#dp-labels')).not.toBeChecked();
  await page.locator('#dp-demo').click();await expect(page.locator('#dp-spots')).toContainText('(2 0 0)');
  const current=()=>page.locator('#readout').evaluate(el=>JSON.parse((el as HTMLElement).dataset.state!).snapshot);
  const result=()=>panel.evaluate(el=>JSON.parse((el as HTMLElement).dataset.result!));
  const first=(await result()).spots.find((s:{hkl:number[]})=>s.hkl.join()==='2,0,0');
  await positionSupport(page,'Z',1600);
  await expect(panel).toHaveAttribute('data-integration','resolved');
  expect((await result()).spots.find((s:{hkl:number[]})=>s.hkl.join()==='2,0,0').u).not.toBeCloseTo(first.u,2);
  expect((await current()).assembly.frames.find((f:{id:string})=>f.id==='D_support').mount.position_mm[2]).toBe(1600);
  await page.locator('#dp-advanced').evaluate(el=>(el as HTMLDetailsElement).open=true);
  await page.locator('#dp-cell-a').fill('4');await page.locator('#dp-cell-a').press('Enter');
  const cubic=(await current()).devices.devices.find((d:{id:string})=>d.id==='sample').crystal.cell;
  expect([cubic.a,cubic.b,cubic.c]).toEqual([4,4,4]);await expect(page.locator('#dp-spacing')).toHaveText(String(Number((4/Math.sqrt(3)).toFixed(8))));
  const valid=await current();await page.locator('#dp-cell-a').fill('0');await page.locator('#dp-cell-a').press('Tab');
  await expect(page.locator('#dp-cell-a')).toHaveValue('4');expect(await current()).toEqual(valid);
  await page.screenshot({path:'artifacts/lattice-editor.png'});
  const skew=structuredClone(valid);skew.devices.devices.find((d:{id:string})=>d.id==='sample').crystal.cell.b=4.2;skew.diffraction.reflection_model='primitive';
  await page.locator('#open-config').click();await page.locator('#json-settings > summary').click();await page.locator('#config').fill(JSON.stringify(skew));await page.locator('#restore').click();await page.locator('#close-drawer').click();
  await page.locator('#dp-cell-a').fill('4.1');await page.locator('#dp-cell-a').press('Tab');
  const skewEdited=await current();expect(skewEdited.devices.devices.find((d:{id:string})=>d.id==='sample').crystal.cell).toEqual({...skew.devices.devices.find((d:{id:string})=>d.id==='sample').crystal.cell,a:4.1});
  expect(skewEdited.experiment_state).toEqual(skew.experiment_state);expect(await page.locator('#dp-spacing').evaluate(el=>el.tagName)).toBe('OUTPUT');
  await page.locator('#dp-demo').click();await expect(page.locator('#dp-spots')).toContainText('(2 0 0)');
  await page.locator('#dp-intensity').selectOption('uniform_sphere_3d');
  await page.locator('#dp-diameter').fill('0.001');await page.locator('#dp-diameter').press('Tab');
  expect((await current()).diffraction.spot_diameter_invA).toBe(0.001);
  await page.locator('#expand-devices').click();await page.locator('.device-tree-row[data-device="rotary"]').click();
  const motor=page.locator('#device-rotary .motion-runner');await motor.getByRole('combobox').selectOption('rotary.phi');await motor.getByRole('textbox').fill('+20');await motor.locator('button').click();
  await expect.poll(async()=>(await current()).experiment_state.joints['rotary.phi']).toBeGreaterThan(6);await motor.locator('button').click();
  await expect.poll(async()=>Number(await panel.getAttribute('data-revision'))).toBe(await page.locator('#readout').evaluate(el=>JSON.parse((el as HTMLElement).dataset.state!).revision));
  await expect(page.locator('#dp-spots')).not.toContainText('(2 0 0)');
  await page.locator('#dp-demo').click();await expect(panel).toHaveAttribute('data-illumination','lit');
  // Keep the panel open while using actual left-side motor fields.
  await page.locator('#expand-devices').click();await page.locator('.device-tree-row[data-device="hexapod"]').click();
  const input=page.locator('[data-joint="hexapod.x"]');await input.fill('5');await input.press('Tab');
  await expect(panel).toHaveAttribute('data-illumination','outside');await expect(panel).toHaveAttribute('data-spot-count','0');
  await panel.evaluate(el=>el.scrollTop=0);
  await page.screenshot({path:'artifacts/diffraction-outside.png'});
  await page.locator('#dp-demo').click();await expect(panel).toHaveAttribute('data-illumination','lit');
  await page.locator('#dp-advanced').evaluate(el=>(el as HTMLDetailsElement).open=false);await panel.evaluate(el=>el.scrollTop=0);await page.locator('#camera-apparatus').click();
  await page.screenshot({path:'artifacts/diffraction-desktop.png'});
  const ms=Number(await panel.getAttribute('data-compute-ms'));console.log('DP compute ms (cached/current browser):',ms);
  const revision=await panel.getAttribute('data-revision');await page.locator('#dp-close').click();
  await expect(panel).toBeHidden();await expect(page.locator('#open-diffraction')).toBeFocused();
  await page.locator('.device-tree-row[data-device="hexapod"]').click();await input.fill('1');await input.press('Tab');
  expect(await panel.getAttribute('data-revision')).toBe(revision);
  await page.locator('#open-diffraction').click();await expect.poll(async()=>panel.getAttribute('data-revision')).not.toBe(revision);
  const diagnostics=await page.locator('#diagnostics').getAttribute('data-diagnostics');expect(JSON.parse(diagnostics!).max_detector_plane_error_mm).toBeLessThan(1e-8);
  expect(errors).toEqual([]);
});

test('Diffraction inputs: unit steps preserve fractional values and small-unit fields avoid min offsets',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  for(const id of ['energy']){
    const input=page.locator('#dp-'+id),initial=Number(await input.inputValue());
    await input.press('ArrowUp');await input.press('Tab');
    expect(Number(await input.inputValue())).toBeCloseTo(initial+1,7);
    await input.press('ArrowDown');await input.press('Tab');
    expect(Number(await input.inputValue())).toBeCloseTo(initial,7);
  }
  await page.locator('#dp-intensity').selectOption('uniform_sphere_3d');
  const diameter=page.locator('#dp-diameter');await diameter.press('ArrowUp');await diameter.press('Tab');await expect(diameter).toHaveValue('0.11');
  // Step size is 10% of the current sphere diameter.
  await diameter.press('ArrowDown');await diameter.press('Tab');await expect(diameter).toHaveValue('0.099');
  await diameter.fill('0.1');await diameter.press('Tab');await expect(diameter).toHaveValue('0.1');
  await diameter.fill('0');await diameter.press('Tab');await expect(diameter).toHaveValue('0.1');
  await page.locator('#dp-advanced').evaluate(el=>(el as HTMLDetailsElement).open=true);
  await page.locator('#dp-shape').selectOption('box');
  for(const id of ['size-x','size-y','size-z','beam-x','beam-y']){
    const input=page.locator('#dp-'+id),initial=Number(await input.inputValue());
    await input.press('ArrowUp');expect(Number(await input.inputValue())).toBeCloseTo(initial+1,8);
    await input.press('ArrowDown');expect(Number(await input.inputValue())).toBeCloseTo(initial,8);
  }
  await page.locator('#dp-apply-shape').click();
  const snapshot=await page.locator('#readout').evaluate(el=>JSON.parse((el as HTMLElement).dataset.state!).snapshot);
  expect(snapshot.diffraction.sample_shape).toEqual({kind:'box',size_mm:[1.92,1.92,3]});expect(snapshot.diffraction.beam_size_mm).toEqual([0.2,0.2]);
  const spacing=page.locator('#dp-spacing');expect(await spacing.evaluate(el=>el.tagName)).toBe('OUTPUT');
  await page.locator('#dp-h').fill('2');await page.locator('#dp-h').press('Tab');
  expect(Number(await spacing.textContent())).toBeCloseTo(3.59033485/Math.sqrt(6),8);
  expect(await page.locator('#readout').evaluate(el=>JSON.parse((el as HTMLElement).dataset.state!).snapshot)).toEqual(snapshot);
  await expect(page.locator('#dp-apply-spacing')).toHaveCount(0);
  await page.screenshot({path:'artifacts/diffraction-input-steps.png',fullPage:true});
});

test('Derived crystal values: scattering angle follows energy while q follows d, including unreachable and invalid inputs',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  await page.locator('#dp-cell-a').fill('4');await page.locator('#dp-cell-a').press('Enter');
  await page.locator('#dp-energy').fill('12.3984198433');await page.locator('#dp-energy').press('Tab');
  await page.locator('#dp-advanced').evaluate(el=>(el as HTMLDetailsElement).open=true);
  for(const [id,value]of [['h','2'],['k','0'],['l','0']]){await page.locator('#dp-'+id).fill(value);await page.locator('#dp-'+id).press('Tab');}
  await expect(page.locator('#dp-spacing')).toHaveText('2');
  expect(Number(await page.locator('#dp-q').textContent())).toBeCloseTo(Math.PI,6);
  expect(Number(await page.locator('#dp-two-theta').textContent())).toBeCloseTo(28.9550243719,6);
  await page.locator('#dp-energy').fill('24.7968396866');await page.locator('#dp-energy').press('Tab');
  expect(Number(await page.locator('#dp-two-theta').textContent())).toBeCloseTo(14.3615115629,6);await expect(page.locator('#dp-spacing')).toHaveText('2');
  expect(Number(await page.locator('#dp-q').textContent())).toBeCloseTo(Math.PI,6);
  await page.locator('#dp-energy').fill('1');await page.locator('#dp-energy').press('Tab');
  await expect(page.locator('#dp-two-theta')).toHaveText('—');await expect(page.locator('#dp-cell-note')).toContainText('没有可达');
  await expect(page.locator('#dp-spacing')).toHaveText('2');expect(Number(await page.locator('#dp-q').textContent())).toBeCloseTo(Math.PI,6);
  await page.locator('#dp-h').fill('0');await page.locator('#dp-h').press('Tab');
  for(const id of ['spacing','two-theta','q'])await expect(page.locator('#dp-'+id)).toHaveText('—');
  await page.locator('#dp-reset').click();await page.locator('.diffraction-derived').scrollIntoViewIfNeeded();
  await page.screenshot({path:'artifacts/diffraction-derived-conversions.png'});
});

test('Zone skeleton reference separates energy excitation thresholds from detector coverage',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  await page.locator('#dp-reference').evaluate(el=>(el as HTMLDetailsElement).open=true);
  const row=(zone:string,family:string)=>page.locator(`#dp-skeleton-rows tr[data-zone="${zone}"][data-family="${family}"]`);
  const thresholds=()=>page.locator('#dp-skeleton-rows tr').evaluateAll(rows=>rows.map(el=>Number((el as HTMLElement).dataset.threshold)));
  await expect(page.locator('#dp-skeleton-rows tr')).toHaveCount(5);
  const initial=await thresholds();
  // Independent scalar Ewald calculation at lambda=0.1265 A, a=3.59033485 A.
  [0.03920509190854033,0.0783134455577209,0.02941291617213493,0.03920509190854033,0.0783134455577209].forEach((value,i)=>expect(initial[i]).toBeCloseTo(value,12));
  await expect(row('100','{200}').locator('td').nth(2)).toHaveText('4/4');await expect(row('110','{111}').locator('td').nth(2)).toHaveText('4/4');
  await expect(page.locator('#dp-skeleton-result')).toContainText('面板可容纳 8/8');
  await positionSupport(page,'Z',3000);
  expect(await thresholds()).toEqual(initial);
  await expect(row('100','{200}').locator('td').nth(2)).toHaveText('2/4');
  await expect(row('110','{220}').locator('td').nth(2)).toHaveText('0/2');
  await expect(page.locator('#dp-skeleton-result')).toContainText('面板可容纳 5/8');
  await page.locator('#dp-energy').fill('200');await page.locator('#dp-energy').press('Tab');
  expect((await thresholds())[1]).toBeCloseTo(0.03845012015496463,12);
  await page.locator('#dp-reset').click();await page.locator('#dp-reference').scrollIntoViewIfNeeded();
  await page.screenshot({path:'artifacts/diffraction-skeleton-reference.png'});
});

test('Online KaTeX renders formulas, units and reflection details without changing numeric inputs',async({page})=>{
  const external:string[]=[],failed:string[]=[];
  page.on('request',request=>{if(request.url().startsWith('https://cdn.jsdelivr.net/npm/katex@0.19.1/'))external.push(request.url());});
  page.on('requestfailed',request=>{if(request.url().includes('/katex@'))failed.push(request.url());});
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  const panel=page.locator('#diffraction-panel');await expect(panel).toHaveAttribute('data-math-status','ready',{timeout:30000});
  await page.locator('#dp-advanced').evaluate(el=>(el as HTMLDetailsElement).open=true);
  await expect(page.locator('#dp-cell-note .katex')).toHaveCount(1);
  await expect(page.locator('#dp-cell-note annotation')).toHaveText(String.raw`d=\dfrac{a}{\sqrt{h^2+k^2+l^2}}`);
  await expect(page.locator('#dp-cell-a')).toHaveValue('3.59033485');
  await expect(page.locator('#dp-spacing')).toHaveText('2.07288079');
  await page.locator('#dp-cell-a').fill('4');await page.locator('#dp-cell-a').press('Enter');
  await expect(page.locator('#dp-cell-note .katex')).toHaveCount(1);expect(Number(await page.locator('#dp-spacing').textContent())).toBeCloseTo(4/Math.sqrt(3),8);
  await page.locator('#dp-reset').click();await page.locator('#dp-spots').selectOption('0,0,-2');
  await expect(page.locator('#dp-detail .katex-mathml').first()).toBeAttached();
  await expect(page.locator('#dp-detail')).toContainText('原始像素');
  await page.locator('.diffraction-derived').scrollIntoViewIfNeeded();await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:'artifacts/diffraction-katex-desktop.png'});
  await page.locator('#dp-reference').evaluate(el=>(el as HTMLDetailsElement).open=true);
  await expect(page.locator('#dp-skeleton-rows .katex').first()).toBeAttached();
  await expect(panel.locator('.katex-error')).toHaveCount(0);
  expect(external.filter(url=>url.endsWith('/katex.mjs'))).toHaveLength(1);expect(external.filter(url=>url.endsWith('/katex.min.css'))).toHaveLength(1);expect(failed).toEqual([]);
  await page.setViewportSize({width:390,height:844});await page.locator('.diffraction-derived').scrollIntoViewIfNeeded();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'artifacts/diffraction-katex-mobile.png',fullPage:true});
});

test('Diffraction reset restores defaults and compensates sample height while preserving other apparatus motion and crystal orientation',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  const current=()=>page.locator('#readout').evaluate(el=>JSON.parse((el as HTMLElement).dataset.state!).snapshot);
  const baseline=await current(),custom=structuredClone(baseline);
  custom.experiment_state.joints['rotary.phi']=-90;custom.experiment_state.samples.sample.orientation_quaternion_xyzw=[0,0,Math.sin(0.1),Math.cos(0.1)];
  custom.experiment_state.joints['z_stage.z']=199.5;
  custom.assembly.frames.find((f:{id:string})=>f.id==='S').mount.position_mm[2]=2;
  custom.devices.devices.find((d:{id:string})=>d.id==='sample').crystal.cell={a:4,b:4.2,c:4.3,alpha_deg:90,beta_deg:90,gamma_deg:90};
  Object.assign(custom.diffraction,{energy_keV:110,spot_diameter_invA:0.02,reflection_model:'primitive',show_hkl:false,hkl_limit:5,beam_size_mm:[0.5,0.7],sample_shape:{kind:'box',size_mm:[2,3,4]}});
  await page.locator('#open-config').click();await page.locator('#json-settings > summary').click();await page.locator('#config').fill(JSON.stringify(custom));await page.locator('#restore').click();await page.locator('#close-drawer').click();
  await positionSupport(page,'Z',1600);
  await page.locator('#dp-advanced').evaluate(el=>(el as HTMLDetailsElement).open=true);await page.locator('#dp-h').fill('2');await page.locator('#dp-h').press('Tab');
  const beforeReset=await current();await page.locator('#dp-reset').click();const reset=await current();
  expect(reset.diffraction).toEqual(baseline.diffraction);
  expect(reset.experiment_state).toEqual({...custom.experiment_state,joints:{...custom.experiment_state.joints,'z_stage.z':200}});
  expect(reset.devices).toEqual(baseline.devices);
  expect(reset.assembly).toEqual({...beforeReset.assembly,frames:beforeReset.assembly.frames.map((f:{id:string})=>f.id==='S'?baseline.assembly.frames.find((initial:{id:string})=>initial.id==='S'):f)});
  await expect(page.locator('#dp-h')).toHaveValue('1');await expect(page.locator('#dp-labels')).toBeChecked();
  await expect(page.locator('#dp-cell-a')).toHaveValue('3.59033485');await expect(page.locator('#dp-diameter')).toHaveValue('0.1');
  expect(Number(await page.locator('#dp-spacing').textContent())).toBeCloseTo(3.59033485/Math.sqrt(3),8);
  await page.locator('#dp-h').fill('0');await page.locator('#dp-k').fill('0');await page.locator('#dp-l').fill('0');await page.locator('#dp-l').press('Tab');
  await expect(page.locator('#dp-spacing')).toHaveText('—');await expect(page.locator('#dp-cell-note')).toContainText('不能全为零');
  await page.locator('#dp-reset').click();await expect(page.locator('#dp-cell-note')).toContainText('计算');
  await page.locator('#diffraction-panel').evaluate(el=>el.scrollTop=0);await page.screenshot({path:'artifacts/diffraction-reset-desktop.png'});
  const ambiguous=structuredClone(reset);delete ambiguous.diffraction;
  const detector=structuredClone(ambiguous.devices.devices.find((d:{id:string})=>d.id==='detector'));detector.id='detector2';detector.output_frame='D2';ambiguous.devices.devices.push(detector);
  const frame=structuredClone(ambiguous.assembly.frames.find((f:{id:string})=>f.id==='D'));frame.id='D2';ambiguous.assembly.frames.push(frame);
  await page.locator('#open-config').click();await page.locator('#json-settings').evaluate(el=>(el as HTMLDetailsElement).open=true);await page.locator('#config').fill(JSON.stringify(ambiguous));await page.locator('#restore').click();await page.locator('#close-drawer').click();
  await expect(page.locator('#dp-spacing')).toHaveText('—');await expect(page.locator('#dp-cell-note')).toContainText('请先选择');await expect(page.locator('#dp-reset')).toBeDisabled();
  await expect(page.locator('#dp-two-theta')).toHaveText('—');await expect(page.locator('#dp-q')).toHaveText('—');
  await expect(page.locator('#dp-skeleton-rows tr')).toHaveCount(0);await expect(page.locator('#dp-skeleton-context')).toContainText('请先选择');
  await page.locator('#dp-h').fill('2');await page.locator('#dp-h').press('Tab');await expect(page.locator('#dp-spacing')).toHaveText('—');
});

test('DP09: mobile panel is readable and keeps controls reachable',async({page})=>{
  await page.setViewportSize({width:390,height:844});await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  await page.locator('#dp-demo').evaluate(el=>(el.closest('details') as HTMLDetailsElement).open=true);await page.locator('#dp-demo').click();
  await expect(page.locator('#dp-spots')).toContainText('(2 0 0)');await page.locator('#diffraction-panel').scrollIntoViewIfNeeded();
  await page.locator('#dp-demo').evaluate(el=>(el.closest('details') as HTMLDetailsElement).open=false);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'artifacts/diffraction-mobile.png',fullPage:true});
  await page.locator('#dp-advanced').evaluate(el=>(el as HTMLDetailsElement).open=true);
  await page.locator('.diffraction-derived').scrollIntoViewIfNeeded();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'artifacts/diffraction-derived-mobile.png',fullPage:true});
  await page.locator('#dp-reference').evaluate(el=>(el as HTMLDetailsElement).open=true);
  await page.locator('.diffraction-reference-table').scrollIntoViewIfNeeded();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'artifacts/diffraction-skeleton-mobile.png',fullPage:true});
});

test('Laboratory heights: manual six-axis offset moves the seated sample off the fixed beam',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  const panel=page.locator('#diffraction-panel');await expect(panel).toHaveAttribute('data-illumination','lit');
  await page.locator('.device-tree-row[data-device="hexapod"]').click();
  const y=page.locator('[data-joint="hexapod.y"]');await expect(y).toHaveValue('20.5');
  await expect(page.locator('#dp-light-info')).toContainText('高度 0 mm');
  // Gaussian tails also reach the panel. The eight bright labels are a display subset.
  await expect(panel).toHaveAttribute('data-spot-count','32');
  await expect(panel.locator('.diffraction-hkl-label')).toHaveCount(8);
  await page.locator('.device-tree-row[data-device="rotary"]').click();
  const phi=page.locator('[data-joint="rotary.phi"]');await phi.fill(String(Math.asin(0.1265/3.59033485)*180/Math.PI));await phi.press('Tab');
  await expect(page.locator('#dp-spots')).toContainText('(2 0 0)');await page.locator('#camera-apparatus').click();
  await page.screenshot({path:'artifacts/height-aligned-preview.png'});
  const snapshot=await page.locator('#readout').evaluate(el=>JSON.parse((el as HTMLElement).dataset.state!).snapshot);
  expect(snapshot.assembly.frames.find((f:{id:string})=>f.id==='R').mount.position_mm[1]).toBe(718);
  expect(snapshot.experiment_state.joints['z_stage.z']).toBe(200);
  await page.locator('.device-tree-row[data-device="hexapod"]').click();
  await y.fill('18');await y.press('Tab');
  await expect(panel).toHaveAttribute('data-illumination','outside');await expect(page.locator('#dp-light-info')).toContainText('高度 -2.5 mm');
  await expect(page.locator('#dp-status')).toContainText('光束未照到样品');await page.screenshot({path:'artifacts/height-physical-miss.png'});
  await y.fill('20.5');await y.press('Tab');await expect(panel).toHaveAttribute('data-illumination','lit');await expect(page.locator('#dp-spots')).toContainText('(2 0 0)');
});

test('Sample model switches the rendered body and illumination and survives a snapshot round trip',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');
  const selector=page.getByRole('combobox',{name:'样品模型'}),panel=page.locator('#diffraction-panel');
  const current=()=>page.locator('#readout').evaluate(el=>JSON.parse(el.dataset.state!).snapshot);
  const rendered=()=>page.locator('#diagnostics').evaluate(el=>JSON.parse(el.dataset.diagnostics!).rendered_sample);
  const size=async()=>((await rendered()).size_s_mm as number[]).map(v=>Number(v.toFixed(6)));
  const sampleHeight=async()=>Number((await rendered()).center_lab_mm[1].toFixed(6));
  const baseline=await current(),center=(await rendered()).center_lab_mm;
  await expect(selector).toHaveValue('small');expect(await size()).toEqual([1.92,1.92,3]);
  expect(await sampleHeight()).toBe(1380);expect(baseline.experiment_state.joints['z_stage.z']).toBe(200);
  await page.locator('#open-diffraction').click();
  await expect(panel).toHaveAttribute('data-illumination','lit');
  await page.getByRole('button',{name:'照明近景'}).click();
  await expect(page.locator('.scene-label-layer')).toBeHidden();
  await selector.selectOption('large');
  await expect(panel).toHaveAttribute('data-illumination','lit');
  await expect(page.locator('#dp-light-info')).toContainText('高度 0 mm');
  expect(await size()).toEqual([15,15,35]);expect(await sampleHeight()).toBe(1380);
  const enlarged=await current();
  expect(enlarged.experiment_state.joints).toEqual({...baseline.experiment_state.joints,'z_stage.z':184});
  expect(enlarged.assembly.beam).toEqual(baseline.assembly.beam);
  await selector.selectOption('small');
  await expect(panel).toHaveAttribute('data-illumination','lit');
  expect(await size()).toEqual([1.92,1.92,3]);expect((await rendered()).center_lab_mm).toEqual(center);expect(await current()).toEqual(baseline);
  await page.locator('#camera-sample').click();await expect(page.locator('.scene-label-layer')).toBeVisible();
  await page.locator('#dp-close').click();
  await page.getByRole('button',{name:'编辑尺寸'}).click();await expect(page.locator('#dp-shape')).toBeFocused();
  await page.locator('#dp-shape').selectOption('box');
  for(const [id,value] of [['x','2'],['y','3'],['z','6']])await page.locator('#dp-size-'+id).fill(value);
  await page.locator('#dp-apply-shape').click();
  await expect(selector).toHaveValue('custom');await expect(selector.locator('option:checked')).toHaveText('自定义 · 长方体 2 × 3 × 6 mm');
  expect(await size()).toEqual([2,3,6]);await expect(panel).toHaveAttribute('data-illumination','lit');
  const custom=await current();
  expect(custom.experiment_state.joints['z_stage.z']).toBe(198.5);expect(await sampleHeight()).toBe(1380);

  await page.locator('#open-config').click();
  const download=page.waitForEvent('download');
  await page.locator('#export').click();
  const file=await (await download).path();
  expect(file).toBeTruthy();
  await page.locator('#close-drawer').click();
  await page.locator('#dp-reset').click();
  await expect(selector).toHaveValue('small');expect(await size()).toEqual([1.92,1.92,3]);
  await expect(panel).toHaveAttribute('data-illumination','lit');expect(await current()).toEqual(baseline);
  await page.locator('#open-config').click();
  await page.locator('#file').setInputFiles(file!);await page.locator('#apply-file').click();
  await page.locator('#close-drawer').click();
  await expect(selector).toHaveValue('custom');expect(await size()).toEqual([2,3,6]);
  await expect(panel).toHaveAttribute('data-illumination','lit');
  expect(await current()).toEqual(custom);expect(await sampleHeight()).toBe(1380);
  await page.locator('#dp-close').click();expect(await size()).toEqual([2,3,6]);
});

test('Sample remount preserves eccentricity and uses actual stage travel at the limits',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  const selector=page.getByRole('combobox',{name:'样品模型'}),panel=page.locator('#diffraction-panel');
  const current=()=>page.locator('#readout').evaluate(el=>JSON.parse(el.dataset.state!).snapshot);
  const center=()=>page.locator('#diagnostics').evaluate(el=>JSON.parse(el.dataset.diagnostics!).rendered_sample.center_lab_mm as number[]);
  const device=async(id:string)=>{
    await page.locator('#expand-devices').click();await page.locator('.device-tree-row[data-device="'+id+'"]').click();
  };
  const set=async(id:string,value:string)=>{
    const input=page.locator('[data-joint="'+id+'"]');await input.fill(value);await input.press('Tab');
  };
  await device('hexapod');await set('hexapod.x','4');
  await device('rotary');await set('rotary.phi','37');
  await expect(panel).toHaveAttribute('data-illumination','outside');
  const eccentric=await center();
  await selector.selectOption('large');await expect(panel).toHaveAttribute('data-illumination','lit');
  for(const [axis,coordinate] of (await center()).entries())expect(coordinate).toBeCloseTo(eccentric[axis],8);
  expect((await current()).experiment_state.joints['rotary.phi']).toBe(37);
  await device('z_stage');await set('z_stage.z','20');
  const atZLimit=await center();
  await selector.selectOption('small');
  const remounted=await current(),rotary=remounted.assembly.frames.find((f:{id:string})=>f.id==='R');
  expect(remounted.experiment_state.joints['z_stage.z']).toBe(200);
  expect(rotary.mount.position_mm[1]).toBeCloseTo(734,8);
  expect(rotary.motion.center_mm[1]).toBeCloseTo(734,8);
  await expect(page.locator('#sample-mount-readout')).toContainText('Z 升降台 200 mm · 大样品台升高 34 mm');
  for(const [axis,coordinate] of (await center()).entries())expect(coordinate).toBeCloseTo(atZLimit[axis],8);
  await expect(panel).toHaveAttribute('data-illumination','outside');

  await selector.selectOption('large');
  await device('z_stage');await set('z_stage.z','20');
  await device('rotary');
  const elevation=page.getByRole('spinbutton',{name:'大样品台 · φ · 台面升高 / cm',exact:true});
  await elevation.fill('10');await elevation.press('Tab');
  const atBothLimits=await center();
  await selector.selectOption('small');
  const exhausted=await current();
  expect(exhausted.experiment_state.joints['z_stage.z']).toBe(200);await expect(elevation).toHaveValue('10');
  expect((await center())[1]-atBothLimits[1]).toBeCloseTo(-16,8);
  await expect(page.locator('#status')).toContainText('补偿行程不足，换样后中心高度改变 -16 mm');
  await expect(page.locator('#dp-light-info')).toContainText('高度 82 mm');
  await expect(panel).toHaveAttribute('data-illumination','outside');
});

test('Uniform sphere preview: samples once per second before pausing, then flushes the final pose',async({page})=>{
  test.setTimeout(90000); // Synthetic clock advances hundreds of rendered frames on software WebGL.
  await page.clock.install({time:new Date('2026-11-11T00:00:00Z')});await page.clock.pauseAt(new Date('2026-11-11T00:00:01Z'));
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  await page.locator('.device-tree-row[data-device="rotary"]').click();
  await page.locator('#dp-intensity').selectOption('uniform_sphere_3d');
  const panel=page.locator('#diffraction-panel'),bar=page.locator('#device-rotary .motion-runner');
  const previewRevision=async()=>Number(await panel.getAttribute('data-revision'));
  const sceneRevision=()=>page.locator('#readout').evaluate(el=>JSON.parse((el as HTMLElement).dataset.state!).revision);
  await bar.getByRole('combobox').selectOption('rotary.phi');await bar.getByRole('textbox').fill('+1');
  const initial=await previewRevision();await bar.locator('button').click();await page.clock.runFor(900);
  expect(await sceneRevision()).toBeGreaterThan(initial);expect(await previewRevision()).toBe(initial);
  await page.clock.runFor(200);await expect(bar.locator('button')).toHaveText('暂停');
  const first=await previewRevision();expect(first).toBeGreaterThan(initial);
  await page.clock.runFor(1000);await expect(bar.locator('button')).toHaveText('暂停');
  const second=await previewRevision();expect(second).toBeGreaterThan(first);
  // At ~2 degrees the known 200 reflection is already visible while the motor is still running.
  await expect(page.locator('#dp-spots')).toContainText('(2 0 0)');
  await page.clock.runFor(200);expect(await previewRevision()).toBe(second);
  await bar.locator('button').click();expect(await previewRevision()).toBe(await sceneRevision());
  await expect(bar.locator('button')).toHaveText('开始');
  const stopped=await previewRevision();await page.clock.runFor(1500);expect(await previewRevision()).toBe(stopped);
  await page.locator('#dp-close').click();await bar.locator('button').click();await page.clock.runFor(2000);
  expect(await sceneRevision()).toBeGreaterThan(stopped);expect(await previewRevision()).toBe(stopped);
  await bar.locator('button').click();await page.locator('#open-diffraction').click();expect(await previewRevision()).toBe(await sceneRevision());
});


test('Detector support X/Z positioning preserves calibration and reports normal distance independently',async({page})=>{
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  const current=()=>page.locator('#readout').evaluate(el=>JSON.parse((el as HTMLElement).dataset.state!).snapshot);
  const apply=async(config:unknown)=>{
    await page.locator('#open-config').click();await page.locator('#json-settings').evaluate(el=>(el as HTMLDetailsElement).open=true);
    await page.locator('#config').fill(JSON.stringify(config));await page.locator('#restore').click();await page.locator('#close-drawer').click();
  };
  const custom=await current(),panelFrame=custom.assembly.frames.find((f:{id:string})=>f.id==='D');
  panelFrame.mount={position_mm:[12,-6,25],quaternion_xyzw:[0,0.6,0,0.8]};await apply(custom);
  const distance=page.locator('#dp-normal-distance');
  await expect(distance).not.toHaveText('—');const initial=Number(await distance.textContent());
  expect(await distance.evaluate(el=>el.tagName)).toBe('OUTPUT');await expect(page.locator('#dp-distance')).toHaveCount(0);
  const support=custom.assembly.frames.find((f:{id:string})=>f.id==='D_support');
  await positionSupport(page,'X',support.mount.position_mm[0]+40);await positionSupport(page,'Z',support.mount.position_mm[2]+100);
  await expect.poll(async()=>Number(await distance.textContent())-initial).toBeCloseTo(66.4,5);
  const moved=await current();expect(moved.assembly.frames.find((f:{id:string})=>f.id==='D').mount).toEqual(panelFrame.mount);
  expect(moved.experiment_state).toEqual(custom.experiment_state);expect(moved.devices).toEqual(custom.devices);
  const x=page.getByRole('spinbutton',{name:'探测器支撑架 · LAB X / mm',exact:true});
  await x.press('ArrowUp');await x.press('Tab');expect(Number(await x.inputValue())).toBe(41);
  await x.press('ArrowDown');await x.press('Tab');expect(Number(await x.inputValue())).toBe(40);
  await page.locator('#camera-all').click();await page.screenshot({path:'artifacts/detector-support-position.png'});
  await apply(moved);expect(await current()).toEqual(moved);
  const beamShift=structuredClone(moved);beamShift.assembly.beam.point_mm[0]+=10;await apply(beamShift);
  await expect(distance).toHaveText('—');
  expect(Number(await page.locator('#dp-calibration-distance').textContent())-initial).toBeCloseTo(56.8,5);
  const diagnostics=JSON.parse((await page.locator('#diagnostics').getAttribute('data-diagnostics'))!);
  expect(diagnostics.max_detector_plane_error_mm).toBeLessThan(1e-8);expect(diagnostics.max_world_matrix_error).toBeLessThan(1e-8);
  await page.locator('.device-tree-row[data-device="detector"]').click();
  await page.locator('#placement-detector').evaluate(el=>(el as HTMLDetailsElement).open=true);
  await expect(page.locator('#placement-detector input[type="number"]')).toHaveCount(0);
  await page.locator('#camera-all').click();await page.screenshot({path:'artifacts/detector-support-calibration.png'});
  const shimmed=structuredClone(moved),dFrame=shimmed.assembly.frames.find((f:{id:string})=>f.id==='D');
  shimmed.assembly.frames.push({id:'panel_shim',parent:dFrame.parent,mount:{position_mm:[20,30,40],quaternion_xyzw:[0,0,Math.SQRT1_2,Math.SQRT1_2]},motion:{kind:'fixed'}});dFrame.parent='panel_shim';await apply(shimmed);
  await page.locator('.device-tree-row[data-device="detector"]').click();await page.locator('#placement-detector').evaluate(el=>(el as HTMLDetailsElement).open=true);
  await expect(page.locator('#placement-detector')).toContainText('架内偏移 (26, 42, 65)');
  await expect(page.locator('#placement-detector')).toContainText('安装四元数 (-0.424264, 0.424264, 0.565685, 0.565685)');
});


test('Illuminated centroid distance follows manual and continuous motion, with no stale value when dark',async({page})=>{
  await page.clock.install({time:new Date('2026-11-11T00:00:00Z')});await page.clock.pauseAt(new Date('2026-11-11T00:00:01Z'));
  await page.goto('http://127.0.0.1:4173/');await page.locator('#open-diffraction').click();
  const snapshot=()=>page.locator('#readout').evaluate(el=>JSON.parse((el as HTMLElement).dataset.state!).snapshot);
  const result=()=>page.locator('#diffraction-panel').evaluate(el=>JSON.parse((el as HTMLElement).dataset.result!));
  const config=await snapshot();
  config.assembly.frames.find((f:{id:string})=>f.id==='D').mount={position_mm:[12,-6,25],quaternion_xyzw:[0,.6,0,.8]};
  config.diffraction.sample_shape={kind:'box',size_mm:[2,2,2]};config.diffraction.beam_size_mm=[2,.2];
  config.assembly.frames.find((f:{id:string})=>f.id==='S').mount.position_mm[2]=1;
  config.experiment_state.joints['hexapod.y']=21;
  await page.locator('#open-config').click();await page.locator('#json-settings').evaluate(el=>(el as HTMLDetailsElement).open=true);await page.locator('#config').fill(JSON.stringify(config));await page.locator('#restore').click();await page.locator('#close-drawer').click();
  const readout=page.locator('#dp-normal-distance'),calibration=page.locator('#dp-calibration-distance');
  await expect(readout).toHaveAttribute('aria-label','受照体积重心到平板的垂直距离');await expect(readout).not.toHaveText('—');const initial=Number(await readout.textContent()),reference=await calibration.textContent();
  await page.locator('.device-tree-row[data-device="hexapod"]').click();
  const joint=async(id:string,value:number)=>{const input=page.locator('[data-joint="'+id+'"]');await input.fill(String(value));await input.press('Tab');};
  await joint('hexapod.z',30);await expect.poll(async()=>initial-Number(await readout.textContent())).toBeCloseTo(8.4,6);
  await joint('hexapod.x',.5);await expect.poll(async()=>(await result()).source?.[0]??0).toBeCloseTo(.25,8);
  expect(initial-Number(await readout.textContent())).toBeCloseTo(8.64,6);await expect(calibration).toHaveText(reference!);
  const bar=page.locator('#device-hexapod .motion-runner');await bar.getByRole('combobox').selectOption('hexapod.z');await bar.getByRole('textbox').fill('+2');
  const before=Number(await readout.textContent());await bar.locator('button').click();await page.clock.runFor(1100);
  await expect(bar.locator('button')).toHaveText('暂停');expect(Number(await readout.textContent())).toBeLessThan(before-.4);
  expect(Number(await readout.textContent())).toBeCloseTo((await result()).source_normal_distance_mm,7);
  await bar.locator('button').click();const stopped=await snapshot();
  await expect.poll(async()=>initial-Number(await readout.textContent())).toBeCloseTo(.24+.28*stopped.experiment_state.joints['hexapod.z'],6);
  await joint('hexapod.x',5);await expect(page.locator('#diffraction-panel')).toHaveAttribute('data-illumination','outside');await expect(readout).toHaveText('—');await expect(calibration).toHaveText(reference!);
  await joint('hexapod.x',0);await expect(readout).not.toHaveText('—');
  await readout.scrollIntoViewIfNeeded();await page.screenshot({path:'artifacts/illuminated-distance-desktop.png'});
  await page.setViewportSize({width:390,height:844});await readout.scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:'artifacts/illuminated-distance-mobile.png'});
});
