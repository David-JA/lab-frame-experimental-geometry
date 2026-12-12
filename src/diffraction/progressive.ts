import type { Scene } from '../core/scene';
import type { DiffractionSettings } from '../core/types';
import { add,norm,scale } from '../core/math';
import { densityValue,downsample,type PixelTile,type ReflectionImage } from './forward';
import { gaussianPlaneCell } from './gaussian-plane';
import { DiffractionModel,HC_KEV_A,type Preview } from './model';

export type Detail='motion'|'still'|'expanded';
export interface Raster {
  grid:[number,number];pixels:Float64Array;peaks:number[];
  detail:Detail;cells:number;evaluations:number;refined:number;target:number;limited:boolean;
}
const limits={maxPixels:200000,maxEvaluations:2000000};
type Parent={image:ReflectionImage;index:number;signal:number};
type Patch={tile:PixelTile;sum:number;error:number};

/** Each patch covers one entire aligned parent. No partial replacement on failure. */
function children(r:Preview,parent:Parent,k:number,step:number,budget:{evaluations:number;max:number}):Patch|undefined {
  const {image,index}=parent,t=image.tile,stride=image.sampling_stride,n=stride/step;
  const q=add(image.g_lab,[0,0,k]),c=norm(q),density=image.density;
  if(!c||density.kind!=='gaussian_3d')return;
  const axis=scale(q,1/c),sigma=density.sigma_g_invA,base=densityValue(density,Math.abs(c-k),image.W)*k*k;
  const u0=t.u0+(index%t.width)*stride,v0=t.v0+Math.floor(index/t.width)*stride;
  const data=new Float64Array(n*n),abs=1e-10*image.error_scale/(t.data.length*n*n);
  let sum=0,error=0;
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=u0+i*step-.5,y=v0+j*step-.5;
    const value=gaussianPlaneCell(r.panel,r.illumination.centroid_lab_mm!,axis,k*c,sigma,base,
      [x,x+step,y,y+step],budget,abs,2e-6,2,true);
    if(!value)return;
    sum+=value.value;error+=value.error;data[j*n+i]=value.value;
  }
  const delta=Math.abs(sum-parent.signal);
  if(!Number.isFinite(delta)||delta>1e-3*parent.signal+1e-8*image.error_scale)return;
  return {tile:{u0,v0,width:n,height:n,stride:step,data},sum,error:error+delta};
}

// Grid and tile boundaries stay aligned. Each output bin has at most one
// contribution per HKL, so the peak needs no hash table or dense per-HKL image.
function paint(tile:PixelTile,pixels:Float64Array,size:number){
  const stride=tile.stride??1,step=4288/size,span=stride/step;
  const x0=tile.u0/step,y0=tile.v0/step;
  let peak=0;
  for(let j=0;j<tile.height;j++)for(let i=0;i<tile.width;i++){
    const value=tile.data[j*tile.width+i];
    if(!value)continue;
    const x=x0+i*span,y=y0+j*span;
    const w=Math.min(span,size-x),h=Math.min(span,size-y),part=value/(w*h);
    peak=Math.max(peak,part);
    for(let v=0;v<h;v++)for(let u=0;u<w;u++)pixels[(y+v)*size+x+u]+=part;
  }
  return peak;
}

/** Display only. Production raw/ROI and frame API calls never opt into this path. */
export function progressivePreview(model:DiffractionModel,scene:Scene,p:DiffractionSettings,detail:Detail,
  budget=limits){
  const start=performance.now();
  const r=model.compute(scene,p,{...budget,adaptiveBinning:true,gaussianQuadrature:'plane'},true);
  if(!r.images||p.intensity_model?.kind!=='gaussian_3d'||!r.panel.pixels.every(n=>n===4288))
    throw new Error('Progressive preview requires a 4288² Gaussian detector');
  // Only nonempty tiles and failure records are needed by the display.
  const images=r.images=r.images.filter(i=>i.tile.data.length||i.status==='unresolved');
  const work={evaluations:0,max:budget.maxEvaluations},patches=new Map<ReflectionImage,PixelTile[]>();
  const parents:Parent[]=[];
  let cells=0,refined=0,limited=!r.baseStride;
  const target=detail==='expanded'?4:8;
  for(const image of images){
    cells+=image.tile.data.length;work.evaluations+=image.evaluations;
    if(detail==='motion'||r.integration_status!=='resolved'||!r.baseStride||r.baseStride<=target)continue;
    const data=image.tile.data;
    for(let i=0;i<data.length;i++){
      if(data[i]>1e-6*image.error_scale)parents.push({image,index:i,signal:data[i]});
    }
  }
  // Charge failed attempts too. Every accepted child is inside a single aligned
  // parent (4288 is divisible by 8, 16 and 32); one HKL cannot overlap itself.
  parents.sort((a,b)=>b.signal-a.signal);
  for(const parent of parents){
    const {image,index,signal}=parent,count=(image.sampling_stride/target)**2;
    if(cells+count>budget.maxPixels||work.max-work.evaluations<256+26*count){limited=true;break;}
    cells+=count;
    const patch=children(r,parent,p.energy_keV/HC_KEV_A,target,work);
    if(!patch){limited=true;continue;}
    const sum=image.pixel_sum+(patch.sum-signal),error=image.estimated_quadrature_error+patch.error;
    if(!(error<=1e-3*sum+1e-6*image.error_scale)){limited=true;continue;}
    image.pixel_sum=sum;image.estimated_quadrature_error=error;
    image.received_fraction_estimate=image.sphere_integral>0?sum/image.sphere_integral:null;
    image.tile.data[index]=0;
    if(!patches.has(image))patches.set(image,[]);
    patches.get(image)!.push(patch.tile);refined++;
  }
  const size=refined&&target===4?1072:536,grid:[number,number]=[size,size];
  const peaks=images.map(()=>0);
  let pixels:Float64Array;
  if(r.baseStride){
    pixels=new Float64Array(size*size);
    images.forEach((im,i)=>{
      peaks[i]=paint(im.tile,pixels,size);
      for(const tile of patches.get(im)??[])peaks[i]=Math.max(peaks[i],paint(tile,pixels,size));
    });
  }else{
    let i=0;
    pixels=downsample(images.map(im=>im.tile),r.panel.pixels,grid,(_,peak)=>{peaks[i++]=peak;});
  }
  limited ||= r.integration_status!=='resolved'||(detail==='expanded'&&size!==1072);
  const raster:Raster={pixels,grid,peaks,detail,cells,evaluations:work.evaluations,refined,target,limited};
  r.duration_ms=performance.now()-start;
  // Replaced parents and their children form one raster. Do not expose the
  // residual parent tile as a standalone measurement or clone it across threads.
  return {preview:{...r,images:images.map(({tile,...metadata})=>metadata)},raster};
}
