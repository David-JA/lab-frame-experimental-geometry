import { clone, type DiffractionSettings } from '../core/types';

type SampleShape = DiffractionSettings['sample_shape'];
export type SamplePreset = 'small' | 'large';

const presets: Record<SamplePreset, SampleShape> = {
  small: {kind:'cylinder',size_mm:[1.92,1.92,3]},
  large: {kind:'cylinder',size_mm:[15,15,35]},
};

export const samplePresets: SamplePreset[] = ['small','large'];
export const samplePresetShape = (preset:SamplePreset) => clone(presets[preset]);

export function samplePreset(shape:SampleShape):SamplePreset|undefined {
  return samplePresets.find(preset=>shape.kind===presets[preset].kind
    && shape.size_mm.every((size,i)=>size===presets[preset].size_mm[i]));
}

export function sampleShapeText(shape:SampleShape):string {
  const [x,y,z]=shape.size_mm;
  return shape.kind==='cylinder'?`圆柱 Ø${x} × ${z} mm`:`长方体 ${x} × ${y} × ${z} mm`;
}
