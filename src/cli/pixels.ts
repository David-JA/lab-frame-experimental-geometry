import {endianness} from 'node:os';
import type {PixelTile,RawRectangle} from '../diffraction/forward';
import {check,Incomplete,integer,obj,size,tuple,positive} from './protocol';

export const rectangle=obj({u0:integer,v0:integer,width:size,height:size});
export const publicGridSchema=obj({roi:rectangle,pixels:tuple(2,size),
  dtype:{const:'<f8'},axes:{const:'vu'},unit:{const:'relative'},scope:{enum:['board','roi']}});
export const gridSchema=obj({...publicGridSchema.properties,pixel_size_mm:tuple(2,positive)});
export interface Grid {
  roi:RawRectangle;pixels:[number,number];pixel_size_mm:[number,number];
  dtype:'<f8';axes:'vu';unit:'relative';scope:'board'|'roi';
}
export type PublicGrid=Omit<Grid,'pixel_size_mm'>;
export function gridBytes({roi:r,pixels:[nu,nv],scope}:PublicGrid){
  const bytes=r.width*r.height*8;
  check(Number.isSafeInteger(bytes)&&Number.isSafeInteger(nu)&&Number.isSafeInteger(nv)
    &&r.u0+r.width<=nu&&r.v0+r.height<=nv,'/raw_roi','Expected a rectangle within the raw panel');
  check(scope==='roi'||(r.width===nu&&r.height===nv),'/grid/scope','Board dimensions must match');
  return bytes;
}

// Each strip lives only until the synchronous write returns. No full-panel copy.
export function* strips(r:RawRectangle,tiles:PixelTile[]){
  const active=tiles.filter(t=>t.width&&t.height);
  for(const t of active){
    if((t.stride??1)!==1||t.u0<r.u0||t.v0<r.v0||t.u0+t.width>r.u0+r.width||
        t.v0+t.height>r.v0+r.height||t.width*t.height!==t.data.length){
      throw new Incomplete({reason:'incompatible_tile'});
    }
  }
  const rows=Math.max(1,Math.min(r.height,Math.floor(131072/r.width)));
  const buffer=new Float64Array(rows*r.width);
  for(let top=r.v0;top<r.v0+r.height;top+=rows){
    const end=Math.min(top+rows,r.v0+r.height);
    buffer.fill(0);
    for(const t of active){
      for(let v=Math.max(top,t.v0);v<Math.min(end,t.v0+t.height);v++){
        const offset=(v-top)*r.width+t.u0-r.u0,src=(v-t.v0)*t.width;
        for(let x=0;x<t.width;x++){
          const sum=buffer[offset+x]+t.data[src+x];
          if(!Number.isFinite(sum))throw new Incomplete({reason:'nonfinite_pixel'});
          buffer[offset+x]=sum;
        }
      }
    }
    const bytes=Buffer.from(buffer.buffer,0,8*(end-top)*r.width);
    yield endianness()==='LE'?bytes:bytes.swap64();
  }
}
