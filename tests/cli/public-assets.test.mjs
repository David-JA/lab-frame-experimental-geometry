import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {gzipSync} from 'node:zlib';

const script=resolve('tools/check-public.mjs');
function sandbox(t){
  const cwd=mkdtempSync(join(tmpdir(),'public-cad-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const check=(expected,...args)=>{
    const result=spawnSync(process.execPath,[script,...args],{cwd,encoding:'utf8'});
    assert.equal(result.status,expected,result.stderr);
    if(expected)assert.match(result.stderr,/Private CAD content|Unexpected file/);
  };
  return {cwd,check};
}
test('output inspection looks inside chunks and rejects a renamed compressed file',t=>{
  const {cwd,check}=sandbox(t);
  const file=join(cwd,'lazy.js');
  writeFileSync(file,'void 0');check(0,cwd);
  writeFileSync(file,'const flag="local-'+'h840";');check(1,cwd);
  writeFileSync(file,gzipSync('synthetic'));check(1,cwd);
  writeFileSync(file,'void 0');writeFileSync(join(cwd,'renamed.step'),'');check(1,cwd);
});

test('a clean tip cannot hide a private file in intermediate commits',t=>{
  const {cwd,check}=sandbox(t);
  const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',
    '-c','commit.gpgSign=false','-c','core.hooksPath=disabled',...args],{cwd,stdio:'pipe'});
  git('init','-q');
  git('commit','--allow-empty','-m','base');
  const base=git('rev-parse','HEAD').toString().trim();
  const file=join(cwd,'example.dat');
  writeFileSync(file,gzipSync('synthetic'));
  git('add','-f','example.dat');git('commit','-m','accidental file');
  writeFileSync(file,'now clean');git('commit','-am','replace file');
  check(0,'--source');
  check(1,'--source',base);
});
