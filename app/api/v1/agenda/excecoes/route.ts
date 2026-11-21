/** BLOQUEAR UM DIA — a porta que faltava para uma tabela que já era respeitada. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fusoDasExcecoes, instantesDaExcecao } from "@/lib/agenda/fechamentos-na-grade";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

export const dynamic = "force-dynamic";

const COLUNAS = "id, user_id, exception_date, is_unavailable, start_minute, end_minute, reason";

const criarSchema = z
  .object({
    exception_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date in YYYY-MM-DD"),
    /** Ausente = a própria pessoa. Manager+ pode informar outra (a RLS decide). */
    user_id: z.string().uuid().optional(),
    is_unavailable: z.boolean().default(true),
    start_minute: z.number().int().min(0).max(1440).default(0),
    end_minute: z.number().int().min(0).max(1440).default(1440),
    reason: z.string().trim().max(200).optional(),
  })
  .refine((v) => v.end_minute > v.start_minute, {
    message: "The end must be after the start.",
    path: ["end_minute"],
  });

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "agenda" });
  if (!authz.ok) return authz.response;

  const url = new URL(req.url);
  const de = url.searchParams.get("de");
  const ate = url.searchParams.get("ate");

  const supabase = await createClient();
  let q = supabase
    .from("calendar_availability_exceptions")
    .select(COLUNAS)
    .eq("organization_id", authz.org.orgId)
    .order("exception_date", { ascending: true })
    .limit(500);
  // Sem janela, devolve do dia de hoje em diante: a lista serve para conferir o
  // que vem, e feriado do ano passado só faz a tela crescer.
  if (de) q = q.gte("exception_date", de);
  else q = q.gte("exception_date", new Date().toISOString().slice(0, 10));
  if (ate) q = q.lte("exception_date", ate);

  const { data, error } = await q;
  if (error) return fail("internal_error", error.message, 500, { requestId });
  const linhas = (data ?? []) as LinhaListada[];
  if (linhas.length === 0) return ok([], { requestId });

  // `comeca`/`termina` são ACRÉSCIMO, para a grade da Agenda pintar a faixa
  // fechada sem refazer a conta do motor (`lib/agenda/fechamentos-na-grade.ts`). …
  const fusos = await fusosDasPessoas(supabase, authz.org.orgId, [
    ...new Set(linhas.map((l) => l.user_id)),
  ]);
  return ok(
    linhas.map((l) => ({
      ...l,
      ...instantesDaExcecao(l, fusos.daPessoa.get(l.user_id) ?? fusos.daOrganizacao),
    })),
    { requestId },
  );
}

type LinhaListada = {
  id: string;
  user_id: string;
  exception_date: string;
  is_unavailable: boolean;
  start_minute: number;
  end_minute: number;
  reason: string | null;
};

/**
 * O fuso em que o MOTOR lê as exceções de cada pessoa — o da jornada dela —, e o
 * da organização para quem não tem jornada legível.
 */
async function fusosDasPessoas(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  ids: string[],
): Promise<{ daOrganizacao: string; daPessoa: Map<string, string> }> {
  const [disponibilidades, organizacao] = await Promise.all([
    supabase
      .from("attendant_availability")
      .select("user_id, schedule")
      .eq("organization_id", orgId)
      .in("user_id", ids),
    supabase.from("organizations").select("timezone").eq("id", orgId).maybeSingle(),
  ]);
  const daOrganizacao = fusoUtilizavel(
    (organizacao.data as { timezone?: string | null } | null)?.timezone,
  );
  const daPessoa = new Map<string, string>();
  for (const d of (disponibilidades.data ?? []) as Array<{ user_id: string; schedule: unknown }>) {
    daPessoa.set(d.user_id, fusoDasExcecoes(d.schedule, daOrganizacao));
  }
  return { daOrganizacao, daPessoa };
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "agenda" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const lido = criarSchema.safeParse(await req.json().catch(() => ({})));
  if (!lido.success) {
    return fail("validation_failed", t(lido.error.issues[0]?.message ?? "invalid body"), 422, {
      requestId,
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("calendar_availability_exceptions")
    .insert({
      organization_id: authz.org.orgId,
      user_id: lido.data.user_id ?? authz.user.id,
      exception_date: lido.data.exception_date,
      is_unavailable: lido.data.is_unavailable,
      start_minute: lido.data.start_minute,
      end_minute: lido.data.end_minute,
      reason: lido.data.reason ?? null,
    })
    .select(COLUNAS)
    .single();

  if (error) {
    // 23505 é a UNIQUE (mesma pessoa, mesmo dia, mesma faixa): recusa esperada,
    // não erro de sistema.
    if (error.code === "23505") {
      return fail("conflict", t("There's already a block for this day and time."), 409, {
        requestId,
      });
    }
    if (error.code === "42501") {
      return fail("forbidden", t("You can only change your own calendar."), 403, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  void audit({
    action: lido.data.is_unavailable ? "agenda.dia_bloqueado" : "agenda.dia_aberto",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "calendar_availability_exception",
    resourceId: data.id,
    requestId,
    metadata: {
      exception_date: lido.data.exception_date,
      dono: lido.data.user_id ?? authz.user.id,
      dia_inteiro: lido.data.start_minute === 0 && lido.data.end_minute === 1440,
    },
  });

  return ok(data, { requestId, status: 201 });
}

const apagarSchema = z.object({ id: z.string().uuid() });

export async function DELETE(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "agenda" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const lido = apagarSchema.safeParse(await req.json().catch(() => ({})));
  if (!lido.success) return fail("validation_failed", t("invalid id."), 422, { requestId });

  // ⚠️ DELETE de verdade, e é a exceção consciente à regra "nada é apagado" do
  // CLAUDE.md. Um bloqueio não é fato histórico:
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("calendar_availability_exceptions")
    .delete()
    .eq("id", lido.data.id)
    .eq("organization_id", authz.org.orgId)
    .select("id, exception_date")
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });
  // Sem linha: ou não existe, ou a RLS não deixou ver. Os dois viram 404 — dizer
  // "existe, mas não é sua" já é contar algo sobre a agenda alheia.
  if (!data) return fail("not_found", t("Block not found."), 404, { requestId });

  void audit({
    action: "agenda.bloqueio_removido",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "calendar_availability_exception",
    resourceId: data.id,
    requestId,
    metadata: { exception_date: data.exception_date },
  });

  return ok({ id: data.id }, { requestId });
}
