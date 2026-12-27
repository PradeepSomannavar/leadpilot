import { requireSupportWrite } from "@/lib/impersonate/support";
/** The approved INTERMEDIATED channel definitions — list, sync, create. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import { findPartnerSession } from "@/lib/channels/connect";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { deleteActionSchema, editActionSchema, executeManagement } from "@/lib/channels/template-management";
import { clearOtherAccountTemplates } from "@/lib/channels/other-account-templates";

export const dynamic = "force-dynamic";

/**
 * The POST body. `components` travels raw to the platform — it validates
 * the format and returns the reason;
 */
const bodySchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("sincronizar") }),
  z.object({
    acao: z.literal("criar"),
    name: z.string().trim().min(1).max(512),
    language: z.string().trim().min(2).max(15),
    category: z.enum(["AUTHENTICATION", "MARKETING", "UTILITY"]).default("UTILITY"),
    components: z.array(z.record(z.string(), z.unknown())).min(1).max(10),
  }),
  // Edit and delete through the screen (see lib/channels/template-management.ts).
  editActionSchema,
  deleteActionSchema,
]);

interface Contexto {
  orgId: string;
  userId: string;
  sessionId: string;
  sessionRef: string;
  provider: ChannelProvider;
  idioma: Idioma;
}

/** Resolves org + connection + adapter, or returns a ready-made error response. */
async function contexto(
  requestId: string,
  role: "agent" | "admin",
): Promise<{ ok: true; ctx: Contexto } | { ok: false; res: Response }> {
  // The role BEFORE the connection: the "no connection" 404 would tell someone who can't do
  // anything whether the organization has the channel or not.
  const authz = await requireRole(role, { requestId, resource: "channel_templates" });
  if (!authz.ok) return { ok: false, res: authz.response };
  const { user, org } = authz;
  const t = (text: string) => translate(text, user.idioma);

  const admin = createAdminClient();
  const session = await findPartnerSession(admin, org.orgId);
  if (!session || session.archivedAt) {
    return {
      ok: false,
      res: fail("not_found", t("No active partner connection."), 404, { requestId }),
    };
  }

  const { data: row } = await admin
    .from("channel_sessions")
    // The ref COLUMNS come from the seam. Writing them by hand here names providers
    // — and `lint:channels` rejected the first version of this file for that,
    // which is the gate working as intended.
    .select(`id, ${CHANNEL_SESSION_REF_COLUMNS}`)
    .eq("organization_id", org.orgId)
    .eq("id", session.id)
    .maybeSingle();

  const provider = ((row?.provider as string) ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider;
  const sessionRef = row ? resolveSessionRef(row as unknown as ChannelSessionRef) : null;
  if (!sessionRef) {
    return {
      ok: false,
      res: fail("failed_precondition", t("Connection has no usable identifier."), 409, { requestId }),
    };
  }

  return {
    ok: true,
    ctx: { orgId: org.orgId, userId: user.id, sessionId: session.id, sessionRef, provider, idioma: user.idioma },
  };
}

/** Lists what's MIRRORED. Fast, and it's what the screen displays. */
export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const r = await contexto(requestId, "agent");
  if (!r.ok) return r.res;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("meta_templates")
    .select("name, language, status, category, rejected_reason, components, synced_at")
    .eq("organization_id", r.ctx.orgId)
    .eq("channel_session_id", r.ctx.sessionId)
    .order("status")
    .order("name");

  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok(
    {
      templates: (data ?? []).map((t) => ({
        name: t.name as string,
        language: t.language as string,
        status: t.status as string,
        category: (t.category as string | null) ?? null,
        rejectedReason: (t.rejected_reason as string | null) ?? null,
        syncedAt: t.synced_at as string,
        // The CONTENT, not just the status. Seeing "APPROVED" without the text forces
        // the operator to open the platform to find out what the definition says …
        components: (t.components as unknown[]) ?? [],
      })),
    },
    { requestId },
  );
}

/** Syncs with the platform, or CREATES a new definition. */
export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const r = await contexto(requestId, "admin");
  if (!r.ok) return r.res;
  const t = (text: string) => translate(text, r.ctx.idioma);

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_request", t("Missing name, language, or content."), 422, { requestId });
  }
  const body = parsed.data;

  const adapter = getAdapter(r.ctx.provider);
  if (!adapter.templates) {
    return fail("not_implemented", t("This channel doesn't manage definitions."), 501, { requestId });
  }

  try {
    if (body.acao === "editar" || body.acao === "apagar") {
      const management = await executeManagement(
        adapter.templates,
        createAdminClient(),
        { orgId: r.ctx.orgId, sessionId: r.ctx.sessionId, sessionRef: r.ctx.sessionRef },
        body,
      );
      if (!management.ok) {
        // Deleting a template in use would make the follow-up step skip and the agent
        // fail to send, silently. The screen shows WHERE and asks for confirmation.
        return fail("template_in_use", t("This template is in use. Confirm to delete it anyway."), 409, {
          requestId,
          details: {
            usos: management.usos.map((u) => `${u.tipo === "fluxo" ? t("Follow-up") : t("Agent")} «${u.nome}»`),
          },
        });
      }
      await audit({
        action: management.acao === "editar" ? "template.updated" : "template.deleted",
        actorUserId: r.ctx.userId,
        organizationId: r.ctx.orgId,
        resourceType: "channel_session",
        resourceId: r.ctx.sessionId,
        requestId,
        metadata: { name: body.name, language: body.language },
      });
    }

    if (body.acao === "criar") {
      // The platform validates the name format and returns the reason with a code. We don't
      // duplicate the rule: copied rules age separately from their source.
      await adapter.templates.create({
        organizationId: r.ctx.orgId,
        sessionRef: r.ctx.sessionRef,
        draft: {
          name: body.name,
          language: body.language,
          category: body.category,
          components: body.components,
        },
      });
      await audit({
        action: "template.created",
        actorUserId: r.ctx.userId,
        organizationId: r.ctx.orgId,
        resourceType: "channel_session",
        resourceId: r.ctx.sessionId,
        requestId,
        metadata: { name: body.name, language: body.language },
      });
    }

    // Always sync — even after creating: a definition is born in
    // review, and the operator needs to SEE that it exists and is pending.
    const remotas = await adapter.templates.list({
      organizationId: r.ctx.orgId,
      sessionRef: r.ctx.sessionRef,
    });
    const admin = createAdminClient();
    const now = new Date().toISOString();

    // The loop below upserts what the provider returned. By itself, it never
    // REMOVES anything — and that's how a real installation ended up with templates from …
    const deletedCount = await clearOtherAccountTemplates(admin, {
      organizationId: r.ctx.orgId,
      sessionId: r.ctx.sessionId,
      accountId: r.ctx.sessionRef,
    });
    if (deletedCount > 0) {
      await audit({
        action: "template.deleted",
        actorUserId: r.ctx.userId,
        organizationId: r.ctx.orgId,
        resourceType: "channel_session",
        resourceId: r.ctx.sessionId,
        requestId,
        metadata: { motivo: "conta_trocada", apagados: deletedCount },
      });
    }

    let gravadas = 0;
    for (const t of remotas) {
      const { error } = await admin.from("meta_templates").upsert(
        {
          organization_id: r.ctx.orgId,
          channel_session_id: r.ctx.sessionId,
          // The inherited uniqueness key is `(org, waba_id, name, language)`. The
          // the provider account takes the place of the WABA because that's what it is:
          waba_id: r.ctx.sessionRef,
          name: t.name,
          language: t.language,
          status: t.status,
          category: t.category,
          rejected_reason: t.rejectedReason ?? null,
          components: t.components,
          contract_hash: "",
          parameter_format: t.parameterFormat ?? "POSITIONAL",
          synced_at: now,
          updated_at: now,
        },
        { onConflict: "organization_id,waba_id,name,language" },
      );
      if (error) {
        logger.warn("[partner/templates] upsert falhou", { name: t.name, detail: error.message });
        continue;
      }
      gravadas++;
    }

    return ok({ sincronizadas: gravadas, total: remotas.length }, { requestId });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "erro";
    logger.error("[partner/templates] falhou", { detail: msg, requestId });
    // The provider's message REACHES the operator: it distinguishes "invalid name"
    // from "account lacks permission", and without it the screen only says "failed".
    return fail("upstream_error", msg, 502, { requestId });
  }
}
