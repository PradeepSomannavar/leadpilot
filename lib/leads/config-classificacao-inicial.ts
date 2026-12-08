
export interface PercentageBand {
  min: number;
  max: number;
}

export interface InitialClassificationConfig {

  maxScoreConhecido: number;

  bandas: { A: PercentageBand; B: PercentageBand; C: PercentageBand };
}

export const INITIAL_CLASSIFICATION_CONFIG: InitialClassificationConfig = {
  maxScoreConhecido: 100,
  bandas: {
    A: { min: 70, max: 100 },
    B: { min: 40, max: 69 },
    C: { min: 1, max: 39 },
  },
};
