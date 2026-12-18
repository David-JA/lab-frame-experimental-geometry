import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import Ajv from 'ajv';

mkdirSync('artifacts',{recursive:true});
export const root=mkdtempSync('artifacts/终端 tests ');
export const path=name=>join(root,name);
export const read=p=>JSON.parse(readFileSync(p,'utf8'));
export function input(name,body){const p=path(name+'.json');writeFileSync(p,JSON.stringify({api_version:1,...body}));return p;}
export function run(args,code=0) {
  const res=spawnSync(process.execPath,['build-cli/labgeo.mjs',...args],{encoding:'utf8',timeout:60000});
  assert.equal(res.status,code,JSON.stringify([args,res.stdout.slice(0,500),res.stderr.slice(-500)]));
  const data=JSON.parse(res.stdout);
  assert.equal(data.status,code?'error':'complete');
  if(data.command!=='schema')assert.ok(response(data),JSON.stringify(response.errors));
  return data;
}
export const schemas=run(['schema']).summary;
const response=new Ajv().compile(schemas.response);
export const create=(name='base',file='examples/cli/plate.json')=>{
  run(['create',file,'--out',path(name)]);
  return path(name+'/scene.json');
};
