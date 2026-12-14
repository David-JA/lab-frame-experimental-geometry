import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {deflateSync,crc32} from 'node:zlib';
import {filename,openFrames} from './frames';
import {check,request,Output,name,tuple,number} from './protocol';

export const exportSchema=request({angles:{const:'external'}},['angles']);
export function observations(path:string,dest:string){
  const {frames,request:r,grid,root,command}=openFrames(path);
  check(command==='scan'&&!r.hkls,'manifest','Only complete, unfiltered scans may be exported');
  const out=new Output(dest);
  // Reconstruct the public record. Never spread a private record into the output.
  const {roi:{u0,v0,width,height},pixels,axes,dtype,unit,scope}=grid;
  const publicGrid={roi:{u0,v0,width,height},pixels,axes,dtype,unit,scope};
  const index=frames.map(({index,psi_deg,delta_deg,bytes,raw})=>{
    const id=filename(index),file=id+'.f64';
    const data=readFileSync(join(root,raw));
    check(data.length===bytes,'files','Frame size changed');
    for(let i=0;i<bytes;i+=8)check(Number.isFinite(data.readDoubleLE(i)),'files','Nonfinite pixel');
    out.write(file,data);
    return {index,id,psi_deg,delta_deg,raw:file,bytes,status:'complete'};
  });
  const summary={grid:publicGrid,psi0_deg:r.psi0_deg,frame_count:index.length,frames:index};
  out.finish('export-observations',summary);
  return summary;
}

export const detectorSchema=request({mode:{const:'detector'},frame_id:name,gray:tuple(2,number)},['mode','frame_id']);
export interface DetectorRequest {frame_id:string;gray?:[number,number]}

function u32(v:number){const b=Buffer.alloc(4);b.writeUInt32BE(v);return b;}
function chunk(key:string,data:Buffer){
  const bytes=Buffer.concat([Buffer.from(key),data]);
  return Buffer.concat([u32(data.length),bytes,u32(crc32(bytes))]);
}
function png(w:number,h:number,lines:Buffer){
  const ihdr=Buffer.concat([u32(w),u32(h),Buffer.from([8,0,0,0,0])]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),
    chunk('IDAT',deflateSync(lines)),chunk('IEND',Buffer.alloc(0))]);
}

export function detectorImage(path:string,r:DetectorRequest,dest:string){
  const {frames,grid,root}=openFrames(path);
  const frame=frames.find(f=>f.id===r.frame_id);
  check(frame,'/frame_id','Unknown frame');
  const {width,height}=grid.roi;
  const data=readFileSync(join(root,frame.raw));
  let max=0;
  for(let i=0;i<data.length;i+=8){
    const value=data.readDoubleLE(i);
    check(Number.isFinite(value),'raw','Nonfinite pixel');
    max=Math.max(value,max);
  }
  const [lo,hi]=r.gray??[0,max||1];
  check(hi>lo&&lo>=0,'/gray','Use 0 <= low < high');
  const lines=Buffer.alloc((width+1)*height);
  for(let v=0;v<height;v++)for(let u=0;u<width;u++){
    const value=data.readDoubleLE(8*(v*width+u));
    lines[v*(width+1)+u+1]=Math.round(255*Math.max(0,Math.min(1,(value-lo)/(hi-lo))));
  }
  const summary={mode:'detector',grid,scale:'1 raw px per image px',frame_id:frame.id,psi_deg:frame.psi_deg,
    gray:[lo,hi],mapping:r.gray?'fixed':'per_frame',file:'detector.png'};
  const out=new Output(dest);
  out.write(summary.file,png(width,height,lines));
  out.finish('render',summary);
  return summary;
}
