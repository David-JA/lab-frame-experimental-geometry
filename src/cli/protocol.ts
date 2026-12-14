import { mkdirSync, lstatSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, parse, resolve } from 'node:path';
import { closeSync,openSync,writeSync } from 'node:fs';
import Ajv, { type AnySchema } from 'ajv';
import { SceneError } from '../core/types';

declare const __LABGEO_BUILD__:string;
export const build = typeof __LABGEO_BUILD__==='string'?__LABGEO_BUILD__:'test';
export const header = {api_version:1,build};

export class Incomplete extends Error {
  constructor(public details:object,public frame_id?:string){ super('Unresolved calculation'); }
}
export function check(ok:unknown, path:string, message:string, code='INVALID_REQUEST'):asserts ok {
  if (!ok) throw new SceneError(code,path,message);
}
export const number={type:'number'}, positive={type:'number',exclusiveMinimum:0};
export const integer={type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER};
export const size={...integer,minimum:1};
export const name={type:'string',minLength:1,pattern:'\\S'};
export const tuple=(n:number,items:AnySchema=number)=>({type:'array',minItems:n,maxItems:n,items});
export const obj=(properties:Record<string,AnySchema>,required=Object.keys(properties))=>
  ({type:'object',additionalProperties:false,properties,required});
export const request=(props:Record<string,AnySchema>,required:string[]=[])=>obj({api_version:{const:1},...props},['api_version',...required]);
export const responseSchema=obj({
  api_version:{const:1},build:name,command:name,status:{enum:['complete','error']},
  summary:{type:'object'},manifest:{const:'manifest.json'},
  error:obj({code:name,path:{type:'string'},message:name,frame_id:name},['code','path','message'])
},['api_version','build','command','status','summary']);
export const response={...responseSchema,oneOf:[
  {properties:{status:{const:'complete'},error:false}},
  {properties:{status:{const:'error'},error:{}},required:['error']}
]};
const ajv = new Ajv({ownProperties:true,strict:true});
export function validate<T>(schema:AnySchema, data:unknown):T {
  if(!ajv.validate(schema,data)){
    const e=ajv.errors![0];
    const key=e.params.additionalProperty??e.params.missingProperty;
    throw new SceneError('SCHEMA_ERROR',e.instancePath+(key?'/'+key:''),e.message??'Invalid request');
  }
  return data as T;
}
export function json(data:unknown){
  return JSON.stringify(data,(_k,v)=>{
    if(typeof v==='number'&&!Number.isFinite(v))throw new Incomplete({reason:'nonfinite_result'});
    return v;
  })+'\n';
}
export function read(path:string):unknown {
  const text=readFileSync(path,'utf8').replace(/^\uFEFF/,'');
  try{return JSON.parse(text,(_k,v)=>{
    check(typeof v!=='number'||Number.isFinite(v),_k,'Number is not finite');
    return v;
  });}
  catch(e){if(e instanceof SceneError)throw e;throw new SceneError('INVALID_JSON','', 'Expected UTF-8 JSON');}
}
export class Output {
  readonly files:{path:string;bytes:number}[]=[];
  constructor(private root:string){
    check(!root.split(/[\\/]/).includes('..'),'--out','Parent traversal is not allowed');
    const full=resolve(root), base=parse(full).root;
    let dir=base;
    const parts=full.slice(base.length).split(/[\\/]/);
    for(const part of parts.slice(0,-1)){
      dir=join(dir,part);
      const entry=statSync(dir,{throwIfNoEntry:false});
      if(entry)check(entry.isDirectory(),'--out','Expected a directory');
      else mkdirSync(dir);
    }
    check(!lstatSync(full,{throwIfNoEntry:false}),'--out','Destination already exists','OUTPUT_EXISTS');
    mkdirSync(full);
  }
  write(path:string,data:string|Uint8Array){
    check(/^[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(path),'file','Invalid artifact name');
    writeFileSync(join(this.root,path),data,{flag:'wx'});
    this.files.push({path,bytes:Buffer.byteLength(data)});
  }
  finish(command:string,summary:object){
    const tmp=join(this.root,'manifest.tmp');
    writeFileSync(tmp,json({...header,command,status:'complete',files:this.files,...summary}),{flag:'wx'});
    renameSync(tmp,join(this.root,'manifest.json'));
  }
  chunks(path:string,blocks:Iterable<Uint8Array>,bytes:number){
    check(/^[a-z0-9-]+\.f64$/.test(path),'file','Invalid frame name');
    const fd=openSync(join(this.root,path),'wx');
    let total=0;
    try{
      for(const b of blocks){
        for(let offset=0;offset<b.length;){
          const n=writeSync(fd,b,offset,b.length-offset);
          if(!n)throw new Error('Short write');
          total+=n; offset+=n;
        }
      }
      if(total!==bytes)throw new Error('Incorrect frame length');
    } finally {closeSync(fd);}
    this.files.push({path,bytes});
  }
}
