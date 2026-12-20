// Optional integration suite on a headless server or Windows with Edge.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync,copyFileSync,writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {create,input,path,read,run} from './helpers.mjs';

test('camera presets, shape, independent scale and explicit pose',()=>{
  const plate=create(),cylinder=create('cyl','examples/cli/cylinder.json');
  const scenes=new Set();
  for(const key of ['apparatus','hexapod','panel','illumination','macro','camera']){
    const request=read('examples/cli/'+key+'.json');
    const scene=key==='macro'?cylinder:plate;
    const {summary}=run(['screenshot',scene,'examples/cli/'+key+'.json','--out',path(key)]);
    const v=summary.view;
    const png=readFileSync(path(key+'/view.png'));
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[request.width*request.pixel_ratio,request.height*request.pixel_ratio]);
    assert.deepEqual(v.canvas_pixels,[request.width*request.pixel_ratio,request.height*request.pixel_ratio]);
    assert.equal(v.rendered_sample.kind,scene===plate?'box':'cylinder');
    assert.equal(v.diagnostic_layers.enabled,request.layers!=='off');
    assert.ok(v.ready.settled&&v.ready.opaque_pixels>32);
    assert.ok(v.max_world_matrix_error<1e-8);
    const d=Math.hypot(...v.eye_mm.map((n,i)=>n-v.target_mm[i]));
    assert.ok(Math.abs(v.mm_per_css_px_at_target-2*d*Math.tan(21*Math.PI/180)/request.height)<1e-9);
    if(key==='camera'){
      assert.deepEqual(v.target_mm,request.camera.target_mm);
      assert.ok(v.eye_mm.every((n,i)=>Math.abs(n-request.camera.eye_mm[i])<1e-8));
      assert.equal(v.selected_device_id,'sample');
    } else assert.equal(v.preset,key);
    assert.deepEqual(read(path(key+'/scene.json')),read(scene));
    scenes.add(summary.scene_sha256);
    console.log(key,path(key+'/view.png'),v.scale_label,summary.browser);
  }
  assert.equal(scenes.size,2);
  const empty=input('empty',{...read('examples/cli/macro.json'),
    camera:{eye_mm:[50000,10000,-50000],target_mm:[50000,10000,-50100]}});
  const failed=run(['screenshot',plate,empty,'--out',path('empty')],4);
  assert.match(failed.error.message,/canvas/);
  assert.equal(existsSync(path('empty/manifest.json')),false);
});

test('a stalled viewer returns one error, including under strict unhandled rejections',()=>{
  const scene=create('timeout-source');
  copyFileSync('build-cli/labgeo.mjs',path('labgeo.mjs'));
  writeFileSync(path('viewer.js'),'window.labgeoViewer={capture:()=>new Promise(()=>{})}');
  const p=spawnSync(process.execPath,['--unhandled-rejections=strict',path('labgeo.mjs'),'screenshot',
    scene,'examples/cli/macro.json','--out',path('timeout')],{encoding:'utf8',timeout:65000});
  assert.equal(p.status,4,p.stderr+p.stdout);
  const result=JSON.parse(p.stdout);
  assert.equal(result.status,'error');
  assert.match(result.error.message,/Viewer timed out/);
  assert.equal(existsSync(path('timeout/manifest.json')),false);
});
