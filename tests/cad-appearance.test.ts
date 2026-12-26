import {gzipSync} from 'node:zlib';
import {expect,it,vi} from 'vitest';
import * as T from 'three';
import {detectorPanel,illumination,projectRay,DiffractionModel} from '../src/diffraction/model';
import {load_scene} from '../src/core';
import {compatible,lateralSign,targets,h840Source,type Model} from '../src/viewer/cad/h840';
import {cachedAsset,verifiedGzip} from '../src/viewer/cad/assets';
import {CadAppearance} from '../src/viewer/cad/appearance';
import {config,h,frame,two,rig} from './cad-fixture';

const settled=()=>new Promise<void>(done=>setImmediate(done));
const read=async()=>fixture();

it('uses an ordinary HTTP cache, bounds unknown-length responses and verifies decompressed bytes on retry',async()=>{
  const url='./assets/synthetic.gz',signal=new AbortController().signal;
  const good=new Uint8Array(gzipSync('abc'));
  // Known SHA-256 test vector for "abc". No CAD file or network access.
  const sha='ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  const decode=(bytes:Uint8Array<ArrayBuffer>)=>verifiedGzip(bytes,3,sha);
  await expect(decode(new Uint8Array(gzipSync('abcd')))).rejects.toThrow();
  await expect(decode(good.slice(0,8))).rejects.toThrow();
  const get=vi.fn().mockResolvedValueOnce(new Response(new Uint8Array(65)))
    .mockResolvedValueOnce(new Response(new Uint8Array(gzipSync('bad'))))
    .mockImplementation(()=>Promise.resolve(new Response(good)));
  vi.stubGlobal('fetch',get);
  try{
    const load=cachedAsset(url,64,decode);
    expect(get).not.toHaveBeenCalled();
    await expect(load(signal)).rejects.toThrow();
    expect(get).toHaveBeenCalledWith(url,expect.objectContaining({
      mode:'same-origin',redirect:'error',cache:'default'
    }));
    await expect(load(signal)).rejects.toThrow();
    expect(new TextDecoder().decode(await load(signal))).toBe('abc');
    await load(signal);
    expect(get.mock.calls.map(call=>call[1].cache)).toEqual(['default','reload','reload','default']);
  }finally{vi.unstubAllGlobals()}
});

it('uses fixed local anchors independently of order and rejects ambiguous ownership',()=>{
  const c=config();
  const s=c.assembly.supports;
  c.assembly.supports=[s[1],s[0],s[4],s[3],s[5],s[2]];
  expect(compatible(h(c),c)).toBe(true);
  expect(c.assembly.supports.map(lateralSign)).toEqual([-1,1,1,-1,-1,1]);
  const dup=structuredClone(c);
  dup.devices.devices.push({...structuredClone(h(c)),id:'duplicate'});
  expect(compatible(h(dup),load_scene(dup).save_state())).toBe(false);
  const a=two();frame(a,'tip2').parent='H0';
  expect(compatible(h(a),a)).toBe(false);
  const b=config();frame(b,'H1').mount.position_mm[1]++;
  expect(compatible(h(b),b)).toBe(false);
  c.assembly.supports.pop();
  expect(compatible(h(c),c)).toBe(false);
});

it('one template, two independent stages, three supported poses and intact interfaces',async()=>{
  const c=two(),{scene,links,bodies}=rig(c);
  const devices=targets(c,bodies,links),rods=devices.flatMap(x=>x.rods);
  const old=rods.map(r=>r.barrel.geometry);
  expect(devices).toHaveLength(2);
  const pack=await read();
  const dispose=vi.spyOn(pack.geometry.barrel,'dispose');
  const view=new CadAppearance(()=>{},()=>{},h840Source(async()=>pack),()=>()=>{});
  const snapshot=scene.save_state(),revision=scene.revision;
  function observe(){
    const panel=detectorPanel(scene,c.diffraction!.detector_id);
    // A bounded analytic reflection preview, without full panel integration.
    const {intensity_model,...p}=c.diffraction!;
    const {duration_ms,...diffraction}=new DiffractionModel().compute(scene,{...p,hkl_limit:2});
    return [diffraction,scene.get_world_transform('hexapod'),scene.get_pivot('hexapod'),
      scene.get_sample_point('sample','center'),scene.get_sample_point('sample','target'),
      panel,projectRay(panel,[0,1380,0],[0,0,1]),illumination(scene,c.diffraction!,8)];
  }
  const baseline=observe();
  view.bind(c,bodies,links);view.setEnabled(true);view.request();
  await Promise.resolve();
  expect(view.state).toBe('ready');
  expect(observe()).toEqual(baseline);
  expect(scene.save_state()).toEqual(snapshot);
  expect(scene.revision).toBe(revision);
  expect(rods.map(r=>r.barrel.scale.x)).toEqual([1,-1,1,-1,1,-1,-1,1,-1,1,-1,1]);
  expect(new Set(rods.map(r=>r.barrel.geometry)).size).toBe(1);
  expect(new Set(rods.map(r=>r.head.geometry)).size).toBe(1);
  expect(new Set(rods.map(r=>r.shaft.geometry.attributes.position.array)).size).toBe(12);
  const fixed=rods[6].head.matrixWorld.clone();
  const strip=rods[0].shaft.geometry.attributes.position;
  for(const u of [0,4,-3]){
    scene.set_joint_value('hexapod.u',u);
    expect(links.pose(scene,c)).toBeLessThan(1e-8);view.pose();
    expect(rods[6].head.matrixWorld).toEqual(fixed);
    // Synthetic strip stations are 1 mm beyond the fixed housing and tip.
    expect((strip.getY(0)+.5)*rods[0].shaft.scale.y).toBeCloseTo(1,4);
    expect((strip.getY(1)-.5)*rods[0].shaft.scale.y).toBeCloseTo(-1,4);
  }
  const savedSpan=rods[0].shaft.scale.y;
  rods[0].shaft.scale.y=0;view.pose();
  expect(rods[0].barrel.geometry).toBe(old[0]);
  expect(rods[1].barrel.geometry).toBe(pack.geometry.barrel);
  rods[0].shaft.scale.y=savedSpan;view.pose();
  view.setEnabled(false);
  rods.forEach((r,i)=>{expect(r.barrel.geometry).toBe(old[i]);expect(r.head.scale.x).toBe(1)});
  view.dispose();expect(dispose).toHaveBeenCalledTimes(1);
});

it('a late result cannot attach after a same-structure reload or disposal',async()=>{
  const c=config(),{links,bodies}=rig(c),pack=await read(),original=bodies[0].mesh.geometry;
  const dispose=vi.spyOn(pack.geometry.base,'dispose');
  let done!:(value:typeof pack)=>void;
  const readLater=vi.fn(()=>new Promise<typeof pack>(resolve=>done=resolve));
  const view=new CadAppearance(()=>{},()=>{},h840Source(readLater),()=>()=>{});
  view.bind(c,bodies,links);
  view.setEnabled(true);view.request();view.request();
  expect(readLater).toHaveBeenCalledTimes(1);
  view.reset();
  done(pack);await settled();
  expect(view.state).toBe('off');
  expect(dispose).toHaveBeenCalledOnce();
  expect(bodies[0].mesh.geometry).toBe(original);
  view.setEnabled(true);view.request();view.dispose();
  const last=await read(),spy=vi.spyOn(last.geometry.head,'dispose');
  done(last);await Promise.resolve();
  expect(spy).toHaveBeenCalledOnce();
  expect(bodies[0].mesh.geometry).toBe(original);
});

it('a quick hide and show shares the current decode',async()=>{
  const c=config(),{links,bodies}=rig(c);
  let finish!:(p:Awaited<ReturnType<typeof read>>)=>void;
  const delayed=vi.fn(()=>new Promise<Awaited<ReturnType<typeof read>>>(resolve=>finish=resolve));
  const view=new CadAppearance(()=>{},()=>{},h840Source(delayed),()=>()=>{});
  view.bind(c,bodies,links);view.setEnabled(true);view.request();
  view.setEnabled(false);view.setEnabled(true);view.request();
  expect(delayed).toHaveBeenCalledOnce();
  finish(await read());await settled();
  expect(delayed).toHaveBeenCalledOnce();
  expect(view.state).toBe('ready');
  view.dispose();
});

it('a failed read retains the original geometry and manual retry uses the latest pose',async()=>{
  const c=config(),{links,bodies,scene}=rig(c),original=bodies[1].mesh.geometry;
  const good=await read();
  let calls=0;
  const view=new CadAppearance(()=>{},()=>{},h840Source(async()=>{
    if(++calls===1)throw Error('missing');
    return good;
  }),()=>()=>{});
  view.bind(c,bodies,links);view.setEnabled(true);view.request();
  await settled();
  expect(view.state).toBe('failed');
  expect(bodies[1].mesh.geometry).toBe(original);
  view.setEnabled(true);view.request();
  scene.set_joint_value('hexapod.u',4);links.pose(scene,c);
  const tip=links.telescopic(0).head.matrixWorld.clone();
  await Promise.resolve();
  expect(view.state).toBe('ready');
  expect(links.telescopic(0).head.matrixWorld).toEqual(tip);
  expect(bodies[1].mesh.geometry).toBe(good.geometry.top);
  view.fallback();expect(bodies[1].mesh.geometry).toBe(original);
  view.dispose();
});

// Exercise resource lifetime on public CI without the private STEP or pack.
function fixture():Model{
  const box=()=>new T.BoxGeometry();
  const strip=box();
  strip.attributes.position.setY(0,229).setY(1,260);
  return {rest:288,split:245,geometry:{base:box(),top:box(),pins:box(),barrel:box(),head:box(),strip},
    edges:new Map([['base',box()],['top',box()],['pins',box()]])};
}

it('shares static geometry across rebuilds and toggles but owns and releases individual moving strips',async()=>{
  const c=config(),first=rig(c),next=rig(c),model=fixture(),load=vi.fn(async()=>model);
  const free=vi.spyOn(model.geometry.base,'dispose');
  const view=new CadAppearance(()=>{},()=>{},h840Source(load),()=>()=>{});
  const original=first.bodies[0].mesh.geometry;
  view.bind(c,first.bodies,first.links);
  view.setEnabled(true);view.request();await settled();
  expect(view.state).toBe('ready');
  const rods=targets(c,first.bodies,first.links)[0].rods;
  expect(new Set(rods.map(r=>r.shaft.geometry)).size).toBe(6);
  expect(new Set(rods.map(r=>r.barrel.geometry)).size).toBe(1);
  const strip=vi.spyOn(rods[0].shaft.geometry,'dispose');
  view.unbind();
  expect(first.bodies[0].mesh.geometry).toBe(original);
  expect(strip).toHaveBeenCalledOnce();
  view.bind(c,next.bodies,next.links);
  expect(next.bodies[0].mesh.geometry).toBe(model.geometry.base);
  view.setEnabled(false);view.setEnabled(true);
  expect(view.state).toBe('ready');
  expect(free).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledOnce();
  view.reset();
  expect(view.state).toBe('off');
  view.dispose();
  expect(free).toHaveBeenCalledOnce();
});

it('does not let a pending load from an old snapshot overwrite a newly enabled scene',async()=>{
  const c=config(),first=rig(c),next=rig(c),late=fixture(),current=fixture();
  const free=vi.spyOn(late.geometry.top,'dispose');
  let complete!:(value:Model)=>void;
  const read=vi.fn((signal:AbortSignal)=>signal.aborted?Promise.reject():Promise.resolve(current))
    .mockImplementationOnce(()=>new Promise<Model>(ok=>complete=ok));
  const view=new CadAppearance(()=>{},()=>{},h840Source(read),()=>()=>{});
  view.bind(c,first.bodies,first.links);view.setEnabled(true);view.request();
  view.reset();expect(read.mock.calls[0][0].aborted).toBe(true);
  view.bind(c,next.bodies,next.links);view.setEnabled(true);view.request();
  await settled();
  complete(late);await settled();
  expect(free).toHaveBeenCalledOnce();
  expect(next.bodies[1].mesh.geometry).toBe(current.geometry.top);
  expect(view.state).toBe('ready');
  view.dispose();
});

it('prioritizes focus, binds the latest targets during a pending read and never auto-enables an imported scene',async()=>{
  const c=config(),first=rig(c),next=rig(c),model=fixture();
  let complete!:(value:Model)=>void;
  const load=vi.fn(()=>new Promise<Model>(ok=>complete=ok)),cancel=vi.fn();
  const view=new CadAppearance(()=>{},()=>{},h840Source(load),()=>cancel);
  view.bind(c,first.bodies,first.links);view.setEnabled(true);
  expect(view.state).toBe('idle');expect(load).not.toHaveBeenCalled();
  view.request();expect(cancel).toHaveBeenCalledOnce();
  view.bind(c,next.bodies,next.links);view.request();
  expect(load).toHaveBeenCalledOnce();
  complete(model);await settled();
  expect(first.bodies[1].mesh.geometry).not.toBe(model.geometry.top);
  expect(next.bodies[1].mesh.geometry).toBe(model.geometry.top);
  view.reset();view.bind(c,first.bodies,first.links);view.request();
  expect(view.state).toBe('off');expect(load).toHaveBeenCalledOnce();
  view.dispose();
});

it('does not select an incompatible device or fetch after idle cancellation',()=>{
  const c=config(),{links,bodies}=rig(c);
  const load=vi.fn(read),cancel=vi.fn();
  let idle!:()=>void;
  const view=new CadAppearance(()=>{},()=>{},h840Source(load),fn=>{idle=fn;return cancel});
  view.bind(c,bodies,links);view.setEnabled(true);
  view.setEnabled(false);idle();
  expect(cancel).toHaveBeenCalledOnce();
  c.assembly.supports.pop();
  view.bind(c,bodies,links);view.setEnabled(true);view.request();
  expect(view.state).toBe('unsupported');
  expect(load).not.toHaveBeenCalled();
  view.dispose();
});
