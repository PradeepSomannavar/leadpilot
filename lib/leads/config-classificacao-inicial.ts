/**
 * Config numérica da classificação inicial A/B/C/D — confirmada por Matheus
 * em 2026-08-25, depois de uma rodada de revisão que MUDOU a regra de D (ver …
 */
export interface BandaDePercentual {
  min: number;
  max: number;
}

export interface ConfigClassificacaoInicial {
  /** Teto do `respondent.score` do Respondi para este form_id. */
  maxScoreConhecido: number;
  /** Cortes de percentual (0-100) para as classes A/B/C. D não é banda de score — ver classificacao-inicial.ts. */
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
