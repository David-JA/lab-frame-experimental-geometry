import type { IntensityModel,SceneConfig } from '../core/types';
import { cellArea,referenceArea,visibleRegion,type Region,type RegionResult } from '../diffraction/region';
import type { DiffractionViewport } from './diffraction-viewport';
import { displayGray,labelVisible } from './diffraction-visibility';
import { distribution,type Distribution,type GrayRange } from './contrast';
import { physicsKey,type PreviewQueue } from './preview-queue';

const NS='http://www.w3.org/2000/svg';
const concise=(value:number)=>Number(value.toPrecision(7));

/** One optional layer over the board. Its sums, revision and display scale never mutate the board. */
export class DetectorRegion {
  #config?:SceneConfig;
  #blocked=false;
  #moving=false;
  #token=0;
  #timer?:ReturnType<typeof setTimeout>;
  #key='';
  #data?:RegionResult;
  #requests=0;
  #scales=new Map<IntensityModel['kind'],GrayRange|null>();
  #range:GrayRange={lower:0,upper:1};
  #stats?:Distribution;
  #peaks=new Map<string,number>();
  #image?:SVGImageElement;
  #renderKey='';
  #report:HTMLElement;
  #retry:HTMLButtonElement;

  constructor(host:HTMLElement,private view:DiffractionViewport,private queue:PreviewQueue,
              private redraw:()=>void,private failure:(reason?:string)=>string){
    this.#report=host.querySelector('#dp-region')!;
    this.#retry=host.querySelector('#dp-retry')!;
    this.#retry.onclick=()=>{this.cancel();this.plan();this.redraw();};
  }

  get geometry(){return this.#data?.geometry;}
  private get model(){return this.#config?.diffraction?.intensity_model;}
  private get area(){return referenceArea(this.view.size);}
  private get threshold(){return (this.model?.display_threshold??0)/this.area;}

  setScale(mode:IntensityModel['kind'],range?:GrayRange){
    this.#scales.set(mode,range??null);
  }
  contrast(board:GrayRange,model:IntensityModel,preview?:GrayRange){
    const inherited={lower:board.lower/this.area,upper:board.upper/this.area};
    const override=this.#scales.get(model.kind);
    const auto=override===null||(override===undefined&&model.gray_max===undefined);
    this.#range=this.view.lock?preview??override??(auto?this.#stats?.auto:undefined)??inherited:inherited;
    if(this.#data)this.display();
    return {range:this.#range,auto:auto&&!preview,stats:this.#stats,threshold:this.threshold};
  }
  resetScale(mode?:IntensityModel['kind']){
    if(mode)this.#scales.delete(mode);else this.#scales.clear();
  }
  private cancel(){
    this.#token++;
    clearTimeout(this.#timer);this.#timer=undefined;
    this.queue.cancelWaitingRegion();
    this.#image?.remove();this.#image=undefined;
    this.#data=undefined;this.#stats=undefined;this.#peaks.clear();this.#key='';
    delete this.#report.dataset.result;
  }
  clear(){
    this.cancel();this.#config=undefined;this.#blocked=false;
    this.state('idle','');
  }
  motion(){
    this.#moving=true;this.cancel();
    this.state('moving',this.view.lock?(this.view.dragging?'拖动中 · 松手后更新预览':'运动中 · 位置已锁定，停止后逐像素更新'):'');
  }
  sync(config:SceneConfig,waiting:boolean,moving:boolean){
    this.#config=config;this.#blocked=waiting;this.#moving=moving;
    this.plan();
  }
  changed(){
    if(!this.#config)return;
    const lockChanged=Boolean(this.view.lock)===this.#retry.hidden;
    const repaint=!!this.#data||lockChanged;
    this.cancel();this.plan();
    if(repaint)this.redraw();
  }
  private state(value:string,message:string){
    this.#report.dataset.state=value;
    this.#report.hidden=!message;
    this.#report.textContent=message;
    this.#retry.hidden=!this.view.lock||!this.model;
    this.#retry.disabled=this.view.dragging||this.#moving||this.#blocked||value==='computing';
  }
  private plan(){
    const config=this.#config,p=config?.diffraction;
    if(!config||!p?.intensity_model){this.clear();return;}
    if(this.#moving){this.motion();return;}
    if(this.view.dragging){this.state('moving',this.view.lock?'拖动中 · 松手后锁定新位置':'平移中 · 松手后更新');return;}
    const lock=this.view.lock;
    const region:Region|'limited'|undefined=lock?{rectangle:lock,stride:1}:
      visibleRegion(this.view.size,this.view.position,p.intensity_model.preview_sampling==='raw');
    if(!region||region==='limited'){
      this.cancel();this.state('idle',region==='limited'?'当前显示全板底图 · 继续放大可缩小积分范围':'');return;
    }
    const key=physicsKey(config,p,!!lock)+JSON.stringify(region);
    if(key===this.#key&&this.#data)return;
    if(this.#blocked){
      this.cancel();this.state('waiting','等待当前姿态的底图…');return;
    }
    if(key===this.#key)return;
    this.cancel();this.#key=key;
    const token=this.#token;
    this.state('computing',lock?'正在计算锁定区…':'显示底图 · 正在细化视野…');
    this.#timer=setTimeout(()=>{
      if(token!==this.#token)return;
      this.#report.dataset.requests=String(++this.#requests);
      this.queue.request({request:{config,region},accept:reply=>{
        if(token!==this.#token)return;
        if(!('region' in reply)){
          this.state('unresolved','error' in reply?reply.error:'区域响应无效');return;
        }
        this.#data=reply.region;
        this.#peaks=new Map(reply.region.reflections.map(i=>[i.hkl.join(','),i.peak]));
        // Only locked 1×1 samples have a local histogram. Grouped free zoom
        // inherits the board scale. Masked exterior samples are not counted.
        if(lock&&reply.region.status==='resolved')this.#stats=distribution(reply.region.pixels,1,reply.region.mask);
        this.redraw();
      }});
    },lock?0:150);
  }
  private display(){
    const data=this.#data!;
    const {pixels,mask,geometry,rectangle:r,stride,sum,status,...metrics}=data;
    this.#report.dataset.result=JSON.stringify({...metrics,rectangle:r,stride,sum,status,gray:this.#range.upper,lower:this.#range.lower,
      threshold:this.threshold,masked:mask?.includes(0)??false});
    const last=(end:number,axis:number)=>(this.view.lock?end:Math.min(end,this.view.size[axis]))-1;
    const range=`u ${r.u0}…${last(r.u0+r.width,0)} · v ${r.v0}…${last(r.v0+r.height,1)}`;
    if(status!=='resolved'){
      this.state(status,`${range} · 区域未完成，未叠加精算图。${this.failure(data.reason).replaceAll('整帧','区域')}`);return;
    }
    const scale=stride===1?'1×1 原始像素':'2×2 分组';
    const value=sum?`区域和 ${concise(sum)}`:'区域和 0 · 无信号';
    this.state(status,'');
    this.#report.hidden=false;
    const precision=document.createElement('strong');
    precision.textContent=scale;
    const sumText=document.createElement('span');
    sumText.textContent=value;
    this.#report.replaceChildren(precision,document.createTextNode(range),sumText);
    if(mask?.includes(0))this.#report.append('斜纹为板外');
  }

  label(key:string,base:boolean){
    return this.#data?.status==='resolved'?labelVisible(this.#peaks.get(key)??0,this.#range.upper,this.threshold,this.#range.lower):base;
  }

  paint(){
    const data=this.#data;
    if(data?.status!=='resolved')return;
    const {lower,upper}=this.#range,threshold=this.threshold,key=lower+' '+upper+' '+threshold;
    if(!this.#image||key!==this.#renderKey){
      this.#renderKey=key;
      const {rectangle:r,stride,pixels,mask}=data;
      const size=this.view.size,canvas=document.createElement('canvas');
      const w=canvas.width=r.width/stride,h=canvas.height=r.height/stride;
      const context=canvas.getContext('2d')!,rgba=context.createImageData(w,h);
      for(let i=0;i<pixels.length;i++){
        const x=i%w,y=Math.floor(i/w);
        const gray=mask&&!mask[i]?((x+y)%12<6?75:115):displayGray(
          pixels[i]/cellArea(size,r.u0+x*stride,r.v0+y*stride,stride),upper,threshold,lower);
        rgba.data[4*i]=rgba.data[4*i+1]=rgba.data[4*i+2]=gray;rgba.data[4*i+3]=255;
      }
      context.putImageData(rgba,0,0);
      const image=document.createElementNS(NS,'image');
      for(const [k,v]of Object.entries({class:'dp-region-image',x:42+438*r.u0/size[0],y:18+438*r.v0/size[1],
        width:438*r.width/size[0],height:438*r.height/size[1],preserveAspectRatio:'none',
        'image-rendering':'pixelated','pointer-events':'none',href:canvas.toDataURL()}))image.setAttribute(k,String(v));
      this.#image=image;
    }
    this.view.board.append(this.#image);
  }
}
