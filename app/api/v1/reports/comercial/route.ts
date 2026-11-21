/**
 * GET /api/v1/reports/comercial — os dois rankings de NEGÓCIOS GANHOS que a
 * tela de Faturamento mostra (#4280, PR #4295 de @webtecnica).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  JANELA_MAXIMA_DIAS,
  janelaDoRelatorio,
  periodoPadrao,
  periodoPassaDoTeto,
} from "@/lib/relatorios/janela";
import {
  montarRelatorioComercial,
  type ContatoDoRelatorio,
  type NegocioBruto,
  type RespostaDoRelatorioComercial,
} from "@/lib/relatorios/comercial";
import { lerPaginado } from "@/lib/supabase/pagina";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Moeda de reserva quando a organização não declara a própria. */
const MOEDA_PADRAO = "BRL";

/** O nome do contato vem no MESMO pedido (recurso embutido pelo FK). */
const SELECT_DE_NEGOCIOS =
  "id, status, value_cents, currency, contact_id, tags, closed_at, contacts!crm_leads_contact_id_fkey(id, display_name, name, phone_number)";

/**
 * A linha como o recurso embutido do contato chega. O PostgREST tipa o lado
 * "muitos" como lista mesmo com `contact_id` único;
 */
interface NegocioComContato extends NegocioBruto {
  contacts: ContatoDoRelatorio | ContatoDoRelatorio[] | null;
}

const querySchema = z.object({
  // `iso.date` confere o CALENDÁRIO, não só o formato: `2026-99-99` passava no
  // regex e virava `NaN` dias, furando o teto de 366.
  de: z.iso.date({ message: "Invalid start date." }).optional(),
  ate: z.iso.date({ message: "Invalid end date." }).optional(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // Piso `viewer`: é leitura, e quem restringe por pessoa é a RLS.
  const authz = await requireRole("viewer", {
    requestId,
    resource: "reports",
    allowPlatformAdmin: "leitura",
  });
  if (!authz.ok) return authz.response;
  const { org } = authz;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    de: url.searchParams.get("de") ?? undefined,
    ate: url.searchParams.get("ate") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      details: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: t(i.message),
      })),
      requestId,
    });
  }

  // O fuso é o da ORGANIZAÇÃO: duas pessoas da mesma empresa têm de ver o mesmo
  // mês, e o mês é o da parede da empresa.
  const tz = org.timezone ?? "UTC";
  const padraoSemParametro = !parsed.data.de && !parsed.data.ate;
  const padrao = periodoPadrao(new Date(), tz);
  const deTexto = parsed.data.de ?? padrao.de;
  const ateTexto = parsed.data.ate ?? padrao.ate;

  if (deTexto > ateTexto) {
    // Invertido devolveria zero em tudo, e zero lê como "não vendemos nada" — a
    // resposta errada mais convincente que este relatório pode dar.
    return fail("validation_failed", t("The start date is after the end date."), 422, { requestId });
  }

  if (periodoPassaDoTeto(deTexto, ateTexto)) {
    // A frase não carrega o número (template em `t()` não tem tradução): o
    // teto vai em `details`, que é dado, e a mensagem é literal traduzível.
    return fail("validation_failed", t("The period is longer than this report covers."), 422, {
      details: { maximo_dias: JANELA_MAXIMA_DIAS },
      requestId,
    });
  }

  const janela = janelaDoRelatorio(deTexto, ateTexto, tz);
  const supabase = await createClient();

  // ─── CONSULTA 1: os ganhos da janela (com o contato embutido) ─────────────
  const leitura = await lerPaginado<NegocioComContato>(async (inicio, fim, contar) => {
    const { data, error, count } = await supabase
      .from("crm_leads")
      .select(SELECT_DE_NEGOCIOS, contar ? { count: "exact" } : undefined)
      .eq("organization_id", org.orgId)
      .eq("status", "won")
      .gte("closed_at", janela.from)
      .lt("closed_at", janela.to)
      .order("closed_at", { ascending: false })
      .order("id", { ascending: true })
      .range(inicio, fim);
    return {
      data: (data ?? []) as unknown as NegocioComContato[],
      error,
      count: count ?? null,
    };
  });
  if (leitura.erro) {
    // O erro SOBE: engolir transformaria falha de leitura em "não houve venda".
    return fail("internal_error", leitura.erro, 500, { requestId });
  }

  // ─── CONSULTA 2: quantos ganhos não têm data (o ausente, declarado) ───────
  const semData = await supabase
    .from("crm_leads")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", org.orgId)
    .eq("status", "won")
    .is("closed_at", null);
  if (semData.error) return fail("internal_error", semData.error.message, 500, { requestId });

  const negocios = leitura.linhas;
  const contatos: Record<string, ContatoDoRelatorio | null> = {};
  for (const negocio of negocios) {
    if (!negocio.contact_id) continue;
    const embutido = negocio.contacts;
    contatos[negocio.contact_id] = Array.isArray(embutido) ? (embutido[0] ?? null) : (embutido ?? null);
  }

  const relatorio = montarRelatorioComercial({
    negocios,
    moedaDaOrganizacao: org.currency?.trim() || MOEDA_PADRAO,
    janela,
    padrao: padraoSemParametro,
    semDataDeGanho: semData.count ?? 0,
    truncado: leitura.truncado,
  });

  const corpo: RespostaDoRelatorioComercial = { ...relatorio, contatos };
  return ok(corpo, { requestId });
}
