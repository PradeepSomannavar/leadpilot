
export interface HealthKnobs {

  windowMs: number;
  /** block rate (fração de outbound vetado por is_blocked) >= isto → hold. */
  blockRateThreshold: number;

  blockRateMinSends: number;

  responseRateFloor: number;

  responseRateMinSends: number;

  cooldownMs: number;
}

export const HEALTH_DEFAULTS: HealthKnobs = {


  windowMs: 21_600_000,


  blockRateThreshold: 0.1,
  blockRateMinSends: 10,


  responseRateFloor: 0,
  responseRateMinSends: 20,


  cooldownMs: 3_600_000,
};
