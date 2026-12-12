import { LOCAL_SIZE,localRectangle } from '../diffraction/local';
import type { RawRectangle } from '../diffraction/forward';

const left=42,top=18,side=438,maxZoom=20;
const clamp=(x:number,min:number,max:number)=>Math.max(min,Math.min(max,x));

/** The detector alone has a movable viewBox. Its outer axes stay in plot space. */
export class DiffractionViewport {
  readonly board:SVGSVGElement;
  readonly axes:SVGGElement;
  #lock?:RawRectangle;
  #pixels:[number,number]=[1,1];
  #id='';
  #zoom=1;#x=left;#y=top;#expanded=false;
  #pan?:{id:number;startX:number;startY:number;x:number;y:number;scaleX:number;scaleY:number;
    lock?:RawRectangle;dragged:boolean;hit?:string};
  #events=new AbortController();
  #dragEnd=false;
  #lastClick?:{time:number;x:number;y:number};

  constructor(private host:HTMLElement,private choose:(hkl:string)=>void,private change:(dragging:boolean)=>void){
    this.board=host.querySelector<SVGSVGElement>('#dp-board')!;
    this.axes=host.querySelector<SVGGElement>('#dp-axes')!;
    const {signal}=this.#events;
    this.board.addEventListener('click',this.click,{capture:true,signal});
    this.board.addEventListener('wheel',this.wheel,{passive:false,signal});
    this.board.addEventListener('pointerdown',this.down,{capture:true,signal});
    // The striped detector exterior belongs to the same draggable window.
    host.querySelector<SVGRectElement>('#dp-plot > rect')!.addEventListener('pointerdown',this.down,{signal});
    this.board.addEventListener('pointermove',this.move,{signal});
    this.board.addEventListener('pointerup',this.up,{signal});
    this.board.addEventListener('lostpointercapture',this.cancelDrag,{signal});
    this.board.addEventListener('pointercancel',this.cancelDrag,{signal});
    this.button('zoom').addEventListener('click',()=>this.zoom(this.#zoom*1.5),{signal});
    this.button('zoom-out').addEventListener('click',()=>this.zoom(this.#zoom/1.5),{signal});
    this.button('fit').addEventListener('click',()=>this.zoom(1),{signal});
  }

  private button(id:string){return this.host.querySelector<HTMLButtonElement>('#dp-'+id)!;}
  setExpanded(value:boolean){
    this.cancelDrag();this.#expanded=value;
    if(!this.#lock)this.zoom(1);
  }
  dispose(){this.#events.abort();this.release();}

  get lock(){return this.#lock;}
  get dragging(){return !!this.#pan?.dragged;}
  get position(){return {x:(this.#x-left)/side,y:(this.#y-top)/side,zoom:this.#zoom};}
  get size(){return this.#pixels;}
  private get zoomY(){return this.#lock?this.#pixels[1]/this.#lock.height:this.#zoom;}
  panel(id:string,pixels:[number,number]){
    if(this.#id!==id||this.#pixels.some((v,i)=>v!==pixels[i]))this.reset();
    this.#id=id;this.#pixels=pixels;
  }
  reset(){
    this.release();this.#lock=undefined;this.#lastClick=undefined;
    this.#zoom=1;this.view(left,top);this.updateMarks();this.controls();
  }
  toggleLock(selected?:{u:number;v:number}){
    if(this.#lock){this.reset();this.change(false);return;}
    const {x,y,zoom}=this.position,[w,h]=this.size;
    const s=zoom===1?selected:undefined;
    // Keep off-panel centers when their lock still intersects the detector.
    // For a center beyond the whole lock, inspect the corresponding board edge.
    const near=(a:number,n:number)=>a<1-LOCAL_SIZE/2||a>=n+LOCAL_SIZE/2?clamp(a,0,n-1):a;
    this.lockAt(s?near(s.u,w):(x+.5/zoom)*w-.5,s?near(s.v,h):(y+.5/zoom)*h-.5);
  }
  private lockAt(u:number,v:number){
    this.showLock(localRectangle(u,v));
    this.updateMarks();this.controls();this.change(false);
  }
  private showLock(r:RawRectangle){
    this.#lock=r;
    const [w,h]=this.size;
    this.#zoom=w/r.width;
    this.view(left+side*r.u0/w,top+side*r.v0/h);
  }
  // A single click can redraw every HKL hit target before native dblclick fires.
  // Match completed clicks on the persistent board, never across a drag or zoom.
  private click=(e:MouseEvent)=>{
    const matrix=this.board.getScreenCTM();
    if(!matrix||!this.#id||this.#lock||e.button!==0)return;
    if(this.#dragEnd)return;
    const last=this.#lastClick;
    this.#lastClick={time:e.timeStamp,x:e.clientX,y:e.clientY};
    if(!last||e.timeStamp-last.time>450||Math.hypot(e.clientX-last.x,e.clientY-last.y)>4)return;
    this.#lastClick=undefined;e.stopImmediatePropagation();
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
    this.lockAt((p.x-left)*this.size[0]/side-.5,(p.y-top)*this.size[1]/side-.5);
  };

  private zoom(value:number,u=.5,v=.5){
    if(this.#lock)return;
    this.#lastClick=undefined;
    const previous=this.#zoom;
    this.#zoom=clamp(value,1,maxZoom);
    const delta=side*(1/previous-1/this.#zoom);
    this.view(this.#x+delta*u,this.#y+delta*v);
    this.updateMarks();
    this.controls();
    if(this.#zoom!==previous)this.change(false);
  }
  private controls(){
    const locked=!!this.#lock;
    this.board.classList.toggle('locked',locked);
    this.host.querySelector('#dp-plot > rect')!.setAttribute('fill',locked?'url(#dp-outside)':'#000000');
    this.board.classList.toggle('magnified',!locked&&this.#zoom>1);
    this.host.querySelector('.dp-zoom-tools')!.toggleAttribute('hidden',locked);
    const button=this.button('lock');
    button.textContent=locked?'解除锁定':'锁定 256×256';
    button.setAttribute('aria-pressed',String(locked));
    button.title=locked?'解除固定区域并返回全板':'锁定视野中心，整板时优先锁定选中的反射。也可双击图中任一点';
    this.host.querySelector('.dp-gesture-hint')!.textContent=locked?'拖动图像调整观察区，松手锁定新位置':
      this.#expanded?'滚轮缩放 · 拖动平移 · 双击锁定任意区域':'双击图中任一点，锁定附近 256×256 个原始像素';
    this.host.querySelector('#dp-scale')!.textContent=Math.round(100*this.#zoom)+'%';
    this.button('zoom-out').disabled=this.button('fit').disabled=this.#zoom===1;
    this.button('zoom').disabled=this.#zoom===maxZoom;
  }

  private view(x:number,y:number){
    const span=side/this.#zoom;
    this.#x=this.#lock?x:clamp(x,left,left+side-span);
    this.#y=this.#lock?y:clamp(y,top,top+side-span);
    this.board.setAttribute('viewBox',[this.#x,this.#y,span,side/this.zoomY].join(' '));
    this.updateAnnotations();
  }
  updateAnnotations(){
    const z=this.#zoom,zy=this.zoomY;
    // Only label peaks in the viewport. Flip a label near an edge rather
    // than leaving half an index visible after panning.
    for(const label of this.board.querySelectorAll<SVGElement>('[data-label-box]')){
      const [cx,cy,px,py,w,h]=label.dataset.labelBox!.split(' ').map(Number);
      const u=(cx-this.#x)*z,v=(cy-this.#y)*zy;
      const visible=u>=0&&u<=side&&v>=0&&v<=side;
      label.style.display=visible?'':'none';
      if(!visible)continue;
      const dx=Math.min(36,10*z),dy=Math.min(16,5*zy);
      const right=u<dx+w||(px>cx&&u+dx+w<=side);
      const below=v<dy+h||(py>cy&&v+dy+h<=side);
      const x=cx+(right?dx:-dx-w)/z,y=cy+(below?dy:-dy-h)/zy;
      if(z===1&&zy===1)label.removeAttribute('transform');
      else label.setAttribute('transform',`translate(${x} ${y}) scale(${1/z} ${1/zy}) translate(${-px} ${-py})`);
    }
    // Tick positions describe raw detector edges, independently of the preview grid.
    this.axes.querySelectorAll<SVGTextElement>('[data-axis]').forEach(tick=>{
      const offset=tick.dataset.axis==='u'?this.#x-left:this.#y-top;
      const fraction=offset/side+Number(tick.dataset.fraction)/(tick.dataset.axis==='u'?this.#zoom:this.zoomY);
      tick.textContent=String(Math.round(fraction*Number(tick.dataset.pixels)));
    });
  }

  updateMarks(){
    // Keep hit targets and the direct-beam cross legible at every zoom.
    for(const mark of this.board.querySelectorAll<SVGElement>('[data-anchor]')){
      const [x,y]=mark.dataset.anchor!.split(' ');
      if(this.#zoom===1&&this.zoomY===1)mark.removeAttribute('transform');
      else mark.setAttribute('transform',`translate(${x} ${y}) scale(${1/this.#zoom} ${1/this.zoomY}) translate(${-Number(x)} ${-Number(y)})`);
    }
  }

  private wheel=(e:WheelEvent)=>{
    if(!this.#expanded)return;
    e.preventDefault();
    if(this.#pan||this.#lock)return;
    const matrix=this.board.getScreenCTM();if(!matrix)return;
    const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
    const span=side/this.#zoom;
    const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?span*matrix.d:1);
    this.zoom(this.#zoom*Math.exp(clamp(-delta*.002,-.65,.65)),
      (point.x-this.#x)/span,(point.y-this.#y)/span);
  };

  private down=(e:PointerEvent)=>{
    if(!e.isPrimary||e.button>1||this.#pan)return;
    this.#dragEnd=false;
    if(!this.#lock&&(!this.#expanded||this.#zoom===1))return;
    const matrix=this.board.getScreenCTM();if(!matrix)return;
    e.preventDefault();e.stopImmediatePropagation();
    this.#pan={id:e.pointerId,startX:e.clientX,startY:e.clientY,x:this.#x,y:this.#y,
      scaleX:1/matrix.a,scaleY:1/matrix.d,lock:this.#lock,dragged:false,
      hit:(e.target as Element).closest<SVGElement>('.diffraction-hit')?.dataset.hkl};
    this.board.setPointerCapture(e.pointerId);
  };
  private move=(e:PointerEvent)=>{
    const p=this.#pan;if(!p||p.id!==e.pointerId)return;
    const dx=e.clientX-p.startX,dy=e.clientY-p.startY;
    if(!p.dragged&&Math.hypot(dx,dy)<4)return;
    if(!p.dragged){
      this.#lastClick=undefined;p.dragged=true;this.board.classList.add('panning');this.change(true);
    }
    if(!p.lock){this.view(p.x-dx*p.scaleX,p.y-dy*p.scaleY);return;}
    // Snap once from the grab point, independently on each detector axis. A
    // peak initially centered outside the detector must not jump on first drag.
    const origin=(start:number,delta:number,n:number)=>clamp(start-Math.round(delta*n/side),
      Math.min(start,-LOCAL_SIZE/2),Math.max(start,n-1-LOCAL_SIZE/2));
    const u0=origin(p.lock.u0,dx*p.scaleX,this.size[0]),v0=origin(p.lock.v0,dy*p.scaleY,this.size[1]);
    if(u0!==this.#lock?.u0||v0!==this.#lock.v0)this.showLock({...p.lock,u0,v0});
  };
  private up=(e:PointerEvent)=>{
    const p=this.#pan;if(!p||p.id!==e.pointerId)return;
    this.move(e);this.finish(true);
    if(!p.dragged&&e.button===0&&p.hit)this.choose(p.hit);
  };
  cancelDrag=(e?:PointerEvent)=>{
    if(!e||e.pointerId===this.#pan?.id)this.finish(false);
  };
  private release(){
    const p=this.#pan;this.#pan=undefined;
    if(p&&this.board.hasPointerCapture(p.id))this.board.releasePointerCapture(p.id);
    this.board.classList.remove('panning');
    return p;
  }
  private finish(commit:boolean){
    const p=this.release();
    if(p?.dragged){
      if(!commit&&p.lock)this.showLock(p.lock);
      // Pointer capture can synthesize a click on release even after a pan.
      this.#lastClick=undefined;this.#dragEnd=true;
      this.change(false);
    }
  }
}
