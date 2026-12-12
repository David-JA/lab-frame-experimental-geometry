import { load_scene } from '../core/scene';
import type { SceneConfig } from '../core/types';
import { DiffractionModel } from './model';
import { progressivePreview,type Detail } from './progressive';
import { integrateRegion,type Region,type RegionResult } from './region';

export type Request={config:SceneConfig;detail:Detail}|{config:SceneConfig;region:Region};
export type Reply=ReturnType<typeof progressivePreview>|{region:RegionResult}|{error:string};

const model=new DiffractionModel();
self.onmessage=({data}:MessageEvent<Request>)=>{
  try{
    const scene=load_scene(data.config),p=data.config.diffraction!;
    if('region' in data){
      const region=integrateRegion(model,scene,p,data.region);
      const transfer=[region.pixels.buffer];
      if(region.mask)transfer.push(region.mask.buffer);
      self.postMessage({region},{transfer});
    }else{
      const result=progressivePreview(model,scene,p,data.detail);
      self.postMessage(result,{transfer:[result.raster.pixels.buffer]});
    }
  }catch(error){
    self.postMessage({error:String(error instanceof Error?error.message:error)});
  }
};
