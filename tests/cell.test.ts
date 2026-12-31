import { expect, test } from 'vitest';
import { load_scene } from '../src/core';
import { example_config } from '../src/example';
import { effectiveDiffraction } from '../src/diffraction/model';
import { cellPose, atoms, brightPlanes, edges, opacity, sections } from '../src/ui/cell-geometry';

test('FCC sites and integer interior cuts preserve order and exclude boundary contacts',()=>{
  expect(new Set(atoms.map(p=>p.join())).size).toBe(14);
  expect(edges).toHaveLength(12);
  expect(sections([2,0,0])).toHaveLength(1);
  expect(sections([2,0,0])[0].map(p=>p[0])).toEqual([.5,.5,.5,.5]);
  expect(sections([4,0,0]).map(layer=>layer[0][0])).toEqual([.25,.5,.75]);
  expect(sections([1,1,1]).map(layer=>layer.length)).toEqual([3,3]);
  expect(sections([2,0,-2]).map(layer=>layer.map(([x,,z])=>x-z))).toEqual([-.5,0,.5].map(d=>Array(4).fill(d)));
});

test('only opposite signed indices share a plane and the brighter member drives opacity',()=>{
  const peaks=new Map([['2,0,0',15],['-2,0,0',16],['0,2,0',20],['4,0,0',40]]);
  const groups=()=>brightPlanes(peaks,{lower:0,upper:255});
  expect(groups().map(g=>g.keys)).toEqual([['4,0,0'],['0,2,0'],['-2,0,0']]);
  peaks.set('2,0,0',50);
  expect(groups()[0]).toMatchObject({keys:['2,0,0','-2,0,0'],gray:50});
  expect(opacity(50)).toBeGreaterThan(opacity(16));
  expect(opacity(255)).toBeLessThan(1);
  expect(brightPlanes(peaks,{lower:0,upper:255},51)).toEqual([]);
});

test('a rotated crystal inherits tilt and stage motion, independently of the target direction',()=>{
  const c=example_config(),p=effectiveDiffraction(c)!;
  c.experiment_state.samples.sample.orientation_quaternion_xyzw=[0,0,Math.SQRT1_2,Math.SQRT1_2];
  c.experiment_state.joints['hexapod.u']=30;
  const scene=load_scene(c);
  const pose=cellPose(scene,c,p)!;
  // [100] turns into +Y in the sample, then -Z after mounting and +30° about X.
  expect(pose.matrix[0]).toBeCloseTo(0,10);
  expect(pose.matrix[4]).toBeCloseTo(.5,10);
  expect(pose.matrix[8]).toBeCloseTo(-Math.sqrt(3)/2,10);
  scene.set_joint_value('theta.angle',90);
  expect(cellPose(scene,c,p)!.matrix[0]).toBeCloseTo(-1,10);
  expect(pose.matrix[0]).toBeCloseTo(0,10);
  expect(cellPose(scene,c,{...p,reflection_model:'primitive'})).toBeUndefined();
  expect(cellPose(scene,c,undefined)).toBeUndefined();
});
