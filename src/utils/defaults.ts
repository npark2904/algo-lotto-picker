import type { AlgorithmParams } from '../types/lotto';

/** Single source of the default algorithm parameters (App state and slip custom params). */
export const DEFAULT_PARAMS: AlgorithmParams = {
  tolerancePct: 2.5,
  convergenceWindowOverride: null,
  emaHalfLife: 10,
  markovBlend: 0.7,
};
