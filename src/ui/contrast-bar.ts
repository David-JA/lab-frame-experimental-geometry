import { shiftRange,validRange,type Distribution,type GrayRange } from './contrast';

export const contrastMarkup=`<section id="dp-contrast" aria-label="显示动态范围">
<div class="dp-contrast-head"><strong id="dp-range-title">全板灰度</strong><span id="dp-clipped" title="有效格中通过阈值且超过白点的比例"></span>
<div class="dp-range-modes">
<button id="dp-auto" title="每帧按均值 ± 3 倍标准差显示，黑点不低于零">自动 ±3σ</button>
<button id="dp-fixed" title="保持当前黑白点，便于跨姿态比较">固定</button>
<button id="dp-fit-gray" title="固定为零至全板峰值">峰值</button>
<button id="dp-lock-fit" title="固定为零至锁定区峰值" hidden>峰值</button>
</div></div>
<div class="dp-range-strip">
<div id="dp-rail" title="拖动三角调整黑白点，拖动中间平移范围。方向键微调">
<div class="dp-gradient"></div>
<svg viewBox="0 0 512 28" preserveAspectRatio="none" aria-hidden="true"><path id="dp-histogram"/></svg>
<div class="dp-span"></div>
<span id="dp-black" class="dp-thumb" role="slider" aria-label="黑点" tabindex="0"></span>
<span id="dp-white" class="dp-thumb" role="slider" aria-label="白点" tabindex="0"></span>
</div></div>
<div class="dp-range-values">
<label>黑点<input id="dp-gray-min" type="number" min="0" step="any"></label>
<label id="dp-global-white">白点<input id="dp-gray-max" type="number" min="0" step="any"></label>
<label id="dp-local-white" hidden>白点<input id="dp-lock-gray" aria-label="锁定区白点" type="number" min="0" step="any"></label>
<button id="dp-retry" hidden>原位重算</button>
</div></section>`;

type Part='lower'|'upper'|'both';
type Drag={id:number;start:number;width:number;limit:number;part:Part;initial:GrayRange;value:GrayRange};
const format=(n:number)=>String(+n.toPrecision(6));

/** The rail represents intensities, not counts. Only the histogram height is logarithmic. */
export class ContrastBar {
  #rail:HTMLElement;
  #black:HTMLElement;
  #white:HTMLElement;
  #lower:HTMLInputElement;
  #global:HTMLInputElement;
  #local:HTMLInputElement;
  #drag?:Drag;
  #frame=0;
  #limit=1;
  #range:GrayRange={lower:0,upper:1};
  #stats?:Distribution;
  #key='';
  constructor(private host:HTMLElement,private redraw:()=>void,private commit:(range?:GrayRange)=>void){
    this.#rail=this.el('rail');this.#black=this.el('black');this.#white=this.el('white');
    this.#lower=this.el('gray-min');this.#global=this.el('gray-max');this.#local=this.el('lock-gray');
    this.el('auto').onclick=()=>this.commit();
    this.el('fixed').onclick=()=>this.commit(this.#range);
    this.el('lock-fit').onclick=()=>{if(this.#stats?.peak)this.commit({lower:0,upper:this.#stats.peak});};
    for(const input of [this.#lower,this.#global,this.#local]){
      input.onchange=()=>{
        const value={...this.#range,[input===this.#lower?'lower':'upper']:input.valueAsNumber};
        if(validRange(value))this.commit(value);
        else {
          input.value=format(input===this.#lower?this.#range.lower:this.#range.upper);
          input.setCustomValidity('黑点须不小于零且小于白点');input.reportValidity();input.setCustomValidity('');
        }
      };
      input.onkeydown=e=>{if(e.key==='Enter')input.blur();};
    }
    this.#rail.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0||this.#drag||!this.#stats)return;
      const box=this.#rail.getBoundingClientRect(),x=e.clientX-box.left;
      const l=box.width*this.#range.lower/this.#limit,h=box.width*this.#range.upper/this.#limit;
      const nearest=Math.abs(x-l)<Math.abs(x-h)?'lower':'upper';
      const part=x>l+9&&x<h-9?'both':nearest;
      (nearest==='lower'?this.#black:this.#white).focus({preventScroll:true});
      e.preventDefault();this.#rail.setPointerCapture(e.pointerId);
      this.#drag={id:e.pointerId,start:e.clientX,width:box.width,part,initial:this.#range,value:this.#range,limit:this.#limit};
      if(x<l-9||x>h+9){
        this.#drag.start=box.left+(nearest==='lower'?l:h);
        this.move(e);
      }
    };
    this.#rail.onpointermove=e=>this.move(e);
    this.#rail.onpointerup=e=>{
      if(!this.#drag||e.pointerId!==this.#drag.id)return;
      this.move(e);
      const {initial,value}=this.#drag;
      this.stop();
      if(initial.lower!==value.lower||initial.upper!==value.upper)this.commit(value);
      else this.redraw();
    };
    this.#rail.onlostpointercapture=this.#rail.onpointercancel=e=>{
      if(this.#drag?.id===e.pointerId){this.stop();this.redraw();}
    };
    this.#rail.onkeydown=e=>{
      if(e.key==='Escape'&&this.#drag){e.preventDefault();e.stopPropagation();this.stop();this.redraw();return;}
      if(this.#drag||!this.#stats)return;
      const sign=['ArrowRight','ArrowUp'].includes(e.key)?1:['ArrowLeft','ArrowDown'].includes(e.key)?-1:0;
      const delta=e.key==='Home'?-this.#limit:e.key==='End'?this.#limit:sign*this.#limit/(e.shiftKey?100:1000);
      if(!delta)return;
      e.preventDefault();
      this.commit(shiftRange(this.#range,e.target===this.#black?'lower':'upper',delta,this.#limit));
    };
  }
  private el<T extends HTMLElement=HTMLElement>(name:string){return this.host.querySelector<T>('#dp-'+name)!;}
  get preview(){return this.#drag?.value;}
  stop(){
    const drag=this.#drag;this.#drag=undefined;
    if(drag&&this.#rail.hasPointerCapture(drag.id))this.#rail.releasePointerCapture(drag.id);
    cancelAnimationFrame(this.#frame);this.#frame=0;
  }
  private move(e:PointerEvent){
    const drag=this.#drag;if(!drag||drag.id!==e.pointerId)return;
    drag.value=shiftRange(drag.initial,drag.part,(e.clientX-drag.start)/drag.width*drag.limit,drag.limit);
    if(!this.#frame)this.#frame=requestAnimationFrame(()=>{this.#frame=0;this.redraw();});
  }
  show(locked:boolean,range:GrayRange,auto:boolean,threshold:number,stats?:Distribution){
    const limit=this.#drag?.limit??Math.max(range.upper,stats?.peak??0,stats?.auto.upper??0);
    const {lower,upper}=range;
    if(this.#stats!==stats||this.#limit!==limit){
      const values=stats?Array.from(stats.bins,n=>Math.log1p(n)):[];
      // If a newer frame exceeds the frozen drag domain, clip the trace at
      // the SVG viewport rather than compressing the intensity axis.
      const max=Math.max(1,...values),width=stats?512*(stats.peak/limit):0;
      const path=values.map((n,i)=>'L'+((i+.5)*width/values.length).toFixed(2)+' '+(27-25*n/max).toFixed(2)).join('');
      this.host.querySelector('#dp-histogram')!.setAttribute('d',width?'M0 27'+path+'L'+width+' 27Z':'');
    }
    const key=[locked,lower,upper,auto,threshold,limit].join(' ');
    if(this.#stats===stats&&this.#key===key)return;
    this.#stats=stats;this.#limit=limit;this.#range=range;this.#key=key;
    this.el('range-title').textContent=locked?'锁定区 / px':'全板灰度';
    const clipped=stats?stats.clipped(upper,threshold)*100:0;
    this.el('clipped').textContent=!stats?'暂无统计':!stats.peak?'无信号':'截白 '+(clipped&&clipped<.01?'<0.01':+clipped.toFixed(2))+'%';
    this.el('auto').setAttribute('aria-pressed',String(auto));
    this.el('fixed').setAttribute('aria-pressed',String(!auto));
    this.el<HTMLButtonElement>('fixed').disabled=!stats&&auto;
    this.el('fit-gray').hidden=locked;this.el('lock-fit').hidden=!locked;
    this.el<HTMLButtonElement>('lock-fit').disabled=!stats?.peak;
    this.el('local-white').hidden=!locked;this.el('global-white').hidden=locked;
    const white=locked?this.#local:this.#global;
    for(const [input,value] of [[this.#lower,lower],[white,upper]] as const){
      if(document.activeElement!==input)input.value=stats||!auto?format(value):'';
    }
    this.#rail.classList.toggle('unavailable',!stats);
    for(const [handle,value,min,max] of [[this.#black,lower,0,upper],[this.#white,upper,lower,limit]] as const){
      handle.setAttribute('aria-valuemin',String(min));handle.setAttribute('aria-valuemax',String(max));
      handle.setAttribute('aria-valuenow',String(value));handle.setAttribute('aria-valuetext',format(value));
      handle.setAttribute('aria-disabled',String(!stats));handle.tabIndex=stats?0:-1;
    }
    this.#rail.style.setProperty('--black',100*(lower/limit)+'%');
    this.#rail.style.setProperty('--white',100*(upper/limit)+'%');
  }
}
