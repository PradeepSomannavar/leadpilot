/** GET /api/v1/ads/meta/campaigns — the campaign table for the period. */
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

/** `YYYY-MM-DD`, the format accepted by the platform's `time_range`. */
const DATA = /^\d{4}-\d{2}-\d{2}$/;

const querySchema = z
  .object({
    // Require `act_`: some endpoints accept the raw ID without a prefix and
    // others do not; allowing both formats to circulate would …
    account_id: z.string().regex(/^act_\d+$/, "conta no formato act_<id>"),
    from: z.string().regex(DATA, "data no formato AAAA-MM-DD").optional(),
    to: z.string().regex(DATA, "data no formato AAAA-MM-DD").optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: "the start of the period can't be after the end",
    path: ["from"],
  });

/** YYYY-MM-DD in UTC. */
function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Last 7 days, ending YESTERDAY. */
function defaultPeriod(): { from: string; to: string } {
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const sevenDaysEarlier = new Date(yesterday.getTime() - 6 * 24 * 60 * 60 * 1000);
  return { from: formatDate(sevenDaysEarlier), to: formatDate(yesterday) };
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

  const padrao = defaultPeriod();
  const de = parsed.data.from ?? padrao.from;
  const until = parsed.data.to ?? padrao.to;

  const admin = createAdminClient();
  const credencial = await lerCredencialDeLeitura(admin, org.orgId, "meta_ads");
  if (!credencial.ok) return respostaSemConexao(credencial.motivo, { requestId });

  const token = credencial.credencial.accessToken;
  const accountId = parsed.data.account_id;

  const [campaigns, insights] = await Promise.all([
    lerCampanhas(token, accountId),
    lerInsights(token, accountId, de, until),
  ]);

  // Report the first failure. The calls almost always fail for the SAME reason
  // (token, permission, quota), and reporting both would produce two notices …
  if (!campaigns.ok) return respostaDeFalha(campaigns.falha, campaigns.detalhe, { requestId });
  if (!insights.ok) return respostaDeFalha(insights.falha, insights.detalhe, { requestId });

  const rows = montarTabelaDeCampanhas(campaigns.dados, insights.dados);

  return ok(
    {
      campanhas: rows,
      periodo: { from: de, to: until },
      account_id: accountId,
      // When the read actually happened. The screen displays this below the
      // button:
      lido_em: new Date().toISOString(),
      /** Read caveats so the table can explain an empty column. */
      avisos: insights.aviso ? [insights.aviso] : [],
    },
    { requestId },
  );
}
