import {it,expect} from 'vitest';
import {edit} from '../src/cli/scene';
import {APRIL_PONI} from '../src/diffraction/presets';

it('nominal assembly is invariant to the calibrated beamline geometry',()=>{
  const build=()=>edit(undefined,{preset:'lab',panel:{reference_mm:[0,1380,50],distance_mm:1200,
    beam_center_uv:[52.5,37.5],pixels:[100,80],pixel_size_mm:[.1,.2]}}).c;
  const before=build(),original={...APRIL_PONI};
  try{
    Object.assign(APRIL_PONI,{distance:100,p1:30,p2:5,r1:.5,r2:.1});
    expect(build()).toEqual(before);
  }finally{Object.assign(APRIL_PONI,original);}
});
