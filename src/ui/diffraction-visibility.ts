/** Display-only heuristic on the black preview background, not a detection gate. */
export const HKL_LABEL_MIN_GRAY=16;
export function displayGray(signal:number,upper:number,threshold=0,lower=0):number {
  return signal<threshold||signal<=lower?0:signal>=upper?255:Math.round(255*((signal-lower)/(upper-lower)));
}
export function labelVisible(peak:number,upper:number,threshold=0,lower=0):boolean {
  return displayGray(peak,upper,threshold,lower)>=HKL_LABEL_MIN_GRAY;
}
