import type {Scene,SceneConfig} from '../core';
import {stackHeight,stageName,SwapSession} from '../xytheta';

const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
const mm=(n:number,signed=false)=>{
  const rounded=Number(n.toFixed(4));
  return (signed&&rounded>0?'+':'')+String(rounded);
};

export function xyThetaControls(scene:Scene,pause:()=>void,commit:(action:()=>void)=>boolean){
  const session=new SwapSession(scene),panel=el('xytheta-controls');
  const dialog=el<HTMLDialogElement>('stage-preview'),open=el<HTMLButtonElement>('stage-open');
  const undo=el('stage-undo'),message=el('stage-note');
  const cancel=()=>{session.cancel();dialog.close()};
  el('stage-cancel').onclick=cancel;
  dialog.oncancel=()=>session.cancel();
  open.onclick=()=>{
    pause();
    try{
      const p=session.preview();
      el('stage-choice').textContent=stageName(p.from)+' → '+stageName(p.to);
      for(const [id,point] of [['center',p.center],['target',p.target]] as const){
        const rows=el<HTMLTableSectionElement>('stage-'+id);
        rows.replaceChildren();
        for(const [i,name] of ['X','Y','Z'].entries()){
          const row=rows.insertRow(),axis=document.createElement('th');
          axis.scope='row';axis.textContent=name;row.append(axis);
          row.insertCell().textContent=mm(point.a[i]);
          row.insertCell().textContent=mm(point.b[i]);
          row.insertCell().textContent=mm(point.delta[i],true);
        }
      }
      el('stage-offset').textContent='X '+mm(p.offset[0],true)+' mm　Y '+mm(p.offset[1],true)+' mm';
      el('stage-apply').textContent='应用 '+p.to+' mm';
      dialog.showModal();
    }catch(error){
      message.hidden=false;
      message.textContent=error instanceof Error?error.message:String(error);
    }
  };
  el('stage-apply').onclick=()=>{
    const ok=commit(()=>session.apply());
    cancel();
    if(ok)undo.focus();
  };
  undo.onclick=()=>{if(commit(()=>session.undo()))open.focus()};
  function refresh(c:SceneConfig){
    if(!panel.isConnected)return;
    const height=stackHeight(c);
    el('stage-height').textContent=height?stageName(height):'安装条件待核';
    open.disabled=!height;
    undo.hidden=!session.canUndo;
    message.hidden=!!height&&!session.canUndo;
    if(!message.hidden)message.textContent=height?'已保留读数，请复核束心。再次编辑将结束撤销。':'仅支持常规 XYθ 装配，请核对基准、轴向和下游连接。';
  }
  return {panel,refresh};
}
