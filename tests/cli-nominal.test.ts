import {expect,it,vi} from 'vitest';
import * as example from '../src/example';
import {withDetectorSupportPosition} from '../src/core';
import {APRIL_PONI} from '../src/diffraction/presets';
import {edit,sceneSchemas,type Changes} from '../src/cli/scene';
import {validate} from '../src/cli/protocol';
import request from '../examples/cli/cylinder.json';

it('nominal construction ignores altered calibration, detector tilt and support position',()=>{
  const create=()=>edit(undefined,validate<Changes>(sceneSchemas.create,request)).summary.geometry.active!;
  const before=create();
  const saved={...APRIL_PONI};
  const altered=withDetectorSupportPosition(example.lab_height_config(),'detector',{x_mm:77,z_mm:1410});
  const detector=altered.devices.devices.find(d=>d.id==='detector')!;
  const frame=altered.assembly.frames.find(f=>f.id===detector.output_frame)!;
  frame.mount.quaternion_xyzw=[Math.sin(.1),0,0,Math.cos(.1)];
  const fromBase=vi.spyOn(example,'labAssembly').mockReturnValue(altered);
  try {
    Object.assign(APRIL_PONI,{r1:.25,p1:80,distance:1130});
    const a=create();
    expect(fromBase).toHaveBeenCalledOnce();
    expect(a.panel).toEqual(before.panel);
    expect(a.support_lab_mm).toEqual([0,1380,1250]);
    expect(a.panel.x).toEqual([1,0,0]);
    expect(a.panel.y).toEqual([0,1,0]);
    expect(a.panel.normal).toEqual([0,0,1]);
    expect(a.direct!.u).toBeCloseTo(52.5,9);
    expect(a.direct!.v).toBeCloseTo(37.5,9);
  } finally {
    fromBase.mockRestore();
    Object.assign(APRIL_PONI,saved);
  }
});
