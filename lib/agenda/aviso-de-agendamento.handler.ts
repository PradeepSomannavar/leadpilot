import { audit } from "@/lib/audit";
import { criarPacingDoCanal } from "@/lib/agent-engine/pacing/ledger-supabase";
import { createSupabaseAvisoDb } from "@/lib/escalacao/aviso-ao-suporte";
import { criarTransporteDoAviso } from "@/lib/escalacao/aviso-ao-suporte.handler";
import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { origemDoDreno } from "@/lib/event-log/origem-do-dreno";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  type AvisoDeAgendamentoDeps,
  aplicaAvisoDeAgendamento,
  createSupabaseAvisoDeAgendamentoDb,
} from "./aviso-de-agendamento";
import { ENTIDADE_DO_AGENDAMENTO } from "./tipos";
import { EVENTOS_DO_AVISO_DE_AGENDAMENTO } from "./vocabulario-do-aviso-de-agendamento";

export const AVISO_DE_AGENDAMENTO_HANDLER_KEY = "agenda-aviso-no-whatsapp.v1";

export async function criarDepsDoAvisoDeAgendamento(): Promise<Omit<AvisoDeAgendamentoDeps, "origemDoDreno">> {
  const admin = createAdminClient();
  return {
    db: createSupabaseAvisoDeAgendamentoDb(admin, createSupabaseAvisoDb(admin)),
    transporte: await criarTransporteDoAviso(admin),
    pacing: await criarPacingDoCanal(admin),
    clock: () => new Date(),
    audita: (entry) => {
      void audit({
        action: entry.action,
        organizationId: entry.organizationId,
        resourceType: ENTIDADE_DO_AGENDAMENTO,
        resourceId: entry.resourceId,
        bypassedRls: true,
        metadata: entry.metadata,
      });
    },
  };
}

export const avisoDeAgendamentoNoWhatsAppHandler: EventHandler = {
  key: AVISO_DE_AGENDAMENTO_HANDLER_KEY,
  naOrgParada: "pula",
  events: [...EVENTOS_DO_AVISO_DE_AGENDAMENTO],
  async handle(row): Promise<HandlerResult> {
    try {
      const outcome = await aplicaAvisoDeAgendamento(
        { ...(await criarDepsDoAvisoDeAgendamento()), origemDoDreno },
        row,
      );
      return {
        consumer_key: AVISO_DE_AGENDAMENTO_HANDLER_KEY,
        status: outcome.status,
        ...(outcome.retry_at ? { retry_at: outcome.retry_at } : {}),
        detail: outcome.detail,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { consumer_key: AVISO_DE_AGENDAMENTO_HANDLER_KEY, status: "error", detail };
    }
  },
};
