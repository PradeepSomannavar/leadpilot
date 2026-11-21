/** GET /api/v1/ads/meta/campaigns — a tabela de campanhas do período. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { lerCredencialDeLeitura } from "@/lib/plataformas-de-anuncio/credenciais-de-leitura";
import { lerCampanhas, lerInsights } from "@/lib/plataformas-de-anuncio/meta/insights";
import { montarTabelaDeCampanhas } from "@/lib/plataformas-de-anuncio/meta/tabela-de-campanhas";
import { createAdminClient } from "@/lib/supabase/admin";

import { respostaDeFalha, respostaSemConexao } from "../_falha";

export const dynamic = "force-dynamic";

/** `YYYY-MM-DD`, o formato que o `time_range` da plataforma aceita. */
const DATA = /^\d{4}-\d{2}-\d{2}$/;

const querySchema = z
  .object({
    // `act_` obrigatório: o identificador cru (sem prefixo) é aceito por alguns
    // endpoints e não por outros, e deixar os dois formatos circularem faria a …
    account_id: z.string().regex(/^act_\d+$/, "conta no formato act_<id>"),
    from: z.string().regex(DATA, "data no formato AAAA-MM-DD").optional(),
    to: z.string().regex(DATA, "data no formato AAAA-MM-DD").optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: "the start of the period can't be after the end",
    path: ["from"],
  });

/** AAAA-MM-DD em UTC. */
function comoData(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Últimos 7 dias, terminando ONTEM. */
function periodoPadrao(): { from: string; to: string } {
  const ontem = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const seteDiasAntes = new Date(ontem.getTime() - 6 * 24 * 60 * 60 * 1000);
  return { from: comoData(seteDiasAntes), to: comoData(ontem) };
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "ads_insights" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) {
    return fail("validation_failed", "Invalid parameters.", 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const padrao = periodoPadrao();
  const de = parsed.data.from ?? padrao.from;
  const ate = parsed.data.to ?? padrao.to;

  const admin = createAdminClient();
  const credencial = await lerCredencialDeLeitura(admin, org.orgId, "meta_ads");
  if (!credencial.ok) return respostaSemConexao(credencial.motivo, { requestId });

  const token = credencial.credencial.accessToken;
  const contaId = parsed.data.account_id;

  const [campanhas, insights] = await Promise.all([
    lerCampanhas(token, contaId),
    lerInsights(token, contaId, de, ate),
  ]);

  // A primeira falha manda. As duas chamadas falham pela MESMA causa quase
  // sempre (token, permissão, cota), e reportar as duas produziria dois avisos …
  if (!campanhas.ok) return respostaDeFalha(campanhas.falha, campanhas.detalhe, { requestId });
  if (!insights.ok) return respostaDeFalha(insights.falha, insights.detalhe, { requestId });

  const linhas = montarTabelaDeCampanhas(campanhas.dados, insights.dados);

  return ok(
    {
      campanhas: linhas,
      periodo: { from: de, to: ate },
      account_id: contaId,
      // Quando a leitura aconteceu de verdade. A tela estampa isto embaixo do
      // botão:
      lido_em: new Date().toISOString(),
      /** Ressalvas da leitura, para a tabela poder explicar uma coluna vazia. */
      avisos: insights.aviso ? [insights.aviso] : [],
    },
    { requestId },
  );
}
