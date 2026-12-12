import { load_scene } from '../core/scene';
import type { SceneConfig } from '../core/types';
import { DiffractionModel } from './model';
import { progressivePreview,type Detail } from './progressive';

export interface Request {config:SceneConfig;detail:Detail}
export type Reply=ReturnType<typeof progressivePreview>|{error:string};

const model=new DiffractionModel();
self.onmessage=({data:{config,detail}}:MessageEvent<Request>)=>{
  try{
    const result=progressivePreview(model,load_scene(config),config.diffraction!,detail);
    self.postMessage(result,{transfer:[result.raster.pixels.buffer]});
  }catch(error){
    self.postMessage({error:String(error instanceof Error?error.message:error)});
  }
};
