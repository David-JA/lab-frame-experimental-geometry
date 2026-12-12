export interface GrayRange {lower:number;upper:number}
export interface Distribution {
  auto:GrayRange;peak:number;count:number;bins:Uint32Array;
  clipped:(upper:number,threshold:number)=>number;
}

/** Immutable display rasters only. A masked detector exterior is not a zero. */
export function distribution(pixels:Float64Array,factor=1,mask?:Uint8Array):Distribution {
  let count=0,peak=0;
  for(let i=0;i<pixels.length;i++){
    if(mask&&!mask[i])continue;
    peak=Math.max(peak,pixels[i]);count++;
  }
  const bins=new Uint32Array(128);
  let mean=0,m2=0,n=0;
  // Normalize before accumulating the population variance to keep very weak
  // signals representable. Histogram bins never enter the moment calculation.
  if(peak>0){
    for(let i=0;i<pixels.length;i++){
      if(mask&&!mask[i])continue;
      const value=pixels[i]/peak,delta=value-mean;
      mean+=delta/++n;m2+=delta*(value-mean);
      bins[Math.min(bins.length-1,Math.floor(value*bins.length))]++;
    }
  }else bins[0]=count;
  const max=peak*factor,sigma=n?Math.sqrt(Math.max(0,m2/n)):0;
  const lower=Math.max(0,mean-3*sigma)*max,upper=(mean+3*sigma)*max;
  const auto=upper>lower&&Number.isFinite(upper)?{lower,upper}:{lower:0,upper:max||1};
  let lastUpper=-1,lastThreshold=-1,ratio=0;
  return {auto,peak:max,count,bins,clipped(white,threshold){
    if(lastUpper===white&&lastThreshold===threshold)return ratio;
    let clipped=0;
    if(white<max)for(let i=0;i<pixels.length;i++){
      const signal=pixels[i]*factor;
      if((!mask||mask[i])&&signal>white&&signal>=threshold)clipped++;
    }
    lastUpper=white;lastThreshold=threshold;
    return ratio=count?clipped/count:0;
  }};
}

export function validRange({lower,upper}:GrayRange){
  return lower>=0&&upper>lower&&Number.isFinite(upper);
}
export function shiftRange(initial:GrayRange,part:'lower'|'upper'|'both',delta:number,limit:number):GrayRange {
  const {lower,upper}=initial;
  const step=Math.min(upper-lower,limit/10000);
  if(part==='lower')return {lower:Math.max(0,Math.min(upper-step,lower+delta)),upper};
  if(part==='upper')return {lower,upper:Math.min(limit,Math.max(lower+step,upper+delta))};
  const move=Math.max(-lower,Math.min(limit-upper,delta));
  return {lower:lower+move,upper:upper+move};
}
