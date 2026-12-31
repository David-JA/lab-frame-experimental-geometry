import { brightPlanes, cellPose, type CellPose } from './cell-geometry';
import { CellWindow } from './cell-window';
import type { Scene } from '../core/scene';
import type { DiffractionSettings, IntensityModel, SceneConfig, Vec3 } from '../core/types';
import { lattice, inverseTranspose, mat3Vector, norm } from '../core/math';
import { defaultDiffraction, detectorPanel, DiffractionModel, HC_KEV_A, isCubic, projectRay, type Preview, type Spot } from '../diffraction/model';
import { sampleShapeText } from '../diffraction/sample-models';
import { withAprilParameters, withDefaultDiffractionParameters, detectorNormalDistance, withSampleShape, withPreviewModel, previewIntensity, previewPresets } from '../diffraction/presets';
import { adjustSampleMount } from '../diffraction/sample-mount';
import { detectorSupport, withDetectorSupport } from '../core/detector-support';
import { diffraction_demo_config } from '../example';
import { PreviewRefresh } from './preview-refresh';
import { math, typesetMath } from './math-typesetting';
import { physicsKey,PreviewQueue } from './preview-queue';
import type { Raster } from '../diffraction/progressive';
import { downsample,previewGrid,type ReflectionImage } from '../diffraction/forward';
import { DiffractionViewport } from './diffraction-viewport';
import { distribution,type Distribution,type GrayRange } from './contrast';
import { ContrastBar,contrastMarkup } from './contrast-bar';
import { DetectorRegion } from './detector-region';
import { displayGray,labelVisible,HKL_LABEL_MIN_GRAY } from './diffraction-visibility';

type DisplayPreview=Omit<Preview,'images'>&{images?:Omit<ReflectionImage,'tile'>[]};
type DisplayRaster=Pick<Raster,'pixels'|'peaks'|'grid'>&Partial<Raster>&{stats?:Distribution;image?:{gray:number;lower:number;threshold:number;element:SVGElement}};
const NS='http://www.w3.org/2000/svg';
const numberText=(v:number,digits=4)=>Number(v.toFixed(digits)).toString();
const hklText=(s:Spot)=>'('+s.hkl.join(' ')+')';
type Mode=IntensityModel['kind'];
export function formatIntegrationFailure(reason?:string):string {
  const roi=reason?.match(/ROI needs (\d+) integration cells \((\d+) raw pixels\); remaining frame budget (\d+)/);
  if(roi)return `当前斑覆盖 ${roi[2]} 个原始像素，需 ${roi[1]} 个积分单元；整帧剩余预算 ${roi[3]} 个单元。`;
  const evaluations=reason?.match(/evaluation budget exhausted \((\d+)\/(\d+)\)/);
  if(evaluations)return `整帧共享的求积预算已用尽（本反射已用 ${evaluations[1]}/${evaluations[2]} 次评估）。`;
  if(reason?.includes('Tail budget'))return '高斯计算尾部的截断量超过误差预算，当前尾部尚未解析。';
  if(reason?.includes('Frame integration budget'))return '整帧共享预算已用尽，该反射尚未完成。';
  if(reason?.includes('depth'))return '局部求积加密达到深度上限，尚未收敛。';
  if(reason?.includes('tolerance'))return '当前设置尚未达到积分误差要求。';
  if(reason?.includes('angular numerical'))return '斑宽过小，低于当前数值角分辨率。';
  if(reason?.includes('contains the source'))return '探测器平面穿过发射点，请调整探测器位置。';
  if(reason?.includes('Nonfinite'))return '数值积分产生非有限量，当前结果未通过数值检查。';
  return reason??'积分尚未完成。';
}
export class DiffractionPanel {
  #model=new DiffractionModel();#open=false;#formKey='';#selected='';#result?:DisplayPreview;#refresh:PreviewRefresh;
  #queue=new PreviewQueue();#raster?:DisplayRaster;#key='';#session=0;#pending=false;
  #expanded=false;#activeScene?:Scene;#sampleInfo='';#requestCount=0;
  #modes=new Map<Mode,{diameter:number;model:IntensityModel}>();
  #view:DiffractionViewport;#region:DetectorRegion;#moving=false;#deferredMotion=false;
  #bar:ContrastBar;
  readonly cell:CellWindow;
  #sampledPose?:CellPose;
  #boardRange:GrayRange={lower:0,upper:1};
  constructor(private host:HTMLElement,private entry:HTMLButtonElement,private getScene:()=>Scene,private apply:(next:SceneConfig)=>boolean,private applyDisplay:(next:SceneConfig)=>boolean){
    this.#refresh=new PreviewRefresh(()=>this.getScene().revision,()=>this.refresh());
    host.className='diffraction-panel';host.hidden=true;host.setAttribute('aria-label','衍射预览');
    host.innerHTML=`<div class="diffraction-heading"><div><h2>衍射预览</h2><span class="small">理想单晶 · 当前姿态</span></div><div class="diffraction-heading-actions"><button id="dp-reset" title="恢复默认衍射参数与小样品，保留晶体取向；实验室装样按需补偿高度">复位</button><button id="dp-close" aria-label="收起衍射预览">收起</button></div></div>
<div id="dp-intensity-fields" class="diffraction-fields">
<label>斑形与信号模型<select id="dp-intensity"><option value="gaussian_3d">三维高斯（像素积分）</option><option value="uniform_sphere_3d">三维均匀球（像素积分）</option></select></label>
<label id="dp-sigma-field">高斯 σ_g / Å⁻¹<input id="dp-sigma" type="number" min="0" step="0.0001"></label>
<label id="dp-diameter-field"><span>倒易斑点直径 / ${math(String.raw`\text{\AA}^{-1}`,'Å⁻¹')}</span><input id="dp-diameter" type="number" min="0" max="0.2" step="0.01"></label>
</div>
<div id="dp-quick" class="diffraction-heading-actions"><button id="dp-width-down">斑宽 ×0.8</button><button id="dp-width-up">斑宽 ×1.25</button><button id="dp-width-default" title="恢复当前斑形的演示斑宽、亮度、阈值与自动分组，保留姿态和实验参数">恢复演示预设</button></div>
<div id="dp-stage-home"><section id="dp-stage">
<div class="dp-plot-tools" id="dp-plot-tools" hidden><span id="dp-grid"></span><div class="dp-zoom-tools" role="group" aria-label="全局图缩放">
<button id="dp-zoom-out" aria-label="缩小" title="缩小">−</button><output id="dp-scale">100%</output><button id="dp-zoom" aria-label="放大" title="放大">+</button><button id="dp-fit">适应窗口</button>
</div><button id="dp-lock" aria-pressed="false">锁定 256×256</button><button id="dp-expand" aria-expanded="false" aria-controls="dp-plot">展开全局图</button></div>
<p id="dp-status" class="diffraction-status" role="status"></p>
<div class="dp-raster"><svg id="dp-plot" viewBox="0 0 500 500" role="img" aria-label="预测衍射图，raw 左上像素坐标">
<defs><pattern id="dp-outside" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#4b4b4b"/><path d="M-2 2L2 -2M0 8L8 0M6 10L10 6" stroke="#737373" stroke-width="3"/></pattern></defs>
<rect x="42" y="18" width="438" height="438" fill="#000000" stroke="#59636c"/>
<svg id="dp-board" x="42" y="18" width="438" height="438" viewBox="42 18 438 438" preserveAspectRatio="none" overflow="hidden"></svg>
<g id="dp-axes"></g></svg></div>
<div class="dp-gesture-hint"></div>
<output id="dp-region" role="status" hidden></output>
${contrastMarkup}</section></div>
<dialog id="dp-large" aria-label="放大的全局衍射图"></dialog>
<p class="small diffraction-key"><span class="spot-key">●</span> 预测反射：越亮表示几何响应越强 <span class="direct-key">⊕</span> 直射束位置 · raw 左上原点</p>
<p class="small">运动中定时采样，停止后更新最终姿态。</p><p id="dp-light-info" class="small"></p>
<p class="small">自动HKL标签仅显示当前灰度峰值至少 ${HKL_LABEL_MIN_GRAY}/255 的反射；手动选中可保留定位标签，反射列表不筛选。</p>
<p id="dp-intensity-note" class="small"></p>
<div id="dp-sampling-controls" hidden><label class="parameter">显示阈值 / 相对单位<input id="dp-display-threshold" type="number" min="0" step="any"></label><label class="parameter">预览采样<select id="dp-sampling"><option value="adaptive">自动分组（交互预览）</option><option value="raw">逐原始像素（较慢）</option></select></label><button id="dp-match-width">按当前宽度切换斑形</button><p id="dp-width-note" class="small"></p></div>
<div class="diffraction-fields"><label>能量 / keV<input id="dp-energy" type="number" min="1" max="500" step="any"></label><div class="diffraction-readout"><span>受照体积重心到平板的<br>垂直距离 / mm</span><output id="dp-normal-distance" aria-label="受照体积重心到平板的垂直距离">—</output></div><label><span>晶格常数 ${math('a','a')} / ${math(String.raw`\text{\AA}`,'Å')}</span><input id="dp-cell-a" type="number" min="0" step="0.0001"></label><label class="check"><input id="dp-labels" type="checkbox">显示 HKL</label></div><p id="dp-lattice-note" class="small"></p>
<p class="small">能量和照明尺寸的增减箭头每次调整 1 个对应单位；也可直接输入小数。</p>
<p class="small">换距或横移请调整左侧探测器支撑架的固定位置（LAB X/Z）。该读数从当前受照体积重心垂直量到平板，与衍射图使用同一发射点；没有可用重心时显示“—”。</p>
<label class="diffraction-pick">查看反射 <select id="dp-spots" aria-label="查看预测反射"></select></label><div id="dp-detail" class="diffraction-detail">点击图中斑点或选择反射，查看详情。</div>
<details class="info-card" id="dp-advanced"><summary>晶体、照明模型与计算范围</summary>
<div class="diffraction-fields"><label>样品<select id="dp-sample"></select></label><label>探测器<select id="dp-detector"></select></label></div><button id="dp-objects">应用预览对象</button><button id="dp-enable-support" hidden>按当前安装建立支撑架</button>
<label class="parameter">点阵模型<select id="dp-model"><option value="fcc">理想 FCC（面心立方）</option><option value="primitive">简单点阵（不加消光）</option></select></label>
<p class="small">HKL 是已知模型的预测指标。这里只比较几何亮度，不预测真实计数。</p>
<section class="diffraction-derived" aria-label="晶面计算读数"><p class="small">查看晶面 ${math(String.raw`(h\,k\,l)`,'(h k l)')}</p><div class="diffraction-indices"><input id="dp-h" aria-label="查看晶面 h" type="number" step="1" value="1"><input id="dp-k" aria-label="查看晶面 k" type="number" step="1" value="1"><input id="dp-l" aria-label="查看晶面 l" type="number" step="1" value="1"></div>
<div class="diffraction-derived-value"><span>晶面间距 ${math('d','d')} <span class="small">· 计算值</span></span><strong><output id="dp-spacing" aria-label="晶面间距计算值">—</output> <span class="small">${math(String.raw`\text{\AA}`,'Å')}</span></strong></div>
<div class="diffraction-derived-value"><span>理论散射角 ${math(String.raw`2\theta`,'2θ')}</span><strong><output id="dp-two-theta" aria-label="理论散射角计算值">—</output> <span class="small">${math(String.raw`{}^\circ`,'°')}</span></strong></div>
<div class="diffraction-derived-value"><span>散射矢量大小 ${math('q','q')}</span><strong><output id="dp-q" aria-label="散射矢量大小计算值">—</output> <span class="small">${math(String.raw`\text{\AA}^{-1}`,'Å⁻¹')}</span></strong></div><p id="dp-cell-note" class="small"></p><p class="small">${math(String.raw`2\theta`,'2θ')} 按当前能量计算，不代表当前姿态已发生衍射；${math(String.raw`q=\dfrac{2\pi}{d}`,'q = 2π/d')}。选择晶面只更新本卡片读数，不筛选预测反射。</p></section>
<h3>样品与光束尺寸</h3><p class="small">三维场景与衍射计算使用同一样品。圆柱轴沿样品 S 的 Z 轴，模型围绕样品中心布置。</p><p id="dp-mount-note" class="small" hidden>实验室装样随样品高度更新安装位置，先用 Z 升降平台补偿高度，余量由下部大样品台在行程内补偿。</p>
<p class="small">能量 1–500 keV、每轴指标上限 1–12、球斑直径 0.000001–0.2 Å⁻¹ 是此模拟器的输入范围，不是束线或电机的安全限位。晶格常数、斑宽与照明尺寸须为正数；增大斑宽或枚举范围会增加计算量。照明体积只决定是否受照与发射重心，不直接预测真实计数。</p>
<label class="parameter">样品形状<select id="dp-shape"><option value="cylinder">圆柱</option><option value="box">长方体</option></select></label>
<div class="diffraction-fields"><label id="dp-size-x-label">直径 / mm<input id="dp-size-x" type="number" min="0.0001" max="10000" step="any"></label><label id="dp-size-y-label">Y 尺寸 / mm<input id="dp-size-y" type="number" min="0.0001" max="10000" step="any"></label><label>Z 高度 / mm<input id="dp-size-z" type="number" min="0.0001" max="10000" step="any"></label><label>光束宽 / mm<input id="dp-beam-x" type="number" min="0.0001" max="100" step="any"></label><label>光束高 / mm<input id="dp-beam-y" type="number" min="0.0001" max="100" step="any"></label><label>每轴最大 |hkl|<input id="dp-limit" type="number" min="1" max="12" step="1"></label></div><button id="dp-apply-shape">应用照明与范围</button>
<p id="dp-source" class="small"></p></details>
<details class="info-card" id="dp-reference"><summary>参照参数与示例</summary><p class="small">四月参照：${math(String.raw`\lambda=0.1265\,\text{\AA}`,'λ=0.1265 Å')}，约 98.0112 keV；${math('4288^2','4288²')} / 0.1 mm 像素，含标定倾角。${math(String.raw`a=3.59033485\,\text{\AA}`,'a=3.59033485 Å')} 是借用的晶格参考。均匀球的倒易直径默认 ${math(String.raw`0.1\,\text{\AA}^{-1}`,'0.1 Å⁻¹')}，可调。</p><p class="small">标定参考点到平板的垂直距离：<output id="dp-calibration-distance" aria-label="标定参考点到平板的垂直距离">—</output> mm，对应 pyFAI 的 dist。标定参考点固定，不随样品移动。</p><button id="dp-april">采用四月参照参数</button><p class="small">保留样品形状、尺寸、取向与装置姿态。更新平板标定、像素配置、能量和晶格，光束截面设为 0.2 × 0.2 mm。</p>
<h3>低阶带轴骨架参考</h3><p id="dp-skeleton-context" class="small"></p><p class="small">按理想 FCC、样品位于固定标定参考点、${math('[100]','[100]')} 或 ${math('[110]','[110]')} 正对光束且 ${math('[001]','[001]')} 向上计算，不改变当前姿态。临界直径仅适用于均匀球。高斯峰没有硬边界，不能用这一阈值判断高斯峰是否可见。表中仅检查反射中心是否落在面板内。</p>
<table class="diffraction-reference-table"><thead><tr><th>带轴 / 反射组</th><th>临界直径<br>${math(String.raw`\text{\AA}^{-1}`,'Å⁻¹')}</th><th>面板内<br>中心数</th></tr></thead><tbody id="dp-skeleton-rows"></tbody></table><p id="dp-skeleton-result" class="small"></p>
<button id="dp-demo">载入理想对中示例（替换当前配置）</button><p class="small">示例采用合成装配与取向，可看到 (200) 反射；不是四月实测姿态。</p></details>
<p id="dp-caveat" class="small diffraction-caveat">采用均匀光束与受照重心单点发射模型。积分结果为单位曝光的相对信号，不能直接换算为实测计数。</p>`;
    entry.setAttribute('aria-controls',host.id);entry.setAttribute('aria-expanded','false');entry.onclick=()=>this.setOpen(!this.#open);
    this.#bar=new ContrastBar(host,()=>this.draw(),range=>this.setContrast(range));
    this.#view=new DiffractionViewport(host,key=>this.selectSpot(key),dragging=>{
      if(dragging&&this.#moving&&this.#view.lock)this.invalidateMotionSample();
      if(!dragging&&this.#deferredMotion&&this.#open)this.#refresh.setOpen(true);
      else this.#region.changed();
    });
    this.cell=new CellWindow(key=>this.selectSpot(key,false),keys=>{
      for(const hit of this.#view.board.querySelectorAll<SVGElement>('.diffraction-hit'))
        hit.classList.toggle('cell-linked',keys.includes(hit.dataset.hkl!));
    },fixed=>this.setBoardContrast(fixed?this.#boardRange:undefined));
    this.#view.board.addEventListener('pointermove',e=>{
      if(!e.buttons)this.cell.hoverSpot((e.target as SVGElement).closest<SVGElement>('.diffraction-hit')?.dataset.hkl);
    });
    this.#view.board.addEventListener('pointerleave',()=>this.cell.hoverSpot());
    this.#region=new DetectorRegion(host,this.#view,this.#queue,()=>this.draw(),formatIntegrationFailure);
    this.el('lock').onclick=()=>this.#view.toggleLock(this.#result?.spots.find(s=>s.hkl.join(',')===this.#selected));
    this.el('expand').onclick=()=>this.expand(!this.#expanded);
    this.el('large').addEventListener('cancel',e=>{e.preventDefault();this.expand(false);});
    this.el('close').onclick=()=>this.setOpen(false);
    this.el('reset').onclick=()=>this.edit(c=>{
      const p=c.diffraction;if(!p)throw new Error('请先选择样品与探测器。');
      const next=withDefaultDiffractionParameters(c,p.sample_id,p.detector_id);
      for(const id of ['h','k','l'])this.el<HTMLInputElement>(id).value='1';
      this.resetPreviewSession();return next;
    });
    this.el<HTMLInputElement>('energy').onchange=()=>this.settingsEdit(p=>p.energy_keV=this.num('energy'));
    this.el<HTMLInputElement>('cell-a').onchange=()=>this.edit(c=>{
      const p=c.diffraction;if(!p)throw new Error('请先选择样品与探测器。');
      const cell=c.devices.devices.find(d=>d.id===p.sample_id)!.crystal!.cell,a=this.num('cell-a');
      if(!Number.isFinite(a)||a<=0)throw new Error('晶格常数 a 需要是大于 0 的有限数值。');
      if(isCubic(cell))cell.b=cell.c=a;cell.a=a;c.diffraction=p;return c;
    });
    this.el<HTMLInputElement>('cell-a').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();this.el<HTMLInputElement>('cell-a').blur();}};
    this.el<HTMLInputElement>('diameter').onchange=()=>this.settingsEdit(p=>p.spot_diameter_invA=this.num('diameter'));
    this.el<HTMLSelectElement>('intensity').onchange=()=>this.settingsEdit(p=>{
      const kind=this.el<HTMLSelectElement>('intensity').value as Mode;
      this.rememberMode(p);
      const saved=this.#modes.get(kind);
      // The required snapshot diameter is inactive for Gaussian peaks.
      // Do not interpret an old diameter as a measured width or a sphere preset.
      p.spot_diameter_invA=saved?.diameter??previewPresets.uniform_sphere_3d.diameter;
      const next=saved?.model??previewIntensity(kind);
      const other=kind==='gaussian_3d'?'uniform_sphere_3d':'gaussian_3d';
      const weights=this.#modes.get(other)?.model?.weights;
      if(!saved&&weights)next.weights=structuredClone(weights);
      p.intensity_model=next;
    });
    this.el<HTMLInputElement>('sigma').onchange=()=>this.settingsEdit(p=>{if(p.intensity_model)p.intensity_model.sigma_g_invA=this.num('sigma');});
    this.el<HTMLSelectElement>('sampling').onchange=()=>this.settingsEdit(p=>{if(p.intensity_model)p.intensity_model.preview_sampling=this.el<HTMLSelectElement>('sampling').value as 'adaptive'|'raw';});
    for(const [id,factor]of [['width-down',.8],['width-up',1.25]] as const)this.el(id).onclick=()=>this.settingsEdit(p=>{
      if(p.intensity_model?.kind==='gaussian_3d')p.intensity_model.sigma_g_invA=(p.intensity_model.sigma_g_invA??previewPresets.gaussian_3d.sigma)*factor;
      else if(p.intensity_model)p.spot_diameter_invA=Math.max(.000001,Math.min(.2,p.spot_diameter_invA*factor));
    });
    this.el('width-default').onclick=()=>this.settingsEdit(p=>{
      const im=p.intensity_model;if(!im)return;
      if(im.kind==='gaussian_3d')im.sigma_g_invA=previewPresets.gaussian_3d.sigma;
      else p.spot_diameter_invA=previewPresets.uniform_sphere_3d.diameter;
      delete im.gray_min;delete im.gray_max;im.display_threshold=0;im.preview_sampling='adaptive';
      this.#region.resetScale(im.kind);
    });
    this.el('match-width').onclick=()=>this.settingsEdit(p=>{
      const im=p.intensity_model;if(!im)return;
      this.rememberMode(p);
      if(im.kind==='gaussian_3d'){
        const D=4*Math.sqrt(Math.log(2))*(im.sigma_g_invA??previewPresets.gaussian_3d.sigma);
        if(D>.2||D<.000001)throw new Error('匹配后的球斑直径超出模拟器范围，请先调整高斯宽度。');
        p.spot_diameter_invA=D;im.kind='uniform_sphere_3d';
      }else{im.sigma_g_invA=p.spot_diameter_invA/(4*Math.sqrt(Math.log(2)));im.kind='gaussian_3d';}
    });
    this.el('fit-gray').onclick=()=>{
      if(this.#result?.integration_status!=='resolved'){this.message('当前积分尚未完成，请先切换自动分组或缩窄斑宽，再适配亮度。',true);return;}
      const peak=this.#raster?.stats?.peak;
      if(!peak){this.message('当前帧没有入板信号，无法适配亮度。',true);return;}
      this.setContrast({lower:0,upper:peak});
    };
    this.el<HTMLInputElement>('display-threshold').onchange=()=>this.edit(c=>{
      c.diffraction!.intensity_model!.display_threshold=this.num('display-threshold');return c;
    },true);
    this.el<HTMLInputElement>('labels').onchange=()=>this.settingsEdit(p=>p.show_hkl=this.el<HTMLInputElement>('labels').checked);
    this.el<HTMLSelectElement>('model').onchange=()=>this.settingsEdit(p=>p.reflection_model=this.el<HTMLSelectElement>('model').value as 'fcc'|'primitive');
    this.el('enable-support').onclick=()=>this.edit(c=>{const p=c.diffraction;if(!p)throw new Error('请先选择样品与探测器。');return withDetectorSupport(c,p.detector_id);});
    this.el('april').onclick=()=>this.edit(c=>withAprilParameters(c,this.el<HTMLSelectElement>('sample').value,this.el<HTMLSelectElement>('detector').value));
    this.el('demo').onclick=()=>this.edit(()=>{this.resetPreviewSession();return diffraction_demo_config();});
    this.el('objects').onclick=()=>this.edit(c=>{
      const selected=defaultDiffraction(c,this.el<HTMLSelectElement>('sample').value,this.el<HTMLSelectElement>('detector').value);if(!selected)throw new Error('请选择可用的样品和探测器。');
      const previous=c.diffraction,p={...(previous??selected),sample_id:selected.sample_id,detector_id:selected.detector_id};
      if(p.reflection_model==='fcc'&&selected.reflection_model==='primitive')p.reflection_model='primitive';
      c.diffraction=p;adjustSampleMount(c,previous);return c;
    });
    for(const id of ['h','k','l'])this.el<HTMLInputElement>(id).onchange=()=>this.spacing();
    this.el('apply-shape').onclick=()=>this.edit(c=>{
      const kind=this.el<HTMLSelectElement>('shape').value as 'cylinder'|'box',x=this.num('size-x');
      const next=withSampleShape(c,{kind,size_mm:[x,kind==='cylinder'?x:this.num('size-y'),this.num('size-z')]}),p=next.diffraction!;
      p.beam_size_mm=[this.num('beam-x'),this.num('beam-y')];p.hkl_limit=this.num('limit');return next;
    });
    this.el<HTMLSelectElement>('shape').onchange=()=>this.shapeFields();
    this.el<HTMLSelectElement>('spots').onchange=()=>this.selectSpot(this.el<HTMLSelectElement>('spots').value);
  }
  private el<T extends HTMLElement=HTMLElement>(id:string){return this.host.querySelector<T>('#dp-'+id)!;}
  private num(id:string){const el=this.el<HTMLInputElement>(id);return el.value.trim()===''?NaN:Number(el.value);}
  private snapshot(){return withPreviewModel(this.getScene().save_state());}
  private reference():Vec3 {const v=['h','k','l'].map(id=>this.num(id)) as Vec3;if(v.some(n=>!Number.isInteger(n)||Math.abs(n)>100)||v.every(n=>n===0))throw new Error('晶面指标需为整数、不能全为零，绝对值不超过 100。');return v;}
  private setContrast(range?:GrayRange){
    if(this.#view.lock){
      const im=this.snapshot().diffraction?.intensity_model;
      if(im)this.#region.setScale(im.kind,range);
      this.draw();return;
    }
    this.setBoardContrast(range);
  }
  private setBoardContrast(range?:GrayRange){
    this.edit(c=>{
      const im=c.diffraction!.intensity_model!;
      if(range){im.gray_min=range.lower;im.gray_max=range.upper;}
      else{delete im.gray_min;delete im.gray_max;}
      return c;
    },true);
  }
  private edit(action:(c:SceneConfig)=>SceneConfig,displayOnly=false){
    const rejected=(message:string)=>{const c=this.snapshot();this.refreshFields(c,c.diffraction,true);this.message(message,true);};
    try{const next=withPreviewModel(action(this.snapshot()));if(displayOnly?this.applyDisplay(next):this.apply(next)){this.#formKey='';this.update();}else rejected('参数未应用，已恢复有效值；请检查页面的错误提示。');}
    catch(error){rejected(String(error instanceof Error?error.message:error));}
  }
  private settingsEdit(action:(p:DiffractionSettings)=>void){this.edit(c=>{const p=c.diffraction;if(!p)throw new Error('请先在高级区选择样品和探测器。');action(p);c.diffraction=p;return c;});}
  private message(text:string,error=false){this.el('status').textContent=text;this.el('status').classList.toggle('error',error);}
  private rememberMode(p:DiffractionSettings){
    if(!p.intensity_model)return;
    this.#modes.set(p.intensity_model.kind,{
      diameter:p.spot_diameter_invA,model:structuredClone(p.intensity_model),
    });
  }
  private grayFactor(){return this.#raster?.detail&&this.#raster.grid[0]===1072?4:1;}
  private expand(value:boolean,refresh=true){
    if(this.#expanded===value)return;
    if(this.#bar.preview){this.#bar.stop();this.draw();}
    this.#expanded=value;
    const dialog=this.el<HTMLDialogElement>('large'),button=this.el('expand');
    button.setAttribute('aria-expanded',String(value));
    button.textContent=value?'还原全局图':'展开全局图';
    this.#view.setExpanded(value);
    if(!value)dialog.close();
    (value?dialog:this.el('stage-home')).append(this.el('stage'));
    if(value)dialog.showModal();
    button.focus({preventScroll:true});
    if(refresh)this.refresh();
  }
  private invalidate(close=true){
    this.#session++;this.#key='';this.#pending=false;
    if(close){this.#region.clear();this.#queue.close();}
    this.#raster=undefined;this.#result=undefined;
    this.el<HTMLButtonElement>('fit-gray').disabled=this.#moving;
    this.host.removeAttribute('aria-busy');
  }
  resetPreviewSession(){
    this.expand(false,false);this.invalidate();this.#view.reset();
    this.#selected='';this.#modes.clear();this.cell.reset();
    this.#bar.stop();this.#region.resetScale();
  }
  setOpen(open:boolean){
    this.#open=open;this.host.hidden=!open;this.entry.setAttribute('aria-expanded',String(open));document.querySelector('.workbench')!.classList.toggle('diffraction-open',open);
    if(open)this.#formKey='';
    else{this.#bar.stop();this.#view.cancelDrag();this.expand(false,false);this.invalidate();}
    if(!open)this.cell.publish(undefined,'打开衍射预览，查看亮面');
    this.#refresh.setOpen(open);
    if(open)this.el('close').focus();else this.entry.focus();
  }
  openSampleEditor(){
    if(!this.#open)this.setOpen(true);
    this.el<HTMLDetailsElement>('advanced').open=true;
    this.el('shape').focus();
  }
  private invalidateMotionSample(){
    // Ignore in-flight samples and keep the current board under the pointer,
    // even if the motor starts or stops before the next scheduled refresh.
    this.#session++;this.#queue.cancelWaiting();this.#pending=false;this.#key='';this.host.removeAttribute('aria-busy');
    this.#deferredMotion=!!this.#view.lock&&this.#view.dragging;
  }
  update(moving=this.#moving){
    if(this.#moving!==moving){
      this.invalidateMotionSample();
      this.el<HTMLButtonElement>('fit-gray').disabled=moving;
      if(moving&&this.#result)this.el('grid').textContent='运动中 · 等待新采样';
    }
    if(moving&&!this.#moving){
      this.#region.motion();
      if(this.#view.lock)this.draw();
    }
    this.#moving=moving;
    if(moving)this.cell.moving();
    if(this.#open&&this.#activeScene!==this.getScene()){
      this.resetPreviewSession();this.#refresh.setOpen(true);
    }
    this.#refresh.update(moving);
  }
  private refresh(){
    if(this.#deferredMotion&&this.#view.dragging)return;
    this.#deferredMotion=false;
    const scene=this.getScene(),c=this.snapshot(),p=c.diffraction;
    this.#activeScene=scene;
    this.skeletonReference(scene,c,p);
    const formKey=JSON.stringify([p,c.devices,c.assembly.frames,c.assembly.beam.point_mm,p&&scene.get_world_transform(p.detector_id).matrix]);
    if(formKey!==this.#formKey){this.refreshFields(c,p);this.#formKey=formKey;}
    const adaptive=p?.intensity_model?.preview_sampling!=='raw';
    const size=p?.intensity_model?detectorPanel(scene,p.detector_id).pixels:undefined;
    const progressive=p?.intensity_model?.kind==='gaussian_3d'&&adaptive&&size?.every(n=>n===4288);
    this.el('plot-tools').hidden=!size;
    this.#view.panel(size?p!.detector_id:'',size??[1,1]);
    this.#refresh.intervalMs=progressive?200:1000;
    if(!size)this.expand(false,false);
    if(!p){this.invalidate();this.cell.publish(undefined,'请选择样品和探测器');this.draw();typesetMath(this.host);this.message('请在高级区选择一个样品和探测器；缺少设备时无法预览。');return;}
    const rails=c.assembly.lab_rails;
    if(rails?.panel_shield==='lowered'&&detectorSupport(c,p.detector_id)?.device.id===rails.support_id){
      this.expand(false,false);this.invalidate();this.#view.panel('',[1,1]);this.draw();
      this.el('plot-tools').hidden=true;this.el<HTMLButtonElement>('fit-gray').disabled=true;
      this.cell.publish(undefined,'保护位 · 已暂停');
      this.el('grid').textContent='保护位';
      this.message('平板遮罩已放下，预览暂停。请在探测器支撑架中选择“升起工作”。');return;
    }
    const detail=this.#moving?'motion':this.#expanded&&progressive?'expanded':'still';
    const physics=physicsKey(c,p),key=detail+physics;
    const samePose=!!this.#raster&&(this.#key==='still'+physics||this.#key==='expanded'+physics);
    typesetMath(this.host);
    if(key===this.#key){
      this.#region.sync(c,this.#pending,this.#moving);
      if(!this.#pending){
        if(this.#result)this.#result.revision=scene.revision;
        this.draw();
      }
      return;
    }
    // Capture before dispatch. The mutable scene may advance while the worker runs.
    const pose=cellPose(scene,c,p);
    const center=scene.get_sample_point(p.sample_id,'center').position,beam=c.assembly.beam.point_mm;
    const info=`样品中心相对束线（LAB）：X 横向 ${numberText(center[0]-beam[0])} mm，Y 高度 ${numberText(center[1]-beam[1])} mm。样品模型：${sampleShapeText(p.sample_shape)}。`;
    if(progressive){
      if(detail!=='motion')this.#session++;
      this.#key=key;
      const session=this.#session,revision=scene.revision;
      this.#pending=true;
      this.#region.sync(c,true,this.#moving);
      this.host.setAttribute('aria-busy','true');
      this.el<HTMLButtonElement>('fit-gray').disabled=true;
      if(detail!=='motion'||!this.#result){
        if(!samePose){
          this.#raster=undefined;this.#result=undefined;
          this.cell.publish(undefined,'等待全板采样');this.draw();
        }else{
          this.cell.pending();
          delete this.host.dataset.previewGrid;delete this.host.dataset.integration;
        }
        this.el('grid').textContent=detail==='expanded'?'正在细化全板峰区…':'正在计算全板…';
        this.message('正在计算全板三维高斯衍射图…');
      }
      this.host.dataset.requests=String(++this.#requestCount);
      this.#queue.request({request:{config:c,detail},accept:reply=>{
        if(session!==this.#session||scene!==this.getScene()||!this.#open)return;
        this.#pending=this.#key!==key;
        this.host.setAttribute('aria-busy',String(this.#pending));
        this.el<HTMLButtonElement>('fit-gray').disabled=this.#pending||this.#moving;
        if(!this.#pending)this.#region.sync(this.snapshot(),false,this.#moving);
        if(!('preview' in reply)){if(!this.#pending)this.failed('error' in reply?reply.error:'全板响应无效');return;}
        this.#sampledPose=pose;
        this.#result=reply.preview;this.#raster=reply.raster;
        this.#result.revision=detail==='motion'?revision:scene.revision;
        this.#sampleInfo=info;this.draw();
      }});
      return;
    }
    this.invalidate(false);this.#key=key;
    this.#region.sync(c,false,this.#moving);
    try{
      const result=this.#model.compute(scene,p,{adaptiveBinning:adaptive,gaussianQuadrature:adaptive?'plane':'rings'});
      if(result.images){
        const grid=previewGrid(result.panel.pixels),peaks:number[]=[];
        const pixels=downsample(result.images.map(i=>i.tile),result.panel.pixels,grid,(_,v)=>peaks.push(v));
        this.#raster={grid,peaks,pixels};
      }
      this.#sampledPose=pose;
      this.#result=result;this.#sampleInfo=info;this.draw();
    }catch(error){this.failed(String(error instanceof Error?error.message:error));}
  }
  private failed(message:string){
    // Retain the failed key. A display edit must not retry physics.
    this.#result=undefined;this.#raster=undefined;this.draw();
    this.cell.publish(undefined,'全板计算失败');
    this.el('grid').textContent='无法生成预览';this.message(message,true);
  }
  private refreshFields(c:SceneConfig,p?:DiffractionSettings,force=false){
    for(const [id,filter,selected]of [['sample',(d:SceneConfig['devices']['devices'][number])=>!!d.crystal,p?.sample_id],['detector',(d:SceneConfig['devices']['devices'][number])=>!!d.detector,p?.detector_id]] as const){
      const select=this.el<HTMLSelectElement>(id),previous=select.value;select.replaceChildren(new Option('请选择',''),...c.devices.devices.filter(filter).map(d=>new Option(d.id,d.id)));
      select.value=selected??previous;
    }
    for(const id of ['energy','cell-a','diameter','labels','model','reset','apply-shape','intensity'])this.el<HTMLInputElement|HTMLButtonElement>(id).disabled=!p;
    this.el('mount-note').hidden=!p||c.assembly.sample_mount?.sample_id!==p.sample_id;
    this.el('calibration-distance').textContent=p?numberText(Math.abs(detectorNormalDistance(c,p.detector_id)),8):'—';
    this.el('enable-support').hidden=!p||!!detectorSupport(c,p.detector_id);
    const gaussian=p?.intensity_model?.kind==='gaussian_3d';
    this.el('sigma-field').hidden=!gaussian;
    this.el('diameter-field').hidden=!p||gaussian;
    this.el('contrast').hidden=this.el('quick').hidden=this.el('sampling-controls').hidden=!p?.intensity_model;
    if(!p){this.el<HTMLDetailsElement>('advanced').open=true;this.spacing();return;}
    this.el<HTMLSelectElement>('intensity').disabled=!p;
    this.el<HTMLSelectElement>('intensity').value=p.intensity_model!.kind;
    this.el<HTMLSelectElement>('sampling').value=p.intensity_model?.preview_sampling??'adaptive';
    this.el<HTMLInputElement>('sigma').disabled=p.intensity_model?.kind!=='gaussian_3d';
    this.el<HTMLInputElement>('diameter').disabled=p.intensity_model?.kind==='gaussian_3d';
    const intensityValues={'sigma':p.intensity_model?.sigma_g_invA??previewPresets.gaussian_3d.sigma,'display-threshold':p.intensity_model?.display_threshold??0};
    for(const [id,v]of Object.entries(intensityValues))if(force||document.activeElement!==this.el(id))this.el<HTMLInputElement>(id).value=String(v);
    this.el<HTMLInputElement>('sigma').step=String(intensityValues.sigma/10);
    this.el<HTMLInputElement>('diameter').step=p.intensity_model?.kind==='uniform_sphere_3d'?String(Math.max(.000001,p.spot_diameter_invA/10)):'0.01';
    this.el('match-width').textContent=p.intensity_model?.kind==='gaussian_3d'?'按近似峰宽匹配为均匀球':'按近似峰宽匹配为高斯';
    this.el('width-note').textContent=(p.intensity_model?.kind==='gaussian_3d'
      ?`高斯演示 σ_g = ${previewPresets.gaussian_3d.sigma} Å⁻¹。当前单轴剖面 FWHM ≈ ${numberText(2*Math.sqrt(2*Math.log(2))*intensityValues.sigma,7)} Å⁻¹。`
      :`均匀球演示直径 D = ${previewPresets.uniform_sphere_3d.diameter} Å⁻¹。`)+
      '预设便于在初始姿态观察低阶斑点，峰宽未经实测标定。匹配仅近似保持摇摆曲线峰宽。';
    this.el('intensity-note').textContent='自动按每帧均值 ± 3 倍标准差显示。比较不同姿态前请固定黑白点。全板按参考显示格计，锁定区按单个原始像素计。直方图纵轴为对数格数。积分和使用原始信号。';
    const cell=c.devices.devices.find(d=>d.id===p.sample_id)!.crystal!.cell;
    const values:Record<string,string|number>={energy:p.energy_keV,'cell-a':cell.a,diameter:p.spot_diameter_invA,model:p.reflection_model,shape:p.sample_shape.kind,'size-x':p.sample_shape.size_mm[0],'size-y':p.sample_shape.size_mm[1],'size-z':p.sample_shape.size_mm[2],'beam-x':p.beam_size_mm[0],'beam-y':p.beam_size_mm[1],limit:p.hkl_limit};
    this.el('lattice-note').innerHTML=isCubic(cell)?`立方晶格：修改 ${math('a','a')} 会同步更新 ${math('a=b=c','a=b=c')} 和参考晶面间距 ${math('d','d')}；失去焦点或按 Enter 后应用。`:`当前为非立方晶胞：这里只修改 ${math('a','a')}，保留 ${math('b,c','b、c')} 和夹角；其他晶胞参数可在配置 JSON 中编辑。`;
    for(const [id,value]of Object.entries(values)){const el=this.el<HTMLInputElement|HTMLSelectElement>(id);if(force||document.activeElement!==el)el.value=typeof value==='number'?numberText(value,8):value;}
    this.el<HTMLInputElement>('labels').checked=p.show_hkl;this.spacing();this.shapeFields();
  }
  private spacing(){
    for(const id of ['spacing','two-theta','q'])this.el(id).textContent='—';
    try{
      const c=this.snapshot(),p=c.diffraction;
      if(!p){this.el('spacing').textContent='—';this.el('cell-note').textContent='请先选择样品与探测器并应用，再查看晶面间距。';return;}
      const cell=c.devices.devices.find(d=>d.id===p.sample_id)!.crystal!.cell;
      const d=1/norm(mat3Vector(inverseTranspose(lattice(cell)),this.reference())),cubic=isCubic(cell);
      this.el('spacing').textContent=numberText(d,8);
      this.el('q').textContent=numberText(2*Math.PI/d,6);
      const sine=HC_KEV_A/p.energy_keV/(2*d);
      if(sine<=1)this.el('two-theta').textContent=numberText(2*Math.asin(sine)*180/Math.PI,6);
      this.el('cell-note').innerHTML=(cubic?`由当前晶格常数与所选晶面计算：${math(String.raw`d=\dfrac{a}{\sqrt{h^2+k^2+l^2}}`,'d = a / √(h²+k²+l²)')}。`:'由当前晶胞参数与所选晶面计算。')+(sine>1?' 当前能量过低，该晶面没有可达的散射角。':'');
    }catch(error){this.el('spacing').textContent='—';this.el('cell-note').textContent=String(error instanceof Error?error.message:error);}
    finally{typesetMath(this.el('cell-note'));}
  }
  private skeletonReference(scene:Scene,c:SceneConfig,p?:DiffractionSettings){
    const rows=this.el('skeleton-rows');rows.replaceChildren();this.el('skeleton-result').textContent='';
    const cell=c.devices.devices.find(d=>d.id===p?.sample_id)?.crystal?.cell;
    if(!p||!cell||!isCubic(cell)||p.reflection_model!=='fcc'){
      this.el('skeleton-context').textContent='此参考适用于理想 FCC 立方晶格；请先选择预览对象并采用相应点阵模型。';return;
    }
    const k=p.energy_keV/HC_KEV_A,panel=detectorPanel(scene,p.detector_id),a=cell.a;
    this.el('skeleton-context').innerHTML=`随当前设置更新：能量 ${numberText(p.energy_keV,4)} keV，${math(String.raw`a=${numberText(a,8)}\,\text{\AA}`,`a=${numberText(a,8)} Å`)}。${p.intensity_model?.kind==='uniform_sphere_3d'?`均匀球直径 ${math(String.raw`D=${numberText(p.spot_diameter_invA,6)}\,\text{\AA}^{-1}`,`D=${numberText(p.spot_diameter_invA,6)} Å⁻¹`)}。`:''}`;
    const groups:{zone:'100'|'110';name:string;indices:Vec3[]}[]=[
      {zone:'100',name:'{200}',indices:[[0,2,0],[0,-2,0],[0,0,2],[0,0,-2]]},
      {zone:'100',name:'{220}',indices:[[0,2,2],[0,2,-2],[0,-2,2],[0,-2,-2]]},
      {zone:'110',name:'{111}',indices:[[1,-1,1],[1,-1,-1],[-1,1,1],[-1,1,-1]]},
      {zone:'110',name:'{200}',indices:[[0,0,2],[0,0,-2]]},
      {zone:'110',name:'{220}',indices:[[2,-2,0],[-2,2,0]]},
    ];
    const totals={'100':{threshold:0,onPanel:0},'110':{threshold:0,onPanel:0}};
    for(const group of groups){
      const g2=group.indices[0].reduce((sum,v)=>sum+v*v,0)/(a*a);
      // 2*(sqrt(k^2+g^2)-k), evaluated without subtraction cancellation.
      const threshold=2*g2/(Math.hypot(k,Math.sqrt(g2))+k);
      const onPanel=group.indices.filter(([h,lateral,l])=>{
        const x=group.zone==='100'?lateral/a:(lateral-h)/(Math.SQRT2*a),y=l/a;
        return projectRay(panel,c.assembly.beam.point_mm,[x,y,k])?.on_panel;
      }).length;
      const total=totals[group.zone];total.threshold=Math.max(total.threshold,threshold);total.onPanel+=onPanel;
      const row=document.createElement('tr');row.dataset.zone=group.zone;row.dataset.family=group.name;row.dataset.threshold=String(threshold);
      const family=String.raw`\{${group.name.slice(1,-1)}\}`;
      const caption=document.createElement('td');caption.innerHTML=math(String.raw`\langle${group.zone}\rangle\ ${family}`,`⟨${group.zone}⟩ ${group.name}`)+` · ${group.indices.length}点`;row.append(caption);
      const limit=document.createElement('td');limit.innerHTML=math(String.raw`\approx ${numberText(threshold,6)}`,`≈${numberText(threshold,6)}`);row.append(limit);
      const coverage=document.createElement('td');coverage.textContent=`${onPanel}/${group.indices.length}`;row.append(coverage);rows.append(row);
    }
    this.el('skeleton-result').innerHTML=Object.entries(totals).map(([zone,t])=>`${math(String.raw`\langle${zone}\rangle`,`⟨${zone}⟩`)}完整8点需 ${math(String.raw`D>${numberText(t.threshold,6)}\,\text{\AA}^{-1}`,`D > ${numberText(t.threshold,6)} Å⁻¹`)}。${p.intensity_model?.kind==='uniform_sphere_3d'?`当前 ${math('D','D')}${p.spot_diameter_invA>t.threshold?'已跨过':'未跨过'}阈值，`:''}面板可容纳 ${t.onPanel}/8 个中心。`).join(' ')+(p.hkl_limit<2?` 当前每轴最大 ${math('|hkl|','|hkl|')} 小于2，需调大才能枚举这些反射。`:'');
  }
  private shapeFields(){const cylinder=this.el<HTMLSelectElement>('shape').value==='cylinder';this.el('size-y-label').hidden=cylinder;this.el('size-x-label').firstChild!.textContent=cylinder?'直径 / mm':'X 尺寸 / mm';}
  private svg(tag:string,attributes:Record<string,string|number>,text?:string){const el=document.createElementNS(NS,tag);for(const [key,value]of Object.entries(attributes))el.setAttribute(key,String(value));if(text!==undefined)el.textContent=text;return el;}
  /** The board can be absent or truncated. Keep valid region geometry selectable without promoting its sums. */
  private annotate(select:HTMLSelectElement,p:DiffractionSettings|undefined,tilePeaks=new Map<string,number>()){
    const {board:svg,axes}=this.#view,region=this.#region.geometry,board=this.#result;
    const geometry=board??region;
    const [width,height]=geometry?.panel.pixels??this.#view.size,x=(u:number)=>42+(u+0.5)/width*438,y=(v:number)=>18+(v+0.5)/height*438;
    for(const t of [0,.5,1]){
      axes.append(this.svg('text',{'data-axis':'u','data-pixels':width,'data-fraction':t,x:42+t*438,y:478,'text-anchor':t===0?'start':t===1?'end':'middle','font-size':13,fill:'#52616e'}));
      axes.append(this.svg('text',{'data-axis':'v','data-pixels':height,'data-fraction':t,x:35,y:22+t*438,'text-anchor':'end','font-size':13,fill:'#52616e'}));
    }
    axes.append(this.svg('text',{x:260,y:497,'text-anchor':'middle','font-size':13,fill:'#52616e'},'列 u / px →'));
    if(!geometry){this.#view.updateAnnotations();return {labels:0,dimLabels:0};}
    if(geometry.direct?.on_panel){
      const cx=x(geometry.direct.u),cy=y(geometry.direct.v),cross=this.svg('g',{'data-anchor':cx+' '+cy});
      cross.append(this.svg('circle',{cx,cy,r:5,fill:'none',stroke:'#929292','stroke-width':1.5}),this.svg('path',{d:`M${cx-8} ${cy}h16 M${cx} ${cy-8}v16`,stroke:'#929292','stroke-width':1}));
      svg.append(cross);
    }
    const labelBoxes:{x:number;y:number;w:number;h:number}[]=[];let labels=0,dimLabels=0;
    const spots=new Map(board?.spots.map(s=>[s.hkl.join(','),s]));
    for(const spot of region?.spots??[])spots.set(spot.hkl.join(','),spot);
    for(const spot of spots.values()){
      const key=spot.hkl.join(','),cx=x(spot.u),cy=y(spot.v),selected=key===this.#selected;
      // Minimum visible marker is independent of physical spot support and excitation threshold.
      const radius=Math.max(3,spot.radius_mm/geometry.panel.pixel_size_mm[0]/width*438),color=selected?'#ff91c5':'#e1e1e1';
      // Selection highlights text only; inspecting an HKL never moves a locked detector region.
      const hit=this.svg('circle',{cx,cy,r:Math.max(9,radius),fill:'transparent',class:'diffraction-hit','data-anchor':cx+' '+cy,'data-hkl':key});hit.addEventListener('click',()=>this.selectSpot(key));svg.append(hit);
      select.add(new Option(hklText(spot),key));
      const model=p?.intensity_model;
      const visible=this.#region.label(key,labelVisible(tilePeaks.get(key)??0,this.#boardRange.upper,model?.display_threshold??0,this.#boardRange.lower));
      if(p?.show_hkl&&!selected&&!visible)dimLabels++;
      if(p?.show_hkl&&(selected||visible)&&labels<24){
        const text=hklText(spot),w=text.length*7.5+8,h=19;
        const candidates=[[cx+10,cy-20],[cx-w-10,cy-20],[cx+10,cy+7],[cx-w-10,cy+7]];
        const pos=candidates.find(([px,py])=>px>=43&&py>=19&&px+w<479&&py+h<455&&!labelBoxes.some(b=>px<b.x+b.w&&px+w>b.x&&py<b.y+b.h&&py+h>b.y));
        if(pos){
          const [px,py]=pos;labelBoxes.push({x:px,y:py,w,h});
          const label=this.svg('g',{'data-label-box':[cx,cy,px,py,w,h].join(' '),'pointer-events':'none'});
          label.append(this.svg('rect',{x:px,y:py,width:w,height:h,fill:'#171717ed',rx:2}),this.svg('text',{x:px+4,y:py+14,fill:color,'font-size':14,'font-weight':600,class:'diffraction-hkl-label','data-hkl':key},text));
          svg.append(label);labels++;
        }
      }
    }
    this.#view.updateAnnotations();this.#view.updateMarks();
    select.value=this.#selected;if(!select.value)this.#selected='';
    const selected=spots.get(this.#selected);
    if(selected){
      this.el('detail').innerHTML=`${math(`(${selected.hkl.join(',')})`,hklText(selected))} · ${math(String.raw`d=${numberText(selected.d_A,5)}\,\text{\AA}`,`d=${numberText(selected.d_A,5)} Å`)} · ${math(String.raw`2\theta=${numberText(selected.two_theta_deg,4)}^\circ`,`2θ=${numberText(selected.two_theta_deg,4)}°`)}<br>原始像素 ${math(`(u,v)=(${numberText(selected.u,2)},${numberText(selected.v,2)})`,`(u, v)=(${numberText(selected.u,2)}, ${numberText(selected.v,2)})`)}<br>偏离衍射条件 ${math(String.raw`${numberText(selected.error_invA,6)}\,\text{\AA}^{-1}`,`${numberText(selected.error_invA,6)} Å⁻¹`)} · 相对几何响应 ${numberText(selected.weight,3)}`;
      typesetMath(this.el('detail'));
      const image=board?.images?.find(i=>i.hkl.every((v,j)=>v===selected.hkl[j]));
      if(image){const detail=document.createElement('p');detail.textContent=`全板 · W=${numberText(image.W,5)} · 全球面积分 ${numberText(image.sphere_integral,6)} · ${image.sampling_stride>1?'分组积分和':'原始像素和'} ${numberText(image.pixel_sum,6)} · 板内接收比例估计 ${image.received_fraction_estimate===null?'—':numberText(image.received_fraction_estimate,6)} · ${image.status==='resolved'?'积分已收敛':formatIntegrationFailure(image.reason)}`;this.el('detail').append(detail);}
    }
    return {labels,dimLabels};
  }
  private contrast(model:IntensityModel){
    const raster=this.#raster,locked=!!this.#view.lock;
    if(raster&&this.#result?.integration_status==='resolved')raster.stats??=distribution(raster.pixels,this.grayFactor());
    const stats=raster?.stats,preview=this.#bar.preview;
    const fixed=model.gray_max===undefined?undefined:{lower:model.gray_min??0,upper:model.gray_max};
    this.#boardRange=(!locked?preview:undefined)??fixed??stats?.auto??{lower:0,upper:1};
    const local=this.#region.contrast(this.#boardRange,model,preview);
    if(locked)this.#bar.show(true,local.range,local.auto,local.threshold,local.stats);
    else this.#bar.show(false,this.#boardRange,!fixed&&!preview,model.display_threshold??0,stats);
  }
  private draw(){
    const {board:svg,axes}=this.#view,r=this.#result,p=this.snapshot().diffraction;
    if(p?.intensity_model)this.contrast(p.intensity_model);
    svg.replaceChildren();axes.replaceChildren();
    delete this.host.dataset.integration;delete this.host.dataset.rawSum;delete this.host.dataset.previewSum;
    svg.append(this.svg('rect',{x:42,y:18,width:438,height:438,fill:'#000000'}));
    const select=this.el<HTMLSelectElement>('spots');select.replaceChildren(new Option('请选择反射',''));
    this.el('detail').textContent='点击图中斑点或选择反射，查看详情。';this.el('source').textContent='';this.el('light-info').textContent='';this.host.dataset.revision=String(r?.revision??-1);
    this.host.dataset.result=JSON.stringify({revision:-1,spots:[]});this.host.dataset.spotCount='0';this.host.dataset.illumination='unavailable';
    this.el('normal-distance').textContent=r?.source_normal_distance_mm!==undefined?numberText(r.source_normal_distance_mm,8):'—';
    if(!r){
      // Display-only redraws must preserve the reason for an empty board (failure, shield or pending).
      delete this.host.dataset.previewGrid;delete this.host.dataset.computeMs;delete this.host.dataset.labels;
      this.#region.paint();if(p?.intensity_model)this.annotate(select,p);return;
    }
    const raster=this.#raster,grid=raster?.grid??previewGrid(r.panel.pixels),factor=this.grayFactor();this.host.dataset.previewGrid=JSON.stringify(grid);
    const {lower,upper:gray}=this.#boardRange;
    const origin=p?.intensity_model?.gray_max===undefined?'自动 ±3σ':'固定';
    this.host.dataset.grayOrigin=origin;
    let rawSum=0,previewSum=0;const samplingStride=Math.max(1,...(r.images??[]).map(i=>i.sampling_stride)),tilePeaks=new Map<string,number>();
    if(r.images&&raster){
      const pixels=raster.pixels;
      r.images.forEach((im,i)=>tilePeaks.set(im.hkl.join(','),raster.peaks[i]*factor));
      rawSum=r.images.reduce((s,i)=>s+i.pixel_sum,0);previewSum=pixels.reduce((s,v)=>s+v,0);
      const threshold=p?.intensity_model?.display_threshold??0;
      if(!raster.image||raster.image.gray!==gray||raster.image.lower!==lower||raster.image.threshold!==threshold){
        const canvas=document.createElement('canvas');canvas.width=grid[0];canvas.height=grid[1];
        const context=canvas.getContext('2d')!,data=context.createImageData(...grid);
        pixels.forEach((v,i)=>{const level=displayGray(v*factor,gray,threshold,lower);data.data[4*i]=data.data[4*i+1]=data.data[4*i+2]=level;data.data[4*i+3]=255;});
        context.putImageData(data,0,0);
        raster.image={gray,lower,threshold,element:this.svg('image',{x:42,y:18,width:438,height:438,href:canvas.toDataURL(),'image-rendering':'pixelated',class:'diffraction-intensity'})};
      }
      svg.append(raster.image.element);
      if(!raster.detail)this.el('grid').textContent=`全板 ${grid.join(' × ')} · ${r.integration_status==='resolved'?'底图':'未完成'}`;
    }
    this.#region.paint();
    this.el('light-info').textContent=this.#sampleInfo;
    if(this.cell.selected)this.#selected=this.cell.selected;
    const {labels,dimLabels}=this.annotate(select,p,tilePeaks);
    if(this.#sampledPose&&r.integration_status==='resolved'&&r.illumination.status==='lit'&&raster&&r.images){
      this.cell.publish({pose:this.#sampledPose,revision:r.revision,motion:this.#moving,
        fixed:origin==='固定',canFix:!this.#moving&&!this.#pending&&!!raster.stats?.peak,
        groups:brightPlanes(tilePeaks,this.#boardRange,p?.intensity_model?.display_threshold)});
    }else this.cell.publish(undefined,r.illumination.status==='outside'?'光束未照到样品':'全板信号未解析');
    const light=r.illumination;this.host.dataset.spotCount=String(r.spots.length);this.host.dataset.illumination=light.status;this.host.dataset.computeMs=String(r.duration_ms);
    this.host.dataset.labels=JSON.stringify({minimum_gray:HKL_LABEL_MIN_GRAY,hidden_by_brightness:dimLabels,drawn:labels});
    const annotation=p?.show_hkl&&!this.#region.geometry?`${dimLabels?`；${dimLabels} 个HKL低于标注亮度下限，列表保留`:''}${r.spots.length-dimLabels-labels>0?`；${r.spots.length-dimLabels-labels} 个标签因避让/版面未展开`:''}`:'';
    this.message(light.status==='outside'?'光束未照到样品。':light.status==='unresolved'?'交叠低于当前采样分辨率，暂不生成信号。':r.spots.length?`面板内 ${r.spots.length} 个预测反射${annotation}`:r.excited_count?'有反射满足衍射条件，但均落在面板外。':'当前姿态下没有反射满足衍射条件。');
    if(r.images&&light.status==='lit'){
      const failures=r.images.filter(i=>i.status==='unresolved');
      const resolution=raster?.refined?`峰区 ${raster.target}×${raster.target} · 其余组内细节未解析。`:'';
      const sampling=resolution||(samplingStride>1?`自动分组，最大 ${samplingStride}×${samplingStride} 原始像素/组；组内细节未解析。`:'逐原始像素。');
      this.message('全板 · '+(failures.length?`${formatIntegrationFailure(failures[0].reason)} 当前仅为未完成预览；可恢复演示预设、缩窄斑宽或减小枚举范围。`:`${sampling} ${samplingStride>1?'分组积分和':'原始像素和'} ${numberText(rawSum,6)}；${grid[0]}×${grid[1]} 预览总和 ${numberText(previewSum,6)}；${r.spots.length} 个入板反射（计算支持内）${annotation}。${r.spots.length===0?'当前姿态无入板信号，可调整旋转角或载入理想对中示例。':''}`)+` 全局标尺：${factor===4?'每 8×8 等效信号':'每显示格积分信号'}，上限 ${Number(gray.toPrecision(6))}（${origin}）。`,failures.length>0);
    }
    if(raster?.detail){
      const quality=raster.detail==='motion'?'运动采样':r.integration_status!=='resolved'?'计算未完成':
        raster.limited?'部分细节受限':raster.refined?'峰区已细化':'静止预览';
      if((this.#expanded||this.#view.lock)&&light.status==='lit'&&r.integration_status==='resolved'&&raster.refined){
        this.message(`全板峰区按 ${raster.target}×${raster.target}、其余按 ${samplingStride}×${samplingStride} 原始像素分组。积分总和 ${numberText(previewSum,6)} · ${r.spots.length} 个反射 · 8×8 等效灰度上限 ${numberText(gray,6)}。`);
      }
      this.el('grid').textContent=`全板 ${grid[0]} × ${grid[1]} · ${quality}`;
    }
    this.el('source').textContent=(light.centroid_lab_mm?`发射重心 LAB (${light.centroid_lab_mm.map(v=>numberText(v,4)).join(', ')}) mm；交叠体积约 ${numberText(light.volume_mm3,6)} mm³。`:'')+` 体积积分 ${light.resolution}×${light.resolution}；枚举各指标 −${p?.hkl_limit}…${p?.hkl_limit}。`;
    this.host.dataset.result=JSON.stringify({revision:r.revision,source:light.centroid_lab_mm,source_normal_distance_mm:r.source_normal_distance_mm,spots:r.spots.map(s=>({hkl:s.hkl,u:s.u,v:s.v,weight:s.weight}))});
    if(r.images){this.host.dataset.integration=r.integration_status;if(samplingStride===1&&r.integration_status==='resolved')this.host.dataset.rawSum=String(rawSum);this.host.dataset.previewSum=String(previewSum);this.host.dataset.result=JSON.stringify({revision:r.revision,raw_pixels:r.panel.pixels,preview_grid:grid,gray_origin:origin,algorithm:p?.intensity_model?.kind==='gaussian_3d'&&p.intensity_model.preview_sampling!=='raw'?'gaussian-plane-with-ring-fallback':'rings',mode:p?.intensity_model?.kind,source:light.centroid_lab_mm,source_normal_distance_mm:r.source_normal_distance_mm,integration:r.integration_status,sampling_stride:samplingStride,
      detail:raster?.detail,cells:raster?.cells,evaluations:raster?.evaluations,refined_parents:raster?.refined,
      refined_stride:raster?.refined?raster.target:null,limited:raster?.limited,gray_factor:factor,
      raw_sum:samplingStride===1&&r.integration_status==='resolved'?rawSum:null,integrated_sum:r.integration_status==='resolved'?rawSum:null,
      partial_sum:r.integration_status==='resolved'?null:rawSum,preview_sum:previewSum,gray_min:lower,gray_max:gray,spots:r.spots.map(s=>({hkl:s.hkl,u:s.u,v:s.v})),images:r.images.filter(i=>i.pixel_sum>0||i.status==='unresolved').map(i=>({hkl:i.hkl,pixel_sum:i.pixel_sum,sampling_stride:i.sampling_stride,sphere_integral:i.sphere_integral,tail_bound:i.tail_bound,estimated_quadrature_error:i.estimated_quadrature_error,status:i.status,reason:i.reason}))});}
    else{delete this.host.dataset.integration;delete this.host.dataset.rawSum;delete this.host.dataset.previewSum;}
  }
  private selectSpot(key:string,track=true){
    this.#selected=key;
    if(track)this.cell.track(key);
    this.draw();
  }
  dispose(){this.invalidate();this.#bar.stop();this.#view.dispose();this.#refresh.dispose();}
}
