/** A fronteira entre o BANCO e o motor de horários livres. */
import { availabilityScheduleSchema } from "@/lib/schemas/routing";

import type { JornadaDaAgenda } from "./horarios-livres";

/** A recusa que o CLIENTE FINAL recebe quando a agenda está mal configurada. */
export const RECUSA_PARA_O_CLIENTE =
  "The service hours aren't available yet. Don't offer times and don't say it's fully booked — let them know someone from the team will confirm the time.";

export type LeituraDaJornada =
  | {
      ok: true;
      jornada: JornadaDaAgenda;
      /**
       * ⚠️ O FUSO FOI SUPOSTO, NÃO ESCOLHIDO — e depois do parse isso é
       * INDISTINGUÍVEL.
       */
      fusoSuposto: boolean;
      /** ⚠️ "NÃO PUBLIQUEI" E "NÃO TENHO VAGA" SÃO ESTADOS DIFERENTES. */
      publicouHorarios: boolean;
    }
  | {
      ok: false;
      /**
       * Para o OPERADOR: a tela do dono da agenda e a Central. Nomeia o campo
       * (`fuso horário inválido (em \`timezone\`)`), porque quem vai corrigir …
       */
      motivoParaOperador: string;
      /** ⚠️ PARA O CLIENTE FINAL — e existe como campo separado de propósito. */
      motivoParaCliente: string;
    };

/** Lê o `schedule` como ele vem do banco. */
export function lerJornadaDoBanco(scheduleDoBanco: unknown): LeituraDaJornada {
  // A LINHA QUE NÃO EXISTE (nenhuma disponibilidade cadastrada para este
  // responsável) é um estado diferente de "cadastrou errado":
  if (scheduleDoBanco === null || scheduleDoBanco === undefined) {
    return {
      ok: false,
      motivoParaOperador: "hasn't been set up yet. Set it up in Team → Service.",
      motivoParaCliente: RECUSA_PARA_O_CLIENTE,
    };
  }

  // ANTES do parse, e só aqui: depois dele o default já preencheu o fuso e a
  // suposição some sem rastro.
  const cru = scheduleDoBanco as { timezone?: unknown };
  const fusoSuposto = typeof cru.timezone !== "string" || cru.timezone.trim() === "";

  const lido = availabilityScheduleSchema.safeParse(scheduleDoBanco);

  if (!lido.success) {
    const primeiro = lido.error.issues[0];
    const onde = primeiro?.path?.length ? ` (em \`${primeiro.path.join(".")}\`)` : "";
    return {
      ok: false,
      motivoParaOperador: `is misconfigured: ${primeiro?.message ?? "formato inesperado"}${onde}`,
      motivoParaCliente: RECUSA_PARA_O_CLIENTE,
    };
  }

  return {
    ok: true,
    jornada: { timezone: lido.data.timezone, windows: lido.data.windows },
    publicouHorarios: lido.data.windows.length > 0,
    fusoSuposto,
  };
}
