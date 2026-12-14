import {lstatSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {load_scene} from '../core';
import {check,name,read,validate} from './protocol';
import {positions,scanSchemas,type Plan} from './scan';
import {gridBytes,gridSchema,publicGridSchema,type Grid,type PublicGrid} from './pixels';

export interface Frame {id:string;index:number;raw:string;bytes:number;psi_deg:number;delta_deg:number}
export const filename=(index:number)=>'frame-'+String(index).padStart(5,'0');

function record(x:unknown):asserts x is Record<string,unknown>{
  check(x!==null&&typeof x==='object'&&!Array.isArray(x),'manifest','Expected a JSON object');
}
export function openFrames(path:string){
  check(basename(path)==='manifest.json','manifest','Expected manifest.json');
  const m=read(path),root=dirname(path);
  record(m);
  check(m.api_version===1&&m.status==='complete'&&Array.isArray(m.frames)&&m.frames.length>0
    &&m.frames.length===m.frame_count&&Array.isArray(m.files),'manifest','Incomplete frame set');
  const publicSet=m.command==='export-observations';
  const grid=validate<PublicGrid>(publicSet?publicGridSchema:gridSchema,m.grid),bytes=gridBytes(grid);
  const files=new Map<string,number>();
  for(const f of m.files){
    record(f);
    check(typeof f.path==='string'&&/^[a-z0-9-]+\.(json|f64)$/.test(f.path)&&!files.has(f.path),'files','Invalid or duplicate file');
    const info=lstatSync(join(root,f.path),{throwIfNoEntry:false});
    check(info?.isFile()&&info.size===f.bytes,'files','Missing or truncated '+f.path);
    files.set(f.path,info!.size);
  }
  const ids=new Set<string>();
  const frames=m.frames.map((entry:unknown,i:number)=>{
    record(entry);
    const id=validate<string>(name,entry.id),raw=filename(i)+'.f64';
    check(!ids.has(id)&&entry.index===i&&entry.status==='complete'&&entry.raw===raw&&files.get(raw)===bytes&&entry.bytes===bytes
      &&Number.isFinite(entry.psi_deg)&&Number.isFinite(entry.delta_deg),'frames/'+i,'Invalid frame order, identity, angle or size');
    ids.add(id);
    return entry as unknown as Frame;
  });
  if(publicSet){
    const ref=m.psi0_deg;
    check(files.size===frames.length&&typeof ref==='number','manifest','Expected public observations with reference angle');
    for(const f of frames){
      check(f.id===filename(f.index)&&(ref+f.delta_deg===f.psi_deg||f.psi_deg-ref===f.delta_deg),
        'frames/'+f.index,'Inconsistent public frame or angle');
    }
    return {frames,grid,root,command:'export-observations' as const};
  }
  check(m.command==='scan'||m.command==='predict','command','Expected a scan, prediction or observation set');
  check(files.has('request.json')&&files.has('scene.json')&&files.size===2*frames.length+2,'files','Missing inputs or reports');
  const request=validate<Plan>(scanSchemas[m.command],read(join(root,'request.json')));
  const c=load_scene(read(join(root,'scene.json'))).save_state();
  const panel=c.devices.devices.find(d=>d.id===c.diffraction?.detector_id)?.detector;
  const poses=positions(c,request);
  const pitch=(grid as Grid).pixel_size_mm;
  check(panel&&panel.pixels.every((v,i)=>v===grid.pixels[i])&&panel.pixel_size_mm.every((v,i)=>v===pitch[i])
    &&grid.scope===(request.raw_roi?'roi':'board')&&(!request.raw_roi||Object.entries(request.raw_roi).every(([k,v])=>v===grid.roi[k as keyof Grid['roi']]))
    &&m.axis===request.axis&&m.sign===request.sign&&m.source===request.source&&m.psi0_deg===request.psi0_deg
    &&m.selection===(request.hkls?'subset':'all')&&poses.length===frames.length,'request','Manifest does not match request or scene');
  for(const p of poses){
    const frame=m.frames[p.index],report=filename(p.index)+'.json';
    check(Object.entries(p).every(([key,v])=>frame[key]===v)&&frame.report===report&&files.has(report),'frames/'+p.index,'Frame does not match plan');
    const detail=read(join(root,report));
    record(detail);
    check(detail.integration_status==='resolved'&&detail.id===p.id&&detail.index===p.index&&detail.q_deg===p.q_deg
      &&detail.pixel_sum===frame.pixel_sum,'frames/'+p.index,'Missing or mismatched integration result');
  }
  return {frames,grid,root,command:m.command,request};
}
