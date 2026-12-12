import type { SceneConfig,DiffractionSettings } from '../core/types';
import type { Reply,Request } from '../diffraction/preview-worker';

// Geometry, orientation, sample, illumination, weights and width all participate.
// Local raw windows never use the global sampling mode.
export function physicsKey(c:SceneConfig,p:DiffractionSettings,local=false){
  const {show_hkl,intensity_model:im,...rest}=p;
  const model=im?{...im,gray_min:undefined,gray_max:undefined,display_threshold:undefined,
    preview_sampling:local?undefined:im.preview_sampling}:undefined;
  const {display,...state}=c.experiment_state;
  return JSON.stringify({...c,experiment_state:state,diffraction:{...rest,intensity_model:model}});
}

type Job={request:Request;accept:(reply:Reply)=>void};
/** One Worker, one in-flight request, only the newest replacement waiting.
 * The panel checks session/physics identity before accepting a complete sample. */
export class PreviewQueue {
  #worker?:Worker;
  #running?:Job;
  #next?:Job;

  request(job:Job){
    if(this.#running){this.#next=job;return;}
    try{
      if(!this.#worker){
        const worker=new Worker(new URL('../diffraction/preview-worker.ts',import.meta.url),{type:'module'});
        this.#worker=worker;
        worker.onmessage=(event:MessageEvent<Reply>)=>{
          if(worker!==this.#worker)return;
          const done=this.#running,next=this.#next;
          this.#running=this.#next=undefined;
          if(next)this.request(next);
          done?.accept(event.data);
        };
        worker.onerror=worker.onmessageerror=()=>{
          if(worker===this.#worker)this.fail();
        };
      }
      this.#running=job;
      this.#worker.postMessage(job.request);
    }catch{
      this.#running=job;this.fail();
    }
  }

  cancelWaitingRegion(){
    if(this.#next&&'region' in this.#next.request)this.#next=undefined;
  }

  cancelWaiting(){this.#next=undefined;}

  private fail(){
    const error='预览线程启动或通信失败，请重新打开面板或重算当前区域。';
    const running=this.#running,next=this.#next;
    this.close();
    running?.accept({error});next?.accept({error});
  }

  close(){
    this.#worker?.terminate();
    this.#worker=this.#next=this.#running=undefined;
  }
}
