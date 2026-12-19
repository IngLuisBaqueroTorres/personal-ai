export const defaultElectronDensity = 20;
export const baselineElectronCount = 520;

export function getElectronCount(density: number) {
  return baselineElectronCount + Math.round((density / 100) * baselineElectronCount);
}
