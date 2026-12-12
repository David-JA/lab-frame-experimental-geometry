import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Device } from '../core';

// These are surface illustrations, not a hole pattern or a machining drawing.
// One atlas per finish is shared across rebuilds and released with the viewer.
type Finish='slide'|'base'|'column'|'housing'|'ring';
type Paint=CanvasRenderingContext2D;

function band(ctx:Paint,y:number,height:number,...colors:string[]){
  const shade=ctx.createLinearGradient(0,y,0,y+height);
  colors.forEach((color,i)=>shade.addColorStop(i/(colors.length-1),color));
  ctx.fillStyle=shade;ctx.fillRect(0,y,1024,height);
}

function socket(ctx:Paint,x:number,y:number,r:number,bolt=false){
  ctx.save();ctx.translate(x,y);ctx.scale(r,r);
  const disk=(radius:number,fill:string|CanvasGradient)=>{
    ctx.fillStyle=fill;ctx.beginPath();ctx.arc(0,0,radius,0,2*Math.PI);ctx.fill();
  };
  const steel=ctx.createLinearGradient(-.35,-1,.35,1);
  steel.addColorStop(0,'#26303a');steel.addColorStop(.48,'#9dabb8');steel.addColorStop(1,'#ffffff');
  disk(1.13,steel);disk(.97,'#141921');disk(.81,'#323c47');disk(.72,'#10141b');
  if(bolt){
    ctx.rotate(Math.PI);disk(.78,steel);disk(.66,'#909daa');
    ctx.fillStyle='#161c25';ctx.beginPath();
    for(let i=0;i<6;i++)ctx.lineTo(.44*Math.cos(i*Math.PI/3),.44*Math.sin(i*Math.PI/3));
    ctx.closePath();ctx.fill();
  }
  ctx.restore();
}

function plate(ctx:Paint,slide:boolean){
  band(ctx,0,1024,'#a4afbb','#d2d8df','#9da7b1');
  // Fine parallel milling marks; fixed phase so motion never regenerates the pattern.
  for(let i=0;i<1024;i++){
    ctx.fillStyle='rgba(12,23,34,'+(.038+.036*Math.sin(i*13.37))+')';
    ctx.fillRect(0,i,1024,1);
  }
  ctx.strokeStyle='#697482';ctx.lineWidth=3;
  ctx.beginPath();ctx.roundRect(23,23,978,978,21);ctx.stroke();
  if(slide){
    for(const x of [90,255,420,604,769,934])for(const y of [90,255,420,604,769,934]){
      if(Math.abs(x-512)<100&&Math.abs(y-512)<100)continue;
      const corner=Math.abs(x-512)>390&&Math.abs(y-512)>390;
      socket(ctx,x,y,corner?38:19,corner);
    }
    for(const r of [138,140,153]){
      ctx.beginPath();ctx.arc(512,512,r,0,2*Math.PI);ctx.strokeStyle=r===140?'#dfe6eb':'#788391';ctx.lineWidth=2;ctx.stroke();
    }
    const contact=ctx.createRadialGradient(512,512,9,512,512,41);
    contact.addColorStop(0,'#101924b5');contact.addColorStop(1,'#10192400');
    ctx.fillStyle=contact;ctx.fillRect(460,460,104,104);
  }else{
    for(const x of [52,972])for(const y of [52,972])socket(ctx,x,y,30,true);
    ctx.fillStyle='#444e5b';
    for(const x of [105,870])ctx.fillRect(x,0,49,1024);
  }
  // The strip below the top face wraps each side of the sliding carriage.
  band(ctx,1024,512,'#8593a2','#bec7d2','#7d8997');
  band(ctx,1106,36,'#303a46','#101924','#303e4f','#131a22');
  band(ctx,1142,6,'#e3ecf7','#8899a7');
  band(ctx,1424,112,'#161e28','#586678','#202832','#14191e');
  band(ctx,1470,8,'#121a22','#aebcc9');
  // Compensate for the 2:1 atlas strip on the 80×30 and 100×20 mm housings.
  ctx.save();ctx.translate(0,1282);ctx.scale(1,slide?4/3:2.5);
  for(const x of [56,968])socket(ctx,x,0,32,true);
  ctx.restore();
  for(let x=190;x<=834;x+=14){
    const h=x===512?54:(x-512)%70===0?35:20;
    ctx.fillStyle=x===512?'#027669':'#334150';ctx.fillRect(x,1424-h,3,h);
  }
}

function paint(ctx:Paint,finish:Finish){
  if(finish==='slide'||finish==='base'){plate(ctx,finish==='slide');return;}
  if(finish==='ring'){
    band(ctx,0,1024,'#cbd5de','#8a939e','#d4dce6');
    for(const y of [65,212,768,940])band(ctx,y,42,'#26313c','#161b23','#313944','#e9f1f9');
    for(let x=0;x<1024;x+=4){
      ctx.fillStyle='#252e3b';ctx.fillRect(x,255,1,x%32===0?143:66);
    }
    return;
  }
  const column=finish==='column';
  band(ctx,0,1024,'#8392a4','#d9e2ea','#a1acb7');
  band(ctx,0,105,'#384250','#8c99a4','#363e47','#141a22');
  band(ctx,930,94,'#141c25','#5b6878','#181f29');
  ctx.fillStyle='#313b47';ctx.beginPath();ctx.roundRect(60,148,904,730,32);ctx.fill();
  ctx.fillStyle=column?'#c0c9d1':'#788593';ctx.beginPath();ctx.roundRect(69,156,886,714,27);ctx.fill();
  for(const x of [115,909])for(const y of [202,824])socket(ctx,x,y,22,true);
  ctx.fillStyle='#26313f';
  for(let y=0;y<6;y++)ctx.fillRect(260,560+y*41,504,21);
  if(column){
    ctx.fillStyle='#89929b';ctx.fillRect(260,288,504,5);ctx.fillRect(260,310,504,5);
  }
}

export class MachineFinishes{
  #textures=new Map<Finish,THREE.CanvasTexture>();
  #texture(finish:Finish){
    const cached=this.#textures.get(finish);
    if(cached)return cached;
    const canvas=document.createElement('canvas');
    canvas.width=1024;canvas.height=finish==='slide'||finish==='base'?1536:1024;
    const ctx=canvas.getContext?.('2d');
    if(!ctx)return null;
    paint(ctx,finish);
    const texture=new THREE.CanvasTexture(canvas);
    texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=8;
    this.#textures.set(finish,texture);
    return texture;
  }
  apply(device:Device,part:string,geometry:THREE.BufferGeometry,material:THREE.MeshStandardMaterial){
    if(device.crystal)return;
    if(geometry instanceof THREE.BoxGeometry){
      const {width,height,depth}=geometry.parameters;
      // Keep the six faces and nominal extents, soften the visual edges inside the envelope.
      const bevel=new RoundedBoxGeometry(width,height,depth,2,Math.min(width,height,depth)*.035);
      geometry.copy(bevel);
      if(device.type==='xy'&&part!=='motor'){
        const uv=geometry.getAttribute('uv');
        for(let i=0;i<uv.count;i++){
          const face=Math.floor(6*i/uv.count);
          const top=face>=4;
          // Local +Z is the slide normal. Box side UVs on the X faces run across Z.
          const u=uv.getX(i),v=uv.getY(i);
          const height=face===0?1-u:face===1?u:face===2?1-v:v;
          uv.setXY(i,face<2?v:u,(top?516+1016*v:4+504*height)/1536);
        }
        material.map=this.#texture(part==='body'?'slide':'base');
      }else if(device.type==='rotary'||part==='motor'||device.type==='detector'){
        material.map=this.#texture(device.type==='rotary'?'column':'housing');
        if(device.type==='rotary'){
          const uv=geometry.getAttribute('uv');
          // Side walls and the horizontal mounting planes have no front service panel.
          for(let i=0;i<uv.count*4/6;i++){
            const side=i<uv.count*2/6;
            uv.setXY(i,side?.02+.025*uv.getX(i):.02,side?uv.getY(i):.5);
          }
        }
      }
    }else if(geometry instanceof THREE.CylinderGeometry){
      // The two cylinder caps must not inherit the graduated wall strip.
      const uv=geometry.getAttribute('uv'),n=geometry.parameters.radialSegments;
      for(let i=2*(n+1);i<uv.count;i++)uv.setXY(i,.5,.5);
      material.map=this.#texture('ring');
    }
  }
  dispose(){
    this.#textures.forEach(texture=>texture.dispose());this.#textures.clear();
  }
}

// A stepped actuator profile from -1/2 to +1/2; the caller sets the true endpoint distance.
export function actuator(radius:number){
  const profile=[
    [.64,-.5],[.64,-.47],[.96,-.46],[1,-.43],[1,-.39],[.85,-.38],[.85,.09],
    [1,.1],[1,.15],[.94,.16],[.54,.16],[.54,.39],[.78,.4],[.78,.46],[.63,.47],[.63,.5],
  ];
  const geometry=new THREE.LatheGeometry(profile.map(([r,y])=>new THREE.Vector2(r*radius,y)),24);
  const colors=new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count*3),3);
  for(let i=0;i<colors.count;i++){
    const [,y]=profile[i%profile.length];
    const value=y<-.38||y>=.39?.21:y>.15?1:.65;
    colors.setXYZ(i,value,value,value);
  }
  geometry.setAttribute('color',colors);
  return geometry;
}
