/**
 * GET /api/v1/prospecting/:id/exportar — a LISTA DA CAMPANHA de volta para quem
 * opera, em CSV (issue #4360).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { comIdDaRequisicao, fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { idiomaDaOrganizacao } from "@/lib/prospecting/idioma";
import {
  LISTAS,
  csvDaLista,
  entraNaLista,
  nomeDoArquivoDaLista,
  resumoDaLista,
  type QualLista,
} from "@/lib/prospecting/exportar";
import { TETO_DA_LEITURA, lerListaDaCampanha } from "@/lib/prospecting/exportar-leitura";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers = { "Cache-Control": "no-store" };

type RouteCtx = { params: Promise<{ id: string }> };

/** Recusa por lista: cada uma diz o que a pessoa vê no arquivo que pediu. */
const SEM_EMPRESA: Record<QualLista, string> = {
  nao_abordadas:
    "No company in this campaign can be approached yet — there's no list to download. Those who already received a message are left out of the file.",
  todas:
    "No company in this campaign can go in the file: those who asked to stop, personal contacts and those whose data was deleted are left out.",
};

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  // A MESMA porta do resto da prospecção (sessão de admin ou token com leitura):
  const auth = await resolveAuthDual(req, {
    requestId,
    resource: "prospecting",
    role: "admin",
    scope: "mcp:read",
  });
  if (!auth.ok) return auth.response;

  // TETO DO TOKEN (#1999). Exportar é leitura e o teto se chama "de escrita",
  // mas o que ele conta é a chamada feita com Bearer — e a cerca …
  const teto = await tetoDeEscritaDoToken(auth, "prospecting", requestId);
  if (teto) return teto;

  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "Invalid campaign.", 400, { requestId, headers });

  const pedida = req.nextUrl.searchParams.get("quem") ?? "nao_abordadas";
  if (!(LISTAS as readonly string[]).includes(pedida))
    return fail("validation_failed", "Invalid list: use 'nao_abordadas' or 'todas'.", 422, {
      requestId,
      headers,
    });
  const quem = pedida as QualLista;
  const soResumo = req.nextUrl.searchParams.get("resumo") === "1";

  const org = auth.organizationId;
  const db = getRequestPool();

  // Organização vem da AUTENTICAÇÃO, nunca da URL: campanha de outra conta é
  // "não encontrada", e não 403 (que já diria que ela existe).
  const campanha = (
    await db.query<{ id: string; name: string }>(
      "select id,name from prospecting_campaigns where organization_id=$1 and id=$2",
      [org, id],
    )
  ).rows[0];
  if (!campanha)
    return fail("not_found", "Campaign not found.", 404, { requestId, headers });

  // As linhas e os contatos do CRM delas (pelo vínculo e pelo telefone), com a
  // organização filtrada em cada ponta: este pool passa por cima da RLS.
  const candidatos = await lerListaDaCampanha(db, org, campanha.id, TETO_DA_LEITURA);
  const resumo = resumoDaLista(candidatos);
  const truncada = resumo.total >= TETO_DA_LEITURA;

  if (soResumo) return ok({ ...resumo, truncada }, { requestId, headers });

  const saem = candidatos.filter((c) => entraNaLista(c, quem));
  if (saem.length === 0)
    // Arquivo só com cabeçalho não explica nada a quem abriu a planilha; a tela
    // também não oferece a lista vazia.
    return fail("validation_failed", SEM_EMPRESA[quem], 422, { requestId, headers });

  await audit({
    action: "prospecting.exported",
    organizationId: org,
    actorUserId: auth.actor.type === "user" ? auth.actor.id : null,
    actorApiTokenId: auth.apiTokenId ?? null,
    resourceType: "prospecting",
    resourceId: campanha.id,
    requestId,
    metadata: {
      campaign_id: campanha.id,
      quem,
      total: resumo.total,
      nao_abordadas: resumo.nao_abordadas,
      todas: resumo.todas,
      fora_da_lista: resumo.fora_da_lista,
    },
  });

  // A situação sai no idioma da ORGANIZAÇÃO, a mesma régua do que a prospecção
  // manda para fora (`lib/prospecting/idioma.ts`);
  const idioma: Idioma = quem === "todas" ? await idiomaDaOrganizacao(db, org) : "en";
  const csv = csvDaLista(saem, {
    comSituacao: quem === "todas",
    rotuloDaSituacao: (s) => traduzir(s, idioma),
  });

  return comIdDaRequisicao(
    new Response(csv, {
      status: 200,
      headers: {
        // `;` + BOM + CRLF: o que o Excel em português abre em colunas e o que a
        // importação de planilha lê de volta (mesmo formato do "Baixar modelo").
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${nomeDoArquivoDaLista(campanha.name, new Date(), quem)}"`,
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
        ...(truncada ? { "X-Lista-Truncada": "true" } : {}),
      },
    }),
    requestId,
  );
}
