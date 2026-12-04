/** The finance catalog: accounts, payment methods and chart of accounts. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { organizationCurrency } from "@/lib/catalogo/moeda-da-org";
import {
  COLUNAS_POR_ENTIDADE,
  ENTIDADES_DO_CATALOGO,
  ROTULO_DA_ENTIDADE,
  SCHEMA_POR_ENTIDADE,
  ehEntidadeDoCatalogo,
  lerAlteracao,
  temColunaDeMoeda,
} from "@/lib/financeiro/catalogo";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { traduzir } from "@/lib/i18n/dicionario";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ tipo: string }> };

/** Resolves the entity from the path, or returns the refusal response. */
async function entidade(ctx: Ctx, requestId: string) {
  const { tipo: kind } = await ctx.params;
  if (!ehEntidadeDoCatalogo(kind)) {
    return {
      ok: false as const,
      response: fail("not_found", "Unknown catalog.", 404, { requestId }),
    };
  }
  // #1907: `commission_rules` is a table of the `financeiro` module (the tab).
  if (kind === "regras_de_comissao" && !(await moduloLigado(createAdminClient(), "financeiro"))) {
    return {
      ok: false as const,
      response: fail("not_found", "Unknown catalog.", 404, { requestId }),
    };
  }
  return { ok: true as const, tipo: kind, tabela: ENTIDADES_DO_CATALOGO[kind] };
}

export async function GET(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const e = await entidade(ctx, requestId);
  if (!e.ok) return e.response;

  const authz = await requireRole("viewer", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  // `inativos=1` for whoever needs to see what fell out of use — the normal screen doesn't
  // show it, but the history exists and someone will ask about it.
  const incluirInativos = new URL(req.url).searchParams.get("inativos") === "1";
  let q = supabase
    .from(e.tabela)
    .select(COLUNAS_POR_ENTIDADE[e.tipo])
    .eq("organization_id", authz.org.orgId)
    .order("name", { ascending: true })
    .limit(500);
  if (!incluirInativos) q = q.eq("is_active", true);

  const { data, error } = await q;
  if (error) return fail("internal_error", error.message, 500, { requestId });
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const e = await entidade(ctx, requestId);
  if (!e.ok) return e.response;

  const authz = await requireRole("manager", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const parsed = SCHEMA_POR_ENTIDADE[e.tipo].safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return fail("validation_failed", t(parsed.error.issues[0]?.message ?? "invalid body"), 422, {
      requestId,
    });
  }

  const supabase = await createClient();

  // `financial_accounts.currency` and `recurring_entries.currency` have
  // `default 'BRL'` in the database, and neither schema declares it
  const row: Record<string, unknown> = {
    ...parsed.data,
    organization_id: authz.org.orgId,
  };
  if (temColunaDeMoeda(e.tipo)) row.currency = await organizationCurrency(supabase, authz.org.orgId);

  const { data, error } = await supabase
    .from(e.tabela)
    .insert(row)
    .select(COLUNAS_POR_ENTIDADE[e.tipo])
    .single();

  if (error) {
    // 23505 is a repeated name among the ACTIVE ones — expected refusal, not an error.
    if (error.code === "23505") {
      return fail("conflict", `${t(ROTULO_DA_ENTIDADE[e.tipo])}: ${t("that name already exists.")}`, 409, {
        requestId,
      });
    }
    // 23503 is the FK: a payment method pointing at an account that isn't the
    // organization's, or that doesn't exist.
    if (error.code === "23503") {
      return fail("validation_failed", t("The given account doesn't exist in this organization."), 422, {
        requestId,
      });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  void audit({
    action: "financeiro.catalogo_criado",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: e.tabela,
    // ⚠️ Cast through `unknown`: `lib/database.types.ts` doesn't know these
    // three tables yet, because it's generated from a database that already has the …
    resourceId: (data as unknown as { id: string }).id,
    requestId,
    metadata: { tipo: e.tipo, nome: parsed.data.name },
  });

  return ok(data, { requestId, status: 201 });
}

const updateSchema = z.object({ id: z.string().uuid() }).passthrough();

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const e = await entidade(ctx, requestId);
  if (!e.ok) return e.response;

  const authz = await requireRole("manager", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const body = await req.json().catch(() => ({}));
  const base = updateSchema.safeParse(body);
  if (!base.success) return fail("validation_failed", t("invalid id."), 422, { requestId });

  // Every field is optional: changing one doesn't force resending the others. And only what
  // came in the body is written — see `lerAlteracao`.
  const { id: _id, ...rest } = body as Record<string, unknown>;
  const parsed = lerAlteracao(e.tipo, rest);
  if (!parsed.ok) return fail("validation_failed", t(parsed.mensagem), 422, { requestId });
  const fields = parsed.campos;
  if (Object.keys(fields).length === 0) {
    return fail("validation_failed", t("No field to change."), 422, { requestId });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from(e.tabela)
    .update(fields)
    .eq("id", base.data.id)
    .eq("organization_id", authz.org.orgId)
    .select(COLUNAS_POR_ENTIDADE[e.tipo])
    .maybeSingle();

  if (error) {
    if (error.code === "23505") {
      return fail("conflict", `${t(ROTULO_DA_ENTIDADE[e.tipo])}: ${t("that name already exists.")}`, 409, {
        requestId,
      });
    }
    // The same as on creation: 23503 is an account from another organization (or nonexistent),
    // 23514 is the commission rule that would be left without a target. Refusal, not an error.
    if (error.code === "23503") {
      return fail("validation_failed", t("The given account doesn't exist in this organization."), 422, {
        requestId,
      });
    }
    if (error.code === "23514") {
      return fail("validation_failed", t("Choose at least one person or one service."), 422, {
        requestId,
      });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }
  if (!data) return fail("not_found", t("Not found."), 404, { requestId });

  void audit({
    action: "financeiro.catalogo_alterado",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: e.tabela,
    resourceId: base.data.id,
    requestId,
    metadata: { tipo: e.tipo, campos: Object.keys(fields) },
  });

  return ok(data, { requestId });
}

export async function DELETE(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const e = await entidade(ctx, requestId);
  if (!e.ok) return e.response;

  const authz = await requireRole("manager", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const parsed = z
    .object({ id: z.string().uuid() })
    .safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return fail("validation_failed", t("invalid id."), 422, { requestId });

  // DEACTIVATES. See the header: the past isn't rewritten.
  const supabase = await createClient();
  // On a recurrence, turning it off through the catalog is the team's decision: it clears the
  // "turned off by loss" mark, and winning the deal back doesn't turn it on again (#4256).
  const deactivation = e.tipo === "recorrencias" ? { is_active: false, desativada_pela_perda: false } : { is_active: false };
  const { data, error } = await supabase
    .from(e.tabela)
    .update(deactivation)
    .eq("id", parsed.data.id)
    .eq("organization_id", authz.org.orgId)
    .select("id")
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) return fail("not_found", t("Not found."), 404, { requestId });

  void audit({
    action: "financeiro.catalogo_inativado",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: e.tabela,
    resourceId: parsed.data.id,
    requestId,
    metadata: { tipo: e.tipo },
  });

  return ok({ id: parsed.data.id, is_active: false }, { requestId });
}
