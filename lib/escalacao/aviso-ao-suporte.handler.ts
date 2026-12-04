
import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { audit } from "@/lib/audit";
import { createChannelPacing } from "@/lib/agent-engine/pacing/ledger-supabase";
import { env } from "@/lib/env";
import { origemDoDreno } from "@/lib/event-log/origem-do-dreno";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  EVENTO_CASO_ABERTO,
  EVENTO_CASO_ATUALIZADO,
  EVENTO_CASO_FECHADO,
  type TransporteDoAviso,
  aplicaAvisoDeCaso,
  createSupabaseAvisoDb,
} from "@/lib/escalacao/aviso-ao-suporte";

export const AVISO_DE_CASO_HANDLER_KEY = "escalacao-aviso-ao-suporte.v1";

export const avisoDeCasoAoSuporteHandler: EventHandler = {
  key: AVISO_DE_CASO_HANDLER_KEY,
  naOrgParada: "pula",
  events: [EVENTO_CASO_ABERTO, EVENTO_CASO_ATUALIZADO, EVENTO_CASO_FECHADO],
  async handle(row): Promise<HandlerResult> {
    try {
      const admin = createAdminClient();
      const outcome = await aplicaAvisoDeCaso(
        {
          db: createSupabaseAvisoDb(admin),


          transporte: await criarTransporteDoAviso(admin),
          pacing: await createChannelPacing(admin),
          clock: () => new Date(),
          urlPublica: env.NEXT_PUBLIC_APP_URL,
          origemDoDreno,
          audita: (input) => {


            void audit({
              action: input.action,
              organizationId: input.organizationId,
              resourceType: "agent_case",
              resourceId: input.caseId,
              bypassedRls: true,
              metadata: input.metadata,
            });
          },
        },
        row,
      );
      return {
        consumer_key: AVISO_DE_CASO_HANDLER_KEY,
        status: outcome.status,
        ...(outcome.retry_at ? { retry_at: outcome.retry_at } : {}),
        detail: outcome.detail,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { consumer_key: AVISO_DE_CASO_HANDLER_KEY, status: "error", detail };
    }
  },
};


export async function criarTransporteDoAviso(
  admin: ReturnType<typeof createAdminClient>,
): Promise<TransporteDoAviso> {
  const { getAdapter, resolveSessionRef, CHANNEL_SESSION_REF_COLUMNS } = await import(
    "@/lib/channels"
  );


  const refs = new Map<string, { provider: string; sessionRef: string } | null>();
  async function refOfChannel(organizationId: string, channelId: string) {
    const keyLocal = `${organizationId}:${channelId}`;
    if (refs.has(keyLocal)) return refs.get(keyLocal) ?? null;
    // ⚠️ `organization_id` filtrado À MÃO: o client é o de service role, que
    // BYPASSA a RLS. A organização vem da linha do `event_log`, não de um corpo.
    const { data } = await admin
      .from("channel_sessions")
      .select(CHANNEL_SESSION_REF_COLUMNS)
      .eq("organization_id", organizationId)
      .eq("id", channelId)
      .maybeSingle();
    const rowLocal = data as Parameters<typeof resolveSessionRef>[0] | null;
    const resolved = rowLocal
      ? { provider: rowLocal.provider, sessionRef: resolveSessionRef(rowLocal) }
      : null;
    refs.set(keyLocal, resolved);
    return resolved;
  }

  return {
    async configurado(organizationId, channel) {
      const ref = await refOfChannel(organizationId, channel.id);
      if (!ref) return false;
      return getAdapter(ref.provider as never).isConfigured();
    },

    async resolveDestino(organizationId, channelLocal, phone) {
      const ref = await refOfChannel(organizationId, channelLocal.id);
      if (!ref) return null;


      const isGroupLocal = phone.endsWith("@g.us");
      return getAdapter(ref.provider as never).resolveRecipient({
        isGroup: isGroupLocal,
        groupChatId: isGroupLocal ? phone : null,
        phoneNumber: phone,
        waIdentity: null,
        waLid: null,
      });
    },

    async envia(organizationId, channelLocal2, to, body, options) {
      const ref = await refOfChannel(organizationId, channelLocal2.id);
      if (!ref) throw new Error("canal_sem_referencia_de_transporte");


      const model = options?.modelo;
      if (model) {
        const [{ sendTemplateDirectly: sendModelDirect }, { umaLinhaParaOModelo: oneRowForOModel }] = await Promise.all([
          import("@/lib/channels/modelo-direto"),
          import("@/lib/escalacao/modelo-do-aviso"),
        ]);
        return sendModelDirect(admin, {
          organizationId,
          channelSessionId: channelLocal2.id,
          provider: ref.provider,
          sessionRef: ref.sessionRef,
          to,
          name: model.name,
          language: model.language,
          values: { [model.chave]: oneRowForOModel(body) },
        });
      }
      return getAdapter(ref.provider as never).send({
        organizationId,
        sessionRef: ref.sessionRef,
        to,
        kind: "text",
        body,
      });
    },
  };
}
