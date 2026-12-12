import type { Scene } from '../core/scene';
import type { DiffractionSettings } from '../core/types';
import { previewGrid,validateRawRectangle,type RawRectangle } from './forward';
import { rawWindow } from './local';
import type { DiffractionModel } from './model';

type Size=[number,number];
export interface Region {rectangle:RawRectangle;stride:1|2}
export interface View {x:number;y:number;zoom:number} // fractional top-left detector edge, magnification
const maxSide=1024;

// Allocate by display dimensions. Charge integration separately for each intersecting HKL.
export function visibleRegion([w,h]:Size,{x,y,zoom}:View,raw:boolean):Region|'limited'|undefined {
  if(zoom<=1)return;
  const left=Math.max(0,Math.floor(x*w)),top=Math.max(0,Math.floor(y*h));
  const right=Math.min(w,Math.ceil((x+1/zoom)*w)),bottom=Math.min(h,Math.ceil((y+1/zoom)*h));
  const stride=Math.max(right-left,bottom-top)<=384?1:2;
  if(stride===2&&zoom<4)return;
  if(raw&&stride!==1)return 'limited';
  const u0=left-left%stride,v0=top-top%stride;
  const width=Math.ceil((right-u0)/stride)*stride,height=Math.ceil((bottom-v0)/stride)*stride;
  if(Math.max(width,height)>stride*maxSide)return 'limited';
  return {stride,rectangle:{u0,v0,width,height}};
}

export function referenceArea(pixels:Size){
  const [w,h]=previewGrid(pixels);
  return pixels[0]/w*(pixels[1]/h);
}

// The last grouped cell can cover fewer than four detector pixels on a custom panel.
export function cellArea([w,h]:Size,u:number,v:number,stride:number){
  return Math.min(stride,w-u)*Math.min(stride,h-v);
}

export function integrateRegion(model:DiffractionModel,scene:Scene,p:DiffractionSettings,region:Region,
  budget={maxPixels:200000,maxEvaluations:2000000}){
  const {rectangle:r,stride}=region;
  validateRawRectangle(r);
  if(!p.intensity_model||!(stride===1||stride===2)||Math.max(r.width,r.height)>maxSide*stride)
    throw new Error('Invalid detector preview region');
  if(stride===2&&[r.u0,r.v0,r.width,r.height].some(n=>n%2))throw new Error('Expected an aligned 2x2 region');
  const started=performance.now();
  const result=model.compute(scene,p,{...budget,pixelStride:stride,gaussianQuadrature:'plane',
    rawROI:stride===1?r:undefined},stride===2?{groupedROI:r}:false);
  const images=result.images!,size=result.panel.pixels,ok=result.integration_status==='resolved';
  const active=images.filter(im=>im.raw_roi_pixels>0),width=r.width/stride,height=r.height/stride;
  const raw=ok&&stride===1?rawWindow(active.map(im=>im.tile),size,r):undefined;
  // Never return an incomplete intensity map, even when some HKLs have finished.
  const pixels=raw?.data??new Float64Array(ok?width*height:0);
  const reflections=active.map(im=>{
    const {tile:t,hkl,pixel_sum,tail_bound,error_scale,estimated_quadrature_error,status}=im;
    let peak=0;
    if(ok)for(let j=0;j<t.height;j++)for(let i=0;i<t.width;i++){
      const u=t.u0+i*stride,v=t.v0+j*stride,value=t.data[j*t.width+i];
      if(stride===2)pixels[(v-r.v0)/stride*width+(u-r.u0)/stride]+=value;
      peak=Math.max(peak,value/cellArea(size,u,v,stride));
    }
    return {hkl,pixel_sum,tail_bound,error_scale,estimated_quadrature_error,status,peak};
  });
  const total=(key:'evaluations'|'visited_cells'|'completed_cells'|'pixel_sum')=>images.reduce((s,im)=>s+im[key],0);
  // Region geometry remains usable when the independent board request failed.
  const geometry=ok?{spots:result.spots,panel:result.panel,direct:result.direct}:undefined;
  return {...region,geometry,pixels,mask:raw?.mask,reflections,status:result.integration_status!,
    reason:images.find(i=>i.status==='unresolved')?.reason,
    sum:ok?total('pixel_sum'):null,partialSum:ok?null:total('pixel_sum'),
    allocated:images.reduce((s,i)=>s+i.tile.data.length,0),visited:total('visited_cells'),
    completed:total('completed_cells'),evaluations:total('evaluations'),ms:performance.now()-started};
}
export type RegionResult=ReturnType<typeof integrateRegion>;
