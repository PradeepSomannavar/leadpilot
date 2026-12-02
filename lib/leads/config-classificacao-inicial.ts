
export interface BandaDePercentual {
  min: number;
  max: number;
}

export interface ConfigClassificacaoInicial {

  maxScoreConhecido: number;

  bandas: { A: BandaDePercentual; B: BandaDePercentual; C: BandaDePercentual };
}

export const CONFIG_CLASSIFICACAO_INICIAL: ConfigClassificacaoInicial = {
  maxScoreConhecido: 100,
  bandas: {
    A: { min: 70, max: 100 },
    B: { min: 40, max: 69 },
    C: { min: 1, max: 39 },
  },
};
