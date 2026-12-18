import type { Scene,SceneConfig } from '../core';
import { illustrativeBed,linkPanelReading,railFrames,railHome,railLimits,railReadings,setRail,stations,type RailAxis } from '../core/lab-rails';
import type { MotionAxis } from './single-axis-motion';

export interface ControlAxis extends MotionAxis {
  reset?:(next:SceneConfig)=>void;
  available?:()=>boolean;
}
type Edit=(action:()=>void,input?:HTMLInputElement)=>boolean;
const format=(n:number)=>String(Number(n.toFixed(6)));

export function railControls(scene:Scene,host:HTMLElement,table:boolean,axes:ControlAxis[],
    edit:Edit,pause:()=>void,refresh:(()=>void)[]){
  const section=document.createElement('div');section.className='rail-controls';host.append(section);
  // A refresh reads every field and shortcut. Share one immutable snapshot per revision.
  let revision=-1,values:ReturnType<typeof railReadings>,z:number,protectedPanel=false;
  const current=()=>{
    if(revision!==scene.revision){
      const c=scene.save_state();values=railReadings(c);z=railFrames(c).position[2];
      protectedPanel=c.assembly.lab_rails!.panel_shield==='lowered';revision=scene.revision;
    }
    return values;
  };
  function element<K extends keyof HTMLElementTagNameMap>(parent:HTMLElement,kind:K,content='',className=''){
    const el=document.createElement(kind);el.textContent=content;el.className=className;parent.append(el);return el;
  }
  function button(parent:HTMLElement,title:string,click:()=>void){
    const b=element(parent,'button',title);b.type='button';b.onclick=click;return b;
  }
  const change=(write:(c:SceneConfig)=>void,input?:HTMLInputElement)=>edit(()=>{
    const c=scene.save_state();write(c);scene.restore_state(c);
  },input);
  function field(parent:HTMLElement,label:string,id:RailAxis,aria=label){
    const group=element(parent,'label','','parameter');
    element(group,'span',label,'parameter-name');
    const input=element(group,'input');input.type='number';input.step='any';
    input.min=String(railLimits[id][0]);input.max=String(railLimits[id][1]);
    input.setAttribute('aria-label',aria+' / mm');input.oninput=pause;
    return input;
  }
  function motor(parent:HTMLElement,id:RailAxis,label:string,caption:string){
    const input=field(parent,caption,id,label);input.dataset.rail=id;
    const read=()=>current()[id];
    const write=(value:number)=>change(c=>setRail(c,id,value),input);
    input.onchange=()=>write(input.valueAsNumber);
    refresh.push(()=>{
      const value=read();input.disabled=value===undefined;
      input.value=value===undefined?'':format(value);input.placeholder='未关联';
      input.removeAttribute('aria-invalid');
    });
    axes.push({id:'rail.'+id,label,unit:'mm',limits:railLimits[id],
      read:()=>read()!,write:value=>{
        const c=scene.save_state();setRail(c,id,value);scene.restore_state(c);
      },
      available:id==='panel_z'?()=>read()!==undefined:undefined,
      reset:c=>{if(id!=='panel_z'||c.assembly.lab_rails!.panel_zero_z_mm!==undefined)setRail(c,id,railHome[id]);},
    });
  }
  if(table){
    motor(section,'sample_x','大样横轨','横轨 · +X / mm');
    const bar=element(section,'div','','rail-stops');
    button(bar,'回到光路 · 1089',()=>change(c=>setRail(c,'sample_x',railHome.sample_x)));
    element(section,'p','暂定 0–1200 mm。复位回到横轨 1089、台面最低位、φ 零位。','small');
    return;
  }
  motor(section,'bank_x','共用横轨','共用横轨 · −X / mm');
  const stops=element(section,'div','','rail-stops');
  for(const [label,value] of [['平板',stations.panel],['PDF',stations.pdf],['相机',stations.camera]] as const){
    const b=button(stops,label+' '+value,()=>change(c=>setRail(c,'bank_x',value)));
    refresh.push(()=>b.setAttribute('aria-pressed',String(current().bank_x===value)));
  }
  element(section,'p','横轨 ±650 mm，三个机位一起移动。每座纵轨 ±1000 mm，增大靠近样品；升降 ±50 mm，增大向上。','small');
  const panel=element(section,'div','','rail-seat');
  element(panel,'strong','左 · 平板探测器');
  const shield=element(panel,'div','','rail-stops');
  shield.setAttribute('role','group');shield.setAttribute('aria-label','平板遮罩');
  element(shield,'span','遮罩','small');
  for(const [label,position] of [['升起工作','raised'],['放下保护','lowered']] as const){
    const b=button(shield,label,()=>change(c=>{c.assembly.lab_rails!.panel_shield=position;}));
    refresh.push(()=>{current();b.setAttribute('aria-pressed',String(protectedPanel===(position==='lowered')));});
  }
  const shieldInfo=element(panel,'p','遮罩已放下，平板预览暂停。复位不打开遮罩。','rail-warning');
  refresh.push(()=>shieldInfo.hidden=!protectedPanel);
  motor(panel,'panel_y','平板升降','升降 / mm');
  motor(panel,'panel_z','平板纵轨','纵轨 / mm');
  const link=element(panel,'div','','rail-link');
  const reading=field(link,'当前读数','panel_z','平板当前位置读数');
  button(link,'关联',()=>{if(change(c=>linkPanelReading(c,reading.valueAsNumber),reading))reading.value='';});
  const unlink=button(panel,'解除关联',()=>change(c=>linkPanelReading(c)));
  const hint=element(panel,'p','','small');
  const warning=element(panel,'p','已超出示意承载区，底架保持原位。','rail-warning');
  refresh.push(()=>{
    const bound=current().panel_z!==undefined;
    link.hidden=bound;unlink.hidden=!bound;
    hint.textContent='支架 Z '+format(z)+' mm。'+(bound?'已关联。复位会移到纵轨 0 mm。':'四月纵轨读数未知，可在固定位置调整 LAB Z。有对应读数时再关联，位置不变。');
    warning.hidden=z>=illustrativeBed.minPanelZ&&z<=illustrativeBed.maxPanelZ;
  });
  for(const [key,label,caption] of [['middle','空位','中 · PILATUS 预留'],['camera','相机','右 · 成像相机']] as const){
    const group=element(section,'details','','rail-seat');
    element(group,'summary',caption);
    motor(group,key+'_z' as RailAxis,label+'纵轨','纵轨 / mm');
    motor(group,key+'_y' as RailAxis,label+'升降','升降 / mm');
    element(group,'p','纵轨零位 Z 约 1950 mm，安装高度与初始位置为示意。'+(key==='middle'?'横向对中待安装后确定。':''),'small');
  }
  element(section,'p','底架与承载范围为示意。复位恢复平板横向机位，其余已启用的轴归零。','small');
}
