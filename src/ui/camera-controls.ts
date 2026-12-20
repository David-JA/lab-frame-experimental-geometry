import type { GeometryViewer } from '../viewer/viewer';
import type { CameraPreset, ViewerCallbacks } from '../viewer/view-policy';

export const presets:Record<CameraPreset,(v:GeometryViewer)=>void>={
  all:v=>v.reset_camera(),
  apparatus:v=>v.focus_apparatus(),
  hexapod:v=>v.focus_hexapod(),
  sample:v=>v.focus_sample(),
  illumination:v=>v.focus_illumination(),
  macro:v=>v.focus_illumination(true),
  panel:v=>v.focus_panel(),
};

export class CameraControls{
  private buttons=(Object.keys(presets) as CameraPreset[]).map(name=>({
    name,button:document.querySelector<HTMLButtonElement>('#camera-'+name)!,
  }));
  private scope=document.querySelector<HTMLElement>('#isolation')!;
  private legend=document.querySelector<HTMLElement>('.beam-legend')!;
  private compass=document.querySelector<SVGSVGElement>('#compass')!;
  private axes=Array.from(this.compass.querySelectorAll('g'),g=>({
    line:g.querySelector('line')!,label:g.querySelector('text')!,
  }));
  private scale=document.querySelector<HTMLElement>('.scale')!;

  connect(viewer:GeometryViewer){
    for(const {name,button} of this.buttons)button.onclick=()=>presets[name](viewer);
  }

  setAvailable(webgl:boolean,light:boolean,hexapod:boolean,panel:boolean){
    for(const {name,button} of this.buttons){
      button.disabled=!webgl;
      button.hidden=name==='panel'?!panel:name==='hexapod'?!hexapod:!light&&(name==='illumination'||name==='macro');
    }
    this.legend.hidden=!light;
  }

  update:NonNullable<ViewerCallbacks['onCamera']>=(preset,scope,basis,mmPerPixel)=>{
    this.legend.style.display=scope==='panel'?'none':'';
    for(const {name,button} of this.buttons)button.setAttribute('aria-pressed',String(name===preset));
    this.scope.textContent=scope==='macro'?'仅样品与光束':scope==='panel'?'仅下游平台':scope==='illumination'||scope==='hexapod'?'已隐藏探测器和支架':'';
    // Columns of the view rotation transform the three positive LAB unit vectors.
    this.axes.forEach(({line,label},i)=>{
      const x=basis[4*i],y=-basis[4*i+1];
      line.setAttribute('x2',String(x*27));line.setAttribute('y2',String(y*27));
      label.setAttribute('x',String(x*37));label.setAttribute('y',String(y*37));
    });
    this.scale.hidden=!Number.isFinite(mmPerPixel)||mmPerPixel<=0;
    if(this.scale.hidden)return;
    const span=mmPerPixel*90,unit=10**Math.floor(Math.log10(span));
    const distance=unit*(span/unit>=5?5:span/unit>=2?2:1);
    this.scale.querySelector('i')!.style.width=distance/mmPerPixel+'px';
    this.scale.querySelector('span')!.textContent='目标深度 ≈ '+Number(distance.toPrecision(3))+' mm';
  };
}
