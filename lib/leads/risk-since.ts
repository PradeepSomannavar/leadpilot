import { type RiskBucket, type StageWindow } from "@/lib/leads/risk-radar";

/**
 * DESDE QUANDO o negócio está NESTE estado — que não é "desde quando está em
 * silêncio", e a diferença decide se a coluna responde a alguma pergunta.
 */
export function sinceDoBucket(
  bucket: RiskBucket,
  lastActivityAt: Date,
  window: StageWindow,
  /**
   * O relógio da passada. OBRIGATÓRIO de propósito: opcional deixaria todo
   * chamador antigo no comportamento defeituoso, em silêncio.
   */
  agora: Date,
): Date {
  const h = (horas: number): Date =>
    new Date(lastActivityAt.getTime() + horas * 3_600_000);
  // ⛔ NUNCA NO FUTURO — e isto não escolhe um significado novo, escreve o que
  // já é verdade.
  const teto = (d: Date): Date => (d.getTime() > agora.getTime() ? agora : d);
  switch (bucket) {
    case "critico":
      return teto(h(window.criticalHours));
    case "em_risco":
    // `em_voo` é "esfriou, mas a IA prometeu voltar": ele CRUZOU o limiar de
    // frio como qualquer outro, e o que muda é haver follow-up agendado — não …
    case "em_voo":
      return teto(h(window.coldHours));
    case "em_dia":
      // Ainda não cruzou nada. O estado começou na última interação.
      return teto(lastActivityAt);
  }
}
