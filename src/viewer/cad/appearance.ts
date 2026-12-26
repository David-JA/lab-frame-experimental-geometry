import type {SceneConfig} from '../../core';
import type {Linkages} from '../linkages';

export type Body={id:string;mesh:import('three').Mesh};
type Binding={attach():void;pose():void;detach():void};
type Bind<Model>=(model:Model)=>Binding;

// Selection runs before any I/O and is repeated whenever the viewer rebuilds.
// A scene never decides which files or URLs the application may read.
export interface AppearanceSource<Model> {
  select(c:SceneConfig,bodies:Body[],links:Linkages):Bind<Model>|undefined;
  read(signal:AbortSignal):Promise<Model>;
  dispose(model:Model):void;
}

// Only the renderer sees this interface. No pack format in the viewer or CLI.
export interface ViewerAppearance {
  readonly state:State;
  bind(c:SceneConfig,bodies:Body[],links:Linkages):void;
  unbind():void;
  request():void;
  pose():void;
  fallback():void;
  dispose():void;
}

export type State='off'|'unsupported'|'idle'|'loading'|'ready'|'failed';
type Cancel=()=>void;

function afterFirstFrame(fn:()=>void):Cancel{
  let cancel:Cancel=()=>{};
  const id=requestAnimationFrame(()=>{
    if('requestIdleCallback' in window){
      const task=requestIdleCallback(fn,{timeout:1500});
      cancel=()=>cancelIdleCallback(task);
    }else{
      const task=setTimeout(fn,0);
      cancel=()=>clearTimeout(task);
    }
  });
  return ()=>{cancelAnimationFrame(id);cancel()};
}

/**
 * One immutable pack per viewer, one binding per set of meshes. Rebuilding a
 * sample or hiding detail detaches only the binding. An explicit scene load
 * resets both the user's choice and the pack, even for identical device IDs.
 */
export class CadAppearance<Model> implements ViewerAppearance {
  #enabled=false;
  #disposed=false;
  #state:State='off';
  #prepare?:Bind<Model>;
  #cancel?:Cancel;
  #request?:AbortController;
  #model?:Model;
  #active?:Binding;

  constructor(private invalidate:()=>void,private notify:(state:State)=>void,
    private source:AppearanceSource<Model>,private schedule=afterFirstFrame){}

  get state(){return this.#state}
  #report(state:State){
    this.#state=state;
    this.notify(state);
  }
  #detach(){
    this.#cancel?.();this.#cancel=undefined;
    this.#active?.detach();this.#active=undefined;
  }
  #release(){
    this.#detach();
    this.#request?.abort();this.#request=undefined;
    if(this.#model!==undefined)this.source.dispose(this.#model);
    this.#model=undefined;
  }
  unbind(){
    // Synchronous rebuild. Restore the procedural geometry before the viewer
    // disposes the old tree. A pending read never captures the old mesh list.
    this.#detach();
    this.#prepare=undefined;
  }
  bind(c:SceneConfig,bodies:Body[],links:Linkages){
    if(this.#disposed)return;
    this.unbind();
    try{this.#prepare=this.source.select(c,bodies,links)}
    catch{this.fallback();return}
    if(!this.#prepare){
      this.#release();
      this.#report('unsupported');
    }else this.#refresh();
  }
  #refresh(){
    if(!this.#prepare)return;
    if(!this.#enabled)return this.#report('off');
    if(this.#model!==undefined){
      try{
        this.#active=this.#prepare(this.#model);
        this.#active.attach();
        this.#report('ready');
      }catch{this.fallback()}
    }else if(this.#request)this.#report('loading');
    else{
      this.#report('idle');
      this.#cancel=this.schedule(()=>this.request());
    }
  }
  setEnabled(value:boolean){
    if(this.#disposed||!this.#prepare||value===this.#enabled)return;
    this.#enabled=value;
    this.#detach();
    this.#refresh();
    this.invalidate();
  }
  request(){
    if(this.#disposed||!this.#enabled||this.#state!=='idle'||!this.#prepare)return;
    this.#cancel?.();this.#cancel=undefined;
    const token=this.#request=new AbortController();
    this.#report('loading');
    void this.#load(token);
  }
  async #load(token:AbortController){
    try{
      const model=await this.source.read(token.signal);
      if(token!==this.#request){this.source.dispose(model);return}
      this.#request=undefined;
      this.#model=model;
      if(this.#enabled){
        this.#refresh();
        this.invalidate();
      }
    }catch{
      if(token!==this.#request)return;
      this.#request=undefined;
      if(this.#enabled)this.fallback();
    }
  }
  pose(){
    try{this.#active?.pose()}catch{this.fallback()}
  }
  reset(){
    this.#enabled=false;
    this.#release();
    this.#report(this.#prepare?'off':'unsupported');
    this.invalidate();
  }
  fallback(){
    this.#enabled=false;
    this.#release();
    this.#report('failed');
    this.invalidate();
  }
  dispose(){
    this.#disposed=true;
    this.#release();this.#prepare=undefined;
  }
}
