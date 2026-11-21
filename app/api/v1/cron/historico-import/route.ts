/** historico-import — anda as importações do histórico do WhatsApp (#999). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { fecharAvisosDeClienteRespondido } from "@/lib/channels/historico/avisos-da-queda";
import { MARGEM_PARA_CHAMADA_MS, PRAZO_DA_CHAMADA_MS } from "@/lib/channels/historico/prazo";
import {
  abrirRecuperacoesDasQuedas,
  organizacoesOperantes,
  prepararRecuperacoesAguardando,
} from "@/lib/channels/historico/quedas";
import { rodarUmaRodada, TETO_PADRAO } from "@/lib/channels/historico/rodada";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";
import { logger } from "@/lib/logger";
import { STATUS_OPERANTE, ehOperante, statusDaOrgEmbutida } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Importações por chamada; as mais antigas (por `updated_at`) primeiro. */
const LOTE = 10;
/** Validade da trava: bem acima de uma rodada lenta, para não rodar em dobro. */
const TRAVA_MS = 5 * 60_000;

/** O QUE RODA DEPOIS DO PORTÃO DO PISO OCIOSO (#3773), na ordem do arquivo. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "const agora",
  "const recuperacoes",
  "const passo",
  "expr await passo(...)",
  "expr await passo(...)",
  "let operantes",
  "expr await passo(...)",
  "for (organizationId of operantes)",
  "const prazo",
  "const {data, error}",
  "if (error)",
  "const linhas",
  "let rodadas",
  "let puladas",
  "let falhas",
  "const status",
  "for (l of linhas)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

interface Linha {
  id: string;
  organization_id: string;
  channel_session_id: string;
  cursor: Record<string, unknown> | null;
  updated_at: string;
  organizations?: { status?: string | null } | Array<{ status?: string | null }> | null;
}

function travada(cursor: Record<string, unknown> | null, agora: number): boolean {
  const ate = cursor?.trava_ate;
  return typeof ate === "string" && Date.parse(ate) > agora;
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  // O PISO OCIOSO (#3731): a rodada de todo minuto lia `importacoes_de_historico`
  // só para receber lista vazia em quem nunca importou o histórico.
  if (await recursoOcioso("historico")) return ok({ pulado: "recurso_ocioso" }, { requestId });
  // O sinal do portão cobre também o que os passos de baixo fazem (quedas do número
  // e avisos abertos): sair aqui sem olhar para eles deixaria a recuperação muda.
  const agora = new Date();

  // Antes das rodadas (Spec 32): abre a importação de cada queda do número, confere
  // ao vivo o número de cada espera e fecha os avisos de cliente que já foi …
  const recuperacoes = { criadas: 0, promovidas: 0, canceladas: 0, avisosFechados: 0 };
  const passo = async (nome: string, executa: () => Promise<void>) => {
    try {
      await executa();
    } catch (err) {
      logger.warn(`[historico-import] ${nome} falhou`, {
        detail: err instanceof Error ? err.message : "erro",
        requestId,
      });
    }
  };
  await passo("open recoveries from the drops", async () => {
    recuperacoes.criadas = (await abrirRecuperacoesDasQuedas(admin, agora)).criadas;
  });
  await passo("prepare pending recoveries", async () => {
    const r = await prepararRecuperacoesAguardando(admin, agora);
    recuperacoes.promovidas = r.promovidas;
    recuperacoes.canceladas = r.canceladas;
  });
  let operantes: string[] = [];
  await passo("list operating organizations", async () => {
    operantes = await organizacoesOperantes(admin);
  });
  for (const organizationId of operantes) {
    await passo("fechar avisos de cliente respondido", async () => {
      recuperacoes.avisosFechados += await fecharAvisosDeClienteRespondido(admin, organizationId);
    });
  }

  const prazo = Date.now() + PRAZO_DA_CHAMADA_MS;
  const { data, error } = await admin
    .from("importacoes_de_historico")
    .select("id, organization_id, channel_session_id, cursor, updated_at, organizations:organization_id!inner(status)")
    .eq("status", "rodando")
    .eq("organizations.status", STATUS_OPERANTE)
    .order("updated_at", { ascending: true })
    .limit(LOTE);
  if (error) {
    logger.error("[historico-import] leitura falhou", { detail: error.message, requestId });
    return fail("internal_error", error.message, 500, { requestId });
  }

  const linhas = ((data ?? []) as Linha[]).filter((l) => ehOperante(statusDaOrgEmbutida(l.organizations)));
  let rodadas = 0;
  let puladas = 0;
  let falhas = 0;
  const status: Record<string, number> = {};

  for (const l of linhas) {
    // Sem tempo para uma chamada ao canal, a rodada não avançaria: nem trava.
    if (prazo - Date.now() < MARGEM_PARA_CHAMADA_MS) break;
    if (travada(l.cursor, Date.now())) {
      puladas++;
      continue;
    }
    const agora = new Date();
    const { data: travou, error: erroDaTrava } = await admin
      .from("importacoes_de_historico")
      .update({
        cursor: { ...(l.cursor ?? {}), trava_ate: new Date(agora.getTime() + TRAVA_MS).toISOString() },
        updated_at: agora.toISOString(),
      } as never)
      .eq("id", l.id)
      .eq("organization_id", l.organization_id)
      .eq("status", "rodando")
      .eq("updated_at", l.updated_at)
      .select("id");
    if (erroDaTrava || (travou ?? []).length === 0) {
      puladas++;
      continue;
    }

    rodadas++;
    try {
      const r = await rodarUmaRodada(admin, l.id, TETO_PADRAO, { prazo });
      status[r.status] = (status[r.status] ?? 0) + 1;
      if (r.status === "concluida" || r.status === "erro") {
        void audit({
          action: r.status === "concluida" ? "channel.historico_import_completed" : "channel.historico_import_failed",
          organizationId: l.organization_id,
          resourceType: "channel_session",
          resourceId: l.channel_session_id,
          bypassedRls: true,
          metadata: { importacao_id: l.id, gravadas_na_rodada: r.gravadas },
          requestId,
        });
      }
    } catch (err) {
      // A rodada guarda o próprio erro na linha; o que chega aqui é o que ela
      // não conseguiu nem ler/gravar. A trava vence sozinha em TRAVA_MS.
      falhas++;
      logger.warn("[historico-import] rodada falhou", {
        importacaoId: l.id,
        detail: err instanceof Error ? err.message : "erro",
        requestId,
      });
    }
  }

  return ok({ encontradas: linhas.length, rodadas, puladas, falhas, status, recuperacoes }, { requestId });
}

export const GET = handle;
export const POST = handle;
