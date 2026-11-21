/**
 * Adapter fino que pluga `aplicaAvisoDeCaso` (`./aviso-ao-suporte.ts`) no
 * dispatcher genérico do `event_log` — mesmo padrão de …
 */
import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { audit } from "@/lib/audit";
import { criarPacingDoCanal } from "@/lib/agent-engine/pacing/ledger-supabase";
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
      const desfecho = await aplicaAvisoDeCaso(
        {
          db: createSupabaseAvisoDb(admin),
          // O transporte é resolvido em `lib/channels/` — este arquivo nunca
          // conhece provedor.
          transporte: await criarTransporteDoAviso(admin),
          pacing: await criarPacingDoCanal(admin),
          clock: () => new Date(),
          urlPublica: env.NEXT_PUBLIC_APP_URL,
          origemDoDreno,
          audita: (entrada) => {
            // Fire-and-forget, como todo audit do produto: a trilha nunca pode
            // segurar o efeito que ela registra.
            void audit({
              action: entrada.action,
              organizationId: entrada.organizationId,
              resourceType: "agent_case",
              resourceId: entrada.caseId,
              bypassedRls: true,
              metadata: entrada.metadata,
            });
          },
        },
        row,
      );
      return {
        consumer_key: AVISO_DE_CASO_HANDLER_KEY,
        status: desfecho.status,
        ...(desfecho.retry_at ? { retry_at: desfecho.retry_at } : {}),
        detail: desfecho.detail,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { consumer_key: AVISO_DE_CASO_HANDLER_KEY, status: "error", detail };
    }
  },
};

/**
 * O transporte, montado a partir do canal — sem nome de provedor fora de
 * `lib/channels/`.
 */
export async function criarTransporteDoAviso(
  admin: ReturnType<typeof createAdminClient>,
): Promise<TransporteDoAviso> {
  const { getAdapter, resolveSessionRef, CHANNEL_SESSION_REF_COLUMNS } = await import(
    "@/lib/channels"
  );

  /** Uma leitura por canal, memoizada pelo id. */
  const refs = new Map<string, { provider: string; sessionRef: string } | null>();
  async function refDoCanal(organizationId: string, canalId: string) {
    const chave = `${organizationId}:${canalId}`;
    if (refs.has(chave)) return refs.get(chave) ?? null;
    // ⚠️ `organization_id` filtrado À MÃO: o client é o de service role, que
    // BYPASSA a RLS. A organização vem da linha do `event_log`, não de um corpo.
    const { data } = await admin
      .from("channel_sessions")
      .select(CHANNEL_SESSION_REF_COLUMNS)
      .eq("organization_id", organizationId)
      .eq("id", canalId)
      .maybeSingle();
    const linha = data as Parameters<typeof resolveSessionRef>[0] | null;
    const resolvido = linha
      ? { provider: linha.provider, sessionRef: resolveSessionRef(linha) }
      : null;
    refs.set(chave, resolvido);
    return resolvido;
  }

  return {
    async configurado(organizationId, canal) {
      const ref = await refDoCanal(organizationId, canal.id);
      if (!ref) return false;
      return getAdapter(ref.provider as never).isConfigured();
    },

    async resolveDestino(organizationId, canal, telefone) {
      const ref = await refDoCanal(organizationId, canal.id);
      if (!ref) return null;
      // O CHECK do banco já garantiu E.164 com `+` — ou o `chatId` de um grupo
      // (`…@g.us`, aviso de agendamento).
      const ehGrupo = telefone.endsWith("@g.us");
      return getAdapter(ref.provider as never).resolveRecipient({
        isGroup: ehGrupo,
        groupChatId: ehGrupo ? telefone : null,
        phoneNumber: telefone,
        waIdentity: null,
        waLid: null,
      });
    },

    async envia(organizationId, canal, to, body, opcoes) {
      const ref = await refDoCanal(organizationId, canal.id);
      if (!ref) throw new Error("canal_sem_referencia_de_transporte");
      // TRANSPORTE DIRETO, fora do `sendMessageHandler`: o aviso NÃO nasce como
      // linha em `messages`.
      const modelo = opcoes?.modelo;
      if (modelo) {
        const [{ enviarModeloDireto }, { umaLinhaParaOModelo }] = await Promise.all([
          import("@/lib/channels/modelo-direto"),
          import("@/lib/escalacao/modelo-do-aviso"),
        ]);
        return enviarModeloDireto(admin, {
          organizationId,
          channelSessionId: canal.id,
          provider: ref.provider,
          sessionRef: ref.sessionRef,
          to,
          name: modelo.name,
          language: modelo.language,
          values: { [modelo.chave]: umaLinhaParaOModelo(body) },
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
