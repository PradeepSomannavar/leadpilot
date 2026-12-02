
import type { EnrollmentRow, NodeResult } from "./node-handlers";

export interface AvisoRecuperacaoEsgotada {
  organization_id: string;
  appointment_id: string;

  appointment_revision: number | null;

  ref_enrollment_id: string;
}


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
