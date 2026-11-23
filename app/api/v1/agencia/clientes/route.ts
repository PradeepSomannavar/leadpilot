import { criarClienteAgenciaSchema } from "@/lib/agencias/schema";
import { seAgenciasDesligado } from "@/lib/agencias/modulo";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { audit } from "@/lib/audit";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { type NextRequest } from "next/server";
import { requireAgencia } from "@/lib/agencias/require-agencia";
import { createAdminClient } from "@/lib/supabase/admin";
import { ok, fail } from "@/lib/api/wrappers";

const querySchema = z
  .object({ pagina: z.coerce.number().int().min(1).max(10000).default(1) })
  .strict();
export async function GET(req: NextRequest) {
  const requestId = randomUUID();
  const disabled = await seAgenciasDesligado(requestId);
  if (disabled) return disabled;
  const input = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!input.success) return fail("validation_error", "Invalid page.", 422, { requestId });
  const auth = await requireAgencia(requestId);
  if (!auth.ok) return auth.response;
  const started = (input.data.pagina - 1) * 30;
  // RLS and an explicit predicate: never return other agencies' links.
  const [memberships, configuration] = await Promise.all([
    auth.db
      .from("agencia_clientes")
      .select("organization_id, created_at", { count: "exact" })
      .eq("agencia_id", auth.org.orgId)
      .order("created_at", { ascending: false })
      .order("organization_id")
      .range(started, started + 29),
    auth.db
      .from("agencia_configuracoes")
      .select("limite_clientes")
      .eq("organization_id", auth.org.orgId)
      .single(),
  ]);
  if (memberships.error || configuration.error)
    return fail("upstream_unavailable", "Couldn't load the clients.", 503, {
      requestId,
    });
  const ids = (memberships.data ?? []).map((v) => v.organization_id);
  // IDs come only from the RLS read above, never from the request.
  const orgs = ids.length
    ? await createAdminClient()
        .from("organizations")
        .select("id, display_name, slug, status")
        .in("id", ids)
    : { data: [], error: null };
  if (orgs.error)
    return fail("upstream_unavailable", "Couldn't load the clients.", 503, {
      requestId,
    });
  const byId = new Map((orgs.data ?? []).map((org) => [org.id, org]));
  return ok(
    {
      clientes: ids.map((id) => byId.get(id)).filter(Boolean),
      utilizadas: memberships.count ?? 0,
      limite_clientes: configuration.data.limite_clientes,
      pagina: input.data.pagina,
      tem_mais: (memberships.count ?? 0) > started + 30,
    },
    { requestId },
  );
}

export async function POST(req: NextRequest) {
  const requestId = randomUUID();
  const disabled = await seAgenciasDesligado(requestId);
  if (disabled) return disabled;
  const input = criarClienteAgenciaSchema.safeParse(await req.json().catch(() => null));
  const key = z.string().uuid().safeParse(req.headers.get("Idempotency-Key"));
  if (!input.success || !key.success)
    return fail(
      "validation_error",
      "Enter a valid name, identifier and creation key.",
      422,
      { requestId },
    );
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const auth = await requireAgencia(requestId);
  if (!auth.ok) return auth.response;
  const { data, error } = await auth.db.rpc("fn_agencia_criar_cliente", {
    p_agencia: auth.org.orgId,
    p_chave: key.data,
    p_nome: input.data.display_name,
    p_slug: input.data.slug,
  });
  if (error) {
    const message = error.message.includes("agencia_limite_atingido")
      ? "The client organization limit has been reached."
      : error.message.includes("agencia_cobranca_exige_plataforma")
        ? "With billing on, creating one requires a commercial policy defined by the platform."
        : "Couldn't create the client. Check the identifier and your authorization.";
    return fail("conflict", message, 409, { requestId });
  }
  if (data.created)
    await audit({
      action: "agency.client_created",
      actorUserId: auth.user.id,
      organizationId: data.id,
      resourceType: "organization",
      resourceId: data.id,
      requestId,
      metadata: { agency_id: auth.org.orgId },
    });
  return ok(data, { status: data.created ? 201 : 200, requestId });
}
