
import { fail } from "@/lib/api/wrappers";
import type { InterventionFailure } from "./intervencao";

export function failureResponse(
  failure: InterventionFailure,
  requestId: string,
  t: (text: string) => string,
) {
  switch (failure.codigo) {
    case "nao_encontrado":
      return fail("not_found", t(failure.mensagem), 404, { requestId });
    case "estado_incompativel":
    case "motor_ocupado":


      return fail("state_conflict", t(failure.mensagem), 409, {
        requestId,
        details: { motivo: failure.codigo },
      });
    case "caminho_invalido":
      return fail("invalid_request", t(failure.mensagem), 400, { requestId, details: failure.detalhes });
    case "sem_caminho":
    case "escolha_necessaria":
      return fail("unprocessable_entity", t(failure.mensagem), 422, {
        requestId,
        details: { motivo: failure.codigo, ...(failure.detalhes as Record<string, unknown> | undefined) },
      });
    case "adiamento_invalido":
      return fail("validation_failed", t(failure.mensagem), 422, { requestId, details: failure.detalhes });
    case "erro_interno":

      return fail("internal_error", failure.mensagem, 500, { requestId });
  }
}
