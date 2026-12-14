import {expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {integrateReflection} from '../src/diffraction/forward';
import {strips} from '../src/cli/pixels';

const fixture=(name:string)=>JSON.parse(readFileSync('docs/validation/issue3-forward/'+name+'.json','utf8'));
it('raw strips match the independent board and asymmetric edge pixel integrals for both densities',()=>{
  const ref=fixture('independent-reference').cases.A2;
  let n=0;
  for(const {cases,density} of fixture('validation').A2){
    for(const {image,panel,source,k,target} of cases){
      const expected=ref[n++];
      expect(expected.target).toEqual(target);
      const im=integrateReflection(panel,source,image.g_lab,k,density,image.W);
      expect(im.status).toBe('resolved');
      const [width,height]=panel.pixels;
      const raw=Buffer.concat(Array.from(strips({width,height,u0:0,v0:0},[im.tile]),b=>Buffer.from(b)));
      let sum=0;
      for(let i=0;i<raw.length;i+=8)sum+=raw.readDoubleLE(i);
      expect(Math.abs(sum-expected.board_reference)).toBeLessThanOrEqual(1e-3*expected.board_reference+1e-6*im.error_scale);
      for(const p of expected.pixels){
        const value=raw.readDoubleLE((p.v*width+p.u)*8);
        expect(Math.abs(value-p.reference)).toBeLessThanOrEqual(1e-3*p.reference+1e-8*im.error_scale);
      }
    }
  }
  expect(n).toBe(20);
});
