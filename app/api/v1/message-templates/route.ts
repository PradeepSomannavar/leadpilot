import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET /api/v1/message-templates — lists the visible templates (personal + shared
 * of the active org;
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { requestKey, withIdempotency } from "@/lib/api/idempotency";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { createTemplateSchema } from "@/lib/schemas/templates";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import { organizationGroup } from "@/lib/templates/reply-group";
import { positionBetween } from "@/lib/templates/order";

export const dynamic = "force-dynamic";
const COLS =
  "id, organization_id, owner_user_id, title, body, shortcut, media, show_in_toolbar, group_id, created_by_user_id, created_at, updated_at, sort_order";
/** Endpoint tag in the idempotency receipt. Changing route changes the receipt. */
const ENDPOINT = "/api/v1/message-templates";

interface TemplateDbRow {
  id: string;
  organization_id: string;
  owner_user_id: string | null;
  title: string;
  body: string;
  shortcut: string | null;
  media: unknown;
  show_in_toolbar: boolean;
  group_id: string | null;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
  sort_order: number;
}

function mapTemplateRow(row: TemplateDbRow) {
  return {
    id: row.id,
    organization_id: row.organization_id,
    owner_user_id: row.owner_user_id,
    title: row.title,
    body: row.body,
    shortcut: row.shortcut,
    midias: row.media,
    mostrar_na_barra: row.show_in_toolbar,
    grupo_id: row.group_id,
    created_by_user_id: row.created_by_user_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ordem: row.sort_order,
  };
}

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  const supabase = await createClient();
  // RLS already limits it to shared + own of the active org.
  const { data, error } = await supabase
    .from("message_templates")
    .select(COLS)
    .eq("organization_id", org.orgId)
    .order("sort_order", { ascending: true })
    .order("updated_at", { ascending: false })
    .order("id", { ascending: true });
  if (error) return fail("internal_error", "Error listing templates.", 500, { requestId });
  return ok(((data ?? []) as unknown as TemplateDbRow[]).map(mapTemplateRow), { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org } = authz;

  const raw = await req.json().catch(() => null);
  const parsed = createTemplateSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const {
    title,
    body,
    shortcut,
    shared,
    mostrar_na_barra: showInBar,
    grupo_id: groupId,
  } = parsed.data;
  // Shared requires manager+. requireRole already resolved the effective role from
  // the database into org.role — reuse instead of a 2nd call/RPC.
  if (shared && !roleAtLeast(org.role, "manager")) {
    return fail("forbidden", t("Only manager+ can create a shared template."), 403, { requestId });
  }
  // Idempotency-Key, when present, must be a UUID — same rule as
  // `admin/tenants` and the contract (spec 01 §7.3).
  const idempotencyKey = requestKey(req);
  if (idempotencyKey !== null && !z.string().uuid().safeParse(idempotencyKey).success) {
    return fail("validation_error", "Idempotency-Key deve ser UUID", 400, { requestId });
  }

  const supabase = await createClient();

  // The GROUP (#3245) must belong to the active organization. `null` is always valid —
  // it means "no group". The database's composite FK is the second barrier;
  try {
    if (!(await organizationGroup(supabase, org.orgId, groupId))) {
      return fail("validation_failed", t("Invalid data."), 422, {
        requestId,
        details: { grupo_id: [t("Group that doesn't belong to this organization.")] },
      });
    }
  } catch {
    return fail("internal_error", "Error creating template.", 500, { requestId });
  }

  /**
   * The effect. It throws on failure on purpose: that way the helper propagates without writing
   * a receipt.
   */
  async function create() {
    // The new reply is born at the TOP and with no tie: one step above the first of the
    // visible list.
    const { data: first, error: firstError } = await supabase
      .from("message_templates")
      .select("sort_order")
      .eq("organization_id", org.orgId)
      .order("sort_order", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (firstError) throw new Error("Error creating template.");
    const lowest = (first as { sort_order: number } | null)?.sort_order ?? null;
    // `posicaoEntre(null, x)` is never `null`: only a tie between TWO neighbors is.
    const position = positionBetween(null, lowest)!;

    const { data, error } = await supabase
      .from("message_templates")
      .insert({
        organization_id: org.orgId,
        owner_user_id: shared ? null : user.id,
        title,
        body,
        shortcut: shortcut ?? null,
        // The group (#3245): absent on the screen = `null` = flat list, which is the
        // state of every reply before 0808.
        group_id: groupId ?? null,
        // "Show in the Inbox bar" (#3282): only goes when the screen chose it.
        ...(showInBar === undefined ? {} : { show_in_toolbar: showInBar }),
        // `media` is born empty: the new media (the #2526 image or the
        // resource's audio, #2833) is written by the upload route, which generates the path …
        media: [],
        created_by_user_id: user.id,
        sort_order: position,
      })
      .select(COLS)
      .single();
    if (error || !data) throw new Error("Error creating template.");

    void audit({
      action: "template.created",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "message_template",
      resourceId: data.id,
      requestId,
      metadata: { shared, title },
    });
    return mapTemplateRow(data as unknown as TemplateDbRow);
  }

  // Without the key, the path is the usual one: a key only exists when the
  // caller wants a safe retry.
  if (idempotencyKey === null) {
    try {
      return ok(await create(), { requestId, status: 201 });
    } catch {
      return fail("internal_error", "Error creating template.", 500, { requestId });
    }
  }

  try {
    const outcome = await withIdempotency({
      db: supabase,
      organizationId: org.orgId,
      endpoint: ENDPOINT,
      chave: idempotencyKey,
      corpo: parsed.data,
      executar: async () => ({ resposta: await create(), status: 201 }),
    });

    if (outcome.tipo === "conflito")
      return fail(
        "idempotency_conflict",
        t("This idempotency key has already been used with different content."),
        409,
        { requestId },
      );

    // Same key, SAME body, and the first execution is still in progress:
    if (outcome.tipo === "em_curso")
      return fail(
        "idempotency_in_progress",
        t("The same request is still in progress. Try again in a moment."),
        409,
        { requestId },
      );

    // 201, not `desfecho.status`: the effect of this route always ends in 201
    // (the template creation) and that's the number the receipt stores, so the …
    return ok(outcome.resposta, { requestId, status: 201 });
  } catch {
    return fail("internal_error", "Error creating template.", 500, { requestId });
  }
}
