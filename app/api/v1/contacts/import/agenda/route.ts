/** POST /api/v1/contacts/import/agenda — o "Sincronizar agenda do celular" (#2736). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import { criarDepsDeAgenda, sincronizarAgendaDoCelular } from "@/lib/contacts/agenda-do-celular";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  classificarFalhaDaAgenda,
  type MotivoDaFalhaDaAgenda,
} from "@/lib/channels/agenda-do-aparelho-falha";

export const dynamic = "force-dynamic";

const corpoSchema = z.object({
  channel_session_id: z.string().uuid(),
  /**
   * O `proximo_offset` do clique anterior. Ausente = primeiro clique (zero).
   * Teto alto de propósito:
   */
  offset: z.number().int().min(0).max(100_000_000).default(0),
});

/** O QUE CADA MOTIVO DE FALHA DIZ AO OPERADOR (#4102). */
const RESPOSTA_POR_MOTIVO: Record<MotivoDaFalhaDaAgenda, { status: number; code: string; mensagem: string }> = {
  acervo_desligado: {
    status: 409,
    code: "channel_acervo_desligado",
    mensagem:
      "The phone's contacts can't be read: turn on the 'Keep history from before linking' option in Connections and connect the number again. Without this option the device doesn't deliver the contacts.",
  },
  sessao_recusada: {
    status: 502,
    code: "channel_session_rejected",
    mensagem: "WhatsApp rejected this number's session. Reconnect it in Connections and try again.",
  },
  // A frase do timeout é a MESMA de antes de propósito: aqui ela está certa.
  sem_resposta: {
    status: 504,
    code: "channel_timeout",
    mensagem: "This number's WhatsApp didn't respond. Check that it's connected and try again.",
  },
  servidor: {
    status: 502,
    code: "channel_unavailable",
    mensagem: "This number's WhatsApp service failed. Try again in a moment.",
  },
  indisponivel: {
    status: 502,
    code: "channel_unavailable",
    mensagem: "We couldn't read the phone's contacts right now. Try again in a moment.",
  },
};

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  // Escrita agent+ — a mesma régua de `POST /api/v1/contacts/import`: sincronizar
  // a agenda cria contato em bloco tanto quanto a planilha.
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;

  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) {
    return fail("validation_failed", "Enter the connected number (channel_session_id).", 422, { requestId });
  }

  const admin = createAdminClient();
  const { data: sessao, error } = await admin
    .from("channel_sessions")
    .select(`${CHANNEL_SESSION_REF_COLUMNS}, status`)
    .eq("id", corpo.data.channel_session_id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  // A ausência (outro tenant, id que não existe) e o erro de banco têm o MESMO
  // desfecho visível aqui — não vazar que o id existe em outra organização.
  if (error) {
    logger.warn("sync-agenda: não consegui ler o número", { requestId, detail: error.message });
    return fail("internal_error", "Couldn't read the connected number.", 500, { requestId });
  }
  const canal = sessao as (ChannelSessionRef & { status: string | null }) | null;
  if (!canal) {
    return fail("session_not_found", "Number not found in this organization.", 404, { requestId });
  }

  // Só quem implementa `listPhonebook` tem uma agenda do aparelho para ler —
  // e o adapter LANÇA para provider que esta imagem ainda não conhece (falhar …
  const adapter = (() => {
    try {
      return getAdapter((canal.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider);
    } catch {
      return null;
    }
  })();
  const listar = adapter?.listPhonebook ?? null;
  if (!listar) {
    return fail(
      "channel_without_phonebook",
      "The phone's address book only exists for numbers paired with the WhatsApp app.",
      409,
      { requestId },
    );
  }
  if (canal.status !== "WORKING") {
    return fail(
      "channel_not_working",
      "This number isn't connected. Reconnect it in Connections and try again.",
      409,
      { requestId },
    );
  }

  const sessionRef = resolveSessionRef(canal);
  try {
    const resumo = await sincronizarAgendaDoCelular(
      criarDepsDeAgenda(admin, (session, pagina) =>
        listar({
          organizationId: authz.org.orgId,
          sessionRef: session,
          limit: pagina.limit,
          offset: pagina.offset,
        }),
      ),
      {
        organizationId: authz.org.orgId,
        session: sessionRef,
        actorUserId: authz.user.id,
        requestId,
        // O cursor do clique anterior: a rota só repassa, quem lê é o serviço.
        offset: corpo.data.offset,
      },
    );
    return ok(resumo, { requestId });
  } catch (err) {
    // A leitura pode falhar por motivos que NÃO são a mesma coisa:
    const falha = classificarFalhaDaAgenda(err);
    // A causa técnica — o status que o transporte devolveu (`contacts_all_400`)
    // — fica AQUI, para diagnóstico:
    logger.warn("sync-agenda: a leitura da agenda falhou", {
      requestId,
      motivo: falha.motivo,
      causa: falha.causa.slice(0, 160),
    });
    const resposta = RESPOSTA_POR_MOTIVO[falha.motivo];
    return fail(resposta.code, resposta.mensagem, resposta.status, { requestId });
  }
}
