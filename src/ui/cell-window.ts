import { Euler, Matrix4, Quaternion } from 'three';
import { familyOf, indices, lowFamilies, planeId, type CellPose, type Family, type PlaneGroup } from './cell-geometry';
import { familyInk, projectCell } from './cell-projection';

export interface CellFrame {
  pose:CellPose;
  revision:number;
  groups:PlaneGroup[];
  fixed:boolean;
  canFix:boolean;
  motion:boolean;
}
type Focus={id:string;key?:string};
const label=(key:string)=>'('+key.replaceAll(',',' ').replaceAll('-','−')+')';
const get=(id:string)=>document.getElementById('cell-'+id)!;
const button=(id:string)=>get(id) as HTMLButtonElement;

// View preferences survive scene updates and never enter a diffraction request.
class FamilyFilters {
  private enabled=new Set<Family>(lowFamilies);
  private controls=new Map<Family|'low',HTMLButtonElement>();

  constructor(host:HTMLElement,changed:()=>void){
    for(const id of [...lowFamilies,'low','high'] as const){
      const b=document.createElement('button');
      b.type='button';b.dataset.family=id;
      if(id!=='low')b.style.setProperty('--ink',familyInk[id]);
      b.onclick=()=>{
        const targets=id==='low'?lowFamilies:[id];
        const clear=targets.every(f=>this.enabled.has(f));
        for(const f of targets){
          if(clear)this.enabled.delete(f);else this.enabled.add(f);
        }
        this.refresh();changed();
      };
      this.controls.set(id,b);host.append(b);
    }
    this.refresh();
  }
  includes(family:Family){return this.enabled.has(family);}
  private refresh(){
    const count=lowFamilies.filter(f=>this.enabled.has(f)).length;
    for(const [id,b] of this.controls){
      const on=id==='low'?count===lowFamilies.length:this.enabled.has(id);
      const mixed=id==='low'&&count>0&&!on;
      b.setAttribute('aria-pressed',mixed?'mixed':String(on));
      if(id==='low'||id==='high'){
        const name=id==='low'?'低指数':'高指数';
        b.textContent=name+(mixed?' '+count+'/4':'')+' · '+(on?'全否':'全选');
        b.title=id==='low'?'切换上方四族，部分选中时补全':'切换其余所有晶面族';
      }else b.textContent='{'+id+'}';
    }
  }
}

export class CellWindow {
  private root=get('window');
  private chart=this.root.querySelector<SVGSVGElement>('#cell-chart')!;
  private list=get('list');
  private filters=new FamilyFilters(get('filters'),()=>{this.hover=undefined;this.paint();});
  private filtered:PlaneGroup[]=[];
  private camera=new Quaternion();
  private free?:Quaternion;
  private live?:CellPose;
  private frame?:CellFrame;
  private notice='打开衍射预览，查看亮面';
  private hover?:Focus;
  private tracked?:Focus;
  private solo=false;
  private layout='';
  private listKey='';
  private drag?:{x:number;y:number;origin:Quaternion;moved:boolean};

  constructor(private select:(key:string)=>void,private highlight:(keys:string[])=>void,fix:(fixed:boolean)=>void){
    button('open').onclick=()=>this.toggle(true);
    button('close').onclick=()=>this.toggle(false);
    button('large').onclick=()=>{
      const large=this.root.classList.toggle('large');
      button('large').textContent=large?'还原':'放大';
      button('large').setAttribute('aria-pressed',String(large));
      this.project();
    };
    button('camera').onclick=()=>{
      this.free=this.free?undefined:this.camera.clone();this.layout='';
      this.paint();
    };
    button('contrast').onclick=()=>fix(!this.frame?.fixed);
    button('clear').onclick=()=>{this.track('');this.select('');};
    button('solo').onclick=()=>{this.solo=!this.solo;this.paint();};
    for(const area of [this.chart as Element,this.list]){
      area.addEventListener('pointermove',event=>{if(!this.drag)this.pointTo(this.focus(event));});
      area.addEventListener('pointerleave',()=>this.pointTo());
    }
    this.list.onclick=e=>this.pin(this.focus(e));
    this.chart.onpointerdown=e=>{
      if(e.button!==0)return;
      this.drag={x:e.clientX,y:e.clientY,origin:(this.free??this.camera).clone(),moved:false};
      this.chart.setPointerCapture(e.pointerId);
    };
    this.chart.onpointermove=e=>{
      if(!this.drag)return;
      const dx=e.clientX-this.drag.x,dy=e.clientY-this.drag.y;
      if(!this.drag.moved&&Math.hypot(dx,dy)<4)return;
      this.drag.moved=true;
      this.free=new Quaternion().setFromEuler(new Euler(dy*.01,dx*.01,0)).multiply(this.drag.origin);
      this.hover=undefined;this.layout='';this.paint();
    };
    this.chart.onpointerup=e=>{
      if(this.drag&&!this.drag.moved)this.pin(this.focus({target:document.elementFromPoint(e.clientX,e.clientY)}));
      this.drag=undefined;
    };
    this.chart.onlostpointercapture=()=>{this.drag=undefined;};
  }
  private focus(event:Pick<Event,'target'>){
    const el=(event.target as Element|null)?.closest<HTMLElement>('[data-plane]');
    if(el)return {id:el.dataset.plane!,key:el.dataset.key};
  }
  private pin(focus?:Focus){
    if(!focus)return;
    this.tracked=focus;this.hover=undefined;
    this.select(focus.key??'');
    this.paint();
  }
  private toggle(open:boolean){
    this.root.hidden=!open;button('open').hidden=open;
    button('open').setAttribute('aria-expanded',String(open));
    this.hover=undefined;
    if(open){this.layout='';this.paint();}
    else this.highlight([]);
    button(open?'close':'open').focus({preventScroll:true});
  }
  view(basis:readonly number[]){
    const next=new Quaternion().setFromRotationMatrix(new Matrix4().fromArray(basis));
    if(next.equals(this.camera))return;
    this.camera=next;
    if(!this.free)this.project();
  }
  updateLive(pose?:CellPose){
    if(this.live?.target!==pose?.target)this.reset();
    this.live=pose;
    if(!this.frame&&!this.root.hidden)this.paint();
  }
  pending(){
    if(this.frame?.canFix){
      this.frame.canFix=false;
      this.paint();
    }
  }
  moving(){
    if(this.frame&&!this.frame.motion){
      this.frame.motion=true;this.frame.canFix=false;this.paint();
    }
  }
  reset(){
    this.tracked=this.hover=undefined;
    this.frame=undefined;this.solo=false;
    this.notice='打开衍射预览，查看亮面';
    this.highlight([]);
  }
  publish(frame?:CellFrame,notice='等待全板采样'){
    this.frame=frame;this.notice=notice;
    if(!frame)this.hover=undefined;
    if(!this.root.hidden)this.paint();
  }
  track(key:string){
    this.tracked=key&&this.live?{id:planeId(key),key}:undefined;
    if(!this.tracked)this.solo=false;
    this.hover=undefined;this.paint();
  }
  get selected(){return this.tracked?.key;}
  hoverSpot(key?:string){
    if(!this.root.hidden)this.pointTo(key?{id:planeId(key),key}:undefined);
  }
  private pointTo(focus?:Focus){
    if(this.hover?.id===focus?.id&&this.hover?.key===focus?.key)return;
    this.hover=focus;this.paint();
  }
  private visible(focus?:Focus){
    return focus&&this.filtered.find(g=>g.id===focus.id&&(!focus.key||g.keys.includes(focus.key)));
  }
  private displayed:PlaneGroup[]=[];
  private project(){
    const pose=this.frame?.pose??this.live;
    if(this.root.hidden||!pose)return;
    projectCell(this.chart,pose,this.free??this.camera,this.displayed,this.filtered);
    this.emphasize();
  }
  private emphasize(){
    const active=this.hover??this.tracked;
    const group=this.visible(active);
    for(const el of this.root.querySelectorAll<HTMLElement>('[data-plane]')){
      const match=!!group&&el.dataset.plane===group.id;
      el.classList.toggle('lit',match&&(!active?.key||!el.dataset.key||el.dataset.key===active.key));
    }
    this.highlight(group?(active?.key?[active.key]:group.keys):[]);
  }
  private paint(){
    if(this.root.hidden)return;
    const frame=this.frame,pose=frame?.pose??this.live;
    this.root.dataset.revision=String(frame?.revision??-1);
    if(pose)this.root.dataset.rotation=JSON.stringify(pose.matrix.filter((_,i)=>i<12&&i%4!==3));
    else delete this.root.dataset.rotation;
    this.chart.style.display=pose?'':'none';
    if(!pose)this.chart.querySelector('#cell-scene')!.replaceChildren();
    get('size').textContent=pose?'a = '+Number(pose.a.toFixed(6))+' Å':'';
    button('camera').textContent=this.free?'恢复跟随':'跟随主视角';
    button('camera').setAttribute('aria-pressed',String(!this.free));
    button('camera').disabled=!pose;
    button('contrast').hidden=!frame;
    button('contrast').disabled=!frame?.fixed&&!frame?.canFix;
    button('contrast').textContent=frame?.fixed?'恢复自动':'固定全板';
    get('filters').hidden=!pose;
    this.filtered=frame?.groups.filter(g=>this.filters.includes(g.family))??[];
    const groups=this.filtered,pinned=this.visible(this.tracked),hot=this.visible(this.hover);
    const shown=groups.slice(0,4);
    for(const extra of [pinned,hot]){
      if(extra&&!shown.includes(extra)){
        const slot=shown[3]===pinned?2:3;
        shown[slot]=extra;
      }
    }
    this.displayed=this.solo?(pinned?[pinned]:[]):shown;
    const mode=frame?.motion?'运动采样 · ':'';
    get('notice').textContent=!pose?'请选择启用 FCC 的立方晶体':!frame?this.notice:
      mode+'全板'+(frame.fixed?'固定':'自动')+' · '+(groups.length>4||this.solo?'显示 '+this.displayed.length+' / ':'')+groups.length+' 组亮面';
    get('tracking').hidden=!this.tracked;
    if(this.tracked){
      const enabled=this.filters.includes(familyOf(indices(this.tracked.id)));
      const status=!frame?' · 挂起':!enabled?' · 已筛除':!pinned?' · 暂暗':'';
      get('target').textContent='跟踪 '+(this.tracked.key?'':'±')+label(this.tracked.key??this.tracked.id)+status;
    }
    button('solo').setAttribute('aria-pressed',String(this.solo));
    button('solo').textContent=this.solo?'查看全部':'只看所选';
    const listKey=JSON.stringify(groups.map(g=>g.keys));
    if(listKey!==this.listKey){
      this.listKey=listKey;
      const rows=groups.map((group,index)=>{
        const row=document.createElement('div');row.dataset.plane=group.id;
        row.style.setProperty('--ink',familyInk[group.family]);
        const item=(text:string,key?:string)=>{
          const b=document.createElement('button');b.textContent=text;b.dataset.plane=group.id;
          if(key)b.dataset.key=key;
          row.append(b);
        };
        item((index+1)+' · '+group.keys.length+' 个信号');
        group.keys.forEach(key=>item(label(key),key));
        return row;
      });
      this.list.replaceChildren(...rows);
    }
    const layout=JSON.stringify([pose?.matrix,pose?.beam,this.displayed,listKey]);
    if(this.layout!==layout){this.layout=layout;this.project();}
    else this.emphasize();
  }
}
