/** O laço de retorno do no-show quando a recuperação NÃO deu certo. */
import type { EnrollmentRow, NodeResult } from "./node-handlers";

export interface AvisoRecuperacaoEsgotada {
  organization_id: string;
  appointment_id: string;
  /**
   * A revisão do compromisso no momento da matrícula — o índice único da 0224
   * é por (compromisso, revisão, tipo), então remarcar gera uma falta nova e …
   */
  appointment_revision: number | null;
  /** Só para o log/correlação — o `ref_id` do item é o compromisso, não isto. */
  ref_enrollment_id: string;
}

/**
 * Deve abrir aviso? Só quando TODAS valem:
 * - o passo não é replay (senão um reprocesso abre o aviso de novo — o 23505 do …
 */
export function avisoDeRecuperacaoEsgotada(
  enrollment: EnrollmentRow,
  result: NodeResult,
  isReplay: boolean,
): AvisoRecuperacaoEsgotada | null {
  if (isReplay) return null;
  if (result.kind !== "complete" || result.outcome !== "exhausted") return null;
  if (!enrollment.appointment_id) return null;
  return {
    organization_id: enrollment.organization_id,
    appointment_id: enrollment.appointment_id,
    appointment_revision: enrollment.appointment_revision ?? null,
    ref_enrollment_id: enrollment.id,
  };
}
