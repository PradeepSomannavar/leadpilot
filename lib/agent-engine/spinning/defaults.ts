/**
 * Defaults CONSERVADORES do gate de spinning (F2-12) — a FONTE ÚNICA dos números
 * do anti-template-idêntico (blueprint 5.2:
 */
export interface SpinningKnobs {
  /** Janela deslizante: quantas das últimas outbound do NÚMERO (across leads) entram na comparação. */
  windowSize: number;
  /** [0,1]: similaridade Jaccard (tokens/palavras, split por espaço) >= isto conta como quase-idêntica. 1 = só idêntica exata. */
  similarityThreshold: number;
  /** Veta a candidata quando ela casa (idêntica/quase) com >= este número de copies na janela. */
  repetitionThreshold: number;
  /** Copy normalizada com comprimento <= isto é utilitária ('ok', 'combinado') e ISENTA do gate. */
  allowlistMaxLength: number;
  /** Regexes (i): copy que casa QUALQUER uma é isenta (ex.: link de pagamento, repetido é legítimo). */
  allowlistPatterns: string[];
}

export const SPINNING_DEFAULTS: SpinningKnobs = {
  // Janela e limiares conservadores: pega blast de template cedo sem sufocar
  // variação genuína. O operador afrouxa/aperta por número em channel_knobs.
  windowSize: 20,
  similarityThreshold: 0.8,
  repetitionThreshold: 2, // 2 copies iguais na janela → a 3ª é vetada (acceptance 1)
  allowlistMaxLength: 15, // 'ok', 'perfeito', 'combinado', 'muito obrigado'
  // Links de pagamento/checkout/agenda são repetidos legitimamente (o mesmo link …
  allowlistPatterns: ['https?://\\S*(pay|pag|checkout|pix|boleto|cobranc)'],
};
