import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync,existsSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {create,input,path,read,run} from './helpers.mjs';

test('invalid cameras fail without a browser and the numeric CLI can run alone',()=>{
  const scene=create(),r=read('examples/cli/macro.json');
  for(const camera of ['unknown',{eye_mm:[0,1,0],target_mm:[0,0,0]}]){
    run(['screenshot',scene,input('bad-view',{...r,camera}),'--out',path('bad-view')],2);
  }
  run(['screenshot',scene,input('unknown-layer',{...r,layers:'missing'}),'--out',path('invalid')],2);
  assert.equal(run(['screenshot',scene,'examples/cli/macro.json','--out',path('base')],2).error.code,'OUTPUT_EXISTS');
  run(['screenshot',scene,'examples/cli/macro.json','--out',path('base')+'/../outside'],2);
  const dir=path('numeric');
  mkdirSync(dir);
  copyFileSync('build-cli/labgeo.mjs',path('numeric/cli.mjs'));
  // The standalone binary has no viewer.js. Force a browser-free run even in a checkout.
  const isolated=(...args)=>spawnSync(process.execPath,['--permission','--allow-fs-read='+resolve(dir),'cli.mjs',...args],
    {cwd:dir,encoding:'utf8',timeout:8000});
  copyFileSync(scene,path('numeric/scene.json'));
  copyFileSync('examples/cli/macro.json',path('numeric/macro.json'));
  assert.equal(isolated('inspect','scene.json').status,0);
  const result=isolated('screenshot','scene.json','macro.json','--out','view');
  assert.equal(result.status,4,result.stdout+result.stderr);
  assert.equal(JSON.parse(result.stdout).status,'error');
  assert.equal(existsSync(path('numeric/view/manifest.json')),false);
});
