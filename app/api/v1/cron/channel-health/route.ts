/** channel-health — o vigia que PERGUNTA se a conexão está de pé. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  canalConhecidoSemMensagem,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import {
  defeitoDoNumero,
  julgarQueda,
  motivoParaGravar,
  sincronizarSaudeDaConexao,
} from "@/lib/channels/health";
import { normalizarIdioma, type Idioma } from "@/lib/i18n/idiomas";
import { ehNomeDeSessaoE2E } from "@/lib/channels/sessoes-e2e";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";

export const dynamic = "force-dynamic";

/** Teto por rodada. Cada sessão é uma chamada de rede ao transporte. */
const LIMITE = 50;

type LinhaDeSessao = ChannelSessionRef & {
  id: string;
  organization_id: string;
  status: string | null;
  /** O porquê de um número de pé com defeito (`motivoParaGravar`); a tela de Conexões o mostra. */
  status_reason: string | null;
  display_name: string | null;
  phone_number: string | null;
  archived_at: string | null;
  /** Observações ruins SEGUIDAS — é onde o anti-pisco guarda a contagem. */
  consecutive_health_fails: number | null;
};

/** Falhou a leitura, o aviso sai em português — nunca deixa de sair. */
async function idiomaDaOrganizacao(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
): Promise<Idioma> {
  const { data } = await admin.from("organizations").select("locale").eq("id", organizationId).maybeSingle();
  return normalizarIdioma((data as { locale?: string | null } | null)?.locale);
}

/** O QUE RODA DEPOIS DO PORTÃO DO PISO OCIOSO (#3773), na ordem do arquivo. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "const admin",
  "const {data, error}",
  "if (error)",
  "const sessoes",
  "let verificadas",
  "const desfechos",
  "let ignoradas",
  "for (s of sessoes)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  // O PISO OCIOSO (#3731): Sem sessão de canal ativa não há saúde de canal a vigiar.
  if (await recursoOcioso("canal_vigiado")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  const admin = createAdminClient();

  // Arquivada não é vigiada: ela foi desligada de propósito, e avisar que uma
  // conexão aposentada está parada é exatamente o ruído que faz o operador …
  const { data, error } = await admin
    .from("channel_sessions")
    .select(
      `id, organization_id, status, status_reason, display_name, phone_number, archived_at, consecutive_health_fails, ${CHANNEL_SESSION_REF_COLUMNS}`,
    )
    .is("archived_at", null)
    .limit(LIMITE);

  if (error) {
    logger.error("[channel-health] query falhou", { detail: error.message, requestId });
    return fail("internal_error", error.message, 500, { requestId });
  }

  const sessoes = (data ?? []) as LinhaDeSessao[];
  let verificadas = 0;
  const desfechos: Record<string, number> = {};
  let ignoradas = 0;

  for (const s of sessoes) {
    // Canal CONHECIDO que não transporta mensagem não tem saúde de mensagem a
    // vigiar — e a linha de chamada de voz (spec 18) é uma dessas.
    if (canalConhecidoSemMensagem(s.provider)) {
      ignoradas++;
      continue;
    }

    try {
      // Sessão de teste não é conexão de ninguém (#1032): os seeds do e2e
      // gravam em `channel_sessions` e nada apaga a linha, então ela continua …
      const sessionRef = resolveSessionRef(s);
      if (ehNomeDeSessaoE2E(sessionRef)) {
        ignoradas++;
        continue;
      }

      // Pergunta ao CANAL, não ao provider: quem tem sessão para consultar
      // implementa `checkHealth`;
      const adapter = getAdapter((s.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider);
      if (!adapter.checkHealth || !sessionRef) continue;

      const saude = await adapter.checkHealth({
        organizationId: s.organization_id,
        sessionRef,
      });
      verificadas++;

      // Medido: a conexão oficial piscou por 5 minutos e as duas mensagens
      // mandadas nesse intervalo ficaram em `queued` para sempre.
      const contadorAnterior = s.consecutive_health_fails ?? 0;
      const julgamento = julgarQueda(saude, contadorAnterior);
      if (julgamento.contador !== contadorAnterior) {
        await admin
          .from("channel_sessions")
          .update({ consecutive_health_fails: julgamento.contador })
          .eq("id", s.id)
          .eq("organization_id", s.organization_id);
      }

      // Enquanto não confirma, o mundo segue como estava: nem status novo no
      // banco, nem aviso. É o pisco sendo absorvido.
      if (julgamento.contador > 0 && !julgamento.confirmada) {
        desfechos.aguardando_confirmacao = (desfechos.aguardando_confirmacao ?? 0) + 1;
        continue;
      }

      // O status novo vale para o banco, mas SÓ quando deu para perguntar:
      let statusFinal = s.status;
      if (saude.reachable && saude.status && saude.status !== s.status) {
        statusFinal = saude.status;
        const agora = new Date().toISOString();
        await admin
          .from("channel_sessions")
          .update({ status: saude.status, last_status_change_at: agora })
          .eq("id", s.id)
          .eq("organization_id", s.organization_id);
      }

      // O número de pé com defeito (não recebe, envio restrito) não muda de
      // status — barrar o envio seria pior —, então o defeito vai para o …
      const motivo = motivoParaGravar(saude, s.status_reason);
      if (motivo !== undefined) {
        await admin
          .from("channel_sessions")
          .update({ status_reason: motivo })
          .eq("id", s.id)
          .eq("organization_id", s.organization_id);
      }

      const apelido = s.display_name ?? s.phone_number ?? "no name";
      const desfecho = await sincronizarSaudeDaConexao(
        admin,
        { id: s.id, organization_id: s.organization_id, status: statusFinal, status_reason: s.status_reason },
        saude,
        apelido,
        "varredura",
        // O aviso do número de pé com defeito sai no idioma da organização.
        defeitoDoNumero(saude.detail) ? await idiomaDaOrganizacao(admin, s.organization_id) : "en",
      );
      desfechos[desfecho] = (desfechos[desfecho] ?? 0) + 1;
    } catch (err) {
      // Uma sessão problemática não derruba o lote — as outras ainda precisam
      // ser vigiadas, e é justamente numa rodada assim que alguma pode ter caído.
      logger.warn("[channel-health] falhou numa sessão", {
        sessionId: s.id,
        detail: err instanceof Error ? err.message : "erro",
        requestId,
      });
    }
  }

  return ok({ sessoes: sessoes.length, verificadas, ignoradas, ...desfechos }, { requestId });
}

export const GET = handle;
export const POST = handle;
