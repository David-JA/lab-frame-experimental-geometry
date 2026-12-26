import {load_scene,type Scene,type SceneConfig,type Vec3} from './core';
import {effectiveDiffraction} from './diffraction/model';
import {labLiftMount,labStageNotes} from './example';

const origin=[0,0,0],identity=[0,0,0,1];
const equal=(a:number[]|undefined,b:number[])=>a?.length===b.length&&a.every((v,i)=>Math.abs(v-b[i])<1e-8);
const xyHeight=50; // 20 mm fixed base + 30 mm moving slide
export type Height=120|132;

export const stageName=(n:Height)=>n===120?'120 mm · 常规示意':'132 mm · 仅作模拟';

// This operation translates exactly one known stack, never an arbitrary subtree.
export function stackHeight(c:SceneConfig):Height|undefined{
  const devices=c.devices.devices,frames=c.assembly.frames;
  const device=(id:string)=>devices.find(d=>d.id===id);
  const frame=(id:string)=>frames.find(f=>f.id===id);
  const mount=c.assembly.sample_mount;
  if(!mount||mount.sample_id!=='sample'||effectiveDiffraction(c)?.sample_id!==mount.sample_id)return;
  const theta=device('theta'),xy=device('xy'),z=device(mount.z_stage_id),sample=device(mount.sample_id);
  if(theta?.type!=='theta'||xy?.type!=='xy'||xy.integrated_into!==theta.id||
    z?.type!=='z_stage'||sample?.type!=='sample'||!sample.crystal||
    theta.provenance!=='synthetic'||xy.provenance!=='synthetic')return;
  const base=frame('P0'),turn=frame(theta.output_frame),slide=frame(xy.output_frame),holder=frame(sample.output_frame);
  const foot=frame('Z0'),top=frame(z.output_frame),reference=labLiftMount();
  const hex=frame('H1');
  if(hex?.motion.kind!=='six_dof'||!equal(hex.mount.quaternion_xyzw,identity)||
    !devices.some(d=>d.type==='hexapod'&&d.output_frame===hex.id)||
    foot?.parent!==hex.id||foot.motion.kind!=='fixed'||top?.parent!==foot.id||
    !equal(foot.mount.position_mm,reference.position_mm)||!equal(foot.mount.quaternion_xyzw,reference.quaternion_xyzw))return;
  const lift=top.motion;
  if(lift.kind!=='prismatic'||lift.joint!=='z_stage.z'||!equal(lift.axis,[0,0,1])||
    !base||base.parent!==z.output_frame||base.motion.kind!=='fixed'||turn?.parent!==base.id||
    slide?.parent!==turn.id||holder?.parent!==slide.id||holder.motion.kind!=='fixed')return;
  const height=base.mount.position_mm[2];
  if((height!==120&&height!==132)||!equal(base.mount.position_mm,[0,0,height])||
    ![base,turn,slide].every(f=>equal(f.mount.quaternion_xyzw,identity))||
    !equal(turn.mount.position_mm,origin)||!equal(slide.mount.position_mm,origin))return;
  const r=turn.motion,t=slide.motion;
  if(r.kind!=='revolute'||r.joint!=='theta.angle'||!equal(r.axis,[0,0,1])||!equal(r.center_mm,origin)||
    t.kind!=='xy_translation'||t.joints[0]!=='xy.x'||t.joints[1]!=='xy.y'||
    !equal(t.axes[0],[1,0,0])||!equal(t.axes[1],[0,1,0]))return;

  const chain=[base,turn,slide,holder];
  const moved=new Set([...chain.map(f=>f.id),sample.crystal.frame]);
  if(chain.some((f,i)=>frames.some(other=>other.parent===f.id&&other!==chain[i+1]))||
    devices.some(d=>![theta,xy,sample].includes(d)&&moved.has(d.output_frame))||
    c.assembly.supports.some(s=>moved.has(s.base_frame)||moved.has(s.moving_frame)))return;

  if(theta.visual.shape!=='cylinder'||!equal(theta.visual.size_mm,[130,130,height-xyHeight])||
    !equal(theta.visual.offset_mm,[0,0,-(height+xyHeight)/2])||xy.visual.shape!=='box'||
    !equal(xy.visual.size_mm,[80,80,30])||!equal(xy.visual.offset_mm,[0,0,-15])||
    !equal(xy.visual.fixed_base_size_mm,[100,100,20]))return;
  return height;
}

const stageNote=(n:Height)=>'XYθ 一体台 · '+stageName(n)+'。θ 段 '+(n-xyHeight)+' mm，固定底座 20 mm，移动滑台 30 mm。';
const assemblyNote=(n:Height)=>'XYθ 一体台 · '+stageName(n)+'。安装接口待核，读数保留，未自动对中。台面和六轴沿用原配置，尺寸待复测，装样、分层、pivot 和支杆为示意。';

// Avoid carrying measurement or alignment claims into a changed configuration.
const poseClaim=/θ|theta|总高|台高|高度|厚度|增高|实测|对中|束心|光束|受照|照到|\d\s*(?:[cm]m|毫米|厘米)|align|cent(?:er|re)|beam/i;
const priorNote='【换件前备注，需复核】';

// Recognise whole stock paragraphs, including v1 exports of the early trial.
// Preserve appended annotations; never rewrite arbitrary numbers in free text.
function updateNote(original:string|undefined,known:(string|undefined)[],next:string){
  if(!original)return next;
  const match=known.find(text=>text&&original.startsWith(text));
  if(match){
    const suffix=original.slice(match.length);
    if(!poseClaim.test(suffix))return next+(suffix&&!suffix.startsWith(priorNote)?priorNote:'')+suffix;
  }
  return undefined;
}

export function swapPlan(c:SceneConfig){
  const from=stackHeight(c);
  if(!from)return {from,reason:'无法确认常规 XYθ 装配，请核对安装基准、轴向和下游连接。'};
  const to:Height=from===120?132:120;
  const stock=from===120?labStageNotes:undefined;
  const xyNote=c.devices.devices.find(d=>d.id==='xy')!.description;
  if(xyNote&&poseClaim.test(xyNote.replace(labStageNotes.xy,'')))return {from,reason:'XY 滑台说明可能涉及高度或对中，已保留原配置。'};
  const thetaNote=updateNote(c.devices.devices.find(d=>d.id==='theta')!.description,[
    stock?.theta,stageNote(from),
    'XYθ 名义模拟 · 总高 '+from+' mm，θ 段 '+(from-xyHeight)+' mm。旋转中心与 XY 基准不变。'
  ],stageNote(to));
  const note=updateNote(c.assembly.description,[
    stock?.assembly,assemblyNote(from),
    'XYθ 名义模拟 · '+from+' mm。未核实装配孔位，未做束心补偿。台面和六轴沿用输入配置，现场状态待复测。装样位置、XYθ 内部拆分、pivot 与支杆为示意。'
  ],assemblyNote(to));

  if(!thetaNote||!note)return {from,reason:'装夹或台体含自定义说明，无法确认是否仍适用。已保留原配置。'};
  return {from,to,thetaNote,note};
}

export function previewSwap(scene:Scene){
  const before=scene.save_state(),plan=swapPlan(before);
  if(plan.reason!==undefined)throw Error(plan.reason);
  const {from,to,thetaNote,note}=plan;
  const draft=structuredClone(before),theta=draft.devices.devices.find(d=>d.id==='theta')!;
  // P0 is fixed under the lift. P1's axis center and the XY zero stay in P0.
  draft.assembly.frames.find(f=>f.id==='P0')!.mount.position_mm[2]=to;
  theta.visual.size_mm[2]=to-xyHeight;
  theta.visual.offset_mm=[0,0,-(to+xyHeight)/2];
  theta.description=thetaNote;
  draft.assembly.description=note;

  const candidate=load_scene(draft);
  if(stackHeight(draft)!==to)throw Error('候选不满足安装条件');
  const point=(kind:'center'|'target')=>{
    const a=scene.get_sample_point('sample',kind).position;
    const b=candidate.get_sample_point('sample',kind).position;
    return {a,b,delta:b.map((x,i)=>x-a[i]) as Vec3};
  };
  const center=point('center'),target=point('target'),beam=before.assembly.beam.point_mm;
  return {from,to,center,target,offset:[center.b[0]-beam[0],center.b[1]-beam[1]],
    revision:scene.revision,before,after:candidate.save_state()};
}

export class SwapSession {
  #pending?:ReturnType<typeof previewSwap>;
  #undo?:{config:SceneConfig;revision:number};
  constructor(private scene:Scene){}
  get canUndo(){return this.#undo?.revision===this.scene.revision}
  get pending(){return this.#pending?.revision===this.scene.revision?this.#pending:undefined}
  preview(){this.cancel();return this.#pending=previewSwap(this.scene)}
  cancel(){this.#pending=undefined}
  apply(){
    const p=this.pending;
    if(!p)throw Error('装配或读数已变化，请重新预览。');
    const revision=this.scene.restore_state(p.after);
    this.#undo={config:p.before,revision};
    this.cancel();
  }
  undo(){
    if(!this.#undo||!this.canUndo)throw Error('已有后续编辑，不能覆盖。');
    this.scene.restore_state(this.#undo.config);
    this.cancel();this.#undo=undefined;
  }
}
