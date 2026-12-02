
export interface SpinningKnobs {

  windowSize: number;

  similarityThreshold: number;

  repetitionThreshold: number;

  allowlistMaxLength: number;

  allowlistPatterns: string[];
}

export const SPINNING_DEFAULTS: SpinningKnobs = {


  windowSize: 20,
  similarityThreshold: 0.8,
  repetitionThreshold: 2,
  allowlistMaxLength: 15,

  allowlistPatterns: ['https?://\\S*(pay|pag|checkout|pix|boleto|cobranc)'],
};
