/** THE CASE NO ONE OPENED ASKS FOR A HANDOFF AGAIN. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { traduzir } from "@/lib/i18n/dicionario";
import { normalizarIdioma, type Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizaCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** One row from `fn_casos_parados_para_lembrar` (migration 0766). */
interface CasoVencido {
  id: string;
  organization_id: string;
  title: string;
  opened_at: string;
  followup_attempts: number;
  cobrancas_na_espera: number;
  teto: number;
}

/**
  * How long a HANDOFF can go without anyone taking ownership before the first
  * alert. The case branch no longer uses this constant:
 */
const SILENCIO_ATE_COBRAR_MS = 24 * 60 * 60 * 1000;

/** Cap for the HANDOFF branch. The case cap is `organizations.lembrete_caso_teto`. */
const TETO_DE_COBRANCAS = 3;

/** Per-run cap. Runs hourly; anything left is picked up next time. */
const LIMITE_DA_VARREDURA = 200;

function comoFaz(horas: number): string {
  const dias = Math.floor(horas / 24);
  if (dias >= 1) return dias === 1 ? "a day ago" : `${dias} days ago`;
  return `${Math.max(1, Math.round(horas))} hours ago`;
}

/** The SAME "N days ago", assembled from TRANSLATABLE PARTS. */
function esperaEmPalavras(horas: number, t: (texto: string) => string): string {
  const dias = Math.floor(horas / 24);
  if (dias >= 1) return t("{tempo} ago").replace("{tempo}", `${dias} ${dias === 1 ? t("day") : t("days")}`);
  const h = Math.max(1, Math.round(horas));
  return t("{tempo} ago").replace("{tempo}", `${h} ${h === 1 ? t("hour") : t("hours")}`);
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const agora = Date.now();
  const corte = new Date(agora - SILENCIO_ATE_COBRAR_MS).toISOString();

    // The overdue calculation combines the case with the organization's cadence, so it
    // lives in the database:
  const { data, error } = await admin.rpc("fn_casos_parados_para_lembrar", {
    p_limite: LIMITE_DA_VARREDURA,
  });

  if (error) {
    logger.error("[case-stale-watcher] consulta falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to fetch stalled cases.", 500, { requestId });
  }

  const casos = (data ?? []) as CasoVencido[];
  let avisados = 0;
  let jaAvisados = 0;

  for (const caso of casos) {
    const horas = (agora - Date.parse(caso.opened_at)) / 3_600_000;
    const tentativa = caso.cobrancas_na_espera + 1;

        // One OPEN alert per case: while the previous one is unresolved, no
        // new one is created.
    const { data: jaTem } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", caso.organization_id)
      .eq("kind", "case_stale")
      .eq("ref_id", caso.id)
      .eq("status", "open")
      .maybeSingle();

    if (jaTem) {
      jaAvisados += 1;
      continue;
    }

    const { error: erroAviso } = await admin.from("agent_inbox_items").insert({
      organization_id: caso.organization_id,
      kind: "case_stale",
            // `warn`, not `critical`: a customer is waiting, but nothing is broken. Red
            // is for outages — using it here devalues it.
      severity: "warn",
      title: `A conversation is waiting for a decision ${comoFaz(horas)}`,
      body:
        `"${caso.title}" has been waiting for someone from the team since it was opened, and the customer is still on the other side. Open the case and say what to do — complete it, ask the customer for information or hand it to a person.${(tentativa >= caso.teto
          ? " This is the last automatic warning about it."
          : "")}`,
      ref_kind: "agent_case",
      ref_id: caso.id,
    });

    if (erroAviso) {
      logger.error("[case-stale-watcher] aviso não foi aberto", {
        case_id: caso.id,
        organization_id: caso.organization_id,
        error: erroAviso.message,
        requestId,
      });
      continue;
    }

        // BOTH counters increment: `cobrancas_na_espera` enforces the cap for this
        // wait, while `followup_attempts` remains the case's lifetime total, which …
    const { error: erroContador } = await admin
      .from("agent_cases")
      .update({ followup_attempts: caso.followup_attempts + 1, cobrancas_na_espera: tentativa })
      .eq("id", caso.id)
      .eq("organization_id", caso.organization_id)
      .eq("status", "awaiting_human");

    if (erroContador) {
      logger.error("[case-stale-watcher] contador não subiu", {
        case_id: caso.id,
        error: erroContador.message,
        requestId,
      });
    }
    avisados += 1;
  }

    // A run that alerted nobody is NOT a mutation and isn't audited (CLAUDE.md §Audit
    // log, covered by `cron-audita-so-quando-ha-efeito.test.ts`).
  if (avisados > 0) {
    await audit({
      action: "ai.caso_parado_cobrado",
      resourceType: "agent_case",
      requestId,
      metadata: { avisados, examinados: casos.length },
    });
  }

  const passagens = await cobrarPassagensEsquecidas(admin, corte, requestId);

  if (passagens.cobradas > 0) {
    await audit({
      action: "ai.passagem_parada_cobrada",
      resourceType: "conversation",
      requestId,
      metadata: { cobradas: passagens.cobradas, examinadas: passagens.examinadas },
    });
  }

  return ok(
    {
      examinados: casos.length,
      avisados,
      ja_avisados: jaAvisados,
      passagens_examinadas: passagens.examinadas,
      passagens_cobradas: passagens.cobradas,
    },
    { requestId },
  );
}

/* THE SECOND BRANCH — a handoff no one acknowledged */

/** The ORGANIZATION's locale, cached per run. */
async function idiomaDaOrganizacao(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  cache: Map<string, Idioma>,
): Promise<Idioma> {
  const guardado = cache.get(organizationId);
  if (guardado !== undefined) return guardado;
  let idioma: Idioma = "en";
  try {
    const { data } = await admin
      .from("organizations")
      .select("locale")
      .eq("id", organizationId)
      .maybeSingle();
    idioma = normalizarIdioma((data as { locale?: string | null } | null)?.locale ?? null);
  } catch {
    idioma = "en";
  }
  cache.set(organizationId, idioma);
  return idioma;
}

/** SCAN UNACKNOWLEDGED HANDOFFS AND BRING THE ALERT BACK. */
async function cobrarPassagensEsquecidas(
  admin: ReturnType<typeof createAdminClient>,
  corte: string,
  requestId: string,
): Promise<{ examinadas: number; cobradas: number }> {
  const { data, error } = await admin
    .from("passagens_de_atendimento")
    .select("id, organization_id, conversation_id, criado_em, cobrancas")
    .is("reconhecido_em", null)
    .lt("criado_em", corte)
    .lt("cobrancas", TETO_DE_COBRANCAS)
    .order("criado_em", { ascending: true })
    .limit(LIMITE_DA_VARREDURA);

  if (error) {
    logger.error("[case-stale-watcher] varredura de passagens falhou", {
      error: error.message,
      requestId,
    });
    return { examinadas: 0, cobradas: 0 };
  }

  const passagens = data ?? [];
  const idiomas = new Map<string, Idioma>();
  const agora = Date.now();
  let cobradas = 0;

  for (const p of passagens) {
    const orgId = p.organization_id as string;
    const conversaId = p.conversation_id as string;
    const tentativa = (p.cobrancas as number) + 1;
    const horas = (agora - Date.parse(p.criado_em as string)) / 3_600_000;
    const idioma = await idiomaDaOrganizacao(admin, orgId, idiomas);
    const t = (texto: string) => traduzir(texto, idioma);

    const titulo = `${t("Someone requested support and no one took over")} — ${esperaEmPalavras(horas, t)}`;
    const corpo =
      t(
        "The AI handed this conversation to a person and no one has taken over since. Open the conversation: the context of what's already been said is there.",
      ) +
      (tentativa >= TETO_DE_COBRANCAS
        ? ` ${t("This is the last automatic alert about this conversation.")}`
        : "");

        // The latest alert for that conversation, in ANY state: one resolved
        // without anyone taking ownership matters most — it disappeared from the screen …
    const { data: existente } = await admin
      .from("agent_inbox_items")
      .select("id, status")
      .eq("organization_id", orgId)
      .eq("kind", "handoff")
      .eq("ref_kind", "conversation")
      .eq("ref_id", conversaId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const erroDoAviso = existente
      ? (
          await admin
            .from("agent_inbox_items")
            .update({ status: "open", resolved_at: null, severity: "warn", title: titulo, body: corpo })
            .eq("id", (existente as { id: string }).id)
            .eq("organization_id", orgId)
        ).error
      : (
          await admin.from("agent_inbox_items").insert({
            organization_id: orgId,
            kind: "handoff",
            severity: "warn",
            title: titulo,
            body: corpo,
            ref_kind: "conversation",
            ref_id: conversaId,
          })
        ).error;

    if (erroDoAviso) {
      logger.error("[case-stale-watcher] cobrança da passagem não foi aberta", {
        passagem_id: p.id,
        organization_id: orgId,
        error: erroDoAviso.message,
        requestId,
      });
      continue;
    }

        // Increment the counter AFTER the alert: incrementing first would make a failed insert
        // consume one of the three attempts without alerting anyone.
    const { error: erroContador } = await admin
      .from("passagens_de_atendimento")
      .update({ cobrancas: tentativa })
      .eq("id", p.id as string)
      .eq("organization_id", orgId);

    if (erroContador) {
      logger.error("[case-stale-watcher] contador da passagem não subiu", {
        passagem_id: p.id,
        error: erroContador.message,
        requestId,
      });
    }
    cobradas += 1;
  }

  return { examinadas: passagens.length, cobradas };
}

export const GET = handle;
export const POST = handle;
