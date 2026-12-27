import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET /api/v1/metrics/friction — the Friction Index (spec 17; doctrine
 * `docs/doctrine/living-system/03-purpose-measurement.md`).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  DEFAULT_ABANDONMENT_HOURS,
  readAbandonmentHours,
  buildPairs,
  type RawFriction,
} from "@/lib/metrics/atrito";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const querySchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

/**
 * Empty shape for an org with no data in the period. The fields that depend on
 * a denominator are born `null`, never `0` — the screen shows "—".
 */
const EMPTY: Omit<RawFriction, "escopo"> = {
  cliente: {
    turnos_p50: null,
    turnos_p90: null,
    insistencia_media: null,
    insistencia_max: null,
    pedidos_de_humano: 0,
    descadastros: 0,
    abandonos: 0,
    conversas_com_fala_nossa: 0,
    reperguntas: 0,
    perguntas_com_resposta: 0,
    esperas_caladas: 0,
    esperas_medidas: 0,
    espera_resposta_p90_s: null,
    // Zero in BOTH: the ratio is computed in `montarPares`, and a zero denominator
    // returns `null` there.
    repeticao_pos_passagem: 0,
    passagens_medidas: 0,
  },
  empresa: {
    intervencoes_por_demanda: null,
    espera_humana_p50_s: null,
    espera_humana_p90_s: null,
    retrabalho: 0,
    vetos: 0,
    execucoes_medidas: 0,
    envios_por_ia: 0,
    envios_por_automacao: 0,
    envios_por_integracao: 0,
    envios_humano_no_sistema: 0,
    envios_humano_fora: 0,
    demandas_sem_proximo_passo: 0,
  },
  eficiencia: { ganhos: 0, perdidos: 0 },
};

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("agent", { requestId, resource: "metrics" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg, user } = authz;
  const idioma = normalizeLanguage(user.locale);
  const t = (text: string) => translate(text, idioma);

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const to = parsed.data.to ? new Date(parsed.data.to) : new Date();
  const from = parsed.data.from
    ? new Date(parsed.data.from)
    : new Date(to.getTime() - THIRTY_DAYS_MS);
  if (from.getTime() >= to.getTime()) {
    return fail("validation_failed", t("Invalid window: 'from' must be before 'to'."), 422, {
      requestId,
    });
  }

  const supabase = await createClient();

  // The THRESHOLD is read by the ADMIN client with an explicit organization_id filter
  // (same pattern as /api/v1/settings/routing):
  const admin = createAdminClient();
  const { data: orgRow } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();
  const abandonmentHours = readAbandonmentHours(orgRow?.settings);

  const { data, error } = await supabase.rpc("fn_friction_metrics", {
    p_org: activeOrg.orgId,
    p_from: from.toISOString(),
    p_to: to.toISOString(),
    p_abandono_horas: abandonmentHours,
  });
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const raw = (data ?? {
    ...EMPTY,
    // `abandono_horas` MUST be here: the damage label interpolates the threshold and
    // without it the screen would say "after undefined h". The cast below would erase the error.
    escopo: {
      demandas: 0,
      de: from.toISOString(),
      ate: to.toISOString(),
      abandono_horas: abandonmentHours,
      repeticao_min: 0.7,
      espera_horas: 4,
      demandas_com_caso: 0,
      demandas_abertas: 0,
      denominador: "demandas",
    },
  }) as unknown as RawFriction;

  return ok(
    {
      window: { from: from.toISOString(), to: to.toISOString() },
      escopo: raw.escopo,
      regua: { abandono_horas: abandonmentHours, default: DEFAULT_ABANDONMENT_HOURS },
      pares: buildPairs(raw, t),
      // The raw components travel along: doctrine §3.4 rule 2 forbids
      // an aggregate without detail, and the drill-down comes out of here.
      componentes: { cliente: raw.cliente, empresa: raw.empresa },
    },
    { requestId },
  );
}

const patchSchema = z.object({
  abandono_horas: z.number().int().min(1).max(24 * 90),
});

/** PATCH — changes the abandonment threshold. */
export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "metrics" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org: activeOrg, user } = authz;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail("validation_failed", t("Invalid body."), 422, { requestId });
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return fail(
      "validation_failed",
      t("The abandonment threshold must be a whole number of hours between 1 and 2160."),
      422,
      { details: parsed.error.flatten().fieldErrors as Record<string, unknown>, requestId },
    );
  }

  const admin = createAdminClient();
  const { data: orgRow, error: readErr } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();
  if (readErr) return fail("internal_error", readErr.message, 500, { requestId });

  // Non-destructive merge at two levels: it preserves the other `settings` keys
  // and the other `atrito` keys (Phase 3 will add thresholds here).
  const current = (orgRow?.settings as Record<string, unknown> | null) ?? {};
  const currentFriction = (current.atrito as Record<string, unknown> | null) ?? {};
  const nextSettings = {
    ...current,
    atrito: { ...currentFriction, abandono_horas: parsed.data.abandono_horas },
  };

  const { error: updErr } = await admin
    .from("organizations")
    .update({ settings: nextSettings })
    .eq("id", activeOrg.orgId);
  if (updErr) return fail("internal_error", updErr.message, 500, { requestId });

  // Changing the threshold changes the historical reading of the index — it's a relevant mutation and
  // goes to the audit (invariant 3).
  void audit({
    action: "metrics.friction_thresholds_changed",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "organization",
    resourceId: activeOrg.orgId,
    requestId,
    metadata: { abandono_horas: parsed.data.abandono_horas },
  });

  return ok({ abandono_horas: parsed.data.abandono_horas }, { requestId });
}
