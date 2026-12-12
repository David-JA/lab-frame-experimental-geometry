import type { LocalDiffraction } from './local-diffraction';

const left=42,top=18,side=438,maxZoom=12;
const clamp=(x:number,min:number,max:number)=>Math.max(min,Math.min(max,x));

/** The detector alone has a movable viewBox. Its outer axes stay in plot space. */
export class DiffractionViewport {
  readonly board:SVGSVGElement;
  readonly axes:SVGGElement;
  #zoom=1;#x=left;#y=top;#expanded=false;
  #pan?:{id:number;startX:number;startY:number;x:number;y:number;scale:number;dragged:boolean;hit?:string};
  #events=new AbortController();

  constructor(private host:HTMLElement,private choose:(hkl:string)=>void,private local:LocalDiffraction){
    this.board=host.querySelector<SVGSVGElement>('#dp-board')!;
    this.axes=host.querySelector<SVGGElement>('#dp-axes')!;
    const {signal}=this.#events;
    this.board.addEventListener('wheel',this.wheel,{passive:false,signal});
    this.board.addEventListener('pointerdown',this.down,{capture:true,signal});
    this.board.addEventListener('pointermove',this.move,{signal});
    this.board.addEventListener('pointerup',this.up,{signal});
    this.board.addEventListener('lostpointercapture',this.cancel,{signal});
    this.board.addEventListener('pointercancel',this.cancel,{signal});
    this.button('zoom').addEventListener('click',()=>this.zoom(this.#zoom*1.5),{signal});
    this.button('zoom-out').addEventListener('click',()=>this.zoom(this.#zoom/1.5),{signal});
    this.button('fit').addEventListener('click',()=>this.zoom(1),{signal});
  }

  private button(id:string){return this.host.querySelector<HTMLButtonElement>('#dp-'+id)!;}
  setExpanded(value:boolean){
    this.cancel();this.local.finishDrag();this.#expanded=value;this.zoom(1);
  }
  dispose(){this.cancel();this.#events.abort();}

  private zoom(value:number,u=.5,v=.5){
    const previous=this.#zoom;
    this.#zoom=clamp(value,1,maxZoom);
    const delta=side*(1/previous-1/this.#zoom);
    this.view(this.#x+delta*u,this.#y+delta*v);
    this.updateMarks();
    this.board.classList.toggle('magnified',this.#zoom>1);
    this.host.querySelector('#dp-scale')!.textContent=Math.round(100*this.#zoom)+'%';
    this.button('zoom-out').disabled=this.button('fit').disabled=this.#zoom===1;
    this.button('zoom').disabled=this.#zoom===maxZoom;
  }

  private view(x:number,y:number){
    const span=side/this.#zoom;
    this.#x=clamp(x,left,left+side-span);
    this.#y=clamp(y,top,top+side-span);
    this.board.setAttribute('viewBox',[this.#x,this.#y,span,span].join(' '));
    this.updateAnnotations();
  }
  updateAnnotations(){
    const z=this.#zoom;
    // Only label peaks in the viewport. Flip a label near an edge rather
    // than leaving half an index visible after panning.
    for(const label of this.board.querySelectorAll<SVGElement>('[data-label-box]')){
      const [cx,cy,px,py,w,h]=label.dataset.labelBox!.split(' ').map(Number);
      const u=(cx-this.#x)*z,v=(cy-this.#y)*z;
      const visible=u>=0&&u<=side&&v>=0&&v<=side;
      label.style.display=visible?'':'none';
      if(!visible)continue;
      const dx=Math.min(36,10*z),dy=Math.min(16,5*z);
      const right=u<dx+w||(px>cx&&u+dx+w<=side);
      const below=v<dy+h||(py>cy&&v+dy+h<=side);
      const x=cx+(right?dx:-dx-w)/z,y=cy+(below?dy:-dy-h)/z;
      if(z===1)label.removeAttribute('transform');
      else label.setAttribute('transform',`translate(${x} ${y}) scale(${1/z}) translate(${-px} ${-py})`);
    }
    // Tick positions describe raw detector edges, independently of the preview grid.
    this.axes.querySelectorAll<SVGTextElement>('[data-axis]').forEach(tick=>{
      const offset=tick.dataset.axis==='u'?this.#x-left:this.#y-top;
      const fraction=offset/side+Number(tick.dataset.fraction)/this.#zoom;
      tick.textContent=String(Math.round(fraction*Number(tick.dataset.pixels)));
    });
  }

  updateMarks(){
    // Keep hit targets and the direct-beam cross legible at every zoom.
    for(const mark of this.board.querySelectorAll<SVGElement>('[data-anchor]')){
      const [x,y]=mark.dataset.anchor!.split(' ');
      if(this.#zoom===1)mark.removeAttribute('transform');
      else mark.setAttribute('transform',`translate(${x} ${y}) scale(${1/this.#zoom}) translate(${-Number(x)} ${-Number(y)})`);
    }
  }

  private wheel=(e:WheelEvent)=>{
    if(!this.#expanded)return;
    e.preventDefault();
    if(this.#pan||this.local.dragging)return;
    const matrix=this.board.getScreenCTM();if(!matrix)return;
    const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
    const span=side/this.#zoom;
    const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?span*matrix.d:1);
    this.zoom(this.#zoom*Math.exp(clamp(-delta*.002,-.65,.65)),
      (point.x-this.#x)/span,(point.y-this.#y)/span);
  };

  private down=(e:PointerEvent)=>{
    if(!this.#expanded||this.#zoom===1||!e.isPrimary||e.button>1||this.#pan)return;
    const box=this.board.querySelector('#dp-local-box')?.getBoundingClientRect();
    // Left drag within the local rectangle stays with LocalDiffraction.
    if(e.button===0&&box&&e.clientX>=box.left&&e.clientX<=box.right&&e.clientY>=box.top&&e.clientY<=box.bottom)return;
    const matrix=this.board.getScreenCTM();if(!matrix)return;
    e.preventDefault();e.stopImmediatePropagation();
    this.#pan={id:e.pointerId,startX:e.clientX,startY:e.clientY,x:this.#x,y:this.#y,
      scale:1/matrix.a,dragged:false,
      hit:(e.target as Element).closest<SVGElement>('.diffraction-hit')?.dataset.hkl};
    this.board.setPointerCapture(e.pointerId);
  };
  private move=(e:PointerEvent)=>{
    const p=this.#pan;if(!p||p.id!==e.pointerId)return;
    const dx=e.clientX-p.startX,dy=e.clientY-p.startY;
    if(!p.dragged&&Math.hypot(dx,dy)<4)return;
    p.dragged=true;this.board.classList.add('panning');
    this.view(p.x-dx*p.scale,p.y-dy*p.scale);
  };
  private up=(e:PointerEvent)=>{
    const p=this.#pan;if(!p||p.id!==e.pointerId)return;
    this.move(e);this.cancel();
    if(!p.dragged&&e.button===0){
      if(p.hit)this.choose(p.hit);else this.local.locateAt(e);
    }
  };
  private cancel=()=>{
    const p=this.#pan;this.#pan=undefined;
    if(p&&this.board.hasPointerCapture(p.id))this.board.releasePointerCapture(p.id);
    this.board.classList.remove('panning');
  };
}
