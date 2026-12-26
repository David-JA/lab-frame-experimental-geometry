import type { Scene, SceneConfig, Device, Frame, Vec3, DirectionType } from '../core';
import { direction, point, toQuat } from '../core/math';
import { SingleAxisMotion } from './single-axis-motion';
import { railControls,type ControlAxis } from './rail-controls';
import { detectorSupport } from '../core/detector-support';
import { setRotaryElevation } from '../core/rotary-elevation';

const names:Record<Device['type'],string>={rotary:'大样品台 · φ',hexapod:'六轴位移台',z_stage:'Z 升降平台',theta:'θ 旋转台',xy:'XY 位移台',sample:'样品与晶体',detector:'探测器',detector_support:'探测器支撑架',fixture:'固定支架'};
const fmt=(n:number)=>Math.abs(n)<1e-9?'0':String(Number(n.toFixed(6)));
const xyz=(p:Vec3)=>p.map(fmt).join(', ');

function labDirectionLabel(vector:Vec3):string {
  const components=vector.map(Math.abs);
  const axis=components.findIndex(component=>component>1e-8);
  if(components.filter(component=>component>1e-8).length===1){
    const positive=vector[axis]>0;
    const meaning=['横向',positive?'向上':'向下',positive?'下游':'上游'][axis];
    return 'LAB '+(positive?'+':'−')+'XYZ'[axis]+'（'+meaning+'）';
  }
  return 'LAB (X, Y, Z) = ('+xyz(vector)+')';
}

function tableAxisLabels(jointIds:string[]):Map<string,string> {
  const channels=jointIds.map(id=>{
    const channel=id.split('.').at(-1)||id;
    return /^[xy]$/i.test(channel)?channel.toUpperCase():channel;
  });
  return new Map(jointIds.map((id,index)=>{
    const channel=channels[index];
    const repeated=channels.indexOf(channel)!==channels.lastIndexOf(channel);
    return [id,'台面 '+channel+(repeated?'（'+id+'）':'')];
  }));
}
export class DeviceControls {
  #refresh:(()=>void)[]=[];
  #cards=new Map<string,HTMLDetailsElement>();#rows=new Map<string,HTMLButtonElement>();#aliases=new Map<string,string>();
  #selectedId='';#onSelect?: (id:string)=>void;#title:HTMLElement;
  #motion:SingleAxisMotion;#motionViews:(()=>void)[]=[];
  #visibility=()=>{if(document.hidden)this.pauseMotion('页面已进入后台，已暂停。');};
  constructor(private scene:Scene,private host:HTMLElement,private edit:(action:()=>void,input?:HTMLInputElement)=>boolean,options:{selectedId?:string;xyThetaControls?:HTMLElement;onSelect?:(id:string)=>void;motionEdit?:(action:()=>void)=>boolean;onMotionChange?:(running:boolean)=>void}={}){
    const oldOpen=new Map(Array.from(host.querySelectorAll<HTMLDetailsElement>('details')).map(el=>[el.id,el.open]));
    const oldExpanded=new Map(Array.from(host.querySelectorAll<HTMLButtonElement>('.device-tree-row')).map(el=>[el.dataset.device!,el.getAttribute('aria-expanded')]));
    this.#onSelect=options.onSelect;host.replaceChildren();
    this.#motion=new SingleAxisMotion(options.motionEdit??edit,(id,message)=>{
      const note=Array.from(host.querySelectorAll<HTMLElement>('.motion-runner-status')).find(el=>JSON.parse(el.dataset.axes!).includes(id));
      if(note)note.textContent=message;this.#motionViews.forEach(refresh=>refresh());
      options.onMotionChange?.(this.#motion.running);
    });
    document.addEventListener('visibilitychange',this.#visibility);
    const tree=document.createElement('ul');tree.className='device-tree';tree.setAttribute('role','tree');tree.setAttribute('aria-label','装置树');
    const inspector=document.createElement('section');inspector.className='device-inspector';inspector.setAttribute('aria-label','当前设备参数');
    this.#title=document.createElement('h2');this.#title.id='selected-device-name';inspector.append(this.#title);host.append(tree,inspector);
    const branches=new Map<string,HTMLUListElement>();
    const c=scene.save_state(),frames=new Map(c.assembly.frames.map(f=>[f.id,f]));
    const devices=c.devices.devices,byOutput=new Map(devices.map(d=>[d.output_frame,d]));
    const frameParent=(id:string)=>frames.get(id)?.parent??devices.find(d=>d.crystal?.frame===id)?.output_frame;
    const parentDevice=(d:Device)=>{
      let parent=frameParent(d.output_frame);
      while(parent&&parent!=='LAB'){const owner=byOutput.get(parent);if(owner)return owner;parent=frameParent(parent);}
      return undefined;
    };
    const integrated=(d:Device)=>devices.filter(x=>x.integrated_into===d.id);
    const visibleParent=(d:Device)=>{const parent=parentDevice(d);return parent?.integrated_into?devices.find(x=>x.id===parent.integrated_into):parent;};
    const depth=(d:Device):number=>{const parent=visibleParent(d);return parent?depth(parent)+1:0;};
    const descendants=(frame:string)=>devices.filter(candidate=>{
      let id:string|undefined=candidate.output_frame;
      while(id&&id!=='LAB'){if(id===frame)return true;id=frameParent(id);}
      return false;
    });
    const deviceName=(d:Device):string=>d.integrated_into?deviceName(devices.find(x=>x.id===d.integrated_into)!):(integrated(d).length?'XYθ 一体位移台':names[d.type])+(devices.filter(x=>x.type===d.type).length>1?' ('+d.id+')':'');
    const impact=(frame:string)=>{
      const affected=descendants(frame);
      return affected.filter(d=>!d.integrated_into||!affected.some(x=>x.id===d.integrated_into)).map(d=>deviceName(d)+(d.integrated_into?' · XY 滑台':'')).join('、')+(affected.some(x=>x.crystal)?'、C 晶体坐标系':'');
    };
    const text=(tag:string,value:string,parent:HTMLElement,className='')=>{
      const el=document.createElement(tag);el.textContent=value;el.className=className;parent.append(el);return el;
    };
    const detail=(id:string,title:string,parent:HTMLElement,open:boolean,className:string)=>{
      const box=document.createElement('details');box.id=id;box.className=className;box.open=oldOpen.get(id)??open;
      const summary=document.createElement('summary');summary.textContent=title;box.append(summary);parent.append(box);return box;
    };
    const number=(label:string,aria:string,get:()=>number,parent:HTMLElement,write:(value:number)=>void,joint?:string,draft=false)=>{
      const row=document.createElement('label');row.className='parameter';
      const name=document.createElement('span');name.className='parameter-name';name.textContent=label;
      const input=document.createElement('input');input.type='number';input.step='any';input.setAttribute('aria-label',aria);
      input.addEventListener('input',()=>this.pauseMotion('正在手动编辑参数，已暂停。'));
      if(joint)input.dataset.joint=joint;
      const refresh=()=>input.value=String(get());refresh();if(!draft)this.#refresh.push(refresh);
      if(!draft)input.addEventListener('change',()=>this.edit(()=>write(input.valueAsNumber),input));row.append(name,input);parent.append(row);return input;
    };
    const ordered:Device[]=[];
    const visit=(parent:Device|undefined)=>{for(const d of devices.filter(d=>parentDevice(d)===parent)){ordered.push(d);visit(d);}};visit(undefined);
    for(const d of ordered){
      if(d.integrated_into)continue;
      const parent=visibleParent(d),f=frames.get(d.output_frame),members=[d,...integrated(d)];
      const item=document.createElement('li');item.setAttribute('role','none');
      const row=document.createElement('button');row.type='button';row.className='device-tree-row';row.dataset.device=d.id;
      row.setAttribute('role','treeitem');row.setAttribute('aria-level',String(depth(d)+1));row.setAttribute('aria-selected','false');row.tabIndex=-1;
      const toggle=document.createElement('span');toggle.className='tree-toggle';toggle.setAttribute('aria-hidden','true');
      const swatch=document.createElement('span');swatch.className='device-color';swatch.style.backgroundColor=d.visual.color;swatch.setAttribute('aria-hidden','true');
      const label=document.createElement('span');label.textContent=deviceName(d);row.append(toggle,swatch,label);item.append(row);
      (parent?branches.get(parent.id)!:tree).append(item);
      const children=devices.filter(x=>!x.integrated_into&&visibleParent(x)?.id===d.id);
      if(children.length){
        const list=document.createElement('ul');list.setAttribute('role','group');item.append(list);branches.set(d.id,list);
        row.setAttribute('aria-expanded',oldExpanded.get(d.id)??'true');list.hidden=row.getAttribute('aria-expanded')==='false';
        toggle.textContent=list.hidden?'▸':'▾';
        toggle.onclick=e=>{e.stopPropagation();list.hidden=!list.hidden;row.setAttribute('aria-expanded',String(!list.hidden));toggle.textContent=list.hidden?'▸':'▾';if(list.hidden&&list.contains(this.#rows.get(this.#selectedId)??null))this.select(d.id);};
      }else toggle.textContent='·';
      row.onclick=()=>this.select(d.id);
      row.onkeydown=e=>{
        const visible=Array.from(tree.querySelectorAll<HTMLButtonElement>('.device-tree-row')).filter(el=>el.getClientRects().length),index=visible.indexOf(row);
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();visible[Math.max(0,Math.min(visible.length-1,index+(e.key==='ArrowDown'?1:-1)))]?.focus();}
        if(e.key==='ArrowRight'&&branches.has(d.id)){e.preventDefault();if(row.getAttribute('aria-expanded')==='false')toggle.click();else branches.get(d.id)!.querySelector<HTMLButtonElement>('.device-tree-row')?.focus();}
        if(e.key==='ArrowLeft'){e.preventDefault();if(row.getAttribute('aria-expanded')==='true')toggle.click();else if(parent)this.#rows.get(parent.id)?.focus();}
      };
      this.#rows.set(d.id,row);
      const box=detail('device-'+d.id,deviceName(d),inspector,true,'device-card');box.open=true;
      this.#cards.set(d.id,box);members.forEach(x=>this.#aliases.set(x.id,d.id));
      box.dataset.device=d.id;box.dataset.devices=JSON.stringify(members.map(x=>x.id));box.dataset.title=deviceName(d);box.style.setProperty('--depth',String(depth(d)));
      const summary=box.querySelector('summary')!;
      const relation=document.createElement('span');relation.className='relation';relation.textContent=(parent?deviceName(parent):'LAB 固定基准')+' → '+d.output_frame+(members.length>1?' → '+members.slice(1).map(x=>x.output_frame).join(' / '):'');summary.append(relation);
      const body=document.createElement('div');body.className='device-body';box.append(body);
      const description=document.createElement('section');description.className='device-description';description.setAttribute('aria-label','装置说明：'+deviceName(d));
      text('h3','装置说明',description);
      const notes=document.createElement('dl');description.append(notes);
      const describe=(title:string,content:string)=>{text('dt',title,notes);text('dd',content,notes);};
      if(!f){
        const placement=detail('placement-'+d.id,'安装位置与外形 · 绑定参考 '+d.output_frame,body,false,'parameter-block');
        text('p','直接使用 '+d.output_frame+' 坐标系，安装位置只读。'+(d.type==='detector'?'换距或横移前，请在衍射预览高级区按当前安装建立支撑架。':''),placement,'small');
        const info=text('p','',placement,'position-info');
        this.#refresh.push(()=>info.textContent='绑定原点 · LAB ('+xyz(scene.get_world_position(d.id).position)+') mm');
        const motion=detail('motion-'+d.id,'运动调整 · 随上级装置移动',body,true,'parameter-block');
        text('p','位姿由绑定的 '+d.output_frame+' 坐标系提供。',motion,'small');motion.hidden=true;body.prepend(motion);
        describe('安装关系','直接使用 '+d.output_frame+' 坐标系，没有独立安装位置或机械关节。位置随该坐标系的来源装置变化；LAB 本身固定。');body.append(description);
        continue;
      }
      // A fixed, unowned parent represents the physical installation base (H0 / P0 in the example).
      const parentFrame=frames.get(f.parent);
      const anchor=(d.type==='hexapod'||d.type==='theta'||d.type==='z_stage')&&parentFrame?.motion.kind==='fixed'&&!byOutput.has(parentFrame.id)?parentFrame:f;
      const readFrame=()=>scene.save_state().assembly.frames.find(x=>x.id===anchor.id)!;
      const writeElevation=(riseMm:number)=>{const next=scene.save_state();setRotaryElevation(next,d.id,riseMm);scene.restore_state(next);};
      const reference=(frame:Frame):Vec3=>frame.motion.kind==='revolute'?frame.motion.center_mm:frame.motion.kind==='six_dof'?frame.motion.pivot_mm:frame.mount.position_mm;
      const calibratedPanel=d.type==='detector',panelSupport=calibratedPanel?detectorSupport(c,d.id):undefined;
      const placement=detail('placement-'+d.id,d.type==='detector_support'?'固定位置 · LAB / mm':calibratedPanel?'平板标定安装 · 只读':'安装位置与外形 · '+anchor.parent+' / mm',body,false,'parameter-block');
      text('p',anchor.motion.kind==='revolute'?'旋转轴参考点；随底座一起移动。':anchor.motion.kind==='six_dof'?'零位 pivot 安装参考点，不含本级平移。':anchor.motion.kind==='xy_translation'?'零位安装参考点 '+anchor.id+'，不含本级 XY 行程。':'安装基座 '+anchor.id+' 的原点，坐标相对 '+anchor.parent+'。',placement,'small');
      if(c.assembly.sample_mount?.sample_id===d.id)text('p','默认装样以滑台顶面为基准，样品坐标原点位于样品中心。换样沿局部 Z 更新安装位置，并保留手动设置的安装偏移。',placement,'small');
      const positionInfo=text('p','',placement,'position-info');
      this.#refresh.push(()=>{const a=readFrame();positionInfo.textContent='安装参考点 · LAB ('+xyz(point(scene.get_frame_transform('LAB',a.parent).matrix,reference(a)))+') mm';});
      const bank=c.assembly.lab_rails?.support_id===d.id,table=c.assembly.lab_rails?.rotary_id===d.id;
      if(d.type==='detector_support')text('p',bank?'X 使三座一起横移，Z 只移动平板。这里显示支架的绝对 LAB 坐标。':'沿 LAB 的 X / Z 双轴轨道定位；高度 Y 保持安装值。平板随架移动，倾角与架内偏移保留。',placement,'small');
      if(calibratedPanel){
        const calibration=text('p','',placement,'position-info');
        this.#refresh.push(()=>{const relative=scene.get_frame_transform(panelSupport?.frame.id??anchor.parent,d.output_frame).matrix;calibration.textContent=(panelSupport?'架内偏移':'相对 '+anchor.parent+' 偏移')+' ('+xyz(point(relative,[0,0,0]))+') mm；安装四元数 ('+toQuat(relative).map(fmt).join(', ')+')';});
        text('p',panelSupport?'换距或横移请调整探测器支撑架的固定位置。':'此旧配置尚未建立支撑架。请在衍射预览的高级区点击“按当前安装建立支撑架”，再调整支撑架的固定位置。',placement,'small');
      }
      for(const i of calibratedPanel?[]:d.type==='detector_support'?[0,2]:[0,1,2])number(['X','Y','Z'][i],deviceName(d)+(d.type==='detector_support'?' · LAB ':' · 安装 ')+['X','Y','Z'][i]+' / mm',()=>reference(readFrame())[i],placement,value=>{
        if(d.elevation&&i===1){writeElevation(value-reference(readFrame())[1]+readFrame().mount.position_mm[1]-d.elevation.base_mount_y_mm);return;}
        const next=scene.save_state(),a=next.assembly.frames.find(x=>x.id===anchor.id)!,delta=value-reference(a)[i];
        a.mount.position_mm[i]+=delta;
        if(a.motion.kind==='revolute')a.motion.center_mm[i]+=delta;
        if(a.motion.kind==='six_dof')a.motion.pivot_mm[i]+=delta;
        scene.restore_state(next);
      });
      if(d.type==='rotary'&&d.visual.shape==='box'){
        const appearance=detail('appearance-'+d.id,'柱体外观 · mm',placement,true,'sub-block');
        text('p',(table?'高度包含导轨和滑座':'高度包含底部圆盘')+'，只改变外观；柱顶安装面保持不变。整体升降请使用'+(d.elevation?'运动调整中的台面升高':'上方安装 Y')+'；不新增运动轴。',appearance,'small');
        number('高度 / mm',deviceName(d)+' · 柱体高度 / mm',()=>scene.save_state().devices.devices.find(x=>x.id===d.id)!.visual.size_mm[1],appearance,value=>{
          const next=scene.save_state(),visual=next.devices.devices.find(x=>x.id===d.id)!.visual;
          const offset=visual.offset_mm??[0,0,0],top=offset[1]+visual.size_mm[1]/2;
          visual.size_mm[1]=value;visual.offset_mm=[offset[0],top-value/2,offset[2]];scene.restore_state(next);
        });
      }
      if(members.length>1){
        text('p','XY 基座固定在 θ 旋转中心，无独立安装位移或安装转角；X/Y 是一体台内部行程。',placement,'small');
        const baseInfo=text('p','',placement,'position-info');baseInfo.dataset.integratedBase=d.id;
        this.#refresh.push(()=>{const axis=scene.get_axis(d.id);baseInfo.textContent='XY 固定基座 · θ 中心 · LAB ('+xyz(point(scene.get_frame_transform('LAB',axis.frame).matrix,axis.point_mm))+') mm';});
      }
      const motion=detail('motion-'+d.id,bank?'下游三机位 · mm':members.length>1?'一体台运动 · θ / X / Y':'运动调整'+(f.motion.kind==='fixed'?' · 随上级装置移动':''),body,true,'parameter-block');
      if(d.id==='theta'&&d.type==='theta'&&members.length>1&&options.xyThetaControls){
        motion.append(options.xyThetaControls);
        options.xyThetaControls.hidden=false;
      }
      const axes:ControlAxis[]=[];
      if(d.elevation){
        const e=d.elevation;
        const baseTop=e.base_mount_y_mm+(d.visual.offset_mm?.[1]??0)+d.visual.size_mm[1]/2;
        text('p','台面基准约'+fmt(baseTop)+' mm，升高范围0–'+fmt(e.travel_mm/10)+' cm；升降带动上方装配，柱底保持原地。',motion,'small');
        const input=number('台面升高 / cm',deviceName(d)+' · 台面升高 / cm',()=>(scene.save_state().assembly.frames.find(x=>x.id===f.id)!.mount.position_mm[1]-e.base_mount_y_mm)/10,motion,value=>writeElevation(value*10));input.min='0';input.max=String(e.travel_mm/10);
        axes.push({id:d.id+'.elevation',label:'台面升高',unit:'mm',limits:[0,e.travel_mm],read:()=>(scene.save_state().assembly.frames.find(x=>x.id===f.id)!.mount.position_mm[1]-e.base_mount_y_mm),write:writeElevation});
      }
      const tableLabels=tableAxisLabels(members.flatMap(member=>{
        const motion=frames.get(member.output_frame)!.motion;
        return motion.kind==='xy_translation'?motion.joints:[];
      }));
      for(const member of members){
        const mf=frames.get(member.output_frame)!;
        const group=members.length>1?detail('part-'+member.id,member.type==='theta'?'θ 旋转':'XY 平移 · 内部行程',motion,true,'sub-block'):motion;
        group.dataset.devicePart=member.id;
        const joints=mf.motion.kind==='six_dof'?mf.motion.joints:'joint' in mf.motion?[mf.motion.joint]:mf.motion.kind==='xy_translation'?mf.motion.joints:[];
        if(!joints.length&&!bank)text('p','没有可调运动，随上级坐标系移动。',group,'small');
        for(const [index,id] of joints.entries()){
          const j=c.assembly.joints.find(j=>j.id===id)!;
          const centimeters=member.type==='z_stage',scale=centimeters?10:1,unit=centimeters?'cm':j.unit==='deg'?'°':j.unit;
          const channel=id.split('.').at(-1)!;
          const tableAxis=tableLabels.get(id);
          const stageLabel=tableAxis?tableAxis+' 行程':centimeters?'升降台高度':undefined;
          const angle=member.type==='theta'?'θ 转角':member.type==='rotary'?'φ 转角':undefined;
          const label=(stageLabel??angle??channel)+' / '+unit;
          if(member.integrated_into&&id===joints[0])text('p','X/Y 沿 '+mf.parent+' 中配置的方向移动上方滑台与样品，不移动一体台的固定基座。',group,'small');
          const input=number(label,stageLabel?label:id+' / '+unit,()=>scene.save_state().experiment_state.joints[id]/scale,group,value=>scene.set_joint_value(id,value*scale),id);
          if(j.limits){input.min=String(j.limits[0]/scale);input.max=String(j.limits[1]/scale);}
          const localAxis=mf.motion.kind==='xy_translation'?mf.motion.axes[index]:centimeters&&mf.motion.kind==='prismatic'?mf.motion.axis:undefined;
          if(localAxis){
            const note=text('p','',group,'small');
            note.id='joint-direction-'+member.id+'-'+index;
            input.setAttribute('aria-describedby',note.id);
            this.#refresh.push(()=>{
              const parentToLab=scene.get_frame_transform('LAB',mf.parent).matrix;
              note.textContent='当前正向 · '+labDirectionLabel(direction(parentToLab,localAxis));
            });
          }
          const axisLabel=tableAxis??stageLabel??(member.type==='rotary'?'φ':member.type==='theta'?'θ':channel.toUpperCase());
          axes.push({id,label:axisLabel,unit:j.unit==='deg'?'°':'mm',limits:j.limits,read:()=>scene.save_state().experiment_state.joints[id],write:value=>{scene.set_joint_value(id,value);}});
          if(centimeters)text('p',(j.limits?'可调高度'+j.limits.map(v=>fmt(v/scale)).join('–')+' cm':'未配置高度范围')+'，指上下安装面间距。',group,'small');
        }
      }
      if(bank||table)railControls(scene,motion,table,axes,this.edit,()=>this.pauseMotion(),this.#refresh);
      if(axes.length){
        const bar=document.createElement('div');bar.className='motion-runner';bar.dataset.device=d.id;
        const axisSelect=document.createElement('select');axisSelect.setAttribute('aria-label','连续运动轴');
        for(const axis of axes)axisSelect.add(new Option(axis.label,axis.id));
        if(bank)this.#refresh.push(()=>{
          axes.forEach((axis,i)=>axisSelect.options[i].disabled=axis.available?.()===false);
          if(axisSelect.selectedOptions[0]?.disabled)axisSelect.selectedIndex=0;
        });
        const speedBox=document.createElement('label');speedBox.className='motion-speed';
        const speed=document.createElement('input');speed.type='text';speed.inputMode='decimal';speed.value='+1';speed.setAttribute('aria-label','连续运动速度');
        const unit=document.createElement('span');unit.textContent=axes[0].unit+'/s';speedBox.append(speed,unit);
        const toggle=document.createElement('button');toggle.type='button';toggle.textContent='开始';toggle.dataset.action='motion-toggle';
        const note=document.createElement('p');note.className='motion-runner-status small';note.dataset.axes=JSON.stringify(axes.map(axis=>axis.id));note.setAttribute('role','status');note.textContent='速度的正负号决定方向。';
        const resetTargets=axes.map(axis=>axis.limits?Math.max(axis.limits[0],Math.min(axis.limits[1],0)):0);
        const allZero=resetTargets.every(value=>value===0),reset=document.createElement('button');
        reset.type='button';reset.className='motion-reset';reset.dataset.action='reset-motion';reset.textContent='复位';
        reset.setAttribute('aria-label',deviceName(d)+' · 全部运动轴复位');
        if(!allZero)note.textContent=d.type==='z_stage'?'复位回到 '+fmt(resetTargets[0]/10)+' cm；速度正负号决定方向。':'复位回到行程允许的最接近零的位置。';
        reset.onclick=event=>{
          event.preventDefault();event.stopPropagation();this.pauseMotion('正在复位，已暂停。');
          const applied=this.edit(()=>{
            const next=scene.save_state();
            axes.forEach((axis,i)=>{
              if(axis.reset)axis.reset(next);
              else if(d.elevation&&axis.id===d.id+'.elevation')setRotaryElevation(next,d.id,resetTargets[i]);
              else next.experiment_state.joints[axis.id]=resetTargets[i];
            });
            scene.restore_state(next);
          });
          if(applied)note.textContent=allZero?'本装置全部运动轴已复位。':d.type==='z_stage'?'已复位到 '+fmt(resetTargets[0]/10)+' cm。':'已复位到行程允许的最接近零的位置。';
        };
        motion.querySelector(':scope > summary')!.append(reset);
        const refresh=()=>{toggle.textContent=this.#motion.running&&axes.some(a=>a.id===this.#motion.axisId)?'暂停':'开始';};
        this.#motionViews.push(refresh);
        axisSelect.onchange=()=>{this.pauseMotion('已切换运动轴，已暂停。');unit.textContent=axes.find(a=>a.id===axisSelect.value)!.unit+'/s';};
        speed.oninput=()=>{this.pauseMotion('速度已修改，点击开始继续。');speed.removeAttribute('aria-invalid');};
        toggle.onclick=()=>{
          if(this.#motion.running){this.pauseMotion();return;}
          const selected=axes.find(a=>a.id===axisSelect.value)!;
          if(selected.available?.()===false)return;
          const started=this.#motion.start(selected,Number(speed.value));
          speed.toggleAttribute('aria-invalid',!started&&(!Number.isFinite(Number(speed.value))||Number(speed.value)===0));
          if(speed.hasAttribute('aria-invalid'))speed.setAttribute('aria-invalid','true');
        };
        bar.append(axisSelect,speedBox,toggle);motion.insertBefore(bar,motion.children[1]??null);bar.after(note);
        motion.addEventListener('toggle',()=>{if(!motion.open)this.pauseMotion('运动区已收起，已暂停。');});
      }
      if(f.motion.kind==='six_dof'){
        const pivot=detail('pivot-'+d.id,'旋转参考 · pivot / '+f.parent+' / mm',motion,false,'sub-block');
        text('p','pivot 在 '+f.parent+' 中定义。修改它不平移底座；非零倾转时可能改变下游位置。当前 pivot 的 LAB 坐标包含六轴平移。',pivot,'small');
        for(let i=0;i<3;i++)number(['c_x','c_y','c_z'][i],['c_x','c_y','c_z'][i],()=>{
          const m=scene.save_state().assembly.frames.find(x=>x.id===f.id)!.motion;return m.kind==='six_dof'?m.pivot_mm[i]:0;
        },pivot,value=>{
          const next=scene.save_state(),m=next.assembly.frames.find(x=>x.id===f.id)!.motion;if(m.kind==='six_dof')m.pivot_mm[i]=value;scene.restore_state(next);
        });
      }
      let crystal:HTMLDetailsElement|undefined;
      if(d.crystal){
        crystal=detail('crystal-'+d.id,'观察哪个方向',body,true,'sub-block');
        text('p','选择要观察的类型，并填写三个指标。指标用于指定晶向或晶面，三个数不能同时为零。',crystal,'small');
        const s=c.experiment_state.samples[d.id];
        const select=document.createElement('select');select.id='direction-type';select.setAttribute('aria-label','方向类型');
        for(const [value,label]of [['direct','晶向 [uvw]'],['reciprocal','晶面法向 (hkl)']])select.add(new Option(label,value));
        select.value=s.direction_type;crystal.append(select);
        text('p','切换类型会按新含义解释这三个数，不是晶向与晶面之间的换算。',crystal,'small');
        const indexInputs=s.target_indices.map((v,i)=>number(['u','v','w'][i],['index_u/h','index_v/k','index_w/l'][i],()=>v,crystal!,()=>{},undefined,true));
        const updateIndexLabels=()=>indexInputs.forEach((input,i)=>{const label=(select.value==='direct'?['u','v','w']:['h','k','l'])[i];input.parentElement!.querySelector('.parameter-name')!.textContent=label;input.setAttribute('aria-label','观察方向指标 '+label);});
        select.addEventListener('change',updateIndexLabels);updateIndexLabels();
        const applyDirection=document.createElement('button');applyDirection.id='apply-direction';applyDirection.textContent='应用观察方向';applyDirection.className='primary';
        applyDirection.onclick=()=>this.edit(()=>{
          const next=scene.save_state(),sample=next.experiment_state.samples[d.id];
          sample.target_indices=indexInputs.map(input=>input.valueAsNumber) as Vec3;
          sample.direction_type=select.value as DirectionType;
          scene.restore_state(next);
        });crystal.append(applyDirection);
        const orientation=detail('orientation-'+d.id,'高级：晶体取向',crystal,false,'sub-block');
        text('p','改变晶体朝向，不移动样品。四个分量不是四个角度，顺序为 x/y/z/w，平方和需等于 1。这里用单位四元数表示晶体相对样品的取向，对应旋转 R_SC；'+d.crystal.frame+' 与 '+d.output_frame+' 的原点保持重合。',orientation,'small');
        const quaternionInputs=s.orientation_quaternion_xyzw.map((v,i)=>number(['X 分量','Y 分量','Z 分量','W 分量'][i],['q_x','q_y','q_z','q_w'][i],()=>v,orientation,()=>{},undefined,true));
        const apply=document.createElement('button');apply.id='apply-crystal';apply.textContent='应用晶体取向';apply.className='primary';
        apply.onclick=()=>this.edit(()=>{
          const next=scene.save_state();
          next.experiment_state.samples[d.id].orientation_quaternion_xyzw=quaternionInputs.map(input=>input.valueAsNumber) as [number,number,number,number];
          scene.restore_state(next);
        });orientation.append(apply);
      }
      if(f.motion.kind==='fixed'&&!axes.length)motion.hidden=true;
      body.prepend(motion);
      if(crystal)body.prepend(crystal);
      const convention=bank?'共用横轨读数增大向 LAB −X，三座同步横移。各座纵轨和升降独立。平板保留架内标定位姿。':
        table?'横轨读数增大向 LAB +X，1089 mm 时 φ 轴位于默认光路竖直面。升降带动上装，φ 仅转动台面及上装。':
        d.type==='detector_support'?'在固定位置栏沿 LAB X/Z 双轴平移；支撑架坐标轴始终与 LAB 对齐，平板的架内标定位姿不随定位改变。':f.motion.kind==='six_dof'?'XYZ 是 '+f.parent+' 中的平移（mm）；UVW 分别绕该坐标系的固定 X、Y、Z 轴转动（°），按 U→V→W 的演示约定组合。':
        members.length>1?'θ 绕 '+f.parent+' 中配置的轴旋转，带动 XY 滑台及样品；X/Y 是一体台内部平移行程。旋转正方向遵循右手定则。':
        f.motion.kind==='revolute'?'绕 '+f.parent+' 中配置的轴旋转，正方向遵循右手定则；下游装配随之转动。':
        f.motion.kind==='xy_translation'?'X/Y 沿 '+f.parent+' 中配置的两条轴平移；不改变安装零位。':
        f.motion.kind==='prismatic'?'Z 高度沿 '+f.parent+' 中配置的轴平移，带动上部平台与样品；下安装面跟随六轴上转接板。':
        f.parent==='LAB'?'没有独立机械关节；固定在 LAB 中，LAB 是固定基准。':'没有独立机械关节；位姿由父坐标系 '+f.parent+' 决定。';
      describe('运动约定',convention);
      const motionImpact=impact(d.output_frame),installationImpact=impact(anchor.id);
      describe('联动范围',motionImpact+'。'+(f.motion.kind==='fixed'?'':'关节运动不改写安装参数。'));
      describe('安装位置',calibratedPanel?(panelSupport?'平板相对支撑架的安装位置与姿态由标定确定，此处只读；换距和横移通过支撑架的 LAB X/Z 固定位置调整。':'保留旧配置的安装位姿，此处只读；先在衍射预览高级区按当前安装建立支撑架，再调整 LAB X/Z 固定位置。'):'安装坐标以 '+anchor.parent+' 为准。调整时平移'+(installationImpact===motionImpact?'上述装配':installationImpact)+'，保留关节读数及内部相对装配；其他独立分支和入射光束不变。');
      if(d.crystal)describe('样品与晶体',d.crystal.frame+' 原点与 '+d.output_frame+' 原点重合；样品中心与目标点分别定义在 '+d.output_frame+' 中，位置可通过配置修改。');
      if(d.type==='hexapod'&&d.visual.shape==='cylinder')describe('外观示意','圆盘与支杆使用主体配色，上下转接板为中灰色金属：上部随 '+d.output_frame+'，下部随 '+f.parent+'。支杆只连接配置端点，不参与机构求解。');
      if(d.description)describe('装置配置',d.description);
      body.append(description);
    }
    const preferred=options.selectedId&&this.#aliases.has(options.selectedId)?options.selectedId:devices.find(d=>integrated(d).length)?.id??devices.find(d=>d.type==='rotary')?.id??ordered[0]?.id;
    if(preferred)this.select(preferred,false);
    this.refresh();
  }
  get selectedId(){return this.#selectedId;}
  select(id:string,notify=true){
    const selected=this.#aliases.get(id);if(!selected)return;
    if(selected!==this.#selectedId)this.pauseMotion('已切换装置，已暂停。');
    this.#selectedId=selected;
    for(const [key,card]of this.#cards){card.hidden=key!==selected;card.open=true;}
    for(const [key,row]of this.#rows){row.setAttribute('aria-selected',String(key===selected));row.tabIndex=key===selected?0:-1;}
    const row=this.#rows.get(selected)!;
    for(let list=row.parentElement?.parentElement;list&&list.classList.contains('device-tree')===false;list=list.parentElement?.parentElement){
      if(list instanceof HTMLUListElement){list.hidden=false;const parent=list.previousElementSibling;if(parent instanceof HTMLButtonElement){parent.setAttribute('aria-expanded','true');parent.querySelector('.tree-toggle')!.textContent='▾';}}
    }
    this.#title.textContent=this.#cards.get(selected)!.dataset.title!;this.host.dataset.selectedDevice=selected;
    if(notify)this.#onSelect?.(selected);
  }
  setExpanded(expanded:boolean){
    for(const row of this.#rows.values())if(row.hasAttribute('aria-expanded')){row.setAttribute('aria-expanded',String(expanded));(row.nextElementSibling as HTMLElement).hidden=!expanded;row.querySelector('.tree-toggle')!.textContent=expanded?'▾':'▸';}
    if(!expanded){let row=this.#rows.get(this.#selectedId);while(row?.closest('ul[role=group]'))row=row.closest('ul[role=group]')!.previousElementSibling as HTMLButtonElement;if(row)this.select(row.dataset.device!);}
  }
  get motionRunning(){return this.#motion.running;}
  refresh(){this.#refresh.forEach(fn=>fn());}
  pauseMotion(message?:string){this.#motion.pause(message);}
  dispose(){this.pauseMotion();document.removeEventListener('visibilitychange',this.#visibility);}
}
